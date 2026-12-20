-- Operator probe. All synthetic business records are contained in one rolled-back transaction.
\set ON_ERROR_STOP on
SELECT 'UJI RILIS 028 '||gen_random_uuid()::text AS marker \gset
BEGIN READ WRITE;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE v_rpc regprocedure; v_table regclass; v_client text;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY[
    'public.djm_list_spareparts(integer,integer)'::regprocedure,
    'public.djm_list_inventory_spareparts(integer,integer)'::regprocedure,
    'public.djm_get_inventory_sparepart(uuid)'::regprocedure,
    'public.djm_list_inventory_racks()'::regprocedure,
    'public.djm_register_inventory_sparepart(uuid,text,text,text,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean)'::regprocedure,
    'public.djm_approve_inventory_sparepart(uuid,uuid,text,numeric,numeric,boolean)'::regprocedure,
    'public.djm_set_sparepart_prices(uuid,integer,numeric,numeric,text,boolean)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Unexpected RPC permission or execution context';
    END IF;
  END LOOP;
  FOREACH v_client IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(v_client,'djm','USAGE') OR has_function_privilege(v_client,
      'djm.inventory_command_replay(uuid,text,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'Internal API visible'; END IF;
    FOREACH v_table IN ARRAY ARRAY['djm.spareparts'::regclass,'djm.stock_balances'::regclass,'djm.stock_movements'::regclass,
      'djm.sparepart_suppliers'::regclass,'djm.sparepart_vehicle_models'::regclass,'djm.audit_logs'::regclass] LOOP
      IF has_any_column_privilege(v_client,v_table,'SELECT,INSERT,UPDATE') OR has_table_privilege(v_client,v_table,'DELETE,TRUNCATE')
        OR NOT EXISTS (SELECT FROM pg_class WHERE oid=v_table AND relrowsecurity) THEN RAISE EXCEPTION 'Internal table ACL or RLS mismatch'; END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='djm.stock_movements'::regclass
    AND tgname='protect_stock_movements' AND tgenabled='O') THEN RAISE EXCEPTION 'Ledger is not append-only'; END IF;
END;
$$;

SELECT set_config('djm_release.marker',:'marker',true) IS NOT NULL;
DO $$
DECLARE v_owner uuid; v_admin uuid; v_rack uuid; v_supplier uuid; v_model uuid; v_brand uuid;
BEGIN
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'Active staff profile missing'; END IF;
  INSERT INTO djm.rack_locations(code) VALUES(current_setting('djm_release.marker')) RETURNING id INTO v_rack;
  SELECT id INTO v_supplier FROM djm.suppliers WHERE is_active ORDER BY id LIMIT 1;
  IF v_supplier IS NULL THEN
    INSERT INTO djm.suppliers(name) VALUES(current_setting('djm_release.marker')) RETURNING id INTO v_supplier;
  END IF;
  SELECT m.id INTO v_model FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id=m.brand_id
  WHERE m.is_active AND b.is_active ORDER BY m.id LIMIT 1;
  IF v_model IS NULL THEN
    INSERT INTO djm.vehicle_brands(name) VALUES(current_setting('djm_release.marker')) RETURNING id INTO v_brand;
    INSERT INTO djm.vehicle_models(name,brand_id) VALUES('Model Uji 028',v_brand) RETURNING id INTO v_model;
  END IF;
  PERFORM set_config('djm_release.owner',v_owner::text,true),set_config('djm_release.admin',v_admin::text,true),
    set_config('djm_release.rack',v_rack::text,true),set_config('djm_release.supplier',v_supplier::text,true),
    set_config('djm_release.model',v_model::text,true);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE v_key uuid := gen_random_uuid(); v_result jsonb; v_replay jsonb; v_part jsonb; v_open uuid;
  v_rack uuid := current_setting('djm_release.rack')::uuid;
  v_supplier uuid := current_setting('djm_release.supplier')::uuid;
  v_model uuid := current_setting('djm_release.model')::uuid;
  v_name text := current_setting('djm_release.marker')||' Owner';
BEGIN
  PERFORM set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true);
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Owner role mismatch'; END IF;
  v_result := public.djm_register_inventory_sparepart(v_key,v_name,'pcs','stock',p_rack_id=>v_rack,
    p_supplier_ids=>ARRAY[v_supplier],p_vehicle_model_ids=>ARRAY[v_model],p_unit_cost=>60000,
    p_selling_price=>100000,p_opening_stock=>3,p_opening_verified=>true);
  v_replay := public.djm_register_inventory_sparepart(v_key,v_name,'pcs','stock',p_rack_id=>v_rack,
    p_supplier_ids=>ARRAY[v_supplier],p_vehicle_model_ids=>ARRAY[v_model],p_unit_cost=>60000,
    p_selling_price=>100000,p_opening_stock=>3,p_opening_verified=>true);
  v_open := (v_result->>'id')::uuid;
  v_part := public.djm_get_inventory_sparepart(v_open);
  IF v_replay IS DISTINCT FROM v_result OR v_result->>'master_status' IS DISTINCT FROM 'active'
    OR v_part ? 'review_token' OR (v_part->>'unit_cost')::numeric IS DISTINCT FROM 60000
    OR (v_part->>'selling_price')::numeric IS DISTINCT FROM 100000 OR (v_part->>'margin_amount')::numeric IS DISTINCT FROM 40000
    OR (v_part->>'available_stock')::numeric IS DISTINCT FROM 3 OR v_part->>'unit' IS DISTINCT FROM 'pcs'
    OR v_part->>'rack_code' IS DISTINCT FROM current_setting('djm_release.marker')
    OR v_part->'suppliers'->0->>'id' IS DISTINCT FROM v_supplier::text
    OR v_part->'vehicle_models'->0->>'id' IS DISTINCT FROM v_model::text
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(public.djm_list_inventory_racks()) r WHERE r->>'id'=v_rack::text) THEN
    RAISE EXCEPTION 'Owner activation, price, references or opening balance failed';
  END IF;
  PERFORM set_config('djm_release.open',v_open::text,true);

  PERFORM set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true);
  IF public.djm_my_profile()->>'role' IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Admin role mismatch'; END IF;
  BEGIN
    PERFORM public.djm_register_inventory_sparepart(gen_random_uuid(),v_name,'pcs','stock',p_selling_price=>100000);
    RAISE EXCEPTION 'Admin set official price on create';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_set_sparepart_prices(v_open,1,1,2,'Probe rilis 028');
    RAISE EXCEPTION 'Admin set official price on update';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  v_part := public.djm_get_inventory_sparepart(v_open);
  IF v_part ?| ARRAY['unit_cost','margin_amount','recorded_selling_price','price_version','price_set_by']
    OR (v_part->>'selling_price')::numeric IS DISTINCT FROM 100000 THEN RAISE EXCEPTION 'Admin detail pricing leaked'; END IF;
  v_result := public.djm_register_inventory_sparepart(gen_random_uuid(),current_setting('djm_release.marker')||' Admin',
    'pcs','by_order',p_rack_id=>v_rack,p_supplier_ids=>ARRAY[v_supplier],p_vehicle_model_ids=>ARRAY[v_model]);
  v_part := public.djm_get_inventory_sparepart((v_result->>'id')::uuid);
  IF v_result->>'master_status' IS DISTINCT FROM 'pending' OR v_part->>'active' IS DISTINCT FROM 'false'
    OR v_part->>'selling_price' IS NOT NULL OR v_part ? 'review_token' THEN RAISE EXCEPTION 'Admin proposal status mismatch'; END IF;
  BEGIN
    PERFORM public.djm_approve_inventory_sparepart(gen_random_uuid(),(v_result->>'id')::uuid,'invalid',100000,60000);
    RAISE EXCEPTION 'Admin approved own proposal';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('djm_release.proposal',v_result->>'id',true),set_config('djm_release.sku',v_result->>'sku',true);
END;
$$;

DO $$
DECLARE v_id uuid := current_setting('djm_release.proposal')::uuid;
  v_open uuid := current_setting('djm_release.open')::uuid;
  v_key uuid := gen_random_uuid(); v_review text; v_result jsonb; v_part jsonb; v_row jsonb;
  v_limit integer := 100; v_offset integer := 0; v_seen_new boolean := false; v_seen_old boolean := false;
BEGIN
  PERFORM set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true);
  v_review := public.djm_get_inventory_sparepart(v_id)->>'review_token';
  IF v_review IS NULL THEN RAISE EXCEPTION 'Owner review token missing'; END IF;
  v_result := public.djm_approve_inventory_sparepart(v_key,v_id,v_review,125000,75000);
  v_part := public.djm_get_inventory_sparepart(v_id);
  IF v_result IS DISTINCT FROM public.djm_approve_inventory_sparepart(v_key,v_id,v_review,125000,75000)
    OR v_result->>'id' IS DISTINCT FROM v_id::text OR v_result->>'sku' IS DISTINCT FROM current_setting('djm_release.sku')
    OR v_result->>'master_status' IS DISTINCT FROM 'active' OR (v_part->>'available_stock')::numeric IS DISTINCT FROM 0
    OR (v_part->>'selling_price')::numeric IS DISTINCT FROM 125000 OR (v_part->>'margin_amount')::numeric IS DISTINCT FROM 50000
    OR v_part->'suppliers'->0->>'id' IS DISTINCT FROM current_setting('djm_release.supplier')
    OR v_part->'vehicle_models'->0->>'id' IS DISTINCT FROM current_setting('djm_release.model') THEN
    RAISE EXCEPTION 'Approval changed identity, references or stock';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true);
  LOOP
    v_part := public.djm_list_inventory_spareparts(v_limit,v_offset);
    FOR v_row IN SELECT value FROM jsonb_array_elements(v_part) LOOP
      IF v_row ?| ARRAY['unit_cost','margin_amount','recorded_selling_price','price_version','price_set_by'] THEN
        RAISE EXCEPTION 'Admin new list pricing leaked';
      END IF;
      v_seen_new := v_seen_new OR v_row->>'id'=v_open::text;
    END LOOP;
    FOR v_row IN SELECT value FROM jsonb_array_elements(public.djm_list_spareparts(v_limit,v_offset)) LOOP
      IF v_row ?| ARRAY['unit_cost','margin_amount','recorded_selling_price'] THEN RAISE EXCEPTION 'Admin legacy list pricing leaked'; END IF;
      v_seen_old := v_seen_old OR v_row->>'id'=v_open::text;
    END LOOP;
    EXIT WHEN jsonb_array_length(v_part)<v_limit;
    v_offset := v_offset+v_limit;
  END LOOP;
  IF NOT (v_seen_new AND v_seen_old) THEN RAISE EXCEPTION 'Price redaction probe omitted catalog item'; END IF;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN
    PERFORM public.djm_list_inventory_spareparts();
    RAISE EXCEPTION 'Nonstaff read allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;

RESET ROLE;
DO $$
DECLARE v_open uuid := current_setting('djm_release.open')::uuid; v_id uuid := current_setting('djm_release.proposal')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id IN (v_open,v_id))<>1
    OR NOT EXISTS (SELECT FROM djm.stock_movements WHERE sparepart_id=v_open AND movement_type='opening_stock'
      AND balance_before=0 AND balance_after=3 AND qty_delta=3 AND source_id=v_open
      AND actor_user_id=current_setting('djm_release.owner')::uuid)
    OR NOT EXISTS (SELECT FROM djm.stock_balances WHERE sparepart_id=v_open AND on_hand=3 AND revision=1)
    OR (SELECT count(*) FROM djm.spareparts WHERE name LIKE current_setting('djm_release.marker')||'%')<>2
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_open AND action='sparepart_created_active')<>1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_id AND action='sparepart_approved')<>1 THEN
    RAISE EXCEPTION 'Opening stock or approval audit replay mismatch';
  END IF;
END;
$$;
ROLLBACK;

SELECT NOT EXISTS (SELECT FROM djm.spareparts WHERE name LIKE :'marker'||'%')
  AND NOT EXISTS (SELECT FROM djm.rack_locations WHERE code=:'marker') AS probe_rolled_back \gset
\if :probe_rolled_back
SELECT 'PASS 028: role, harga, SKU/UUID, relasi, satu mutasi stok, audit dan rollback';
\else
DO $$ BEGIN RAISE EXCEPTION 'Probe rollback could not be verified'; END $$;
\endif
