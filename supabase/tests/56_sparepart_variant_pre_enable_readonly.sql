\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15s';
DO $$
DECLARE
  v_rpc regprocedure;
  v_role text;
  v_actor uuid;
  v_sample uuid;
  v_catalog jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM djm.sparepart_vehicle_models
      WHERE verified OR year_from IS NOT NULL OR year_to IS NOT NULL OR engine_type IS NOT NULL OR vehicle_variant IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.procurement_items WHERE variant IS NOT NULL) THEN
    RAISE EXCEPTION 'Expected pre-enable historical fitment and PR snapshot defaults';
  END IF;
  IF has_schema_privilege('authenticated','djm','USAGE') OR has_schema_privilege('anon','djm','USAGE')
    OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='djm.sparepart_vehicle_models'::regclass AND relrowsecurity)
    OR has_table_privilege('authenticated','djm.sparepart_vehicle_models','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','djm.apply_sparepart_variant(uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected internal schema or write ACL';
  END IF;
  FOREACH v_rpc IN ARRAY ARRAY[
    'public.djm_get_procurement_pkb_vehicle(text)'::regprocedure,
    'public.djm_register_sparepart_variant(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],text,jsonb,numeric,numeric,boolean,numeric,boolean)'::regprocedure,
    'public.djm_save_sparepart_variant(uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean,text,jsonb)'::regprocedure,
    'public.djm_get_procurement(uuid)'::regprocedure,
    'public.djm_list_sparepart_brands()'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
      OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Unexpected variant RPC security for %',v_rpc;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='djm.spareparts'::regclass
      AND conname='spareparts_variant_key_unique' AND contype='u' AND convalidated AND condeferrable)
    OR djm.sparepart_variant_key('00000000-0000-4000-a000-000000000001','OEM-123','keramik')=
      djm.sparepart_variant_key('00000000-0000-4000-a000-000000000002','OEM-123','keramik')
    OR djm.sparepart_variant_key('00000000-0000-4000-a000-000000000001','OEM-123','keramik')=
      djm.sparepart_variant_key('00000000-0000-4000-a000-000000000001','OEM-123','logam')
    OR djm.sparepart_variant_key('00000000-0000-4000-a000-000000000001',' oem-123 ',' Keramik ') IS DISTINCT FROM
      djm.sparepart_variant_key('00000000-0000-4000-a000-000000000001','OEM-123','keramik') THEN
    RAISE EXCEPTION 'Unexpected duplicate detection';
  END IF;
  SELECT id INTO v_sample FROM djm.spareparts
    ORDER BY EXISTS (SELECT 1 FROM djm.sparepart_vehicle_models m WHERE m.sparepart_id=spareparts.id) DESC,id LIMIT 1;
  FOREACH v_role IN ARRAY ARRAY['owner','admin'] LOOP
    SELECT user_id INTO STRICT v_actor FROM djm.staff_profiles WHERE role=v_role AND is_active ORDER BY user_id LIMIT 1;
    PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
    SET LOCAL ROLE authenticated;
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM v_role
      OR jsonb_typeof(public.djm_list_sparepart_brands()) IS DISTINCT FROM 'array'
      OR public.djm_get_procurement_pkb_vehicle(NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'Unexpected authenticated read scope for %',v_role;
    END IF;
    IF v_sample IS NOT NULL THEN
      v_catalog:=public.djm_get_inventory_sparepart(v_sample);
      IF NOT (v_catalog ? 'specification') OR (v_role='admin' AND (v_catalog ? 'unit_cost' OR v_catalog ? 'margin_amount'))
        OR public.djm_get_inventory_stock(v_sample)->>'sku' IS DISTINCT FROM v_catalog->>'sku' THEN
        RAISE EXCEPTION 'Unexpected inventory variant or finance visibility for %',v_role;
      END IF;
    END IF;
    IF v_role='admin' THEN
      BEGIN
        PERFORM public.djm_save_sparepart_variant(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,
          NULL,NULL,NULL,NULL,false,NULL,NULL,NULL,NULL,false,false,NULL,'[]');
        RAISE EXCEPTION 'Admin can access Owner variant editing';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    END IF;
    RESET ROLE;
  END LOOP;
END;
$$;
SELECT 'PASS variant ACL, Owner/Admin role behavior, SKU consistency and historical fitment defaults';
SELECT 'counts', (SELECT count(*) FROM djm.spareparts), (SELECT count(*) FROM djm.sparepart_vehicle_models),
  (SELECT count(*) FROM djm.stock_movements), (SELECT count(*) FROM djm.procurement_items);
ROLLBACK;
