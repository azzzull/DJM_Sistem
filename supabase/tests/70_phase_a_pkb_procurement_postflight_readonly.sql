\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='20s';

DO $$
DECLARE
  v_rpc regprocedure:='public.djm_save_pkb_non_stock(uuid,uuid,uuid,integer,uuid,text,jsonb)'::regprocedure;
  v_role text;
BEGIN
  IF NOT has_function_privilege('authenticated',v_rpc,'EXECUTE') OR NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig)
  ) THEN RAISE EXCEPTION 'Unexpected Phase A RPC security context'; END IF;

  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF (v_role<>'authenticated' AND has_function_privilege(v_role,v_rpc,'EXECUTE'))
      OR has_table_privilege(v_role,'djm.pkb_non_stock_items','select,insert,update,delete')
      OR has_table_privilege(v_role,'djm.pkb_non_stock_invoice_ready','select')
      OR has_function_privilege(v_role,'djm.check_pkb_part_compatibility(uuid,djm.vehicles)','EXECUTE') THEN
      RAISE EXCEPTION 'Phase A granted unintended access to %',v_role;
    END IF;
  END LOOP;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='djm.pkb_non_stock_items'::regclass)
    OR (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND NOT tgisinternal AND (tgrelid,tgname) IN (
      ('djm.pkb_stock_events'::regclass,'pkb_stock_requires_compatibility'),
      ('djm.pkb_estimate_decisions'::regclass,'pkb_decisions_require_fitment'),
      ('djm.service_jobs'::regclass,'pkb_non_stock_before_complete')
    ))<>3 THEN RAISE EXCEPTION 'Missing Phase A enforcement'; END IF;

  IF EXISTS (SELECT 1 FROM djm.stock_balances b FULL JOIN (
    SELECT sparepart_id,sum(qty_delta) AS qty FROM djm.stock_movements GROUP BY sparepart_id
  ) m USING (sparepart_id) WHERE coalesce(b.on_hand,0) IS DISTINCT FROM coalesce(m.qty,0)) THEN
    RAISE EXCEPTION 'Stock balances differ from the ledger';
  END IF;
END;
$$;

SELECT user_id AS owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1 \gset
SELECT user_id AS admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1 \gset
SELECT coalesce((SELECT id::text FROM djm.service_orders ORDER BY created_at DESC,id LIMIT 1),'') AS sample_id \gset
SELECT set_config('djm_test.phase_a_pkb',:'sample_id',true) AS _ \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',:'owner_id',true) AS _ \gset
DO $$ BEGIN
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Owner role mismatch'; END IF;
END; $$;
SELECT set_config('request.jwt.claim.sub',:'admin_id',true) AS _ \gset
DO $$
DECLARE v_id uuid:=nullif(current_setting('djm_test.phase_a_pkb'),'')::uuid;
BEGIN
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Admin role mismatch'; END IF;
  BEGIN
    PERFORM public.djm_save_pkb_non_stock(NULL,NULL,NULL,NULL,NULL,'authorize','{}');
    RAISE EXCEPTION 'Admin was not denied non-stock authorization';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF v_id IS NOT NULL AND NOT public.djm_get_pkb_estimation(v_id) @> jsonb_build_object('pkb_id',v_id) THEN
    RAISE EXCEPTION 'Existing PKB estimation is not readable';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 044 SQL RPC ACL, staff contexts, approval boundary, fitment guards, PKB reads, and stock integrity';
