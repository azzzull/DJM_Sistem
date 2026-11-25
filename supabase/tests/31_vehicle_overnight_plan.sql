-- Fixture loopback yang sama dengan 29, setelah 024.
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),false) THEN
    RAISE EXCEPTION 'Overnight tests require a dedicated loopback fixture';
  END IF;
END $$;
\ir ../migrations/20261124002500_025_vehicle_overnight_plan.sql

BEGIN;
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,handover_requested)
VALUES(pg_temp.inv_id(16),'PKB-XTRA',pg_temp.inv_id(10),pg_temp.inv_id(11),true);
INSERT INTO djm.vehicle_handovers(service_order_id,received_at,condition_notes)
VALUES(pg_temp.inv_id(12),'2026-11-23T02:00:00Z','Goresan pintu kiri'),
  (pg_temp.inv_id(16),'2026-11-23T02:00:00Z','Titip lama, belum ada keputusan inap');
DO $$
BEGIN
  IF has_schema_privilege('authenticated','djm','USAGE')
    OR has_any_column_privilege('authenticated','djm.vehicle_overnight_events','SELECT,INSERT,UPDATE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='djm.vehicle_overnight_events'::regclass)
    OR has_function_privilege('anon','public.djm_save_vehicle_overnight(uuid,uuid,integer,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Overnight boundary mismatch';
  END IF;
END $$;
SET LOCAL ROLE anon;
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_vehicle_overnight(pg_temp.inv_id(12))','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000004';
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_vehicle_overnight(pg_temp.inv_id(12))','42501');
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000002';
DO $$
DECLARE pkb uuid := pg_temp.inv_id(12); result jsonb; saved jsonb;
BEGIN
  result := public.djm_get_vehicle_overnight(pg_temp.inv_id(16));
  IF result->>'status' IS DISTINCT FROM 'undecided' OR result->'letter' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Legacy request was treated as consent';
  END IF;
  saved := public.djm_save_vehicle_overnight(pkb,pg_temp.inv_id(60),0,0,'overnight');
  IF saved IS DISTINCT FROM public.djm_save_vehicle_overnight(pkb,pg_temp.inv_id(60),0,0,'overnight')
    OR public.djm_get_vehicle_overnight(pkb)->'letter' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Replay differs or plan altered actual custody';
  END IF;
  PERFORM public.djm_record_vehicle_custody(pkb,pg_temp.inv_id(61),0,'left',NULL,NULL,NULL);
  IF public.djm_get_vehicle_overnight(pkb)->'letter' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Unknown actual date generated a letter';
  END IF;
  PERFORM public.djm_record_vehicle_custody(pkb,pg_temp.inv_id(62),1,'left','2026-11-23T02:00:00Z',NULL,NULL);
  result := public.djm_get_vehicle_overnight(pkb);
  IF (result->'letter'->>'actual_at')::timestamptz IS DISTINCT FROM '2026-11-23T02:00:00Z'::timestamptz
    OR result->'letter'->>'staff' IS DISTINCT FROM 'Admin fixture'
    OR result->'letter'->>'condition_note' IS DISTINCT FROM 'Goresan pintu kiri' THEN
    RAISE EXCEPTION 'Letter must use recorded actual time, staff and intake data';
  END IF;
  PERFORM public.djm_record_vehicle_custody(pkb,pg_temp.inv_id(63),2,'picked_up','2026-11-23T08:00:00Z',NULL,NULL);
  PERFORM public.djm_record_vehicle_custody(pkb,pg_temp.inv_id(64),3,'left','2026-11-24T02:00:00Z',NULL,NULL);
  result := public.djm_get_vehicle_overnight(pkb);
  IF result->'letter' IS DISTINCT FROM 'null'::jsonb OR result->>'reconfirm' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Pickup did not invalidate the previous confirmation';
  END IF;
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_vehicle_overnight(pg_temp.inv_id(12),pg_temp.inv_id(65),1,3,''overnight'')','40001');
  PERFORM public.djm_save_vehicle_overnight(pkb,pg_temp.inv_id(65),1,4,'overnight');
  IF public.djm_get_vehicle_overnight(pkb)->'letter' IS NOT DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'New confirmation did not enable a letter';
  END IF;
  PERFORM public.djm_save_vehicle_overnight(pkb,pg_temp.inv_id(66),2,4,'take_home');
  IF public.djm_get_vehicle_overnight(pkb)->'letter' IS DISTINCT FROM 'null'::jsonb
    OR jsonb_array_length(public.djm_get_workshop_context(pkb)->'custody_history')<>4
    OR public.djm_get_service_order(pkb)->>'status' IS DISTINCT FROM 'received' THEN
    RAISE EXCEPTION 'Plan mutated PKB or historic events';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.expect_inv_error('UPDATE djm.vehicle_overnight_events SET status=''undecided''','55000');
ROLLBACK;
SELECT 'PASS rencana menginap, surat bersyarat, histori titip, role dan retry';
