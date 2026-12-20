\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- The probe uses rolled-back price rows and explicit codes so live sequences do not advance.
DO $$
DECLARE
  v_models uuid[];
  v_service uuid := gen_random_uuid();
  v_owner uuid;
  v_admin uuid;
BEGIN
  SELECT array_agg(id ORDER BY id) INTO v_models FROM (
    SELECT m.id FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id = m.brand_id
    WHERE m.is_active AND b.is_active ORDER BY m.id LIMIT 3
  ) models;
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE role = 'owner' AND is_active ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE role = 'admin' AND is_active ORDER BY user_id LIMIT 1;
  IF cardinality(v_models) IS DISTINCT FROM 3 OR v_owner IS NULL OR v_admin IS NULL THEN
    RAISE EXCEPTION 'Probe requires three active canonical models and active Owner/Admin';
  END IF;
  IF has_schema_privilege('anon', 'djm', 'USAGE') OR has_schema_privilege('authenticated', 'djm', 'USAGE')
    OR has_table_privilege('authenticated', 'djm.service_catalog', 'SELECT, INSERT, UPDATE, DELETE')
    OR has_table_privilege('authenticated', 'djm.service_model_tariffs', 'SELECT, INSERT, UPDATE, DELETE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'djm.service_model_tariffs'::regclass)
    OR EXISTS (SELECT FROM pg_policy WHERE polrelid = 'djm.service_model_tariffs'::regclass) THEN
    RAISE EXCEPTION 'Service catalog internal grants or RLS differ from contract';
  END IF;
  IF EXISTS (SELECT FROM pg_proc p WHERE p.oid IN (
    'public.djm_list_service_catalog()'::regprocedure, 'public.djm_get_service_catalog(uuid)'::regprocedure,
    'public.djm_resolve_service_tariff(uuid,uuid)'::regprocedure,
    'public.djm_save_service_catalog(uuid,uuid,integer,text,text,text,boolean,numeric,boolean,jsonb)'::regprocedure
  ) AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    OR NOT p.prosecdef OR NOT ('search_path=""' = ANY(p.proconfig)))) THEN
    RAISE EXCEPTION 'Service catalog RPC privileges differ from contract';
  END IF;

  PERFORM set_config('djm_test.models', v_models::text, true);
  PERFORM set_config('djm_test.owner', v_owner::text, true);
  PERFORM set_config('djm_test.admin', v_admin::text, true);
  PERFORM set_config('djm_test.service', v_service::text, true);
  INSERT INTO djm.service_catalog(id, code, name, category, is_active, general_tariff)
  VALUES (v_service, 'PROBE-034-' || v_service, 'Uji rollback 034', 'Uji rollback', true, 30000);
  INSERT INTO djm.service_model_tariffs(service_id, model_id, tariff, confirmed_free) VALUES
    (v_service, v_models[1], 12500.25, false), (v_service, v_models[2], 0, true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_service uuid := current_setting('djm_test.service')::uuid;
  v_models uuid[] := current_setting('djm_test.models')::uuid[];
  v_mode text;
  v_detail jsonb;
  v_price jsonb;
BEGIN
  FOREACH v_mode IN ARRAY ARRAY['owner', 'admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub', current_setting('djm_test.' || v_mode), true);
    v_detail := public.djm_get_service_catalog(v_service);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM v_mode OR v_detail->>'model_count' IS DISTINCT FROM '2'
      OR (v_detail->>'edit_version' IS NOT NULL) <> (v_mode = 'owner')
      OR NOT coalesce(public.djm_list_service_catalog() @> jsonb_build_array(jsonb_build_object('id', v_service)), false) THEN
      RAISE EXCEPTION 'Catalog list/detail role or pricing coverage failed';
    END IF;
    v_price := public.djm_resolve_service_tariff(v_service, v_models[1]);
    IF v_price->>'source' IS DISTINCT FROM 'MODEL_SPECIFIC' OR v_price->>'tariff' IS DISTINCT FROM '12500.25'
      OR v_price #>> '{pricing_reference,service_id}' IS DISTINCT FROM v_service::text
      OR v_price #>> '{pricing_reference,model_id}' IS DISTINCT FROM v_models[1]::text
      OR v_price #>> '{pricing_reference,version}' IS DISTINCT FROM '1'
      OR public.djm_resolve_service_tariff(v_service, v_models[2])->>'tariff' IS DISTINCT FROM '0.00'
      OR public.djm_resolve_service_tariff(v_service, v_models[3])->>'source' IS DISTINCT FROM 'GENERAL'
      OR public.djm_resolve_service_tariff(v_service, v_models[3])->>'tariff' IS DISTINCT FROM '30000.00' THEN
      RAISE EXCEPTION 'Exact model, confirmed zero, general fallback or pricing reference failed';
    END IF;
  END LOOP;

  -- Even valid inputs must be rejected before an Admin can change official pricing.
  BEGIN
    PERFORM public.djm_save_service_catalog(gen_random_uuid(), v_service, 1, 'Uji rollback', 'Uji rollback', NULL, true,
      1, false, jsonb_build_array(
        jsonb_build_object('model_id', v_models[1], 'tariff', 1, 'confirmed_free', false),
        jsonb_build_object('model_id', v_models[2], 'tariff', 0, 'confirmed_free', true)));
    RAISE EXCEPTION 'Admin mutation was not denied';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Owner reaches business validation with no sequence allocation.
  PERFORM set_config('request.jwt.claim.sub', current_setting('djm_test.owner'), true);
  BEGIN
    PERFORM public.djm_save_service_catalog(gen_random_uuid(), v_service, 2, 'Uji rollback', 'Uji rollback', NULL, true,
      1, false, '[]'::jsonb);
    RAISE EXCEPTION 'Owner stale version was not denied';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_save_service_catalog(gen_random_uuid(), v_service, 1, 'Uji rollback', 'Uji rollback', NULL, true,
      0, false, '[]'::jsonb);
    RAISE EXCEPTION 'Unconfirmed zero was not denied';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;

RESET ROLE;
UPDATE djm.service_catalog SET general_tariff = NULL WHERE id = current_setting('djm_test.service')::uuid;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_service uuid := current_setting('djm_test.service')::uuid;
  v_models uuid[] := current_setting('djm_test.models')::uuid[];
BEGIN
  PERFORM set_config('request.jwt.claim.sub', current_setting('djm_test.admin'), true);
  IF public.djm_resolve_service_tariff(v_service, v_models[3]) IS DISTINCT FROM
    '{"source":"UNAVAILABLE","tariff":null,"pricing_reference":null,"message":"Harga Perlu Ditetapkan Owner"}'::jsonb THEN
    RAISE EXCEPTION 'Missing fallback or message differs from contract';
  END IF;
END;
$$;

RESET ROLE;
UPDATE djm.service_catalog SET is_active = false WHERE id = current_setting('djm_test.service')::uuid;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_service uuid := current_setting('djm_test.service')::uuid;
  v_models uuid[] := current_setting('djm_test.models')::uuid[];
BEGIN
  IF public.djm_get_service_catalog(v_service) IS NOT NULL
    OR public.djm_list_service_catalog() @> jsonb_build_array(jsonb_build_object('id', v_service))
    OR public.djm_resolve_service_tariff(v_service, v_models[1])->>'source' IS DISTINCT FROM 'UNAVAILABLE' THEN
    RAISE EXCEPTION 'Admin sees an inactive service or the resolver uses its tariffs';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', current_setting('djm_test.owner'), true);
  IF public.djm_get_service_catalog(v_service)->>'active' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Owner cannot inspect an inactive service';
  END IF;
END;
$$;

ROLLBACK;
\echo PASS 034 production-shaped ACL, Owner/Admin, model tariff, fallback, confirmed zero, unavailable and inactive
