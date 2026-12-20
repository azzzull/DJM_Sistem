\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),false) THEN
    RAISE EXCEPTION 'Inventory stock tests require a disposable loopback database';
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.stock_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('03500000-0000-4000-a000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.assert_stock(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%',message; END IF;
END;
$$;
CREATE FUNCTION pg_temp.expect_stock_error(stmt text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'Expected SQLSTATE %, but statement succeeded',expected;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>expected THEN RAISE; END IF;
END;
$$;

INSERT INTO auth.users(id) SELECT pg_temp.stock_id(n) FROM generate_series(1,3) n;
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  (pg_temp.stock_id(1),'Owner fixture','owner',true),(pg_temp.stock_id(2),'Admin fixture','admin',true),
  (pg_temp.stock_id(3),'Owner nonaktif fixture','owner',false);

BEGIN;
INSERT INTO djm.rack_locations(id,code,description) VALUES(pg_temp.stock_id(4),'RAK-035','Gudang fixture');
INSERT INTO djm.vehicle_brands(id,name) VALUES(pg_temp.stock_id(5),'Toyota fixture');
INSERT INTO djm.vehicle_models(id,brand_id,name) VALUES(pg_temp.stock_id(6),pg_temp.stock_id(5),'Avanza fixture');
INSERT INTO djm.spareparts(id,sku,name,unit) VALUES(pg_temp.stock_id(7),'QA-NO-STOCK','Belum dihitung','pcs'),
  (pg_temp.stock_id(8),'QA-PAGED-STOCK','Riwayat panjang','pcs');

SELECT pg_temp.assert_stock(
  NOT has_function_privilege('anon','public.djm_get_inventory_stock(uuid,timestamptz,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.djm_record_inventory_opname(uuid,uuid,bigint,text,numeric,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.djm_get_inventory_stock(uuid,timestamptz,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.djm_record_inventory_opname(uuid,uuid,bigint,text,numeric,text)','EXECUTE')
  AND NOT has_schema_privilege('authenticated','djm','USAGE')
  AND NOT has_any_column_privilege('authenticated','djm.stock_movements','SELECT,INSERT,UPDATE')
  AND NOT has_any_column_privilege('authenticated','djm.stock_balances','SELECT,INSERT,UPDATE'),'Unexpected stock ACL');

CREATE FUNCTION pg_temp.create_opening() RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_register_inventory_sparepart(pg_temp.stock_id(9),'Filter fixture','pcs','stock',
    p_category=>'Mesin',p_rack_id=>pg_temp.stock_id(4),p_vehicle_model_ids=>ARRAY[pg_temp.stock_id(6)],
    p_unit_cost=>9876543.21,p_selling_price=>15000000,p_opening_stock=>10,p_opening_verified=>true)
$$;
CREATE FUNCTION pg_temp.opname(key integer, revision bigint, counted numeric, reason text, unit text DEFAULT 'pcs')
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_record_inventory_opname(pg_temp.stock_id(key),current_setting('djm_test.stock_part')::uuid,
    revision,unit,counted,reason)
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.stock_id(1)::text,true);
DO $$
DECLARE r jsonb; d jsonb; m jsonb; rack jsonb; v_id uuid;
BEGIN
  r := pg_temp.create_opening();
  v_id := (r->>'id')::uuid;
  PERFORM pg_temp.assert_stock(r=pg_temp.create_opening(),'Opening replay differs');
  PERFORM set_config('djm_test.stock_part',v_id::text,true);
  d := public.djm_get_inventory_stock(v_id);
  SELECT p INTO m FROM jsonb_array_elements(public.djm_list_inventory_spareparts()) p WHERE (p->>'id')::uuid=v_id;
  rack := public.djm_get_inventory_rack(pg_temp.stock_id(4));
  PERFORM pg_temp.assert_stock(d @> '{"physical_stock":"10.000","available_stock":10,"opname_revision":"1",
    "rack_code":"RAK-035","rack_name":"Gudang fixture","vehicle_models":[{"brand":"Toyota fixture","name":"Avanza fixture"}],
    "movements":[{"type":"opening_stock","delta":"10.000","actor":"Owner fixture","source_table":"spareparts"}]}'::jsonb
    AND jsonb_array_length(d->'movements')=1 AND d->'available_stock'=m->'available_stock'
    AND d->'rack_code'=m->'rack_code' AND d->'sku'=m->'sku'
    AND rack->'spareparts'->0->'available_stock'=d->'available_stock','Opening, Master and Rack must match');
  PERFORM pg_temp.assert_stock(public.djm_get_inventory_stock(pg_temp.stock_id(99)) IS NULL,'Missing item should return null');
  PERFORM pg_temp.assert_stock(public.djm_get_inventory_stock(pg_temp.stock_id(7))->>'opname_revision' IS NULL,
    'Opening stock must remain in Master');
  PERFORM pg_temp.expect_stock_error('SELECT public.djm_record_inventory_opname(pg_temp.stock_id(11),
    pg_temp.stock_id(7),0,''pcs'',2,''Stok awal'')','DJ042');
  PERFORM pg_temp.expect_stock_error('SELECT public.djm_get_inventory_stock(pg_temp.stock_id(7),now())','22023');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(11,1,8,''  '')','22023');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(11,1,8,chr(9)||chr(10))','22023');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(11,1,-1,''Negatif'')','22023');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(11,1,0.0001,''Terlalu presisi'')','22023');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(11,1,8,''Satuan salah'',''set'')','DJ041');
  r := pg_temp.opname(11,1,8,'Hitung ulang gudang');
  PERFORM pg_temp.assert_stock(r=pg_temp.opname(11,1,8.000,'  Hitung ulang gudang  ')
    AND r->>'movement_id' IS NOT NULL,'Opname replay must return its original movement');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(11,1,4,''Hitung ulang gudang'')','22023');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(12,1,7,''Revisi usang'')','DJ041');
  r := pg_temp.opname(12,2,8,'Jumlah sesuai');
  PERFORM pg_temp.assert_stock(r->>'movement_id' IS NULL AND r=pg_temp.opname(12,2,8,'Jumlah sesuai'),
    'Unchanged count must keep an idempotent audit without a movement');
  d := public.djm_get_inventory_stock(v_id);
  PERFORM pg_temp.assert_stock(d @> '{"physical_stock":"8.000","available_stock":8,"opname_revision":"2",
    "movements":[{"type":"opname_adjustment","delta":"-2.000","balance_before":"10.000","balance_after":"8.000",
      "actor":"Owner fixture","source_table":"stock_opname_lines","reason":"Hitung ulang gudang"}]}'::jsonb
    AND jsonb_array_length(d->'movements')=2
    AND public.djm_get_inventory_sparepart(v_id)->'available_stock'=d->'available_stock','Opname balance, history or Master mismatch');
END;
$$;
RESET ROLE;

CREATE FUNCTION pg_temp.fail_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.movement_type='opname_adjustment' AND NEW.balance_after=13 THEN
    RAISE EXCEPTION 'Fixture ledger failure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER fail_stock BEFORE INSERT ON djm.stock_movements FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_stock();

INSERT INTO djm.purchases(id,purchase_number,purchase_kind) VALUES(pg_temp.stock_id(30),'PO-STOCK-035','restock');
INSERT INTO djm.purchase_lines(id,purchase_id,line_type,sparepart_id,description,qty,cost_unit)
VALUES(pg_temp.stock_id(31),pg_temp.stock_id(30),'part',pg_temp.stock_id(8),'Fixture',1,9876543.21);
SELECT djm.apply_stock_delta(pg_temp.stock_id(8),1,'purchase_in','purchase_lines',pg_temp.stock_id(31),
  '035-purchase',pg_temp.stock_id(1)) \gset
DO $$
BEGIN
  FOR n IN 1..31 LOOP
    PERFORM djm.apply_stock_delta(pg_temp.stock_id(8),1,'return_in','spareparts',pg_temp.stock_id(8),
      '035-page-'||n,pg_temp.stock_id(1));
  END LOOP;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_stock_error('SELECT pg_temp.opname(13,2,13,''Gagal ledger'')','23514');
SELECT set_config('request.jwt.claim.sub',pg_temp.stock_id(2)::text,true);
DO $$
DECLARE d jsonb; m jsonb; last_row jsonb; older jsonb; purchase jsonb; v_id uuid := current_setting('djm_test.stock_part')::uuid;
BEGIN
  d := public.djm_get_inventory_stock(v_id);
  m := public.djm_get_inventory_sparepart(v_id);
  PERFORM pg_temp.assert_stock(d->>'opname_revision' IS NULL AND d->'available_stock'=m->'available_stock'
    AND d->>'physical_stock'='8.000' AND NOT m ?| ARRAY['unit_cost','margin_amount']
    AND NOT d ?| ARRAY['unit_cost','margin_amount','selling_price'],'Admin projection must omit financial fields and write revision');
  d := public.djm_get_inventory_stock(pg_temp.stock_id(8));
  last_row := d->'movements'->29;
  older := public.djm_get_inventory_stock(pg_temp.stock_id(8),(last_row->>'created_at')::timestamptz,(last_row->>'id')::uuid);
  PERFORM pg_temp.assert_stock(d->>'has_more'='true' AND jsonb_array_length(d->'movements')=30
    AND older->>'has_more'='false' AND jsonb_array_length(older->'movements')=2
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'movements') a
      JOIN jsonb_array_elements(older->'movements') b ON a->>'id'=b->>'id'),'Tied timestamps must paginate without duplicate movements');
  SELECT p INTO purchase FROM jsonb_array_elements((d->'movements')||(older->'movements')) p WHERE p->>'type'='purchase_in';
  PERFORM pg_temp.assert_stock(purchase @> '{"source_number":"PO-STOCK-035","source_table":"purchase_lines"}'
    AND NOT purchase ?| ARRAY['cost_unit','amount','payment_status'] AND purchase::text NOT LIKE '%9876543%',
    'Admin should receive the source reference without purchase values');
  PERFORM pg_temp.expect_stock_error('SELECT pg_temp.opname(13,2,7,''Admin tidak berhak'')','42501');
END;
$$;
SELECT set_config('request.jwt.claim.sub',pg_temp.stock_id(3)::text,true);
SELECT pg_temp.expect_stock_error('SELECT public.djm_get_inventory_stock(pg_temp.stock_id(8))','42501');
SELECT pg_temp.expect_stock_error('SELECT pg_temp.opname(13,2,7,''Staf nonaktif'')','42501');
RESET ROLE;
SELECT pg_temp.assert_stock(
  (SELECT count(*) FROM djm.stock_opname_lines WHERE sparepart_id=current_setting('djm_test.stock_part')::uuid)=2
  AND (SELECT count(*) FROM djm.audit_logs WHERE action='opname_approved')=2
  AND (SELECT count(*) FROM djm.command_requests WHERE command_name='record_inventory_opname')=2,
  'Failed writes must roll back and each accepted count must have one audit');
ROLLBACK;

-- Used by two separate loopback psql sessions after this file.
INSERT INTO djm.spareparts(id,sku,name,unit) VALUES(pg_temp.stock_id(40),'QA-STOCK-RACE','Opname bersamaan','pcs');
SELECT djm.apply_stock_delta(pg_temp.stock_id(40),10,'opening_stock','spareparts',pg_temp.stock_id(40),
  '035-race-opening',pg_temp.stock_id(1)) AS race_opening \gset
\echo PASS opening, Master/Rack parity, ledger history, cursor, validation, rollback, replay and role isolation
