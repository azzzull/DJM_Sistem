-- Probe baca-saja setelah 026, tanpa keluaran data pribadi.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$
DECLARE rel constant regclass := 'djm.vehicle_overnight_custody_details'::regclass;
  client text; signature regprocedure;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=rel)
    OR EXISTS(SELECT FROM pg_policy WHERE polrelid=rel)
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=rel AND tgname='vehicle_overnight_custody_details_immutable' AND tgenabled='O') THEN
    RAISE EXCEPTION 'Checklist RLS or history boundary mismatch';
  END IF;
  FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(client,'djm','USAGE') OR has_any_column_privilege(client,rel,'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_table_privilege(client,rel,'DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'Direct client access'; END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_get_vehicle_overnight_custody(uuid)'::regprocedure,
    'public.djm_save_vehicle_overnight_custody(uuid,uuid,integer,integer,text,timestamptz,timestamptz,text,text,text[],text)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'RPC boundary mismatch';
    END IF;
  END LOOP;
END $$;
SELECT set_config('djm_probe.owner',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),true) IS NOT NULL,
  set_config('djm_probe.admin',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),true) IS NOT NULL,
  set_config('djm_probe.pkb',(SELECT id::text FROM djm.service_orders ORDER BY id LIMIT 1),true) IS NOT NULL;
SET LOCAL ROLE authenticated;
DO $$
DECLARE role_name text; pkb uuid := current_setting('djm_probe.pkb')::uuid; plan jsonb; prior jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
  BEGIN
    PERFORM public.djm_get_vehicle_overnight_custody(pkb);
    RAISE EXCEPTION 'Nonstaff read accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_save_vehicle_overnight_custody(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Staff sample unavailable'; END IF;
    plan := public.djm_get_vehicle_overnight_custody(pkb);
    prior := public.djm_get_vehicle_overnight(pkb);
    IF NOT (plan ?& ARRAY['custody','details','letter']) OR plan->>'pkb_id' IS DISTINCT FROM pkb::text
      OR plan->'status' IS DISTINCT FROM prior->'status' OR plan->'custody_version' IS DISTINCT FROM prior->'custody_version'
      OR (plan->'letter'='null'::jsonb) IS DISTINCT FROM (prior->'letter'='null'::jsonb) THEN RAISE EXCEPTION 'Read contract mismatch'; END IF;
  END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS ACL, staf aktif dan kompatibilitas baca 026';
