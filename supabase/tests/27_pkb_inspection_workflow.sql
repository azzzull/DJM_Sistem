-- Run immediately after 26_service_jobs.sql in the same disposable fixture.
BEGIN;
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,current_status)
VALUES (pg_temp.fixture_id(33),'PKB-ABCD2126',pg_temp.fixture_id(11),pg_temp.fixture_id(21),'received');

SET LOCAL ROLE anon;
SELECT pg_temp.expect_error('SELECT public.djm_get_service_job(pg_temp.fixture_id(33),NULL,0,20)','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000003';
SELECT pg_temp.expect_error('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(130),''inspection'',NULL,NULL,NULL,NULL,''Temuan'')','42501');
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000001';
DO $$
DECLARE proposal uuid;
BEGIN
  proposal := (public.djm_save_service_job(pg_temp.fixture_id(33),pg_temp.fixture_id(131),'create',
    NULL,NULL,'Ganti shockbreaker belakang',NULL,NULL)->>'job_id')::uuid;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_save_service_job(pg_temp.fixture_id(33),pg_temp.fixture_id(132),''start'',%L,1,NULL,NULL,NULL)',
    proposal),'23514','job_approval_required');
  PERFORM pg_temp.expect_error('SELECT public.djm_save_service_job(pg_temp.fixture_id(33),pg_temp.fixture_id(133),''inspection'',NULL,NULL,NULL,NULL,''Temuan'')',
    '23514','pkb_inspection_state_invalid');
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT current_status FROM djm.service_orders WHERE id=pg_temp.fixture_id(33)) <> 'received'
    OR EXISTS (SELECT FROM djm.diagnoses WHERE service_order_id=pg_temp.fixture_id(33))
    OR NOT EXISTS (SELECT FROM djm.service_jobs WHERE service_order_id=pg_temp.fixture_id(33) AND status='planned') THEN
    RAISE EXCEPTION 'Direct proposal forced diagnosis or execution';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '02100000-0000-4000-a000-000000000002';
DO $$
DECLARE saved jsonb; found_row jsonb;
BEGIN
  PERFORM public.djm_transition_pkb_status(pg_temp.fixture_id(33),'received','diagnosing');
  FOR n IN 51..53 LOOP
    PERFORM pg_temp.expect_error(format('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(134),''inspection'',NULL,NULL,NULL,pg_temp.fixture_id(%s),''Temuan'')',
      n),'23514','job_mechanic_ineligible');
  END LOOP;
  saved := public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(134),'inspection',
    NULL,NULL,NULL,pg_temp.fixture_id(50),'Periksa dudukan suspensi');
  IF saved IS DISTINCT FROM public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(134),'inspection',
    NULL,NULL,NULL,pg_temp.fixture_id(50),'Periksa dudukan suspensi') THEN RAISE EXCEPTION 'Inspection replay differs'; END IF;
  PERFORM set_config('djm_test.inspection', saved->>'inspection_id', true);
  PERFORM pg_temp.expect_error('SELECT public.djm_save_service_job(pg_temp.fixture_id(30),pg_temp.fixture_id(134),''inspection'',NULL,NULL,NULL,NULL,''Berbeda'')',
    '22023','job_request_mismatch');

  found_row := public.djm_get_service_job(pg_temp.fixture_id(30),NULL,0,20)->'inspections'->0;
  IF found_row->>'id' IS DISTINCT FROM saved->>'inspection_id' OR found_row->>'actor_name' IS DISTINCT FROM 'Admin Uji'
    OR found_row->>'mechanic_name' IS DISTINCT FROM 'Mekanik A' OR found_row->>'findings' IS DISTINCT FROM 'Periksa dudukan suspensi'
    OR jsonb_array_length(public.djm_get_service_job(pg_temp.fixture_id(31),NULL,0,20)->'inspections') <> 0 THEN
    RAISE EXCEPTION 'Inspection record is missing or out of PKB scope';
  END IF;
  PERFORM public.djm_save_service_job(pg_temp.fixture_id(31),pg_temp.fixture_id(135),'inspection',
    NULL,NULL,NULL,NULL,'Bunyi ditemukan, penyebab belum pasti');
  IF jsonb_array_length(public.djm_list_service_jobs(pg_temp.fixture_id(31),0,20)->'items') <> 0 THEN
    RAISE EXCEPTION 'Inspection unexpectedly created a proposal';
  END IF;
END $$;
RESET ROLE;
DO $$
DECLARE saved_id uuid := current_setting('djm_test.inspection')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.diagnoses WHERE service_order_id=pg_temp.fixture_id(30)) <> 1
    OR NOT EXISTS (SELECT FROM djm.diagnoses WHERE id=saved_id AND recorded_by=pg_temp.fixture_id(2)
      AND mechanic_assignment_id=pg_temp.fixture_id(50))
    OR (SELECT count(*) FROM djm.audit_logs WHERE action='pkb_inspection_recorded' AND entity_id=saved_id
      AND actor_user_id=pg_temp.fixture_id(2) AND after_data->>'assignment_id'=pg_temp.fixture_id(50)::text) <> 1
    OR (SELECT count(*) FROM djm.service_status_events WHERE service_order_id=pg_temp.fixture_id(33)
      AND previous_status='received' AND next_status='diagnosing') <> 1 THEN
    RAISE EXCEPTION 'Inspection audit, replay, or PKB lifecycle mismatch';
  END IF;
  IF has_table_privilege('authenticated','djm.diagnoses','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('anon','public.djm_get_service_job(uuid,uuid,integer,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Inspection must use the existing staff RPC boundary';
  END IF;
END $$;
ROLLBACK;
SELECT 'PASS direct proposals, independent inspection, actor and mechanic audit, replay, and FR-04';
