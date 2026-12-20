\set ON_ERROR_STOP on
\set QUIET on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '20s';

DO $$
DECLARE
  v_signature text;
  v_role text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.djm_register_vehicle_checked(uuid,uuid,uuid,uuid,text,text,text,integer,text,boolean,uuid)',
    'public.djm_update_vehicle_details(uuid,integer,uuid,uuid,integer,text,uuid)',
    'public.djm_save_service_catalog(uuid,uuid,integer,text,text,text,boolean,numeric,boolean,jsonb,jsonb)',
    'public.djm_resolve_service_tariff(uuid,uuid,uuid)',
    'public.djm_get_vehicle_detail(uuid)',
    'public.djm_list_customer_vehicles(uuid)',
    'public.djm_get_pkb_estimation(uuid)',
    'public.djm_issue_pkb_estimate(uuid,uuid,integer,uuid,uuid,text,uuid,jsonb)'
  ] LOOP
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_signature::regprocedure)
      OR NOT has_function_privilege('authenticated', v_signature, 'EXECUTE')
      OR has_function_privilege('anon', v_signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected 041 RPC permissions on %', v_signature;
    END IF;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(v_role, 'djm.service_configuration_tariffs', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      OR has_function_privilege(v_role, 'djm.registered_vehicle_configuration(uuid)', 'EXECUTE')
      OR has_function_privilege(v_role, 'public.djm_submit_invoice(uuid)', 'EXECUTE')
      OR has_function_privilege(v_role, 'public.djm_post_purchase(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected internal or legacy privileges for %', v_role;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='djm.service_configuration_tariffs'::regclass)
    OR has_schema_privilege('authenticated', 'djm', 'USAGE')
    OR (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O' AND (tgrelid,tgname) IN (
      ('djm.vehicles'::regclass,'vehicles_validate_configuration'),
      ('djm.vehicle_configurations'::regclass,'vehicle_configurations_preserve_registered_identity'),
      ('djm.estimate_lines'::regclass,'pkb_issued_estimate_lines_immutable'),
      ('djm.pkb_estimate_decisions'::regclass,'pkb_estimate_decisions_immutable'),
      ('djm.pkb_stock_events'::regclass,'pkb_stock_events_immutable'),
      ('djm.stock_movements'::regclass,'pkb_invoice_stock_guard')
    )) <> 6 THEN
    RAISE EXCEPTION 'A protected table or 040/041 trigger is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.vehicles WHERE vehicle_configuration_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.service_configuration_tariffs) THEN
    RAISE EXCEPTION 'Unexpected configuration assignment or tariff seed after 041';
  END IF;
END;
$$;

SELECT user_id AS owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1 \gset
SELECT user_id AS admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1 \gset
SELECT set_config('djm_test.postflight_rate', coalesce((SELECT jsonb_build_object(
    'service',s.id, 'model',m.model_id, 'tariff',m.tariff::text)::text
  FROM djm.service_catalog s JOIN djm.service_model_tariffs m ON s.id=m.service_id
  WHERE s.is_active ORDER BY s.id,m.model_id LIMIT 1), 'null'), true) AS _ \gset
SELECT set_config('djm_test.postflight_vehicle', coalesce((SELECT id::text FROM djm.vehicles ORDER BY id LIMIT 1),''), true) AS _ \gset
SELECT set_config('djm_test.postflight_pkb', coalesce((SELECT id::text FROM djm.service_orders ORDER BY id LIMIT 1),''), true) AS _ \gset
SELECT set_config('djm_test.postflight_customer', coalesce((SELECT customer_id::text FROM djm.vehicle_ownership_history
  WHERE valid_to IS NULL ORDER BY customer_id LIMIT 1),''), true) AS _ \gset

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'owner_id', true) AS _ \gset
DO $$
BEGIN
  IF (public.djm_my_profile()->>'role') IS DISTINCT FROM 'owner'
    OR jsonb_typeof(public.djm_list_vehicle_configurations(NULL)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Owner profile or configuration catalog is unavailable';
  END IF;
  BEGIN
    PERFORM public.djm_save_service_catalog(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Invalid Owner request unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;

SELECT set_config('request.jwt.claim.sub', :'admin_id', true) AS _ \gset
DO $$
DECLARE
  v_rate jsonb := current_setting('djm_test.postflight_rate')::jsonb;
  v_vehicle uuid := nullif(current_setting('djm_test.postflight_vehicle'),'')::uuid;
  v_pkb uuid := nullif(current_setting('djm_test.postflight_pkb'),'')::uuid;
  v_customer uuid := nullif(current_setting('djm_test.postflight_customer'),'')::uuid;
  v_result jsonb;
BEGIN
  IF (public.djm_my_profile()->>'role') IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Admin profile failed'; END IF;
  BEGIN
    PERFORM public.djm_save_service_catalog(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Admin reached official price mutation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT public.djm_resolve_service_tariff(NULL,NULL,NULL) @> '{"source":"UNAVAILABLE","tariff":null}'::jsonb THEN
    RAISE EXCEPTION 'Absent tariff did not require Owner pricing';
  END IF;
  IF v_rate <> 'null'::jsonb THEN
    v_result := public.djm_resolve_service_tariff((v_rate->>'service')::uuid,(v_rate->>'model')::uuid,NULL);
    IF v_result->>'source' IS DISTINCT FROM 'MODEL_SPECIFIC'
      OR v_result->>'tariff' IS DISTINCT FROM v_rate->>'tariff' THEN
      RAISE EXCEPTION 'Admin did not resolve the existing explicit model tariff';
    END IF;
  END IF;
  IF v_vehicle IS NOT NULL AND NOT public.djm_get_vehicle_detail(v_vehicle) @>
      jsonb_build_object('vehicle_id',v_vehicle,'configuration',NULL) THEN
    RAISE EXCEPTION 'Existing vehicle no longer reads as unverified';
  END IF;
  IF v_customer IS NOT NULL AND jsonb_typeof(public.djm_list_customer_vehicles(v_customer)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Existing customer vehicle list is unavailable';
  END IF;
  IF v_pkb IS NOT NULL AND NOT public.djm_get_pkb_estimation(v_pkb) @>
      jsonb_build_object('pkb_id',v_pkb,'configuration',NULL) THEN
    RAISE EXCEPTION 'Existing PKB context failed';
  END IF;
END;
$$;
RESET ROLE;

SELECT 'PASS 041 catalog, active Owner/Admin, missing tariff, historical reads and stock guards',
  current_setting('djm_test.postflight_rate')::jsonb <> 'null'::jsonb AS existing_model_tariff_tested;
ROLLBACK;
