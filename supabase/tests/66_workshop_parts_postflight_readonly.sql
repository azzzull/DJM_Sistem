\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15s';
DO $$
DECLARE v_signature text; v_role text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb)',
    'public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb,text)',
    'public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text)',
    'public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text,boolean)',
    'public.djm_issue_pkb_estimate(uuid,uuid,integer,uuid,uuid,text,uuid,jsonb)',
    'public.djm_get_pkb_estimation(uuid)', 'public.djm_get_procurement(uuid)',
    'public.djm_get_procurement_pkb_vehicle(text)', 'public.djm_resolve_service_tariff(uuid,uuid,uuid)'
  ] LOOP
    IF to_regprocedure(v_signature) IS NULL OR NOT has_function_privilege('authenticated',v_signature,'EXECUTE')
      OR has_function_privilege('anon',v_signature,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected RPC privilege or signature for %', v_signature;
    END IF;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(v_role,'djm.pkb_fitment_vehicle_scope(djm.vehicles)','EXECUTE')
      OR has_function_privilege(v_role,'djm.pkb_part_fitment_confirmed(djm.estimate_lines,djm.vehicles)','EXECUTE')
      OR has_function_privilege(v_role,'djm.check_packaged_oil_quantity()','EXECUTE')
      OR has_function_privilege(v_role,'public.djm_submit_invoice(uuid)','EXECUTE')
      OR has_function_privilege(v_role,'public.djm_post_purchase(uuid)','EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected private or legacy permission for %',v_role;
    END IF;
  END LOOP;
  IF has_schema_privilege('authenticated','djm','USAGE') OR has_schema_privilege('anon','djm','USAGE')
     OR (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='djm' AND t.tgenabled='O'
       AND (c.relname,t.tgname) IN (
         ('spareparts','set_sparepart_variant_key'),('spareparts','validate_packaged_oil'),
         ('stock_movements','stock_whole_oil'),('procurement_items','request_whole_oil'),
         ('purchase_lines','purchase_whole_oil'),('estimate_lines','quote_whole_oil'),
         ('pkb_estimate_decisions','pkb_decisions_require_fitment')))<>7 THEN
    RAISE EXCEPTION 'Internal schema exposure or missing enforcement triggers';
  END IF;
  IF djm.workshop_variant_key('00000000-0000-4000-a000-000000000001',NULL,'5W-30 SP 1 L','Oli Kemasan','Seri')
    IS NOT DISTINCT FROM djm.workshop_variant_key('00000000-0000-4000-a000-000000000001',NULL,'5W-30 SP 4 L','Oli Kemasan','Seri') THEN
    RAISE EXCEPTION 'Oil package identity does not distinguish 1 L from 4 L';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.spareparts s JOIN djm.stock_movements m ON m.sparepart_id=s.id
    WHERE djm.is_packaged_oil(s.category) AND m.qty_delta<>trunc(m.qty_delta)) THEN
    RAISE EXCEPTION 'Fractional historical movement for packaged oil';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.vehicles v JOIN djm.vehicle_configurations c ON c.id=v.vehicle_configuration_id
    WHERE NOT djm.configuration_matches_vehicle(c,v.brand_id,v.model_id,v.production_year)) THEN
    RAISE EXCEPTION 'Registered vehicle configuration differs from its brand, model or year';
  END IF;
END;
$$;
SELECT user_id AS owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1 \gset
SELECT user_id AS admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1 \gset
SELECT set_config('djm_test.workshop_rates',coalesce((SELECT jsonb_agg(sample)::text FROM (
  (SELECT s.id AS service,t.model_id AS model,NULL::uuid AS configuration,t.tariff::text AS tariff,'MODEL_SPECIFIC' AS source
    FROM djm.service_catalog s JOIN djm.service_model_tariffs t ON t.service_id=s.id
    JOIN djm.vehicle_models m ON m.id=t.model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE s.is_active AND m.is_active AND b.is_active ORDER BY s.id,t.model_id LIMIT 1)
  UNION ALL
  (SELECT s.id,c.model_id,c.id,t.tariff::text,'CONFIGURATION_SPECIFIC'
    FROM djm.service_catalog s JOIN djm.service_configuration_tariffs t ON t.service_id=s.id
    JOIN djm.vehicle_configurations c ON c.id=t.configuration_id
    JOIN djm.vehicle_models m ON m.id=c.model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE s.is_active AND c.active AND m.is_active AND b.is_active ORDER BY s.id,c.id LIMIT 1)
) sample),'[]') ,true) AS _ \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',:'owner_id',true) AS _ \gset
DO $$ BEGIN
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Owner role mismatch'; END IF;
END; $$;
SELECT set_config('request.jwt.claim.sub',:'admin_id',true) AS _ \gset
DO $$
DECLARE v_rate jsonb;
BEGIN
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Admin role mismatch'; END IF;
  FOR v_rate IN SELECT value FROM jsonb_array_elements(current_setting('djm_test.workshop_rates')::jsonb) LOOP
    IF NOT public.djm_resolve_service_tariff((v_rate->>'service')::uuid,(v_rate->>'model')::uuid,(v_rate->>'configuration')::uuid)
      @> jsonb_build_object('source',v_rate->>'source','tariff',v_rate->>'tariff') THEN
      RAISE EXCEPTION 'Existing tariff no longer resolves for %',v_rate->>'source';
    END IF;
  END LOOP;
END; $$;
RESET ROLE;
SELECT 'pricing_samples',coalesce(string_agg(value->>'source',',' ORDER BY value->>'source'),'none')
  FROM jsonb_array_elements(current_setting('djm_test.workshop_rates')::jsonb);
ROLLBACK;
SELECT 'PASS 042 role checks, RPC grants, fitment and whole-unit enforcement definitions';
