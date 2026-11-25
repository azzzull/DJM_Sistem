-- Runs in the same disposable database as 26_service_jobs.sql, after 023.
BEGIN;
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
  VALUES(pg_temp.fixture_id(20),pg_temp.fixture_id(10),'2026-11-01');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,current_status,handover_requested)
  VALUES(pg_temp.fixture_id(34),'PKB-ABCD2127',pg_temp.fixture_id(10),pg_temp.fixture_id(20),'received',true);
INSERT INTO djm.vehicle_handovers(service_order_id,received_at)
  VALUES(pg_temp.fixture_id(34),'2026-11-23 09:00+07');

DO $$
DECLARE name text; sid regprocedure;
BEGIN
  FOREACH name IN ARRAY ARRAY['djm.service_inspections','djm.workshop_mechanic_links','djm.vehicle_custody_events'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=name::regclass)
      OR EXISTS(SELECT FROM pg_policy WHERE polrelid=name::regclass)
      OR has_table_privilege('authenticated',name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_table_privilege('anon',name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'New table ACL mismatch'; END IF;
  END LOOP;
  FOREACH sid IN ARRAY ARRAY[
    'public.djm_get_workshop_context(uuid,integer)'::regprocedure,
    'public.djm_save_workshop_task(uuid,uuid,text,uuid,integer,uuid[],text)'::regprocedure,
    'public.djm_record_vehicle_custody(uuid,uuid,integer,text,timestamptz,text,timestamptz)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',sid,'EXECUTE') OR NOT has_function_privilege('authenticated',sid,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=sid AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'New RPC ACL mismatch';
    END IF;
  END LOOP;
END $$;
SET LOCAL ROLE anon;
SELECT pg_temp.expect_error('SELECT public.djm_get_workshop_context(pg_temp.fixture_id(34),0)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_record_vehicle_custody(pg_temp.fixture_id(34),pg_temp.fixture_id(150),0,''left'',NULL,NULL,NULL)','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02100000-0000-4000-a000-000000000003';
SELECT pg_temp.expect_error('SELECT public.djm_save_workshop_task(pg_temp.fixture_id(34),pg_temp.fixture_id(150),''begin_inspection'',NULL,NULL,ARRAY[pg_temp.fixture_id(40)],NULL)','42501');
SET LOCAL request.jwt.claim.sub='02100000-0000-4000-a000-000000000004';
SELECT pg_temp.expect_error('SELECT public.djm_get_workshop_context(pg_temp.fixture_id(34),0)','42501');
SET LOCAL request.jwt.claim.sub='02100000-0000-4000-a000-000000000002';
SELECT pg_temp.expect_error('SELECT * FROM djm.workshop_mechanic_links','42501');
SELECT pg_temp.expect_error('SELECT public.djm_set_pkb_mechanics(pg_temp.fixture_id(34),1,ARRAY[pg_temp.fixture_id(40)])','22023','pkb_team_retired');
SELECT pg_temp.expect_error('SELECT public.djm_create_service_order(pg_temp.fixture_id(150),pg_temp.fixture_id(10),pg_temp.fixture_id(20),''2026-11-23 09:30+07'',0,NULL,NULL,false,ARRAY[pg_temp.fixture_id(40)])','22023','pkb_team_retired');

DO $$
DECLARE
  pkb uuid := pg_temp.fixture_id(34);
  a uuid := pg_temp.fixture_id(40);
  b uuid := pg_temp.fixture_id(41);
  c uuid := pg_temp.fixture_id(43);
  first_job uuid; second_job uuid; inspection uuid;
  ctx jsonb; saved jsonb; result jsonb;
BEGIN
  result := public.djm_create_service_order(pg_temp.fixture_id(151),pg_temp.fixture_id(10),pg_temp.fixture_id(20),
    '2026-11-23 09:30+07',0,'Ganti wiper','Dongkrak dititipkan');
  IF result->>'status' <> 'received' THEN RAISE EXCEPTION 'Intake without choices failed'; END IF;
  ctx := public.djm_get_workshop_context(pkb);
  IF ctx->'custody' IS DISTINCT FROM 'null'::jsonb OR ctx->'legacy_handover'->>'received_at' IS NULL
    OR jsonb_array_length(ctx->'custody_history')<>0 THEN RAISE EXCEPTION 'Historical handover fabricated custody'; END IF;
  saved := public.djm_record_vehicle_custody(pkb,pg_temp.fixture_id(152),0,'left',NULL,'Menunggu pemeriksaan',NULL);
  IF saved IS DISTINCT FROM public.djm_record_vehicle_custody(pkb,pg_temp.fixture_id(152),0,'left',NULL,'Menunggu pemeriksaan',NULL)
    OR public.djm_get_service_order(pkb)->>'status'<>'received' THEN RAISE EXCEPTION 'Custody replay or independence failed'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_record_vehicle_custody(%L,pg_temp.fixture_id(153),0,''picked_up'',NULL,NULL,NULL)',pkb),
    '40001','workshop_version_stale');

  first_job := (public.djm_save_service_job(pkb,pg_temp.fixture_id(154),'create',NULL,NULL,'Ganti shockbreaker',NULL,NULL)->>'job_id')::uuid;
  second_job := (public.djm_save_service_job(pkb,pg_temp.fixture_id(155),'create',NULL,NULL,'Ganti wiper',NULL,NULL)->>'job_id')::uuid;
  PERFORM set_config('djm_test.duty_job',first_job::text,false);
  IF public.djm_get_workshop_context(pkb)->'inspection' IS DISTINCT FROM 'null'::jsonb
    OR public.djm_get_service_order(pkb)->>'status'<>'received'
    OR jsonb_array_length(public.djm_get_workshop_context(pkb)->'mechanics')<>0 THEN RAISE EXCEPTION 'Proposal forced a duty or diagnosis'; END IF;
  PERFORM pg_temp.expect_error(format(
    'SELECT public.djm_save_workshop_task(%L,pg_temp.fixture_id(156),''begin_inspection'',NULL,NULL,ARRAY[%L::uuid,%L::uuid],NULL)',pkb,a,a),
    '22023','workshop_mechanics_invalid');
  PERFORM pg_temp.expect_error(format(
    'SELECT public.djm_save_workshop_task(%L,pg_temp.fixture_id(156),''begin_inspection'',NULL,NULL,ARRAY[pg_temp.fixture_id(42)],NULL)',pkb),
    '23514','workshop_mechanic_ineligible');
  saved := public.djm_save_workshop_task(pkb,pg_temp.fixture_id(156),'begin_inspection',NULL,NULL,ARRAY[a,b],NULL);
  inspection := (saved->>'task_id')::uuid;
  IF public.djm_get_service_order(pkb)->>'status'<>'diagnosing' OR saved IS DISTINCT FROM
    public.djm_save_workshop_task(pkb,pg_temp.fixture_id(156),'begin_inspection',NULL,NULL,ARRAY[b,a],NULL) THEN
    RAISE EXCEPTION 'Inspection start or replay failed';
  END IF;
  PERFORM public.djm_save_workshop_task(pkb,pg_temp.fixture_id(157),'record_inspection',inspection,1,NULL,'Dudukan aus');
  PERFORM public.djm_save_workshop_task(pkb,pg_temp.fixture_id(158),'edit_inspectors',inspection,2,ARRAY[a,c],NULL);
  PERFORM public.djm_save_workshop_task(pkb,pg_temp.fixture_id(159),'assign_job',first_job,1,ARRAY[b,c],NULL);
  PERFORM public.djm_save_workshop_task(pkb,pg_temp.fixture_id(160),'assign_job',second_job,1,ARRAY[a,b],NULL);
  PERFORM pg_temp.expect_error(format('SELECT public.djm_save_workshop_task(pg_temp.fixture_id(31),pg_temp.fixture_id(161),''assign_job'',%L,2,ARRAY[%L::uuid],NULL)',first_job,a),
    'P0002');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_save_service_job(%L,pg_temp.fixture_id(161),''start'',%L,2,NULL,NULL,NULL)',pkb,first_job),
    '23514','job_approval_required');
  PERFORM public.djm_record_vehicle_custody(pkb,pg_temp.fixture_id(162),1,'picked_up',NULL,NULL,NULL);

  ctx := public.djm_get_workshop_context(pkb);
  IF jsonb_array_length(ctx->'mechanics')<>3 OR jsonb_array_length(ctx->'inspection'->'mechanics')<>2
    OR ctx->'custody'->>'status'<>'picked_up' OR jsonb_array_length(ctx->'custody_history')<>2
    OR public.djm_get_service_order(pkb)->>'status'<>'diagnosing' THEN RAISE EXCEPTION 'Summary or custody status mismatch'; END IF;
  result := public.djm_get_service_job(pkb,NULL,0,20)->'inspections'->0;
  IF result->>'actor_name'<>'Admin Uji' OR jsonb_array_length(result->'mechanics')<>2 OR result->>'findings'<>'Dudukan aus' THEN
    RAISE EXCEPTION 'Findings snapshot mismatched';
  END IF;
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(ctx->'mechanics') m, jsonb_array_elements(m->'tasks') t
    WHERE m->>'id'=b::text AND t->>'id'=first_job::text AND t->>'state'='assigned') THEN
    RAISE EXCEPTION 'Planned job assignment was confused with work';
  END IF;
  result := public.djm_get_workshop_context(pg_temp.fixture_id(30));
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(result->'mechanics') m WHERE m->>'id'=a::text)
    OR result->'custody' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Legacy assignments disappeared'; END IF;
END $$;
RESET ROLE;

-- A failure after links are written rolls back link changes, row version and receipt.
CREATE FUNCTION pg_temp.fail_duty_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Fixture menolak event' USING ERRCODE='P7777'; END;
$$;
CREATE TRIGGER fixture_fail_duty BEFORE INSERT ON djm.service_job_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_duty_event();
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_error(format('SELECT public.djm_save_workshop_task(pg_temp.fixture_id(34),pg_temp.fixture_id(163),''assign_job'',%L,2,ARRAY[pg_temp.fixture_id(40)],NULL)',
  current_setting('djm_test.duty_job')),'P7777');
RESET ROLE;
DROP TRIGGER fixture_fail_duty ON djm.service_job_events;
DO $$ BEGIN
  IF (SELECT row_version FROM djm.service_jobs WHERE id=current_setting('djm_test.duty_job')::uuid)<>2
    OR (SELECT count(*) FROM djm.workshop_mechanic_links WHERE job_id=current_setting('djm_test.duty_job')::uuid AND removed_at IS NULL)<>2
    OR EXISTS(SELECT FROM djm.command_requests WHERE request_key=pg_temp.fixture_id(163)) THEN RAISE EXCEPTION 'Duty rollback failed'; END IF;
  IF EXISTS(SELECT FROM djm.mechanic_assignments WHERE service_order_id=pg_temp.fixture_id(34)) THEN
    RAISE EXCEPTION 'New task duties populated PKB team';
  END IF;
  PERFORM pg_temp.expect_error('DELETE FROM djm.vehicle_custody_events','55000');
END $$;

-- Trusted estimate linkage is populated only on this local fixture to exercise FR-04 success.
INSERT INTO djm.estimate_versions(id,service_order_id,version_no,status)
  VALUES(pg_temp.fixture_id(164),pg_temp.fixture_id(34),1,'accepted');
INSERT INTO djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price)
  VALUES(pg_temp.fixture_id(165),pg_temp.fixture_id(164),'labor','Ganti shockbreaker',1,10000);
INSERT INTO djm.customer_approvals(estimate_id,outcome,channel,customer_confirmed_at)
  VALUES(pg_temp.fixture_id(164),'approved','phone',clock_timestamp());
UPDATE djm.service_jobs SET estimate_line_id=pg_temp.fixture_id(165) WHERE id=current_setting('djm_test.duty_job')::uuid;
SET LOCAL ROLE authenticated;
SELECT public.djm_save_service_job(pg_temp.fixture_id(34),pg_temp.fixture_id(166),'start',current_setting('djm_test.duty_job')::uuid,2,NULL,NULL,NULL)
  ->>'status' = 'in_progress' AS started;
SELECT public.djm_save_service_job(pg_temp.fixture_id(34),pg_temp.fixture_id(167),'progress',current_setting('djm_test.duty_job')::uuid,3,NULL,NULL,'Pemasangan tercatat');
SELECT public.djm_save_service_job(pg_temp.fixture_id(34),pg_temp.fixture_id(168),'complete',current_setting('djm_test.duty_job')::uuid,4,NULL,NULL,'Sudah diperiksa');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM djm.service_jobs WHERE id=current_setting('djm_test.duty_job')::uuid)<>'completed'
    OR (SELECT count(*) FROM djm.workshop_mechanic_links WHERE job_id=current_setting('djm_test.duty_job')::uuid AND work_recorded_at IS NOT NULL)<>2
    OR (SELECT count(*) FROM djm.vehicle_custody_events WHERE service_order_id=pg_temp.fixture_id(34)
      AND actor_user_id=pg_temp.fixture_id(2) AND actor_name='Admin Uji')<>2 THEN RAISE EXCEPTION 'Work participation or custody actor mismatch'; END IF;
END $$;
COMMIT;
SELECT 'PASS intake, PKB duty guard, inspection, task mechanics, summary, custody, legacy, rollback and FR-04';
