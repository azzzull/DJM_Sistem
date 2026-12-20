\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR inet_server_addr() NOT IN ('127.0.0.1'::inet,'::1'::inet) THEN
    RAISE EXCEPTION 'Stock Issue tests require a disposable loopback database';
  END IF;
END;
$$;
\ir ../migrations/20261207004000_040_pkb_estimation_stock_issue.sql

CREATE FUNCTION pg_temp.id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('04000000-0000-4000-a000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.check(ok boolean,message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%',message; END IF; END;
$$;
CREATE FUNCTION pg_temp.reject(stmt text,code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'Expected SQLSTATE %, but statement succeeded',code;
EXCEPTION WHEN OTHERS THEN IF SQLSTATE<>code THEN RAISE; END IF;
END;
$$;
CREATE FUNCTION pg_temp.actor(n integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('request.jwt.claim.sub',pg_temp.id(n)::text,false); END;
$$;
CREATE FUNCTION pg_temp.get(key text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT current_setting('djm_test.'||key)::uuid
$$;
CREATE FUNCTION pg_temp.put(key text,value text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('djm_test.'||key,value,false); END;
$$;
CREATE FUNCTION pg_temp.line(kind text,ref integer,qty numeric,price numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('kind',kind,'ref',pg_temp.id(ref),'qty',qty,'expected_price',price)
$$;
CREATE FUNCTION pg_temp.quote(key integer,job text,version integer,previous uuid,items jsonb,pkb integer DEFAULT 10,config uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.djm_issue_pkb_estimate(pg_temp.id(pkb),pg_temp.get(job),version,previous,pg_temp.id(key),'whatsapp',config,items)
$$;
CREATE FUNCTION pg_temp.decision(key integer,line text,outcome text DEFAULT 'approved',pkb integer DEFAULT 10) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_record_pkb_estimate_decision(pg_temp.id(pkb),pg_temp.get(line),pg_temp.id(key),outcome,'phone',clock_timestamp(),'Referensi uji')
$$;
CREATE FUNCTION pg_temp.post(key integer,line text,qty numeric,revision integer,issue uuid DEFAULT NULL,pkb integer DEFAULT 10) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_post_pkb_stock(pg_temp.id(pkb),pg_temp.get(line),issue,pg_temp.id(key),qty,revision,
    CASE WHEN issue IS NOT NULL THEN 'Part utuh diterima kembali' END)
$$;

INSERT INTO auth.users(id) SELECT pg_temp.id(n) FROM generate_series(1,3) n;
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active)
VALUES(pg_temp.id(1),'Owner fixture','owner',true),(pg_temp.id(2),'Admin fixture','admin',true),(pg_temp.id(3),'Nonaktif','admin',false);
INSERT INTO djm.customers(id,name) VALUES(pg_temp.id(7),'Pelanggan uji');
INSERT INTO djm.vehicle_brands(id,name) VALUES(pg_temp.id(8),'Pabrikan uji');
INSERT INTO djm.vehicle_models(id,brand_id,name) VALUES(pg_temp.id(9),pg_temp.id(8),'Model uji');
INSERT INTO djm.vehicles(id,current_plate,brand_id,model_id,production_year) VALUES(pg_temp.id(6),'B 40 FIX',pg_temp.id(8),pg_temp.id(9),2020);
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id)
VALUES(pg_temp.id(10),'PKB-QA-040',pg_temp.id(7),pg_temp.id(6)),(pg_temp.id(11),'PKB-QA-040-RACE',pg_temp.id(7),pg_temp.id(6)),
  (pg_temp.id(12),'PKB-QA-040-LEGACY',pg_temp.id(7),pg_temp.id(6));
INSERT INTO djm.mechanics(id,name) VALUES(pg_temp.id(13),'Mekanik uji');
INSERT INTO djm.rack_locations(id,code) VALUES(pg_temp.id(15),'R-040');
INSERT INTO djm.part_brands(id,name) VALUES(pg_temp.id(16),'Merek A'),(pg_temp.id(17),'Merek B');
INSERT INTO djm.spareparts(id,sku,name,unit,brand_id,part_number,rack_id,active,master_status,selling_price,price_set_by,price_set_at,procurement_method)
VALUES (pg_temp.id(20),'SKU-040-A','Filter uji','pcs',pg_temp.id(16),'P-A',pg_temp.id(15),true,'active',1000,pg_temp.id(1),now(),'stock'),
  (pg_temp.id(21),'SKU-040-B','Filter uji','pcs',pg_temp.id(17),'P-B',pg_temp.id(15),true,'active',2000,pg_temp.id(1),now(),'stock'),
  (pg_temp.id(22),'SKU-040-RACE','Part paralel','pcs',pg_temp.id(16),'P-R',pg_temp.id(15),true,'active',3000,pg_temp.id(1),now(),'stock');
SELECT djm.apply_stock_delta(id,CASE WHEN id=pg_temp.id(22) THEN 4 ELSE 10 END,'opening_stock','spareparts',id,
  'opening-stock:'||id,pg_temp.id(1)) FROM djm.spareparts WHERE id IN (pg_temp.id(20),pg_temp.id(21),pg_temp.id(22));
INSERT INTO djm.service_catalog(id,name,is_active,general_tariff)
VALUES(pg_temp.id(23),'Pasang filter',true,5000),(pg_temp.id(24),'Harga belum tersedia',true,NULL);
INSERT INTO djm.service_model_tariffs(service_id,model_id,tariff,confirmed_free) VALUES(pg_temp.id(23),pg_temp.id(9),7500,false);
INSERT INTO djm.vehicle_configurations(id,model_id,year_from,year_to,transmission)
VALUES (pg_temp.id(25),pg_temp.id(9),2019,2021,'manual'),(pg_temp.id(26),pg_temp.id(9),2022,2023,'automatic');
INSERT INTO djm.sparepart_vehicle_configurations(sparepart_id,configuration_id,verified)
VALUES (pg_temp.id(20),pg_temp.id(25),true),(pg_temp.id(21),pg_temp.id(25),false);

SELECT pg_temp.check(NOT has_function_privilege('anon','public.djm_get_pkb_estimation(uuid)','execute')
  AND NOT has_function_privilege('authenticated','public.djm_submit_invoice(uuid)','execute')
  AND NOT has_function_privilege('service_role','public.djm_submit_invoice(uuid)','execute')
  AND NOT has_table_privilege('authenticated','djm.pkb_stock_events','select,insert,update,delete'),
  'Public grants changed outside the scoped contract');

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('job',public.djm_save_workshop_record(pg_temp.id(10),pg_temp.id(30),'inspection',NULL,NULL,
  'Filter bocor',NULL,ARRAY[pg_temp.id(13)],ARRAY['Ganti filter'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.check(pg_temp.get('job')=(public.djm_get_pkb_estimation(pg_temp.id(10))#>>'{jobs,0,id}')::uuid,'Recommendation job not reused');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(32,'job',1,NULL,jsonb_build_array(pg_temp.line('labor',24,1,0))) $q$,'DJ070');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(33,'job',1,NULL,jsonb_build_array(pg_temp.line('labor',23,1,5000))) $q$,'40001');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(204,'job',1,NULL,jsonb_build_array(pg_temp.line('part',20,1,1000)),10,pg_temp.id(26)) $q$,'DJ076');
SELECT pg_temp.put('quote',pg_temp.quote(34,'job',1,NULL,jsonb_build_array(
  pg_temp.line('labor',23,1,7500),pg_temp.line('part',20,4,1000),pg_temp.line('part',21,1,2000)),10,pg_temp.id(25))->>'id');
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))#>>'{jobs,0,quotes,0,total}'='13500.00',
  'Wrong PKB model tariff or total');
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))::text NOT LIKE '%"unit_cost"%',
  'Cost exposed to Admin');
SELECT pg_temp.check((public.djm_get_pkb_estimation(pg_temp.id(10))#>'{jobs,0,quotes,0,lines}') @>
    jsonb_build_array(jsonb_build_object('sku','SKU-040-A','verified_fit',true),jsonb_build_object('sku','SKU-040-B','verified_fit',false)),
  'Verified PKB configuration must distinguish variants under the same model');
SELECT pg_temp.check(public.djm_list_service_jobs(pg_temp.id(10),0,20)#>>'{items,0,start_block}'='approval_required',
  'Issued offer granted premature job authorization');
RESET ROLE;
SELECT pg_temp.put('labor',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('quote') AND service_catalog_id=pg_temp.id(23)));
SELECT pg_temp.put('part_a',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('quote') AND sparepart_id=pg_temp.id(20)));
SELECT pg_temp.put('part_b',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('quote') AND sparepart_id=pg_temp.id(21)));
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.post(35,'part_a',1,1) $q$,'DJ071');
SELECT pg_temp.reject($q$ SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(36),'start',pg_temp.get('job'),2,NULL,NULL,NULL) $q$,'23514');
SELECT pg_temp.decision(37,'part_a');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(38,'part_a',1,1) $q$,'DJ071');
SELECT pg_temp.decision(39,'part_b','rejected');
SELECT pg_temp.decision(40,'labor');
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))#>>'{jobs,0,work_approved}'='true','Approved job not unblocked');
SELECT pg_temp.check(public.djm_list_service_jobs(pg_temp.id(10),0,20)#>>'{items,0,start_block}'='mechanic_required',
  'Approved job did not advance to mechanic assignment gate');
SELECT public.djm_save_workshop_task(pg_temp.id(10),pg_temp.id(201),'assign_job',pg_temp.get('job'),2,ARRAY[pg_temp.id(13)],NULL);
SELECT pg_temp.check(public.djm_save_service_job(pg_temp.id(10),pg_temp.id(202),'start',pg_temp.get('job'),3,NULL,NULL,NULL)->>'status'='in_progress',
  'Existing mechanic workflow could not start after item approval');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(41,'part_b',1,1) $q$,'DJ071');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*)=3 FROM djm.stock_movements),'Quote or approval mutated stock');
SELECT pg_temp.check((SELECT quoted_reference->>'source'='MODEL_SPECIFIC' AND unit_price=7500 FROM djm.estimate_lines WHERE id=pg_temp.get('labor')),
  'Model tariff snapshot did not retain source');
SET ROLE authenticated;
SELECT pg_temp.actor(3);
SELECT pg_temp.reject($q$ SELECT pg_temp.post(42,'part_a',1,1) $q$,'42501');
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.post(43,'part_a',5,1) $q$,'DJ072');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(44,'part_a',1,1,NULL,11) $q$,'P0002');
SELECT pg_temp.put('issue',pg_temp.post(45,'part_a',2,1)->>'id');
SELECT pg_temp.check(pg_temp.post(45,'part_a',2,1)->>'id'=pg_temp.get('issue')::text,'Posting retry changed issue UUID');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(46,'part_a',1,1) $q$,'40001');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(47,'part_a',3,2,pg_temp.get('issue')) $q$,'DJ072');
SELECT pg_temp.put('return',pg_temp.post(48,'part_a',1,2,pg_temp.get('issue'))->>'id');
SELECT pg_temp.check(pg_temp.post(48,'part_a',1,2,pg_temp.get('issue'))->>'id'=pg_temp.get('return')::text,'Return replay failed');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(49,'job',4,pg_temp.get('quote'),jsonb_build_array(pg_temp.line('part',21,2,2000))) $q$,'DJ077');
SELECT pg_temp.post(50,'part_a',1,3,pg_temp.get('issue'));
SELECT pg_temp.reject($q$ SELECT pg_temp.post(51,'part_a',1,4,pg_temp.get('issue')) $q$,'DJ072');
SELECT pg_temp.put('new_quote',pg_temp.quote(52,'job',4,pg_temp.get('quote'),jsonb_build_array(pg_temp.line('part',21,2,2000)))->>'id');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(53,'part_a',1,4) $q$,'DJ071');
SELECT pg_temp.check(public.djm_list_service_jobs(pg_temp.id(10),0,20)#>>'{items,0,start_block}'='approval_required',
  'Work in progress did not surface missing approval after revision');
SELECT pg_temp.reject($q$ SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(203),'progress',pg_temp.get('job'),5,NULL,NULL,'Uji') $q$,'23514');
RESET ROLE;
SELECT pg_temp.put('new_line',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('new_quote')));
SELECT pg_temp.check((SELECT status='superseded' FROM djm.estimate_versions WHERE id=pg_temp.get('quote'))
  AND (SELECT outcome='rejected' FROM djm.pkb_estimate_decisions WHERE line_id=pg_temp.get('part_b'))
  AND (SELECT sparepart_id=pg_temp.id(20) AND qty=4 FROM djm.estimate_lines WHERE id=pg_temp.get('part_a')),
  'Revision discarded the original SKU, authorized quantity, or decision history');
SELECT pg_temp.reject($q$ UPDATE djm.estimate_lines SET qty=1 WHERE id=pg_temp.get('part_a') $q$,'55000');
SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT pg_temp.reject($q$ SELECT pg_temp.post(54,'new_line',1,1) $q$,'DJ071');
SELECT pg_temp.decision(55,'new_line');
SELECT pg_temp.post(56,'new_line',1,1);
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))#>>'{jobs,0,quotes,0,lines,0,stock,remaining}'='1.000',
  'Remaining quantity is wrong after partial issue');
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))#>>'{jobs,0,quotes,0,lines,0,verified_fit}'='false',
  'Unknown vehicle configuration invented a confirmed fit');
RESET ROLE;
SELECT pg_temp.check((SELECT on_hand=10 FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(20))
  AND (SELECT on_hand=9 FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(21))
  AND (SELECT count(*)=4 FROM djm.pkb_stock_events),'SKU stock or audit count mismatch');

-- Legacy invoice RPC remains revoked and the stock boundary also rejects any invoice write for a 040 PKB.
INSERT INTO djm.invoices(id,invoice_number,invoice_kind,service_order_id) VALUES(pg_temp.id(57),'INV-QA-040','service',pg_temp.id(10));
INSERT INTO djm.invoice_lines(id,invoice_id,item_type,source_type,sparepart_id,description_snapshot,qty,unit_price_snapshot)
VALUES(pg_temp.id(58),pg_temp.id(57),'part','inventory',pg_temp.id(21),'Filter uji',1,2000);
SELECT pg_temp.reject($q$ SELECT djm.apply_stock_delta(pg_temp.id(21),-1,'service_out','invoice_lines',pg_temp.id(58),'invoice-040-test',pg_temp.id(1)) $q$,'DJ078');
SELECT pg_temp.check((SELECT on_hand=9 FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(21)), 'Duplicate invoice affected stock');

INSERT INTO djm.suppliers(id,name) VALUES(pg_temp.id(59),'Pemasok 040');
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('request',public.djm_save_procurement_request(pg_temp.id(211),NULL,NULL,pg_temp.id(59),
  'PKB-QA-040','Restock uji 036',NULL,NULL,jsonb_build_array(jsonb_build_object('sparepart_id',pg_temp.id(20),'qty',2,'unit','pcs')),NULL)->>'id');
SELECT pg_temp.actor(1);
SELECT public.djm_decide_procurement(pg_temp.id(212),pg_temp.get('request'),1,true,10000,pg_temp.id(2),pg_temp.id(2),NULL);
SELECT pg_temp.actor(2);
SELECT pg_temp.put('purchase',public.djm_record_procurement_purchase(pg_temp.id(213),pg_temp.get('request'),1,pg_temp.id(59),
  (now() AT TIME ZONE 'Asia/Jakarta')::date,'FAKTUR-040',NULL,NULL,NULL,NULL,
  jsonb_build_array(jsonb_build_object('item_id',public.djm_get_procurement(pg_temp.get('request'))#>>'{items,0,id}',
    'qty',2,'unit_price',700)))->>'id');
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.id(20))->>'physical_stock'='10.000','Procurement recorded stock before actual receipt');
SELECT pg_temp.put('buy_line',public.djm_get_procurement(pg_temp.get('request'))#>>'{items,0,purchase_line_id}');
SELECT public.djm_receive_procurement_goods(pg_temp.id(214),pg_temp.get('request'),pg_temp.get('purchase'),0,
  jsonb_build_array(jsonb_build_object('purchase_line_id',pg_temp.get('buy_line'),'qty',2)),NULL);
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.id(20))->>'physical_stock'='12.000'
  AND public.djm_get_inventory_stock(pg_temp.id(21))->>'physical_stock'='9.000','036 receipt did not update its exact SKU independently');
RESET ROLE;

-- Prepare two approved PKBs competing for four pieces of the same SKU in separate sessions.
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('race_job_a',public.djm_save_workshop_record(pg_temp.id(11),pg_temp.id(61),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Kebutuhan paralel A'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.put('race_job_b',public.djm_save_workshop_record(pg_temp.id(12),pg_temp.id(62),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Kebutuhan paralel B'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.put('race_quote_a',pg_temp.quote(63,'race_job_a',1,NULL,jsonb_build_array(pg_temp.line('part',22,4,3000)),11)->>'id');
SELECT pg_temp.put('race_quote_b',pg_temp.quote(64,'race_job_b',1,NULL,jsonb_build_array(pg_temp.line('part',22,4,3000)),12)->>'id');
RESET ROLE;
SELECT pg_temp.put('race_line_a',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('race_quote_a')));
SELECT pg_temp.put('race_line_b',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('race_quote_b')));
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.decision(65,'race_line_a','approved',11);
SELECT pg_temp.decision(66,'race_line_b','approved',12);
RESET ROLE;
SELECT 'PASS 040 diagnosis UUID, model pricing, per-line approval, exact SKU, partial use, retry, return, revision and invoice guard';
