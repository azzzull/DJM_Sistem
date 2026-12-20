\set ON_ERROR_STOP on
SELECT pg_temp.check(current_setting('djm_test.inv01',true)='fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),'Gunakan fixture loopback');
\ir ../migrations/20261220004400_044_phase_a_pkb_procurement.review.sql

BEGIN;
SELECT pg_temp.check(NOT has_function_privilege('anon','public.djm_save_pkb_non_stock(uuid,uuid,uuid,integer,uuid,text,jsonb)','execute')
  AND NOT has_function_privilege('service_role','public.djm_save_pkb_non_stock(uuid,uuid,uuid,integer,uuid,text,jsonb)','execute')
  AND NOT has_table_privilege('authenticated','djm.pkb_non_stock_items','select,insert,update,delete')
  AND NOT has_table_privilege('authenticated','djm.pkb_non_stock_invoice_ready','select'),'ACL barang non-stok bocor');
UPDATE djm.vehicles SET vehicle_configuration_id=pg_temp.id(25) WHERE id=pg_temp.id(6);
INSERT INTO djm.sparepart_vehicle_configurations(sparepart_id,configuration_id,verified) VALUES (pg_temp.id(22),pg_temp.id(26),true);
UPDATE djm.spareparts SET category='Coolant' WHERE id=pg_temp.id(21);
CREATE TEMP TABLE before_phase_a AS SELECT (SELECT count(*) FROM djm.stock_movements) AS movements,
  (SELECT count(*) FROM djm.spareparts) AS sku_count;

CREATE FUNCTION pg_temp.non_stock(k integer,j text,i text,v integer,a text,d jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_pkb_non_stock(pg_temp.id(10),pg_temp.get(j),CASE WHEN i IS NOT NULL THEN pg_temp.get(i) END,v,pg_temp.id(k),a,d)
$$;
CREATE FUNCTION pg_temp.non_line(i text,qty numeric DEFAULT 2,price numeric DEFAULT 20000) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('kind','non_stock','ref',pg_temp.get(i),'qty',qty,'expected_price',price)
$$;
CREATE FUNCTION pg_temp.actual_buy(cost numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('unit_cost',cost,'date',(now() AT TIME ZONE 'Asia/Jakarta')::date,'seller','Toko Uji','reference','NOTA-044')
$$;

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('phase_job',public.djm_save_workshop_record(pg_temp.id(10),pg_temp.id(601),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Pekerjaan Phase A'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.put('phase_other',public.djm_save_workshop_record(pg_temp.id(10),pg_temp.id(602),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Pekerjaan Pembanding'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(603,'phase_other',1,NULL,jsonb_build_array(pg_temp.line('part',22,1,3000)
  ||'{"fitment_confirmed":true}'),10,pg_temp.id(25)) $q$,'DJ086');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(604,'phase_other',1,NULL,jsonb_build_array(pg_temp.line('part',21,1,2000)
  ||'{"fitment_confirmed":true}'),10,pg_temp.id(25)) $q$,'DJ088');
RESET ROLE;
UPDATE djm.spareparts SET category=NULL WHERE id=pg_temp.id(21);
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(604,'phase_other',1,NULL,jsonb_build_array(pg_temp.line('part',21,1,2000)),10,pg_temp.id(25)) $q$,'DJ079');
SELECT pg_temp.put('phase_fit_quote',pg_temp.quote(605,'phase_other',1,NULL,jsonb_build_array(pg_temp.line('part',20,1,1000),
  pg_temp.line('part',21,1,2000)||'{"fitment_confirmed":true}'),10,pg_temp.id(25))->>'id');
SELECT pg_temp.put('phase_install',pg_temp.non_stock(606,'phase_job',NULL,NULL,'add','{"label":"Klip khusus","qty":2,"unit":"pcs"}')->>'id');
SELECT pg_temp.put('phase_return',pg_temp.non_stock(607,'phase_job',NULL,NULL,'add','{"label":"Komponen sekali pakai","qty":2,"unit":"pcs"}')->>'id');
SELECT pg_temp.put('phase_cancel',pg_temp.non_stock(608,'phase_job',NULL,NULL,'add','{"label":"Komponen batal","qty":1,"unit":"pcs"}')->>'id');
SELECT pg_temp.reject($q$ SELECT pg_temp.non_stock(609,'phase_job','phase_install',1,'authorize','{"selling_price":20000,"budget":30000}') $q$,'42501');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(610,'phase_job',1,NULL,jsonb_build_array(pg_temp.non_line('phase_install')),10,pg_temp.id(25)) $q$,'DJ087');
SELECT pg_temp.actor(1);
SELECT pg_temp.non_stock(609,'phase_job','phase_install',1,'authorize','{"selling_price":20000,"budget":30000}');
SELECT pg_temp.non_stock(611,'phase_job','phase_return',1,'authorize','{"selling_price":20000,"budget":30000}');
SELECT pg_temp.put('phase_request', public.djm_save_procurement_request(pg_temp.id(612),NULL,NULL,NULL,NULL,'Restock tanpa harga',NULL,NULL,
  jsonb_build_array(jsonb_build_object('sparepart_id',pg_temp.id(20),'qty',1,'unit','pcs')),NULL)->>'id');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('phase_request'))->>'decision'='pending','Permintaan Owner tanpa harga melewati inbox');
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.non_stock(613,'phase_job','phase_install',2,'buy',pg_temp.actual_buy(8000)) $q$,'DJ087');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(613,'phase_other',2,pg_temp.get('phase_fit_quote'),jsonb_build_array(pg_temp.non_line('phase_install')),10,pg_temp.id(25)) $q$,'DJ087');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(610,'phase_job',1,NULL,jsonb_build_array(pg_temp.non_line('phase_install',2,1)),10,pg_temp.id(25)) $q$,'40001');
SELECT pg_temp.put('phase_quote',pg_temp.quote(610,'phase_job',1,NULL,jsonb_build_array(pg_temp.non_line('phase_install'),pg_temp.non_line('phase_return')),10,pg_temp.id(25))->>'id');
RESET ROLE;
SELECT pg_temp.put('phase_install_line',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('phase_quote') AND non_stock_item_id=pg_temp.get('phase_install')));
SELECT pg_temp.put('phase_return_line',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('phase_quote') AND non_stock_item_id=pg_temp.get('phase_return')));
SELECT pg_temp.put('phase_old_unknown',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('phase_fit_quote') AND sparepart_id=pg_temp.id(21)));
SELECT pg_temp.put('phase_old_verified',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('phase_fit_quote') AND sparepart_id=pg_temp.id(20)));
SELECT set_config('djm_test.phase_stock_revision',(SELECT revision::text FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(20)),true) AS _ \gset
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.decision(626,'phase_old_verified');
RESET ROLE;
DELETE FROM djm.sparepart_vehicle_configurations WHERE sparepart_id=pg_temp.id(21);
INSERT INTO djm.sparepart_vehicle_configurations(sparepart_id,configuration_id,verified) VALUES (pg_temp.id(21),pg_temp.id(26),true);
UPDATE djm.sparepart_vehicle_configurations SET configuration_id=pg_temp.id(26) WHERE sparepart_id=pg_temp.id(20);
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.decision(614,'phase_old_unknown') $q$,'DJ086');
SELECT pg_temp.reject($q$ SELECT public.djm_post_pkb_stock(pg_temp.id(10),pg_temp.get('phase_old_verified'),NULL,
  pg_temp.id(627),1,current_setting('djm_test.phase_stock_revision')::bigint,NULL,true) $q$,'DJ086');
SELECT pg_temp.decision(615,'phase_install_line');
SELECT pg_temp.decision(616,'phase_return_line');
SELECT pg_temp.reject($q$ SELECT pg_temp.non_stock(613,'phase_job','phase_install',2,'buy',pg_temp.actual_buy(16000)) $q$,'22023');
SELECT pg_temp.reject($q$ SELECT pg_temp.non_stock(625,'phase_job','phase_install',2,'adjust_budget','{"budget":32000,"note":"Anggaran diperiksa"}') $q$,'42501');
SELECT pg_temp.actor(1);
SELECT pg_temp.non_stock(625,'phase_job','phase_install',2,'adjust_budget','{"budget":32000,"note":"Anggaran diperiksa"}');
SELECT pg_temp.actor(2);
SELECT pg_temp.non_stock(613,'phase_job','phase_install',3,'buy',pg_temp.actual_buy(16000));
SELECT pg_temp.check(pg_temp.non_stock(613,'phase_job','phase_install',3,'buy',pg_temp.actual_buy(16000))->>'id'=pg_temp.get('phase_install')::text,'Pembelian kehilangan UUID saat retry');
SELECT pg_temp.non_stock(617,'phase_job','phase_return',2,'buy',pg_temp.actual_buy(10000));
SELECT pg_temp.reject($q$ SELECT pg_temp.non_stock(618,'phase_job','phase_install',4,'install','{}') $q$,'DJ087');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(619,'phase_job',2,pg_temp.get('phase_quote'),jsonb_build_array(pg_temp.non_line('phase_install')),10,pg_temp.id(25)) $q$,'DJ087');
SELECT public.djm_save_workshop_task(pg_temp.id(10),pg_temp.id(620),'assign_job',pg_temp.get('phase_job'),2,ARRAY[pg_temp.id(13)],NULL);
SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(621),'start',pg_temp.get('phase_job'),3,NULL,NULL,NULL);
SELECT pg_temp.reject($q$ SELECT public.djm_complete_pkb_job(pg_temp.id(10),pg_temp.id(622),pg_temp.get('phase_job'),4,
  pg_temp.get('phase_quote'),NULL,'[]') $q$,'DJ087');
SELECT pg_temp.non_stock(618,'phase_job','phase_install',4,'install','{}');
SELECT pg_temp.non_stock(623,'phase_job','phase_return',3,'return','{"refund":18000,"note":"Penjual sudah menerima barang"}');
SELECT pg_temp.non_stock(624,'phase_job','phase_cancel',1,'cancel','{"note":"Tidak diperlukan"}');
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))::text LIKE '%NOTA-044%', 'Detail PKB kehilangan audit biaya dan penjual');
SELECT public.djm_complete_pkb_job(pg_temp.id(10),pg_temp.id(622),pg_temp.get('phase_job'),4,pg_temp.get('phase_quote'),NULL,'[]');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*)=1 AND sum(line_total)=40000 AND sum(unit_cost)=16000
  FROM djm.pkb_non_stock_invoice_ready WHERE service_order_id=pg_temp.id(10))
  AND (SELECT count(*)=1 FROM djm.audit_logs WHERE entity_id=pg_temp.get('phase_install') AND action='pkb_non_stock_buy')
  AND (SELECT movements=(SELECT count(*) FROM djm.stock_movements) AND sku_count=(SELECT count(*) FROM djm.spareparts) FROM before_phase_a),
  'UUID, biaya, kesiapan tagihan atau isolasi stok tidak sesuai');
ROLLBACK;
SELECT 'PASS 044 Phase A: fitment, izin, permintaan tanpa biaya, ACC item, retry, pembelian, instalasi, pembatalan, retur, dan sumber tagihan';
