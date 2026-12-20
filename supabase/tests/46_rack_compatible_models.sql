\set ON_ERROR_STOP on
CREATE TEMP TABLE rack_rpc_032 AS
SELECT oid,proowner,proacl FROM pg_proc WHERE oid='public.djm_get_inventory_rack(uuid)'::regprocedure;
\ir ../migrations/20261130003300_033_rack_compatible_models.sql

BEGIN;
DO $$
BEGIN
  IF NOT EXISTS(SELECT FROM pg_proc p JOIN rack_rpc_032 b USING(oid)
    WHERE p.proowner=b.proowner AND p.proacl IS NOT DISTINCT FROM b.proacl AND p.prosecdef
      AND 'search_path=""'=ANY(p.proconfig) AND p.provolatile='s')
    OR has_function_privilege('anon','public.djm_get_inventory_rack(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.djm_get_inventory_rack(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Rack RPC privilege or signature changed';
  END IF;
END;
$$;
INSERT INTO djm.rack_locations(id,code,description) VALUES(pg_temp.inv_id(341),'MODEL-33','Area model');
INSERT INTO djm.vehicle_brands(id,name,is_active) VALUES(pg_temp.inv_id(342),'Merek Uji 033',true);
INSERT INTO djm.vehicle_models(id,brand_id,name,is_active) VALUES
  (pg_temp.inv_id(343),pg_temp.inv_id(342),'Aktif 033',true),
  (pg_temp.inv_id(344),pg_temp.inv_id(342),'Historis 033',false);
UPDATE djm.spareparts SET rack_id=pg_temp.inv_id(341) WHERE id IN (pg_temp.inv_id(20),pg_temp.inv_id(22));
INSERT INTO djm.sparepart_vehicle_models(sparepart_id,vehicle_model_id)
VALUES(pg_temp.inv_id(20),pg_temp.inv_id(343)),(pg_temp.inv_id(20),pg_temp.inv_id(344));

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(3)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_inventory_rack(pg_temp.inv_id(341))','42501');
DO $$
DECLARE v_role integer; v_rack jsonb; v_part jsonb; v_catalog jsonb; v_models jsonb;
BEGIN
  FOR v_role IN 1..2 LOOP
    PERFORM set_config('request.jwt.claim.sub',pg_temp.inv_id(v_role)::text,true);
    v_rack:=public.djm_get_inventory_rack(pg_temp.inv_id(341));
    IF v_rack->>'part_count' <> '2' OR (v_rack->>'edit_token' IS NOT NULL) <> (v_role=1)
      OR public.djm_get_inventory_rack(pg_temp.inv_id(399)) IS NOT NULL THEN
      RAISE EXCEPTION 'Rack count, role, or missing behavior changed';
    END IF;
    FOR v_part IN SELECT * FROM jsonb_array_elements(v_rack->'spareparts') LOOP
      v_catalog:=public.djm_get_inventory_sparepart((v_part->>'id')::uuid);
      IF v_part->'vehicle_models' IS DISTINCT FROM v_catalog->'vehicle_models'
        OR v_part->'available_stock' IS DISTINCT FROM v_catalog->'available_stock'
        OR v_part->>'sku' IS DISTINCT FROM v_catalog->>'sku'
        OR v_part ?| ARRAY['unit_cost','margin_amount','selling_price'] THEN
        RAISE EXCEPTION 'Rack stock, compatibility, or cost projection did not match the catalog';
      END IF;
      v_models:=v_part->'vehicle_models';
      IF (v_part->>'id')::uuid=pg_temp.inv_id(20) THEN
        IF NOT v_models @> '[{"brand":"Merek Uji 033","name":"Aktif 033","active":true},
          {"brand":"Merek Uji 033","name":"Historis 033","active":false}]' THEN
          RAISE EXCEPTION 'Active or historical compatible models missing';
        END IF;
      ELSIF v_models IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'Unconfigured compatibility must be an empty array';
      END IF;
    END LOOP;
  END LOOP;
END;
$$;
ROLLBACK;
\echo PASS 033 Rack compatibility, empty and historical models, unchanged privileges and no pricing fields
