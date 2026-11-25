-- Disposable PostgreSQL only. The fixture remains for the two-session runner.
BEGIN;
CREATE FUNCTION pg_temp.fixture_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('02100000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid
$$;
CREATE FUNCTION pg_temp.expect_error(statement text, expected_state text, expected_detail text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE detail text;
BEGIN
  EXECUTE statement;
  RAISE EXCEPTION 'Expected SQLSTATE %', expected_state;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
  IF SQLSTATE <> expected_state OR (expected_detail IS NOT NULL AND detail IS DISTINCT FROM expected_detail) THEN RAISE; END IF;
END;
$$;

INSERT INTO auth.users(id) SELECT pg_temp.fixture_id(n) FROM generate_series(1,4) n;
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  (pg_temp.fixture_id(1),'Owner Uji','owner',true),
  (pg_temp.fixture_id(2),'Admin Uji','admin',true),
  (pg_temp.fixture_id(4),'Admin Nonaktif','admin',false);
INSERT INTO djm.customers(id,name) VALUES (pg_temp.fixture_id(10),'Pelanggan A'),(pg_temp.fixture_id(11),'Pelanggan B');
INSERT INTO djm.vehicles(id,current_plate) VALUES (pg_temp.fixture_id(20),'B 2100 QA'),(pg_temp.fixture_id(21),'B 2101 QA');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) VALUES
  (pg_temp.fixture_id(30),'PKB-ABCD2123',pg_temp.fixture_id(10),pg_temp.fixture_id(20),'diagnosing'),
  (pg_temp.fixture_id(31),'PKB-ABCD2124',pg_temp.fixture_id(11),pg_temp.fixture_id(21),'diagnosing'),
  (pg_temp.fixture_id(32),'PKB-ABCD2125',pg_temp.fixture_id(10),pg_temp.fixture_id(20),'completed');
INSERT INTO djm.mechanics(id,name) VALUES (pg_temp.fixture_id(40),'Mekanik A'),(pg_temp.fixture_id(41),'Mekanik B'),
  (pg_temp.fixture_id(42),'Mekanik Nonaktif'),(pg_temp.fixture_id(43),'Mekanik Dilepas');
INSERT INTO djm.mechanic_assignments(id,service_order_id,mechanic_id) VALUES
  (pg_temp.fixture_id(50),pg_temp.fixture_id(30),pg_temp.fixture_id(40)),
  (pg_temp.fixture_id(51),pg_temp.fixture_id(31),pg_temp.fixture_id(41)),
  (pg_temp.fixture_id(52),pg_temp.fixture_id(30),pg_temp.fixture_id(42)),
  (pg_temp.fixture_id(53),pg_temp.fixture_id(30),pg_temp.fixture_id(43));
UPDATE djm.mechanics SET is_active = false WHERE id = pg_temp.fixture_id(42);
UPDATE djm.mechanic_assignments SET unassigned_at = clock_timestamp() WHERE id = pg_temp.fixture_id(53);

DO $$
DECLARE sig text; rel text;
BEGIN
  FOREACH sig IN ARRAY ARRAY['djm_list_service_jobs(uuid,integer,integer)','djm_get_service_job(uuid,uuid,integer,integer)',
    'djm_save_service_job(uuid,uuid,text,uuid,integer,text,uuid,text)'] LOOP
    IF has_function_privilege('anon','public.' || sig,'EXECUTE')
      OR NOT has_function_privilege('authenticated','public.' || sig,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected function ACL for %',sig;
    END IF;
  END LOOP;
  FOREACH rel IN ARRAY ARRAY['djm.service_jobs','djm.service_job_events'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = rel::regclass)
      OR has_table_privilege('authenticated',rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_table_privilege('anon',rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'Unexpected table access for %',rel;
    END IF;
  END LOOP;
END $$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_error('SELECT public.djm_list_service_jobs(pg_temp.fixture_id(30),0,20)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_get_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(99),0,20)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(100),''create'',NULL,NULL,''Job'',NULL,NULL)','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000003';
SELECT pg_temp.expect_error('SELECT public.djm_list_service_jobs(pg_temp.fixture_id(30),0,20)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_get_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(99),0,20)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(100),''create'',NULL,NULL,''Job'',NULL,NULL)','42501');
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000004';
SELECT pg_temp.expect_error('SELECT public.djm_list_service_jobs(pg_temp.fixture_id(30),0,20)','42501');
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000001';
SELECT pg_temp.expect_error('SELECT * FROM djm.service_jobs','42501');
SELECT pg_temp.expect_error('DELETE FROM djm.service_job_events','42501');

DO $$
DECLARE created jsonb; job_id uuid; second_id uuid; listing jsonb; history jsonb; command text;
BEGIN
  created := public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(100),'create',NULL,NULL,'Periksa rem',pg_temp.fixture_id(50),NULL);
  job_id := (created->>'job_id')::uuid;
  PERFORM set_config('djm_test.job_a', job_id::text, false);
  IF created IS DISTINCT FROM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(100),
    'create',NULL,NULL,'  Periksa rem  ',pg_temp.fixture_id(50),NULL) THEN RAISE EXCEPTION 'Replay result differs'; END IF;
  PERFORM pg_temp.expect_error(
    'SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(100),''create'',NULL,NULL,''Berbeda'',NULL,NULL)',
    '22023','job_request_mismatch');

  PERFORM set_config('request.jwt.claim.sub', pg_temp.fixture_id(2)::text, true);
  second_id := (public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(101),'create',
    NULL,NULL,'Periksa AC',NULL,NULL)->>'job_id')::uuid;
  PERFORM set_config('djm_test.job_b', second_id::text, false);
  listing := public.djm_list_service_jobs(pg_temp.fixture_id(30),0,1);
  IF jsonb_array_length(listing->'items') <> 1 OR listing->'has_more' <> 'true'::jsonb
    OR listing->'items'->0->>'id' <> second_id::text OR listing->'items'->0->>'start_block' <> 'approval_required'
    OR listing->'eligible_mechanics'->0->>'assignment_id' <> pg_temp.fixture_id(50)::text
    OR jsonb_array_length(listing->'eligible_mechanics') <> 1
    OR jsonb_array_length(public.djm_list_service_jobs(pg_temp.fixture_id(30),0,20)->'items') <> 2
    OR jsonb_array_length(public.djm_list_service_jobs(pg_temp.fixture_id(31),0,20)->'items') <> 0 THEN
    RAISE EXCEPTION 'List scoping/eligibility/pagination mismatch';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_get_service_job(pg_temp.fixture_id(31),%L,0,20)',job_id),'P0002');
  PERFORM pg_temp.expect_error(format(
    'SELECT public.djm_save_service_job(pg_temp.fixture_id(31),pg_temp.fixture_id(102),''diagnosis'',%L,1,NULL,NULL,''Salah PKB'')',
    job_id),'P0002');
  command := format('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(103),%%L,%L,1,NULL,NULL,NULL)',job_id);
  PERFORM pg_temp.expect_error(format(command,'start'),'23514','job_approval_required');
  PERFORM pg_temp.expect_error(format(
    'SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(103),''complete'',%L,1,NULL,NULL,''Lompat'')',
    job_id),'23514','job_state_invalid');

  FOR n IN 51..53 LOOP
    PERFORM pg_temp.expect_error(format(
      'SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(104),''create'',NULL,NULL,''Salah mekanik'',pg_temp.fixture_id(%s),NULL)',
      n),'23514','job_mechanic_ineligible');
  END LOOP;
  PERFORM pg_temp.expect_error(
    'SELECT public.djm_save_service_job(pg_temp.fixture_id(32),pg_temp.fixture_id(104),''create'',NULL,NULL,''Sudah ditutup'',NULL,NULL)',
    '23514','job_pkb_closed');
  PERFORM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(105),'diagnosis',job_id,1,NULL,NULL,'Kampas aus');
  PERFORM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(106),'edit',job_id,2,'Periksa kampas rem',pg_temp.fixture_id(50),NULL);
  history := public.djm_get_service_job(pg_temp.fixture_id(30),job_id,1,1);
  IF history->'has_more' <> 'true'::jsonb OR history->'events'->0->>'actor_name' <> 'Admin Uji'
    OR history->'events'->0->>'note' <> 'Kampas aus' OR history->'events'->0->>'kind' <> 'diagnosis'
    OR history->'events'->0->>'mechanic_name' <> 'Mekanik A' THEN RAISE EXCEPTION 'Diagnosis audit mismatch'; END IF;
END $$;
RESET ROLE;

CREATE FUNCTION pg_temp.inject_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.note = 'Uji rollback' THEN RAISE EXCEPTION 'Fixture menolak penulisan audit' USING ERRCODE = 'P7777'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fixture_job_rollback BEFORE INSERT ON djm.service_job_events FOR EACH ROW EXECUTE FUNCTION pg_temp.inject_failure();
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_error(format(
  'SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(107),''diagnosis'',%L,3,NULL,NULL,''Uji rollback'')',
  current_setting('djm_test.job_a')),'P7777');
RESET ROLE;
DROP TRIGGER fixture_job_rollback ON djm.service_job_events;
DO $$
DECLARE tested_job_id uuid := current_setting('djm_test.job_a')::uuid;
BEGIN
  IF (SELECT row_version FROM djm.service_jobs WHERE id = tested_job_id) <> 3
    OR (SELECT count(*) FROM djm.service_job_events e WHERE e.job_id = tested_job_id) <> 3
    OR EXISTS (SELECT 1 FROM djm.command_requests WHERE request_key = pg_temp.fixture_id(107)) THEN
    RAISE EXCEPTION 'Failed audit did not roll back command';
  END IF;
  PERFORM pg_temp.expect_error('UPDATE djm.service_job_events SET note = NULL','55000');
  PERFORM pg_temp.expect_error('DELETE FROM djm.service_job_events','55000');
  PERFORM pg_temp.expect_error('TRUNCATE djm.service_job_events','55000');
END $$;

-- Only the disposable fixture stands in for the future trusted estimate workflow.
INSERT INTO djm.estimate_versions(id,service_order_id,version_no,status) VALUES
  (pg_temp.fixture_id(60),pg_temp.fixture_id(31),1,'accepted'),
  (pg_temp.fixture_id(61),pg_temp.fixture_id(30),1,'accepted'),
  (pg_temp.fixture_id(62),pg_temp.fixture_id(30),2,'accepted');
INSERT INTO djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price) VALUES
  (pg_temp.fixture_id(70),pg_temp.fixture_id(60),'labor','Pekerjaan PKB lain',1,10000),
  (pg_temp.fixture_id(71),pg_temp.fixture_id(61),'labor','Item tanpa persetujuan',1,10000),
  (pg_temp.fixture_id(72),pg_temp.fixture_id(62),'labor','Periksa kampas rem',1,10000);
INSERT INTO djm.customer_approvals(id,estimate_id,outcome,channel,customer_confirmed_at) VALUES
  (pg_temp.fixture_id(80),pg_temp.fixture_id(60),'approved','phone',clock_timestamp()),
  (pg_temp.fixture_id(82),pg_temp.fixture_id(62),'approved','phone',clock_timestamp());
DO $$
DECLARE
  job_id uuid := current_setting('djm_test.job_a')::uuid;
  cmd text := format('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(108),''start'',%L,3,NULL,NULL,NULL)',job_id);
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.fixture_id(1)::text, true);
  FOR n IN 70..71 LOOP
    UPDATE djm.service_jobs SET estimate_line_id = pg_temp.fixture_id(n) WHERE id = job_id;
    PERFORM pg_temp.expect_error(cmd,'23514','job_approval_required');
  END LOOP;
  UPDATE djm.service_jobs SET estimate_line_id = pg_temp.fixture_id(72) WHERE id = job_id;
END $$;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000001';
DO $$
DECLARE job_id uuid := current_setting('djm_test.job_a')::uuid;
BEGIN
  PERFORM pg_temp.expect_error(format(
    'SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(108),''edit'',%L,3,''Pekerjaan berbeda'',pg_temp.fixture_id(50),NULL)',
    job_id),'23514','job_description_locked');
  PERFORM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(108),'start',job_id,3,NULL,NULL,NULL);
  PERFORM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(109),'progress',job_id,4,NULL,NULL,'Pemeriksaan dilakukan');
  PERFORM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(110),'complete',job_id,5,NULL,NULL,'Hasil diperiksa');
  PERFORM pg_temp.expect_error(format(
    'SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(111),''progress'',%L,6,NULL,NULL,''Sudah selesai'')',
    job_id),'23514','job_state_invalid');
END $$;
RESET ROLE;
DO $$
DECLARE completed_id uuid := current_setting('djm_test.job_a')::uuid;
BEGIN
  IF (SELECT current_status FROM djm.service_orders WHERE id = pg_temp.fixture_id(30)) <> 'diagnosing'
    OR NOT EXISTS (SELECT 1 FROM djm.service_jobs WHERE id = completed_id AND status = 'completed' AND completed_at >= started_at)
    OR NOT EXISTS (SELECT 1 FROM djm.service_job_events WHERE job_id = completed_id AND kind = 'start'
      AND actor_user_id = pg_temp.fixture_id(1) AND after_data->>'approval_id' = pg_temp.fixture_id(82)::text) THEN
    RAISE EXCEPTION 'Job completion/audit must remain independent of PKB lifecycle';
  END IF;
END $$;
COMMIT;
SELECT 'PASS service jobs ACL, PKB scope, mechanics, history, idempotency, rollback and FR-04';
