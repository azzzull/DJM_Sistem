\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15s';
DO $$
DECLARE v_rpc regprocedure:='public.djm_complete_pkb_job(uuid,uuid,uuid,integer,uuid,text,jsonb)'::regprocedure;
        v_helper regprocedure:='djm.require_pkb_actual_before_complete()'::regprocedure;
BEGIN
  IF NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
    OR has_function_privilege('anon',v_rpc,'EXECUTE')
    OR has_function_privilege('service_role',v_rpc,'EXECUTE')
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) p(role_name)
      WHERE has_function_privilege(p.role_name,v_helper,'EXECUTE'))
    OR (SELECT count(*) FROM pg_proc p WHERE p.oid IN (v_rpc,v_helper) AND p.prosecdef
        AND 'search_path=""'=ANY(p.proconfig))<>2 THEN
    RAISE EXCEPTION 'Unexpected completion RPC permissions or function context';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid='djm.service_jobs'::regclass
    AND t.tgname='require_pkb_actual_before_complete' AND t.tgfoid=v_helper AND NOT t.tgisinternal AND t.tgenabled='O') THEN
    RAISE EXCEPTION 'Completion guard is missing or disabled';
  END IF;
END; $$;

SELECT user_id AS owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1 \gset
SELECT user_id AS admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1 \gset
SELECT coalesce((SELECT id::text FROM djm.service_orders ORDER BY created_at DESC,id LIMIT 1),'') AS sample_id \gset
SELECT set_config('djm_test.completion_pkb',:'sample_id',true) AS _ \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',:'owner_id',true) AS _ \gset
DO $$ BEGIN
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Owner role mismatch'; END IF;
END; $$;
SELECT set_config('request.jwt.claim.sub',:'admin_id',true) AS _ \gset
DO $$
DECLARE v_id uuid:=nullif(current_setting('djm_test.completion_pkb'),'')::uuid;
BEGIN
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Admin role mismatch'; END IF;
  IF v_id IS NOT NULL AND NOT public.djm_get_pkb_estimation(v_id) @> jsonb_build_object('pkb_id',v_id) THEN
    RAISE EXCEPTION 'Existing PKB estimation no longer reads under Admin context';
  END IF;
END; $$;
ROLLBACK;
SELECT 'PASS 043 RPC ACL, completion guard, staff context and existing PKB read';
