\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- Use an existing opening balance and only failed writes. A stale probe rolls
-- back its command reservation in the exception block before allocating audit IDs.
DO $$
DECLARE
  v_owner uuid;
  v_admin uuid;
  v_stock record;
  v_rpc regprocedure;
BEGIN
  SELECT user_id INTO STRICT v_owner FROM djm.staff_profiles WHERE role='owner' AND is_active ORDER BY user_id LIMIT 1;
  SELECT user_id INTO STRICT v_admin FROM djm.staff_profiles WHERE role='admin' AND is_active ORDER BY user_id LIMIT 1;
  SELECT p.id,p.sku,p.unit,r.code,r.description,b.on_hand,b.revision,m.id AS movement_id,m.qty_delta,m.actor_user_id
    INTO STRICT v_stock
    FROM djm.stock_movements m JOIN djm.spareparts p ON p.id=m.sparepart_id
    JOIN djm.stock_balances b ON b.sparepart_id=p.id JOIN djm.rack_locations r ON r.id=p.rack_id
    WHERE m.movement_type='opening_stock' AND p.unit ~ '[^[:space:]]'
    ORDER BY m.created_at DESC,m.id DESC LIMIT 1;
  IF EXISTS (
    SELECT 1 FROM djm.stock_balances b
    FULL JOIN (SELECT sparepart_id,sum(qty_delta) AS total FROM djm.stock_movements GROUP BY sparepart_id) m USING (sparepart_id)
    WHERE coalesce(b.on_hand,0) IS DISTINCT FROM coalesce(m.total,0)
  ) THEN RAISE EXCEPTION 'Stock ledger and physical balances differ'; END IF;
  IF has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_any_column_privilege('authenticated','djm.stock_movements','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('authenticated','djm.stock_balances','SELECT,INSERT,UPDATE')
    OR has_table_privilege('authenticated','djm.stock_movements','DELETE')
    OR has_table_privilege('authenticated','djm.stock_balances','DELETE')
    THEN RAISE EXCEPTION 'Inventory internal privileges differ from contract'; END IF;
  FOREACH v_rpc IN ARRAY ARRAY[
    'public.djm_get_inventory_stock(uuid,timestamptz,uuid)'::regprocedure,
    'public.djm_record_inventory_opname(uuid,uuid,bigint,text,numeric,text)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig))
    THEN RAISE EXCEPTION 'Inventory RPC grants differ from contract'; END IF;
  END LOOP;
  PERFORM set_config('djm_probe.owner',v_owner::text,true);
  PERFORM set_config('djm_probe.admin',v_admin::text,true);
  PERFORM set_config('djm_probe.stock',to_jsonb(v_stock)::text,true);
  PERFORM set_config('djm_probe.request',gen_random_uuid()::text,true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_stock jsonb := current_setting('djm_probe.stock')::jsonb;
  v_part uuid := (v_stock->>'id')::uuid;
  v_request uuid := current_setting('djm_probe.request')::uuid;
  v_role text;
  v_expected_revision text;
  v_detail jsonb;
  v_master jsonb;
  v_movement jsonb;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||v_role),true);
    v_detail := public.djm_get_inventory_stock(v_part);
    v_master := public.djm_get_inventory_sparepart(v_part);
    v_expected_revision := CASE WHEN v_role='owner' THEN v_stock->>'revision' END;
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM v_role
      OR v_detail->>'id' IS DISTINCT FROM v_part::text
      OR v_detail->>'sku' IS DISTINCT FROM v_stock->>'sku'
      OR v_detail->>'rack_code' IS DISTINCT FROM v_stock->>'code'
      OR v_detail->>'rack_name' IS DISTINCT FROM nullif(btrim(v_stock->>'description'),'')
      OR v_detail->>'unit' IS DISTINCT FROM v_stock->>'unit'
      OR (v_detail->>'physical_stock')::numeric IS DISTINCT FROM (v_stock->>'on_hand')::numeric
      OR (v_detail->>'available_stock')::numeric IS DISTINCT FROM (v_stock->>'on_hand')::numeric
      OR v_detail->'available_stock' IS DISTINCT FROM v_master->'available_stock'
      OR v_detail->'rack_code' IS DISTINCT FROM v_master->'rack_code'
      OR v_detail->>'opname_revision' IS DISTINCT FROM v_expected_revision
      OR v_detail ?| ARRAY['unit_cost','margin_amount','selling_price','cost_unit','amount']
      OR (v_role='admin' AND v_master ?| ARRAY['unit_cost','margin_amount','recorded_selling_price']) THEN
      RAISE EXCEPTION 'Inventory, Sparepart, rack or role projection differs';
    END IF;
    SELECT m INTO v_movement FROM jsonb_array_elements(v_detail->'movements') m
    WHERE m->>'id'=v_stock->>'movement_id';
    IF v_movement->>'type' IS DISTINCT FROM 'opening_stock'
      OR (v_movement->>'delta')::numeric IS DISTINCT FROM (v_stock->>'qty_delta')::numeric
      OR (v_stock->>'actor_user_id' IS NOT NULL AND v_movement->>'actor' IS NULL)
      OR v_movement->>'created_at' IS NULL OR nullif(v_movement->>'reason','') IS NULL
      OR v_movement->>'source_table' IS DISTINCT FROM 'spareparts' OR v_movement->>'source_id' IS DISTINCT FROM v_part::text
      OR v_movement ?| ARRAY['unit_cost','margin_amount','selling_price','cost_unit','amount'] THEN
      RAISE EXCEPTION 'Opening movement audit differs';
    END IF;

    IF v_role='admin' THEN
      BEGIN
        PERFORM public.djm_record_inventory_opname(v_request,v_part,(v_stock->>'revision')::bigint,
          v_stock->>'unit',(v_stock->>'on_hand')::numeric,'Probe izin 035');
        RAISE EXCEPTION 'Admin opname was not denied';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    ELSE
      BEGIN
        PERFORM public.djm_record_inventory_opname(v_request,v_part,(v_stock->>'revision')::bigint+1,
          v_stock->>'unit',(v_stock->>'on_hand')::numeric,'Probe revisi 035');
        RAISE EXCEPTION 'Owner stale opname was not denied';
      EXCEPTION WHEN SQLSTATE 'DJ041' THEN NULL;
      END;
    END IF;
  END LOOP;
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF EXISTS(SELECT FROM djm.command_requests WHERE request_key=current_setting('djm_probe.request')::uuid) THEN
    RAISE EXCEPTION 'Failed probe left a command reservation';
  END IF;
END;
$$;
ROLLBACK;
\echo PASS ledger, opening audit, Master/Rack parity, Owner stale validation, Admin projection and write denial
