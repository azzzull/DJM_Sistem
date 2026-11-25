BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$
DECLARE signature regprocedure; rel regclass;
BEGIN
  IF has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE') THEN
    RAISE EXCEPTION 'Unexpected internal schema access';
  END IF;
  FOREACH rel IN ARRAY ARRAY['djm.service_inspections'::regclass,'djm.workshop_mechanic_links'::regclass,'djm.vehicle_custody_events'::regclass] LOOP
    IF NOT EXISTS(SELECT FROM pg_class WHERE oid=rel AND relrowsecurity) OR EXISTS(SELECT FROM pg_policy WHERE polrelid=rel)
      OR has_table_privilege('anon',rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_table_privilege('authenticated',rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'Unexpected workshop table access';
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_get_workshop_context(uuid,integer)'::regprocedure,
    'public.djm_save_workshop_task(uuid,uuid,text,uuid,integer,uuid[],text)'::regprocedure,
    'public.djm_record_vehicle_custody(uuid,uuid,integer,text,timestamptz,text,timestamptz)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig))
      OR EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid=signature AND a.grantee=0) THEN
      RAISE EXCEPTION 'Unexpected workshop RPC boundary';
    END IF;
  END LOOP;
END $$;
SELECT set_config('djm_probe.owner',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),''),true) <> '' AS owner_exists,
  set_config('djm_probe.admin',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),''),true) <> '' AS admin_exists;
SET LOCAL ROLE authenticated;
DO $$
DECLARE role_name text; order_row jsonb; report jsonb; samples integer := 0; detail text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN
    PERFORM public.djm_get_workshop_context(NULL,0);
    RAISE EXCEPTION 'Nonstaff accessed workshop context';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_save_workshop_task(NULL,NULL,'begin_inspection',NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff accessed a task mutation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_record_vehicle_custody(NULL,NULL,0,'left',NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff accessed custody mutation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.' || role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Missing staff context'; END IF;
    BEGIN
      PERFORM public.djm_set_pkb_mechanics(NULL,NULL,NULL);
      RAISE EXCEPTION 'Retired PKB team mutation returned success';
    EXCEPTION WHEN invalid_parameter_value THEN
      GET STACKED DIAGNOSTICS detail=PG_EXCEPTION_DETAIL;
      IF detail IS DISTINCT FROM 'pkb_team_retired' THEN RAISE; END IF;
    END;
    FOR order_row IN SELECT value FROM jsonb_array_elements(public.djm_list_recent_pkb()) LOOP
      samples := samples + 1;
      report := public.djm_get_workshop_context((order_row->>'id')::uuid,0);
      IF report->>'pkb_id' IS DISTINCT FROM order_row->>'id' OR jsonb_typeof(report->'mechanics') IS DISTINCT FROM 'array'
        OR jsonb_typeof(report->'custody_history') IS DISTINCT FROM 'array' OR NOT (report ? 'custody')
        OR jsonb_array_length(report->'mechanics')<>(SELECT count(DISTINCT m->>'id') FROM jsonb_array_elements(report->'mechanics') m)
        THEN RAISE EXCEPTION 'Unexpected workshop context contract'; END IF;
    END LOOP;
  END LOOP;
  IF samples=0 THEN RAISE EXCEPTION 'No PKB available for read-only probe'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS workshop staff context, deduplicated mechanics, custody boundary, and retired team write';
