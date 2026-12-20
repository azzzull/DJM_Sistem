\set ON_ERROR_STOP on
\ir ../migrations/20261125002800_028_sparepart_workflow.sql

BEGIN;
INSERT INTO djm.rack_locations(id,code) VALUES(pg_temp.inv_id(80),'RAK-028');
-- Reserve the next generated SKU as a historical item and verify the generator skips it.
INSERT INTO djm.spareparts(sku,name,unit) VALUES(
  'SP-'||lpad((nextval('djm.sparepart_sku_seq')+1)::text,6,'0'),'SKU historis','pcs');
CREATE FUNCTION pg_temp.fail_opening_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.movement_type='opening_stock' AND NEW.qty_delta=13 THEN
    RAISE EXCEPTION 'Fixture ledger failure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER fixture_fail_opening BEFORE INSERT ON djm.stock_movements
FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_opening_stock();

DO $$
DECLARE v_rpc regprocedure;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY[
    'public.djm_register_inventory_sparepart(uuid,text,text,text,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean)'::regprocedure,
    'public.djm_approve_inventory_sparepart(uuid,uuid,text,numeric,numeric,boolean)'::regprocedure,
    'public.djm_list_inventory_racks()'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE') THEN
      RAISE EXCEPTION 'RPC grants incorrect';
    END IF;
  END LOOP;
  IF has_schema_privilege('authenticated','djm','USAGE') OR has_any_column_privilege('authenticated','djm.stock_balances','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('authenticated','djm.stock_movements','SELECT,INSERT,UPDATE')
    OR has_function_privilege('authenticated','djm.inventory_command_replay(uuid,text,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Internal inventory access leaked';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
DO $$
DECLARE r jsonb; d jsonb; replay jsonb;
BEGIN
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_register_inventory_sparepart(pg_temp.inv_id(81),''Manipulasi'',''pcs'',''stock'',p_unit_cost=>1)', '42501');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_register_inventory_sparepart(pg_temp.inv_id(81),''Manipulasi'',''pcs'',''stock'',p_opening_stock=>5,p_opening_verified=>true)', '42501');
  r := public.djm_register_inventory_sparepart(pg_temp.inv_id(81),'Usulan A','pcs','by_order',p_rack_id=>pg_temp.inv_id(80),
    p_supplier_ids=>ARRAY[pg_temp.inv_id(30)],p_vehicle_model_ids=>ARRAY[pg_temp.inv_id(43)]);
  replay := public.djm_register_inventory_sparepart(pg_temp.inv_id(81),'Usulan A','pcs','by_order',p_rack_id=>pg_temp.inv_id(80),
    p_supplier_ids=>ARRAY[pg_temp.inv_id(30)],p_vehicle_model_ids=>ARRAY[pg_temp.inv_id(43),pg_temp.inv_id(43)]);
  d := public.djm_get_inventory_sparepart((r->>'id')::uuid);
  IF r IS DISTINCT FROM replay OR r->>'master_status' IS DISTINCT FROM 'pending' OR d->>'active' IS DISTINCT FROM 'false'
    OR d->>'selling_price' IS NOT NULL OR d ?| ARRAY['unit_cost','recorded_selling_price','margin_amount','review_token']
    OR (d->>'available_stock')::numeric IS DISTINCT FROM 0 OR d->>'rack_code' IS DISTINCT FROM 'RAK-028'
    OR d->'suppliers'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(30)::text
    OR d->'vehicle_models'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(43)::text
    OR public.djm_list_inventory_racks()->0->>'code' IS DISTINCT FROM 'RAK-028' THEN
    RAISE EXCEPTION 'Pending, replay, reference, rack or redaction mismatch';
  END IF;
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_register_inventory_sparepart(pg_temp.inv_id(81),''Data berubah'',''pcs'',''stock'')', '22023');
  PERFORM set_config('djm_test.part028',r->>'id',true);
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_approve_inventory_sparepart(pg_temp.inv_id(82),current_setting(''djm_test.part028'')::uuid,''x'',99)', '42501');
END;
$$;

SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(1)::text,true);
DO $$
DECLARE r jsonb; d jsonb; a jsonb; u jsonb; v_token text; v_id uuid := current_setting('djm_test.part028')::uuid;
BEGIN
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_register_inventory_sparepart(pg_temp.inv_id(85),''Rollback 028'',''pcs'',''stock'',p_selling_price=>150,p_opening_stock=>13,p_opening_verified=>true)', '23514');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_register_inventory_sparepart(pg_temp.inv_id(83),''Owner A'',''pcs'',''stock'',p_selling_price=>150,p_opening_stock=>2.5)', '22023');
  r := public.djm_register_inventory_sparepart(pg_temp.inv_id(83),'Owner A','pcs','stock',p_rack_id=>pg_temp.inv_id(80),
    p_selling_price=>150,p_opening_stock=>2.5,p_opening_verified=>true);
  IF r IS DISTINCT FROM public.djm_register_inventory_sparepart(pg_temp.inv_id(83),'Owner A','pcs','stock',p_rack_id=>pg_temp.inv_id(80),
    p_selling_price=>150.00,p_opening_stock=>2.500,p_opening_verified=>true) THEN RAISE EXCEPTION 'Owner replay mismatch'; END IF;
  d := public.djm_get_inventory_sparepart((r->>'id')::uuid);
  IF r->>'master_status' IS DISTINCT FROM 'active' OR d->>'price_status' IS DISTINCT FROM 'official'
    OR d->>'unit_cost' IS NOT NULL OR d->>'margin_amount' IS NOT NULL OR d->>'price_set_by' IS DISTINCT FROM pg_temp.inv_id(1)::text
    OR (d->>'available_stock')::numeric IS DISTINCT FROM 2.5 THEN RAISE EXCEPTION 'Direct activation or stock mismatch'; END IF;
  PERFORM set_config('djm_test.owned028',r->>'id',true);
  u := public.djm_set_sparepart_prices((r->>'id')::uuid,1,NULL,175,'Harga resmi revisi');
  IF u->>'unit_cost' IS NOT NULL OR (u->>'selling_price')::numeric IS DISTINCT FROM 175 THEN RAISE EXCEPTION 'Optional cost lost'; END IF;
  v_token := public.djm_get_inventory_sparepart(v_id)->>'review_token';
  PERFORM public.djm_set_sparepart_procurement_method(v_id,'by_order','stock','Perbarui metode');
  PERFORM set_config('djm_test.review028',v_token,true);
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_approve_inventory_sparepart(pg_temp.inv_id(82),current_setting(''djm_test.part028'')::uuid,current_setting(''djm_test.review028''),100,60)', '40001');
  v_token := public.djm_get_inventory_sparepart(v_id)->>'review_token';
  a := public.djm_approve_inventory_sparepart(pg_temp.inv_id(82),v_id,v_token,100,60);
  IF a IS DISTINCT FROM public.djm_approve_inventory_sparepart(pg_temp.inv_id(82),v_id,v_token,100,60) THEN
    RAISE EXCEPTION 'Approval replay mismatch';
  END IF;
  d := public.djm_get_inventory_sparepart(v_id);
  IF a->>'id' IS DISTINCT FROM v_id::text OR a->>'master_status' IS DISTINCT FROM 'active'
    OR d ? 'review_token' OR (d->>'margin_amount')::numeric IS DISTINCT FROM 40
    OR d->'suppliers'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(30)::text
    OR d->'vehicle_models'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(43)::text
    OR d->>'rack_code' IS DISTINCT FROM 'RAK-028' OR (d->>'available_stock')::numeric IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Approval did not retain identity, references and zero movement';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
DO $$
DECLARE r jsonb;
BEGIN
  SELECT i INTO r FROM jsonb_array_elements(public.djm_list_inventory_spareparts()) i WHERE i->>'id'=current_setting('djm_test.part028');
  IF r IS NULL OR (r->>'selling_price')::numeric IS DISTINCT FROM 100 OR r ?| ARRAY['unit_cost','margin_amount','recorded_selling_price']
    OR r->>'rack_code' IS DISTINCT FROM 'RAK-028' OR r->'vehicle_models'->0->>'name' IS DISTINCT FROM 'Model A' THEN
    RAISE EXCEPTION 'Admin catalog response mismatch';
  END IF;
END;
$$;

RESET ROLE;
DO $$
DECLARE v_owner_part uuid := current_setting('djm_test.owned028')::uuid; v_proposal uuid := current_setting('djm_test.part028')::uuid;
BEGIN
  IF EXISTS (SELECT FROM djm.spareparts WHERE name='Rollback 028')
    OR EXISTS (SELECT FROM djm.command_requests WHERE request_key=pg_temp.inv_id(85))
    OR (SELECT count(*) FROM djm.stock_movements WHERE movement_type='opening_stock')<>1
    OR NOT EXISTS (SELECT FROM djm.stock_movements WHERE sparepart_id=v_owner_part AND actor_user_id=pg_temp.inv_id(1)
      AND balance_before=0 AND balance_after=2.5 AND qty_delta=2.5 AND source_id=v_owner_part)
    OR EXISTS (SELECT FROM djm.stock_movements WHERE sparepart_id=v_proposal)
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_owner_part AND action='sparepart_created_active')<>1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_proposal AND action='sparepart_approved')<>1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_proposal AND action='sparepart_proposed')<>1
    OR EXISTS (SELECT sku FROM djm.spareparts GROUP BY sku HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Ledger, atomic rollback, audit or unique identity mismatch';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS alur Sparepart 028, role, UUID/SKU, harga, rollback dan stok awal';
