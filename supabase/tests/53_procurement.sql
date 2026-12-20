\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),false) THEN
    RAISE EXCEPTION 'Procurement tests require a disposable loopback database';
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('03600000-0000-4000-a000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.check(ok boolean,message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%',message; END IF;
END;
$$;
CREATE FUNCTION pg_temp.reject(stmt text,code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'Expected SQLSTATE %, but statement succeeded',code;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>code THEN RAISE; END IF;
END;
$$;
CREATE FUNCTION pg_temp.actor(n integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub',pg_temp.id(n)::text,false);
END;
$$;
CREATE FUNCTION pg_temp.get(key text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT current_setting('djm_test.'||key)::uuid
$$;
CREATE FUNCTION pg_temp.put(key text,value jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('djm_test.'||key,value->>'id',false);
END;
$$;

INSERT INTO auth.users(id) SELECT pg_temp.id(n) FROM generate_series(1,5) n;
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  (pg_temp.id(1),'Owner fixture','owner',true),(pg_temp.id(2),'Admin Pembeli','admin',true),
  (pg_temp.id(3),'Admin Penerima','admin',true),(pg_temp.id(4),'Admin Lain','admin',true),
  (pg_temp.id(5),'Admin Nonaktif','admin',false);
INSERT INTO djm.suppliers(id,name) VALUES(pg_temp.id(10),'Supplier A'),(pg_temp.id(11),'Supplier B');
INSERT INTO djm.rack_locations(id,code,description) VALUES(pg_temp.id(12),'RAK-036','Gudang utama');
-- Nullable master_status mirrors records that predate migration 024.
INSERT INTO djm.spareparts(id,sku,name,unit,active,master_status,unit_cost,rack_id) VALUES
  (pg_temp.id(20),'QA-036-A','Filter fixture','pcs',true,NULL,9123456.78,pg_temp.id(12)),
  (pg_temp.id(21),'QA-036-B','Oli fixture','liter',true,NULL,8123456.78,NULL),
  (pg_temp.id(22),'QA-036-OLD','Legacy fixture','pcs',true,NULL,7123456.78,NULL);
INSERT INTO djm.customers(id,name) VALUES(pg_temp.id(30),'Pelanggan fixture');
INSERT INTO djm.vehicles(id,current_plate) VALUES(pg_temp.id(31),'B 36 DJM');
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES(pg_temp.id(31),pg_temp.id(30),current_date);
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id) VALUES
  (pg_temp.id(32),'PKB-QA-036',pg_temp.id(30),pg_temp.id(31)),
  (pg_temp.id(33),'PKB-QA-036-NEXT',pg_temp.id(30),pg_temp.id(31));
INSERT INTO djm.service_lines(id,service_order_id,kind,source_type,sparepart_id,description,qty,cost_unit_snapshot,sale_unit_snapshot,line_status)
VALUES(pg_temp.id(34),pg_temp.id(32),'part','inventory',pg_temp.id(22),'Legacy fixture',1,1,2,'performed'),
  (pg_temp.id(35),pg_temp.id(33),'part','inventory',pg_temp.id(22),'Legacy fixture',1,1,2,'performed');
INSERT INTO djm.purchases(id,purchase_number,purchase_kind,supplier_id)
VALUES(pg_temp.id(36),'PB-LEGACY-036','restock',pg_temp.id(10)),(pg_temp.id(37),'PB-LEGACY-NEXT','restock',pg_temp.id(10));
INSERT INTO djm.purchase_lines(purchase_id,line_type,sparepart_id,description,qty,cost_unit)
VALUES(pg_temp.id(36),'part',pg_temp.id(22),'Legacy fixture',3,1),(pg_temp.id(37),'part',pg_temp.id(22),'Legacy fixture',7,1);
INSERT INTO djm.invoices(id,invoice_number,invoice_kind,service_order_id)
VALUES(pg_temp.id(38),'INV-LEGACY-036','service',pg_temp.id(32)),(pg_temp.id(39),'INV-LEGACY-NEXT','service',pg_temp.id(33));
INSERT INTO djm.invoice_lines(invoice_id,service_line_id,item_type,source_type,sparepart_id,description_snapshot,qty,unit_price_snapshot,unit_cost_snapshot)
VALUES(pg_temp.id(38),pg_temp.id(34),'part','inventory',pg_temp.id(22),'Legacy fixture',1,2,1),
  (pg_temp.id(39),pg_temp.id(35),'part','inventory',pg_temp.id(22),'Legacy fixture',1,2,1);

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.check(public.djm_post_purchase(pg_temp.id(36))->>'status'='posted','Legacy purchase no longer executes as baseline 035');
SELECT pg_temp.check(public.djm_submit_invoice(pg_temp.id(38))->>'status'='pending_owner_approval','Legacy invoice no longer executes as baseline 035');
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.id(22))->>'physical_stock'='2.000','Baseline legacy movement evidence');
RESET ROLE;
GRANT EXECUTE ON FUNCTION public.djm_post_purchase(uuid),public.djm_submit_invoice(uuid) TO service_role;

\ir ../migrations/20261202003600_036_procurement_goods_receipt.sql

CREATE FUNCTION pg_temp.submit(key integer, reason text DEFAULT 'Pengadaan PKB', authz jsonb DEFAULT NULL,
  request uuid DEFAULT NULL, rev integer DEFAULT NULL, qty numeric DEFAULT 10, pkb_number text DEFAULT 'PKB-QA-036')
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_procurement_request(pg_temp.id(key),request,rev,pg_temp.id(10),pkb_number,
    reason,'Catatan PR',100000,
    jsonb_build_array(jsonb_build_object('sparepart_id',pg_temp.id(20),'qty',qty,'unit','pcs'),
      jsonb_build_object('sparepart_id',pg_temp.id(21),'qty',1.125,'unit','liter')),authz)
$$;
CREATE FUNCTION pg_temp.authorization() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('budget',110000,'buyer_id',pg_temp.id(2),'receiver_id',pg_temp.id(3))
$$;
CREATE FUNCTION pg_temp.buy(key integer, request uuid, qty numeric DEFAULT 10, price numeric DEFAULT 9000,
  supplier integer DEFAULT 10, deviation text DEFAULT 'Oli belum tersedia', version integer DEFAULT 1,
  part uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_record_procurement_purchase(pg_temp.id(key),request,version,pg_temp.id(supplier),
    (now() AT TIME ZONE 'Asia/Jakarta')::date,'F-36','application/pdf','JVBERi0=','Catatan pembelian',deviation,
    jsonb_build_array(jsonb_build_object('item_id',coalesce(part,(SELECT (i->>'id')::uuid
      FROM jsonb_array_elements(public.djm_get_procurement(request)->'items') i WHERE i->>'unit'='pcs')),
      'qty',qty,'unit_price',price)))
$$;
CREATE FUNCTION pg_temp.receive(key integer,qty numeric,line uuid DEFAULT pg_temp.get('line'),
  purchase uuid DEFAULT pg_temp.get('purchase'),revision integer DEFAULT 0) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_receive_procurement_goods(pg_temp.id(key),pg_temp.get('request'),purchase,revision,
    jsonb_build_array(jsonb_build_object('purchase_line_id',line,'qty',qty)),'Kondisi baik')
$$;

SELECT pg_temp.check(NOT has_schema_privilege('authenticated','djm','USAGE')
  AND NOT has_table_privilege('authenticated','djm.procurement_progress','SELECT')
  AND NOT has_table_privilege('authenticated','djm.goods_receipt_lines','INSERT')
  AND NOT has_function_privilege('anon','public.djm_get_procurement(uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.djm_receive_procurement_goods(uuid,uuid,uuid,integer,jsonb,text)','EXECUTE'),
  'Unexpected procurement privileges');

SET ROLE anon;
SELECT pg_temp.reject('SELECT public.djm_get_procurement(pg_temp.id(20))','42501');
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.reject('SELECT public.djm_post_purchase(pg_temp.id(37))','42501');
SELECT pg_temp.reject('SELECT public.djm_submit_invoice(pg_temp.id(39))','42501');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.actor(5);
SELECT pg_temp.reject('SELECT public.djm_list_procurements()','42501');

SELECT pg_temp.actor(2);
SELECT pg_temp.reject('SELECT public.djm_post_purchase(pg_temp.id(37))','42501');
SELECT pg_temp.reject('SELECT public.djm_submit_invoice(pg_temp.id(39))','42501');
SELECT pg_temp.reject('SELECT pg_temp.submit(49,''Lompati ACC'',pg_temp.authorization())','42501');
SELECT pg_temp.reject('SELECT pg_temp.submit(49,''Invalid qty'',NULL,NULL,NULL,1.0001)','22023');
SELECT pg_temp.reject('SELECT public.djm_list_procurement_staff()','42501');
SELECT pg_temp.put('request',pg_temp.submit(50));
SELECT pg_temp.check((pg_temp.submit(50)->>'id')::uuid=pg_temp.get('request'),'PR replay mismatch');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('request')) @>
  '{"status":"pending","budget":null,"estimated":"100000.00","can_decide":false,"can_buy":false,"pkb":{"number":"PKB-QA-036"}}'
  AND jsonb_array_length(public.djm_get_procurement(pg_temp.get('request'))->'items')=2,'Admin multi-item PR or PKB link incorrect');
SELECT pg_temp.reject('SELECT public.djm_decide_procurement(pg_temp.id(52),pg_temp.get(''request''),1,true,110000,pg_temp.id(2),pg_temp.id(3),NULL)','42501');
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''))','42501');
SELECT pg_temp.reject('SELECT public.djm_receive_procurement_goods(pg_temp.id(54),pg_temp.get(''request''),pg_temp.id(36),0,''[]'',NULL)','42501');

SELECT pg_temp.actor(1);
SELECT pg_temp.reject('SELECT public.djm_decide_procurement(pg_temp.id(52),pg_temp.get(''request''),1,true,110000,pg_temp.id(5),pg_temp.id(3),NULL)','22023');
SELECT pg_temp.check((public.djm_decide_procurement(pg_temp.id(52),pg_temp.get('request'),1,true,110000,pg_temp.id(2),pg_temp.id(3),'ACC fixture')->>'id')::uuid
  =pg_temp.get('request'),'Owner approval result incorrect');
SELECT pg_temp.reject('SELECT public.djm_decide_procurement(pg_temp.id(53),pg_temp.get(''request''),1,true,110000,pg_temp.id(2),pg_temp.id(3),NULL)','DJ051');
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.id(20))->>'physical_stock'='0','ACC posted stock');

SELECT pg_temp.actor(2);
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''),11)','DJ052');
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''),10,15000)','DJ052');
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''),10,9000,11)','DJ052');
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''),10,9000,10,NULL)','DJ053');
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''),10,9000,10,''Substitusi'',1,pg_temp.id(21))','22023');
SELECT pg_temp.put('purchase',pg_temp.buy(55,pg_temp.get('request')));
SELECT pg_temp.check((pg_temp.buy(55,pg_temp.get('request'))->>'id')::uuid=pg_temp.get('purchase'),'Purchase replay mismatch');
SELECT pg_temp.reject('SELECT pg_temp.buy(53,pg_temp.get(''request''))','DJ051');
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.id(20))->>'physical_stock'='0','Purchase posted stock');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('request')) @>
  '{"status":"purchased","can_receive":false,"purchase":{"total":"90000.00","has_evidence":true}}'
  AND public.djm_get_procurement_evidence(pg_temp.get('purchase'))->>'data'='JVBERi0=','Buyer cannot read assigned transaction evidence');
SELECT pg_temp.reject('SELECT pg_temp.receive(56,8,pg_temp.id(20))','42501');
SELECT pg_temp.check(NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.djm_list_inventory_spareparts()) p WHERE p->>'unit_cost' IS NOT NULL
),'Master cost exposed through legacy-compatible catalog');

SELECT pg_temp.actor(3);
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('request')) @>
  '{"can_receive":true,"estimated":null,"budget":null,"purchase":{"total":null,"has_evidence":false,"reference":null,"deviation":null}}'
  AND public.djm_get_procurement_evidence(pg_temp.get('purchase')) IS NULL
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.djm_get_procurement(pg_temp.get('request'))->'items') i WHERE i->>'unit_price' IS NOT NULL),
  'Receiver can see purchasing financial data');
SELECT pg_temp.put('line', (SELECT jsonb_build_object('id',i->>'purchase_line_id')
  FROM jsonb_array_elements(public.djm_get_procurement(pg_temp.get('request'))->'items') i WHERE i->>'unit'='pcs'));
SELECT pg_temp.reject('SELECT pg_temp.receive(56,8,pg_temp.id(21))','22023');
SELECT pg_temp.reject('SELECT pg_temp.receive(56,-1)','22023');
SELECT pg_temp.reject('SELECT pg_temp.receive(56,0.0001)','22023');
SELECT pg_temp.reject('SELECT pg_temp.receive(56,11)','DJ054');
SELECT pg_temp.put('receipt',pg_temp.receive(57,8));
SELECT pg_temp.check((pg_temp.receive(57,8)->>'id')::uuid=pg_temp.get('receipt'),'Receipt replay mismatch');
SELECT pg_temp.reject('SELECT pg_temp.receive(57,1)','22023');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('request')) @>
  '{"status":"partial","items":[{"unit":"pcs","received":"8.000","outstanding":"2.000","rack":"RAK-036 · Gudang utama"}]}'
  AND public.djm_get_inventory_stock(pg_temp.id(20)) @>
  '{"physical_stock":"8.000","available_stock":8,"movements":[{"type":"purchase_in","delta":"8.000","balance_before":"0.000",
    "balance_after":"8.000","source_table":"goods_receipt_lines","source_number":"GR-1"}]}','First receipt progress/stock mismatch');
SELECT pg_temp.reject('SELECT pg_temp.receive(58,3,revision=>1)','DJ054');
SELECT pg_temp.reject('SELECT pg_temp.receive(58,1)','DJ055');
SELECT pg_temp.put('second_receipt',pg_temp.receive(59,2,revision=>1));
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('request')) @>
  '{"status":"received","can_receive":false,"items":[{"unit":"pcs","received":"10.000","outstanding":"0.000"}]}'
  AND public.djm_get_inventory_stock(pg_temp.id(20)) @> '{"physical_stock":"10.000","available_stock":10}'
  AND jsonb_array_length(public.djm_get_inventory_stock(pg_temp.id(20))->'movements')=2,'Second receipt or stock history mismatch');
SELECT pg_temp.reject('SELECT pg_temp.receive(60,1,revision=>2)','DJ054');

SELECT pg_temp.actor(4);
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('request')) IS NULL
  AND jsonb_array_length(public.djm_list_procurements()->'rows')=0,'Unassigned Admin can read procurement');
SELECT pg_temp.reject('SELECT pg_temp.receive(60,1)','42501');
SELECT pg_temp.put('rejected',pg_temp.submit(61,'Pengajuan yang ditolak'));

SELECT pg_temp.actor(1);
SELECT pg_temp.reject('SELECT public.djm_post_purchase(pg_temp.id(37))','42501');
SELECT pg_temp.reject('SELECT public.djm_submit_invoice(pg_temp.id(39))','42501');
SELECT pg_temp.reject('SELECT public.djm_decide_procurement(pg_temp.id(62),pg_temp.get(''rejected''),1,false,NULL,NULL,NULL,NULL)','22023');
SELECT pg_temp.check((public.djm_decide_procurement(pg_temp.id(62),pg_temp.get('rejected'),1,false,NULL,NULL,NULL,'Stok perlu diperiksa')->>'id')::uuid
  =pg_temp.get('rejected'),'Owner rejection failed');
SELECT pg_temp.put('parallel',pg_temp.submit(63,'Konkurensi',pg_temp.authorization(),NULL,NULL,10,NULL));
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('parallel')) @>
  '{"status":"approved","decided_by":"Owner fixture","version":1,"can_buy":true,"can_decide":false}', 'Owner self-approval must be atomic');
SELECT pg_temp.reject('SELECT pg_temp.buy(64,pg_temp.get(''parallel''),11)','DJ052');

SELECT pg_temp.actor(2);
SELECT pg_temp.check((pg_temp.submit(64,'Konkurensi',NULL,pg_temp.get('parallel'),1,12,NULL)->>'id')::uuid=pg_temp.get('parallel'),
  'Revision created a new request');
SELECT pg_temp.reject('SELECT pg_temp.buy(65,pg_temp.get(''parallel''))','42501');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('parallel')) @>
  '{"status":"pending","version":2,"versions":[{"version":1,"decision":"approved"}]}','Revision lost the old approval or stayed authorized');

SELECT pg_temp.actor(1);
SELECT pg_temp.reject('SELECT public.djm_decide_procurement(pg_temp.id(65),pg_temp.get(''parallel''),1,true,110000,pg_temp.id(2),pg_temp.id(3),NULL)','DJ051');
SELECT pg_temp.check((public.djm_decide_procurement(pg_temp.id(65),pg_temp.get('parallel'),2,true,120000,pg_temp.id(2),pg_temp.id(3),NULL)->>'id')::uuid
  =pg_temp.get('parallel'),'Reapproval failed');
SELECT pg_temp.put('parallel_purchase',pg_temp.buy(66,pg_temp.get('parallel'),10,9000,10,'Jumlah aktual lebih rendah',2));
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('parallel'))->'purchase'->>'buyer'='Owner fixture',
  'Owner purchase did not record actual buyer');
SELECT pg_temp.actor(2);
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('parallel')) @> '{"estimated":null,"budget":null,"purchase":{"total":null,"has_evidence":false}}',
  'Previously assigned buyer can see Owner purchase finances');
RESET ROLE;

SELECT pg_temp.check((SELECT count(*) FROM djm.procurement_requests)=3 AND (SELECT count(*) FROM djm.procurement_versions)=4
  AND (SELECT count(*) FROM djm.audit_logs WHERE action='procurement_approved')=3
  AND (SELECT count(*) FROM djm.audit_logs WHERE action='procurement_rejected')=1
  AND (SELECT status FROM djm.purchases WHERE id=pg_temp.id(37))='draft'
  AND (SELECT purchase_kind FROM djm.purchases WHERE id=pg_temp.get('purchase'))='direct_for_service'
  AND (SELECT purchase_kind FROM djm.purchases WHERE id=pg_temp.get('parallel_purchase'))='restock'
  AND (SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(20))=10
  AND (SELECT status FROM djm.invoices WHERE id=pg_temp.id(39))='draft'
  AND (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=pg_temp.id(22))=2
  AND (SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(22))=2,
  'Audit mismatch, historical ledger changed, or legacy draft advanced');

SELECT djm.apply_stock_delta(pg_temp.id(21),9999999999999.999,'opening_stock','spareparts',pg_temp.id(21),'036:opening',pg_temp.id(1));
SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT pg_temp.put('rollback',pg_temp.submit(67,'Uji rollback',pg_temp.authorization(),NULL,NULL,1));
SELECT pg_temp.put('rollback_purchase',public.djm_record_procurement_purchase(
  pg_temp.id(68),pg_temp.get('rollback'),1,pg_temp.id(10),(now() AT TIME ZONE 'Asia/Jakarta')::date,'F-ROLLBACK',
  NULL,NULL,NULL,'Selisih terhadap perkiraan',(SELECT jsonb_agg(jsonb_build_object('item_id',i->>'id','qty',i->>'requested','unit_price',1000))
  FROM jsonb_array_elements(public.djm_get_procurement(pg_temp.get('rollback'))->'items') i)));
SELECT pg_temp.actor(3);
SELECT pg_temp.reject($receipt$
  SELECT public.djm_receive_procurement_goods(pg_temp.id(69),pg_temp.get('rollback'),pg_temp.get('rollback_purchase'),0,
    (SELECT jsonb_agg(jsonb_build_object('purchase_line_id',i->>'purchase_line_id','qty',i->>'purchased'))
    FROM jsonb_array_elements(public.djm_get_procurement(pg_temp.get('rollback'))->'items') i),NULL)
$receipt$,'22003');
RESET ROLE;
SELECT pg_temp.check((SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(20))=10
  AND (SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(21))=9999999999999.999
  AND (SELECT receiving_revision FROM djm.purchases WHERE id=pg_temp.get('rollback_purchase'))=0
  AND NOT EXISTS (SELECT 1 FROM djm.goods_receipts WHERE purchase_id=pg_temp.get('rollback_purchase'))
  AND NOT EXISTS (SELECT 1 FROM djm.command_requests WHERE request_key=pg_temp.id(69)),
  'Partial receipt transaction escaped rollback');
\ir 54_procurement_postflight_readonly.sql
SELECT 'PASS procurement roles, revisions, finance, legacy paths, receipt retry, 8+2 and Inventory 035';

