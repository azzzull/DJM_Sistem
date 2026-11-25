BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='djm.diagnoses'::regclass)
    OR has_table_privilege('authenticated','djm.diagnoses','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon','djm.diagnoses','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Unexpected inspection table access';
  END IF;
END $$;
SELECT set_config('djm_probe.owner',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),''),true) <> '' AS owner_exists,
  set_config('djm_probe.admin',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),''),true) <> '' AS admin_exists;

SET LOCAL ROLE authenticated;
DO $$
DECLARE role_name text; order_row jsonb; report jsonb; samples integer := 0;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN
    PERFORM public.djm_get_service_job(NULL,NULL,0,20);
    RAISE EXCEPTION 'Nonstaff accessed PKB inspection history';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_save_service_job(NULL,NULL,'inspection',NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff accessed inspection writes';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.' || role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Missing staff context'; END IF;
    FOR order_row IN SELECT value FROM jsonb_array_elements(public.djm_list_recent_pkb()) LOOP
      samples := samples + 1;
      report := public.djm_get_service_job((order_row->>'id')::uuid,NULL,0,20);
      IF report->>'pkb_id' IS DISTINCT FROM order_row->>'id'
        OR jsonb_typeof(report->'inspections') IS DISTINCT FROM 'array'
        OR jsonb_typeof(report->'has_more') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Unexpected PKB inspection response';
      END IF;
    END LOOP;
  END LOOP;
  IF samples = 0 THEN RAISE EXCEPTION 'No PKB available for the read-only probe'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS inspection history and existing staff boundary';
