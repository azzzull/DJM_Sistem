-- Read-only check against one existing rack, preferring a rack with model assignments.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';

DO $$
DECLARE
  v_rpc regprocedure:='public.djm_get_inventory_rack(uuid)'::regprocedure;
  v_owner uuid; v_admin uuid; v_rack uuid;
BEGIN
  IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=v_rpc AND prosecdef AND provolatile='s' AND 'search_path=""'=ANY(proconfig))
  THEN RAISE EXCEPTION 'Unexpected Rack detail RPC privileges'; END IF;
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'Active Owner and Admin are required'; END IF;
  SELECT r.id INTO v_rack FROM djm.rack_locations r
  ORDER BY EXISTS(SELECT FROM djm.spareparts p JOIN djm.sparepart_vehicle_models pm ON pm.sparepart_id=p.id
    WHERE p.rack_id=r.id) DESC, r.id LIMIT 1;
  PERFORM set_config('djm_release.owner',v_owner::text,true);
  PERFORM set_config('djm_release.admin',v_admin::text,true);
  PERFORM set_config('djm_release.rack',coalesce(v_rack::text,''),true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_role text; v_rack_id uuid:=nullif(current_setting('djm_release.rack'),'')::uuid;
  v_rack jsonb; v_part jsonb; v_catalog jsonb; v_models integer;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_release.'||v_role),true);
    IF public.djm_get_inventory_rack(NULL) IS NOT NULL THEN RAISE EXCEPTION 'Missing Rack lookup changed'; END IF;
    IF v_rack_id IS NULL THEN CONTINUE; END IF;
    v_rack:=public.djm_get_inventory_rack(v_rack_id);
    IF (v_rack->>'id')::uuid IS DISTINCT FROM v_rack_id
      OR (v_rack->>'edit_token' IS NOT NULL) IS DISTINCT FROM (v_role='owner')
      OR (v_rack->>'part_count')::bigint IS DISTINCT FROM jsonb_array_length(v_rack->'spareparts')::bigint
    THEN RAISE EXCEPTION 'Rack identity, count or edit permission mismatch'; END IF;
    v_models:=0;
    FOR v_part IN SELECT * FROM jsonb_array_elements(v_rack->'spareparts') LOOP
      v_catalog:=public.djm_get_inventory_sparepart((v_part->>'id')::uuid);
      IF jsonb_typeof(v_part->'vehicle_models') IS DISTINCT FROM 'array'
        OR v_part->'vehicle_models' IS DISTINCT FROM v_catalog->'vehicle_models'
        OR v_part->'available_stock' IS DISTINCT FROM v_catalog->'available_stock'
        OR v_part->>'sku' IS DISTINCT FROM v_catalog->>'sku'
        OR v_part ?| ARRAY['unit_cost','margin_amount','selling_price'] THEN
        RAISE EXCEPTION 'Rack models, stock, or price privacy mismatch';
      END IF;
      v_models:=v_models+jsonb_array_length(v_part->'vehicle_models');
    END LOOP;
    PERFORM set_config('djm_release.parts',v_rack->>'part_count',true);
    PERFORM set_config('djm_release.models',v_models::text,true);
  END LOOP;
END;
$$;
RESET ROLE;
SELECT 'PASS owner/admin read-only role checks · ' ||
  CASE WHEN current_setting('djm_release.rack')='' THEN 'no production rack available'
    ELSE current_setting('djm_release.parts')||' linked parts, '||current_setting('djm_release.models')||' model links on the sampled rack' END;
ROLLBACK;
