-- Fixture loopback yang sama dengan 29 dan 31. Semua data uji di-rollback.
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),false) THEN
    RAISE EXCEPTION 'Overnight custody tests require a dedicated loopback fixture';
  END IF;
END $$;
\ir ../migrations/20261125002600_026_vehicle_custody_checklist.sql
BEGIN;
UPDATE djm.vehicles SET chassis_number='VINFIXTURE026',current_engine_number='ENGINE026' WHERE id=pg_temp.inv_id(11);
CREATE FUNCTION pg_temp.fail_custody_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('djm_test.fail_custody_plan',true)='on' THEN
    RAISE EXCEPTION 'Test failure after event and checklist' USING ERRCODE='P9999';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER test_atomic_026 BEFORE INSERT ON djm.vehicle_overnight_events
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_custody_plan();
DO $$
DECLARE rel regclass := 'djm.vehicle_overnight_custody_details'::regclass;
BEGIN
  IF has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_any_column_privilege('authenticated',rel,'SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('anon',rel,'SELECT,INSERT,UPDATE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid=rel)
    OR EXISTS(SELECT FROM pg_policy WHERE polrelid=rel) THEN
    RAISE EXCEPTION 'Checklist boundary mismatch';
  END IF;
END $$;
SET LOCAL ROLE anon;
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_vehicle_overnight_custody(pg_temp.inv_id(12))','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_vehicle_overnight_custody(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000004';
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_vehicle_overnight_custody(pg_temp.inv_id(12))','42501');
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000002';
DO $$
DECLARE pkb uuid := pg_temp.inv_id(12); result jsonb; saved jsonb;
  at_time timestamptz := '2026-11-23T03:45:00Z';
BEGIN
  PERFORM public.djm_record_vehicle_custody(pkb,pg_temp.inv_id(70),0,'left',NULL,'Catatan lama',NULL);
  result := public.djm_get_vehicle_overnight_custody(pkb);
  IF result->>'status' IS DISTINCT FROM 'undecided' OR result->'details' IS DISTINCT FROM 'null'::jsonb
    OR result->'letter' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Legacy data was reclassified'; END IF;
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_vehicle_overnight_custody(pg_temp.inv_id(12),pg_temp.inv_id(71),0,1,''overnight'',NULL,NULL,NULL,NULL,ARRAY[]::text[],NULL)','22023');
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_vehicle_overnight_custody(pg_temp.inv_id(12),pg_temp.inv_id(71),0,1,''overnight'',''2026-11-23T03:45:00Z'',NULL,NULL,NULL,ARRAY[''invalid''],NULL)','22023');
  PERFORM set_config('djm_test.fail_custody_plan','on',true);
  BEGIN
    PERFORM public.djm_save_vehicle_overnight_custody(pkb,pg_temp.inv_id(71),0,1,'overnight',at_time,NULL,
      'Catatan baru','Goresan pintu',ARRAY['stnk','dashcam'],'Jas hujan');
    RAISE EXCEPTION 'Synthetic failure was bypassed';
  EXCEPTION WHEN SQLSTATE 'P9999' THEN NULL; END;
  result := public.djm_get_vehicle_overnight_custody(pkb);
  IF result->>'custody_version' IS DISTINCT FROM '1' OR result->'details' IS DISTINCT FROM 'null'::jsonb
    OR result->>'version' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Partial custody save survived rollback'; END IF;
  PERFORM set_config('djm_test.fail_custody_plan','off',true);
  saved := public.djm_save_vehicle_overnight_custody(pkb,pg_temp.inv_id(71),0,1,'overnight',at_time,NULL,
    'Catatan baru','Goresan pintu',ARRAY['stnk','dashcam'],'Jas hujan');
  IF saved IS DISTINCT FROM public.djm_save_vehicle_overnight_custody(pkb,pg_temp.inv_id(71),0,1,'overnight',at_time,NULL,
      'Catatan baru','Goresan pintu',ARRAY['dashcam','stnk'],'Jas hujan') THEN RAISE EXCEPTION 'Retry differs'; END IF;
  result := public.djm_get_vehicle_overnight_custody(pkb);
  IF result->>'custody_version' IS DISTINCT FROM '2'
    OR result->'letter'->'items' IS DISTINCT FROM '["dashcam","stnk"]'::jsonb
    OR result->'details'->>'other_items' IS DISTINCT FROM 'Jas hujan'
    OR result->'letter'->>'condition_note' IS DISTINCT FROM 'Goresan pintu'
    OR result->'letter'->>'vin' IS DISTINCT FROM 'VINFIXTURE026'
    OR result->'letter'->>'engine_number' IS DISTINCT FROM 'ENGINE026'
    OR result->'letter'->>'staff' IS DISTINCT FROM 'Admin fixture'
    OR (result->'letter'->>'actual_at')::timestamptz IS DISTINCT FROM at_time THEN
    RAISE EXCEPTION 'Checklist, letter, actor or timestamp mismatch';
  END IF;
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_vehicle_overnight_custody(pg_temp.inv_id(12),pg_temp.inv_id(72),0,1,''take_home'',''2026-11-23T08:00:00Z'',NULL,NULL,NULL,ARRAY[]::text[],NULL)','40001');
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_vehicle_overnight_custody(pg_temp.inv_id(12),pg_temp.inv_id(72),1,2,''take_home'',NULL,NULL,NULL,NULL,ARRAY[]::text[],NULL)','22023');
END $$;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000001';
DO $$
DECLARE pkb uuid := pg_temp.inv_id(12); result jsonb; history jsonb;
BEGIN
  PERFORM public.djm_save_vehicle_overnight_custody(pkb,pg_temp.inv_id(72),1,2,'take_home',
    '2026-11-23T08:00:00Z',NULL,NULL,NULL,ARRAY[]::text[],NULL);
  result := public.djm_get_vehicle_overnight_custody(pkb);
  history := public.djm_get_workshop_context(pkb)->'custody_history';
  IF result->'letter' IS DISTINCT FROM 'null'::jsonb OR result->>'status' IS DISTINCT FROM 'take_home'
    OR jsonb_array_length(history)<>3 OR history->2->>'reason' IS DISTINCT FROM 'Catatan lama'
    OR history->0->>'status' IS DISTINCT FROM 'picked_up'
    OR public.djm_get_service_order(pkb)->>'status' IS DISTINCT FROM 'received' THEN
    RAISE EXCEPTION 'Pickup did not preserve history or hide letter';
  END IF;
  PERFORM public.djm_save_vehicle_overnight_custody(pkb,pg_temp.inv_id(73),2,3,'undecided',NULL,NULL,NULL,NULL,ARRAY[]::text[],NULL);
  IF public.djm_get_vehicle_overnight_custody(pkb)->>'custody_version' IS DISTINCT FROM '3' THEN
    RAISE EXCEPTION 'Neutral plan changed actual state';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.expect_inv_error('UPDATE djm.vehicle_overnight_custody_details SET other_items=NULL','55000');
ROLLBACK;
SELECT 'PASS simpan atomik titip/pengambilan, checklist, izin dan histori 026';
