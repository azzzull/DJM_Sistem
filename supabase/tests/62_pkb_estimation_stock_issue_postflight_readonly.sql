\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='20s';

DO $$
DECLARE
  v_rpc text;
  v_table text;
  v_role text;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY[
    'djm_get_pkb_estimation(uuid)',
    'djm_issue_pkb_estimate(uuid,uuid,integer,uuid,uuid,text,uuid,jsonb)',
    'djm_record_pkb_estimate_decision(uuid,uuid,uuid,text,text,timestamptz,text)',
    'djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text)'
  ] LOOP
    IF NOT has_function_privilege('authenticated','public.'||v_rpc,'EXECUTE')
      OR has_function_privilege('anon','public.'||v_rpc,'EXECUTE')
      OR has_function_privilege('service_role','public.'||v_rpc,'EXECUTE')
      OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=('public.'||v_rpc)::regprocedure)
    THEN RAISE EXCEPTION 'Unexpected RPC permissions on %',v_rpc; END IF;
  END LOOP;

  FOREACH v_table IN ARRAY ARRAY['pkb_estimate_decisions','pkb_stock_events'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('djm.'||v_table)::regclass)
      OR has_table_privilege('authenticated','djm.'||v_table,'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('anon','djm.'||v_table,'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('service_role','djm.'||v_table,'SELECT, INSERT, UPDATE, DELETE')
    THEN RAISE EXCEPTION 'Unexpected RLS or direct grants on %',v_table; END IF;
  END LOOP;

  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(v_role,'public.djm_submit_invoice(uuid)','EXECUTE')
      OR has_function_privilege(v_role,'public.djm_post_purchase(uuid)','EXECUTE')
    THEN RAISE EXCEPTION 'Legacy inventory mutation remains callable by %',v_role; END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions)
    OR EXISTS (SELECT 1 FROM djm.pkb_stock_events)
    OR EXISTS (SELECT 1 FROM djm.estimate_versions WHERE workshop_job_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.estimate_lines WHERE quoted_reference IS NOT NULL OR quoted_unit IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.stock_movements WHERE source_table='pkb_stock_events')
  THEN RAISE EXCEPTION 'Unexpected production seed or historical rewrite during cutover'; END IF;

  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O' AND (tgrelid,tgname) IN (
      ('djm.estimate_lines'::regclass,'pkb_issued_estimate_lines_immutable'),
      ('djm.pkb_estimate_decisions'::regclass,'pkb_estimate_decisions_immutable'),
      ('djm.pkb_stock_events'::regclass,'pkb_stock_events_immutable'),
      ('djm.stock_movements'::regclass,'pkb_invoice_stock_guard')
    ))<>4 OR NOT EXISTS (SELECT 1 FROM pg_index
      WHERE indexrelid='djm.estimate_workshop_job_current'::regclass AND indisunique AND indisvalid)
  THEN RAISE EXCEPTION 'Expected audit guard, invoice protection or quote uniqueness is missing'; END IF;
END;
$$;

SELECT user_id AS owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1 \gset
SELECT user_id AS admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1 \gset
SELECT coalesce((SELECT id FROM djm.service_orders ORDER BY created_at DESC,id LIMIT 1),
  '00000000-0000-0000-0000-000000000000'::uuid) AS target_pkb \gset
SELECT set_config('djm_test.cutover_pkb',:'target_pkb',true) AS _ \gset

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',:'owner_id',true) AS _ \gset
DO $$
DECLARE v_pkb uuid:=current_setting('djm_test.cutover_pkb')::uuid; v_response jsonb;
BEGIN
  BEGIN
    v_response:=public.djm_get_pkb_estimation(v_pkb);
    IF v_response->>'pkb_id' IS DISTINCT FROM v_pkb::text OR jsonb_typeof(v_response->'jobs')<>'array' THEN
      RAISE EXCEPTION 'Owner read returned an invalid context';
    END IF;
  EXCEPTION WHEN no_data_found THEN
    IF v_pkb<>'00000000-0000-0000-0000-000000000000'::uuid THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.djm_post_pkb_stock(v_pkb,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Owner request without idempotency key unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub',:'admin_id',true) AS _ \gset
DO $$
DECLARE v_pkb uuid:=current_setting('djm_test.cutover_pkb')::uuid; v_response jsonb;
BEGIN
  BEGIN
    v_response:=public.djm_get_pkb_estimation(v_pkb);
    IF v_response->>'pkb_id' IS DISTINCT FROM v_pkb::text OR jsonb_typeof(v_response->'jobs')<>'array'
      OR jsonb_path_exists(v_response,'$.**.unit_cost') OR jsonb_path_exists(v_response,'$.**.margin_amount')
    THEN RAISE EXCEPTION 'Admin read returned invalid context, cost or margin'; END IF;
  EXCEPTION WHEN no_data_found THEN
    IF v_pkb<>'00000000-0000-0000-0000-000000000000'::uuid THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.djm_issue_pkb_estimate(v_pkb,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Admin request without idempotency key unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_record_pkb_estimate_decision(v_pkb,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Decision without idempotency key unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true) AS _ \gset
DO $$
BEGIN
  BEGIN
    PERFORM public.djm_post_pkb_stock(NULL,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Unregistered principal reached stock operation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
ROLLBACK;
SELECT 'PASS 040 cutover and history guards, legacy revocation, RLS, RPC grants and Owner/Admin probes';
