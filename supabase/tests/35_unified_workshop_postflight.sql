-- Probe baca-saja untuk restore 026 + 027 dan produksi 027. Tidak menampilkan identitas atau data PKB.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$
DECLARE relation regclass; signature regprocedure; client text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['djm.workshop_records'::regclass,'djm.workshop_record_items'::regclass,
      'djm.workshop_record_photos'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=relation)
      OR EXISTS(SELECT FROM pg_policy WHERE polrelid=relation)
      OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=relation AND tgenabled='O'
        AND tgfoid='djm.protect_service_job_events()'::regprocedure) THEN
      RAISE EXCEPTION 'Workshop RLS or append-only boundary mismatch';
    END IF;
    FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_schema_privilege(client,'djm','USAGE')
        OR has_any_column_privilege(client,relation,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(client,relation,'DELETE,TRUNCATE,TRIGGER') THEN
        RAISE EXCEPTION 'Direct client table privilege';
      END IF;
    END LOOP;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
      'public.djm_save_workshop_record(uuid,uuid,text,uuid,integer,text,text,uuid[],text[],text[])'::regprocedure,
      'public.djm_list_workshop_records(uuid,integer,integer)'::regprocedure,'public.djm_get_workshop_photo(uuid,uuid)'::regprocedure] LOOP
    IF NOT has_function_privilege('authenticated',signature,'EXECUTE') OR has_function_privilege('anon',signature,'EXECUTE')
      OR NOT (SELECT prosecdef AND 'search_path=""'=ANY(proconfig) FROM pg_proc WHERE oid=signature) THEN
      RAISE EXCEPTION 'Workshop RPC privilege mismatch';
    END IF;
  END LOOP;
END $$;
SELECT set_config('djm_probe.owner',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),true) IS NOT NULL,
  set_config('djm_probe.admin',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),true) IS NOT NULL,
  set_config('djm_probe.pkb',(SELECT id::text FROM djm.service_orders ORDER BY id LIMIT 1),true) IS NOT NULL;
SET LOCAL ROLE authenticated;
DO $$
DECLARE role_name text; pkb uuid := current_setting('djm_probe.pkb')::uuid; payload jsonb; prior jsonb;
  missing_photo constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  PERFORM set_config('request.jwt.claim.sub',missing_photo::text,true);
  BEGIN
    PERFORM public.djm_list_workshop_records(pkb,0,0);
    RAISE EXCEPTION 'Nonstaff record read accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_get_workshop_photo(pkb,missing_photo);
    RAISE EXCEPTION 'Nonstaff photo read accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_save_workshop_record(pkb,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Staff sample unavailable'; END IF;
    payload := public.djm_list_workshop_records(pkb,0,0);
    prior := public.djm_list_service_jobs(pkb,0,20);
    IF payload->>'pkb_id' IS DISTINCT FROM pkb::text OR NOT payload @> prior
      OR jsonb_typeof(payload->'records') IS DISTINCT FROM 'array' OR jsonb_typeof(payload->'linked_job_ids') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Historical job or record projection mismatch';
    END IF;
    BEGIN
      PERFORM public.djm_get_workshop_photo(pkb,missing_photo);
      RAISE EXCEPTION 'Missing photo returned by RPC';
    EXCEPTION WHEN no_data_found THEN NULL; END;
  END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS ACL, Owner/Admin, nonstaff, historical read and scoped photo RPC 027';
