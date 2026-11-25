BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT set_config('djm_probe.owner',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),''),true) <> '' AS owner_exists,
  set_config('djm_probe.admin',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),''),true) <> '' AS admin_exists;

DO $$
DECLARE signature text; routine oid; relation oid;
BEGIN
  IF has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE') THEN
    RAISE EXCEPTION 'Unexpected access to schema djm';
  END IF;
  FOREACH signature IN ARRAY ARRAY['public.djm_list_service_jobs(uuid,integer,integer)',
    'public.djm_get_service_job(uuid,uuid,integer,integer)',
    'public.djm_save_service_job(uuid,uuid,text,uuid,integer,text,uuid,text)'] LOOP
    routine := to_regprocedure(signature);
    IF routine IS NULL OR has_function_privilege('anon',routine,'EXECUTE')
      OR NOT has_function_privilege('authenticated',routine,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=routine AND prosecdef AND 'search_path=""'=ANY(proconfig))
      OR EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid=routine AND a.grantee=0) THEN
      RAISE EXCEPTION 'Unexpected service job function ACL or configuration for %',signature;
    END IF;
  END LOOP;
  FOREACH relation IN ARRAY ARRAY['djm.service_jobs'::regclass::oid,'djm.service_job_events'::regclass::oid] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=relation AND relrowsecurity)
      OR EXISTS (SELECT FROM pg_policy WHERE polrelid=relation)
      OR has_table_privilege('anon',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_table_privilege('authenticated',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'Unexpected service job table access';
    END IF;
  END LOOP;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE role_name text; order_row jsonb; job_row jsonb; listing jsonb; history jsonb; samples integer := 0;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN
    PERFORM public.djm_list_service_jobs(NULL,0,20);
    RAISE EXCEPTION 'Nonstaff accessed service jobs';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_get_service_job(NULL,NULL,0,20);
    RAISE EXCEPTION 'Nonstaff accessed the job history';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_save_service_job(NULL,NULL,'create',NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff accessed service job writes';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.' || role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Missing staff role context'; END IF;
    FOR order_row IN SELECT value FROM jsonb_array_elements(public.djm_list_recent_pkb()) LOOP
      samples := samples + 1;
      listing := public.djm_list_service_jobs((order_row->>'id')::uuid,0,20);
      IF listing->>'pkb_id' IS DISTINCT FROM order_row->>'id' OR jsonb_typeof(listing->'items') IS DISTINCT FROM 'array'
        OR jsonb_typeof(listing->'eligible_mechanics') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Service jobs list contract mismatch';
      END IF;
      FOR job_row IN SELECT value FROM jsonb_array_elements(listing->'items') LOOP
        history := public.djm_get_service_job((order_row->>'id')::uuid,(job_row->>'id')::uuid,0,20);
        IF history->>'job_id' IS DISTINCT FROM job_row->>'id' OR history->'version' IS DISTINCT FROM job_row->'version' THEN
          RAISE EXCEPTION 'Service job history contract mismatch';
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  IF samples = 0 THEN RAISE EXCEPTION 'No existing PKB sample for the read-only probe'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS service jobs production ACL, staff list, scoped history, and nonstaff guards';
