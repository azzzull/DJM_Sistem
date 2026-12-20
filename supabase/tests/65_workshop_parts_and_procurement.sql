\set ON_ERROR_STOP on
SELECT pg_temp.check(current_setting('djm_test.inv01',true) = 'fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet), 'Gunakan fixture loopback');
CREATE TEMP TABLE before_workshop_upgrade AS TABLE old_data;
\ir ../migrations/20261210004200_042_workshop_parts_and_procurement.sql
SELECT pg_temp.check((SELECT snapshot FROM before_workshop_upgrade) = (SELECT snapshot FROM old_data),
  '042 rewrote historic vehicle, approval, quote or stock records');
SELECT pg_temp.check(NOT has_function_privilege('anon','public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text,boolean)','execute')
  AND NOT has_function_privilege('service_role','public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb,text)','execute'),
  'New mutation overload leaked beyond authenticated staff');

BEGIN;
CREATE FUNCTION pg_temp.oil(spec text, price numeric, opening numeric DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('brand_id',pg_temp.id(16),'part_number',NULL,'unit','botol','specification',spec,
    'procurement_method','stock','rack_id',pg_temp.id(15),'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb,
    'selling_price',price,'opening_stock',opening,'opening_verified',opening IS NOT NULL)
$$;
SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT pg_temp.reject($q$ SELECT public.djm_register_sparepart_configurations(pg_temp.id(401),'Seri nyata','Oli Kemasan',
  jsonb_build_array(pg_temp.oil('5W-30 API SP',50000))) $q$,'DJ081');
SELECT pg_temp.reject($q$ SELECT public.djm_register_sparepart_configurations(pg_temp.id(401),'Seri nyata','Oli Kemasan',
  jsonb_build_array(pg_temp.oil('5W-30 API SP 2 L',50000,1.5))) $q$,'DJ080');
SELECT pg_temp.reject($q$ SELECT public.djm_register_sparepart_configurations(pg_temp.id(401),'Seri nyata','Oli Kemasan',
  jsonb_build_array(pg_temp.oil('5W-30 API SP 1 L',50000),pg_temp.oil('5w-30 api sp 1l',50000))) $q$,'23505');
SELECT set_config('djm_test.oil_catalog',public.djm_register_sparepart_configurations(pg_temp.id(402),'Seri nyata','Oli Kemasan',
  jsonb_build_array(pg_temp.oil('5W-30 API SP 1 L',50000,2),pg_temp.oil('5W-30 API SP 4 L',150000)))::text,true) AS _ \gset
SELECT pg_temp.put('oil_one',current_setting('djm_test.oil_catalog')::jsonb#>>'{items,0,id}');
SELECT pg_temp.put('oil_four',current_setting('djm_test.oil_catalog')::jsonb#>>'{items,1,id}');
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SELECT pg_temp.check((SELECT count(DISTINCT sku)=2 AND count(DISTINCT variant_key)=2 AND count(part_number)=0
  FROM djm.spareparts WHERE id IN (pg_temp.get('oil_one'),pg_temp.get('oil_four'))), 'Packaging had duplicate SKU or required a counterfeit part number');

CREATE FUNCTION pg_temp.oil_request(v_key integer,qty numeric,supplier uuid DEFAULT NULL,p_authorization jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_procurement_request(pg_temp.id(v_key),NULL,NULL,supplier,'PKB-QA-040','Oli habis',NULL,NULL,
    jsonb_build_array(jsonb_build_object('sparepart_id',pg_temp.get('oil_four'),'qty',qty,'unit','botol')),p_authorization)
$$;
CREATE FUNCTION pg_temp.local_buy(v_key integer,qty numeric,request uuid DEFAULT pg_temp.get('oil_request'),seller text DEFAULT 'Bengkel Tetangga') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_record_procurement_purchase(pg_temp.id(v_key),request,1,NULL,
    (now() AT TIME ZONE 'Asia/Jakarta')::date,'NOTA-042',NULL,NULL,NULL,'Jumlah aktual',
    jsonb_build_array(jsonb_build_object('item_id',public.djm_get_procurement(request)#>>'{items,0,id}',
      'qty',qty,'unit_price',90000)),seller)
$$;
CREATE FUNCTION pg_temp.local_receive(v_key integer,qty numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_receive_procurement_goods(pg_temp.id(v_key),pg_temp.get('oil_request'),pg_temp.get('oil_buy'),0,
    jsonb_build_array(jsonb_build_object('purchase_line_id',pg_temp.get('oil_buy_line'),'qty',qty)),'Botol utuh')
$$;

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.oil_request(403,1.5) $q$,'DJ080');
SELECT pg_temp.put('oil_request',pg_temp.oil_request(404,2)->>'id');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('oil_request'))->>'decision'='pending','Admin bypassed ACC');
SELECT pg_temp.reject($q$ SELECT public.djm_decide_procurement(pg_temp.id(405),pg_temp.get('oil_request'),1,true,200000,
  pg_temp.id(2),pg_temp.id(2),NULL) $q$,'42501');
SELECT pg_temp.reject($q$ SELECT pg_temp.local_buy(406,2) $q$,'42501');
SELECT pg_temp.actor(1);
SELECT public.djm_decide_procurement(pg_temp.id(405),pg_temp.get('oil_request'),1,true,200000,pg_temp.id(2),pg_temp.id(2),NULL);
SELECT pg_temp.put('oil_owner_request',pg_temp.oil_request(407,1,pg_temp.id(59),jsonb_build_object(
  'budget',100000,'buyer_id',pg_temp.id(1),'receiver_id',pg_temp.id(1)))->>'id');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('oil_owner_request'))->>'decision'='approved','Owner self-approval broke');
SELECT pg_temp.reject($q$ SELECT pg_temp.local_buy(408,1,pg_temp.get('oil_owner_request')) $q$,'DJ052');
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.local_buy(406,1.5) $q$,'DJ080');
SELECT pg_temp.put('oil_buy',pg_temp.local_buy(406,2)->>'id');
SELECT pg_temp.check(pg_temp.local_buy(406,2)->>'id'=pg_temp.get('oil_buy')::text,'Purchase replay duplicated or lost seller');
SELECT pg_temp.reject($q$ SELECT pg_temp.local_buy(406,2,pg_temp.get('oil_request'),'Penjual berbeda') $q$,'22023');
SELECT pg_temp.check((public.djm_get_inventory_stock(pg_temp.get('oil_four'))->>'physical_stock')::numeric=0,'Recording purchase already changed stock');
SELECT pg_temp.put('oil_buy_line',public.djm_get_procurement(pg_temp.get('oil_request'))#>>'{items,0,purchase_line_id}');
SELECT pg_temp.reject($q$ SELECT pg_temp.local_receive(409,1.5) $q$,'DJ080');
SELECT pg_temp.put('oil_receipt',pg_temp.local_receive(410,2)->>'id');
SELECT pg_temp.check(pg_temp.local_receive(410,2)->>'id'=pg_temp.get('oil_receipt')::text,'Receipt replay changed ID');
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.get('oil_four'))->>'physical_stock'='2.000'
  AND public.djm_get_inventory_stock(pg_temp.get('oil_one'))->>'physical_stock'='2.000','Variant balances were merged or receipt posted twice');
RESET ROLE;
SELECT pg_temp.check((SELECT p.buyer_id=pg_temp.id(2) AND p.supplier_id IS NULL AND p.procurement_supplier_name='Bengkel Tetangga'
  AND p.supplier_reference='NOTA-042' AND l.cost_unit=90000 AND l.sparepart_id=pg_temp.get('oil_four')
  AND p.service_order_id=pg_temp.id(10)
  FROM djm.purchases p JOIN djm.purchase_lines l ON l.purchase_id=p.id WHERE p.id=pg_temp.get('oil_buy'))
  AND (SELECT selling_price=150000 FROM djm.spareparts WHERE id=pg_temp.get('oil_four'))
  AND (SELECT count(*)=1 FROM djm.stock_movements WHERE sparepart_id=pg_temp.get('oil_four') AND movement_type='purchase_in'),
  'Actual seller, buyer, evidence, cost, PKB or sale price differs');

CREATE FUNCTION pg_temp.oil_quote(v_key integer,qty numeric,confirmed boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT pg_temp.quote(v_key,'oil_job',1,NULL,jsonb_build_array(jsonb_build_object('kind','part',
    'ref',pg_temp.get('oil_four'),'qty',qty,'expected_price',150000,'fitment_confirmed',confirmed)))
$$;
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('oil_job',public.djm_save_workshop_record(pg_temp.id(10),pg_temp.id(412),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Oli diminta'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.reject($q$ SELECT pg_temp.oil_quote(413,1,false) $q$,'DJ079');
SELECT pg_temp.reject($q$ SELECT pg_temp.oil_quote(413,1.5,true) $q$,'DJ080');
SELECT pg_temp.put('oil_quote',pg_temp.oil_quote(413,1,true)->>'id');
RESET ROLE;
SELECT pg_temp.put('oil_line',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('oil_quote')));
SELECT pg_temp.check((SELECT quoted_reference @> jsonb_build_object('verified_fit',false,'pkb_fitment_confirmation',
  jsonb_build_object('configuration_id',NULL,'actor_id',pg_temp.id(2))) FROM djm.estimate_lines WHERE id=pg_temp.get('oil_line'))
  AND NOT EXISTS(SELECT 1 FROM djm.sparepart_vehicle_configurations WHERE sparepart_id=pg_temp.get('oil_four')),
  'Contextual confirmation mislabeled or changed Master Fitment');
UPDATE djm.vehicles SET production_year=2021 WHERE id=pg_temp.id(6);
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.post(414,'oil_line',1,1) $q$,'DJ071');
SELECT pg_temp.reject($q$ SELECT pg_temp.decision(415,'oil_line') $q$,'DJ079');
RESET ROLE;
UPDATE djm.vehicles SET production_year=2020 WHERE id=pg_temp.id(6);
SET ROLE authenticated;
SELECT pg_temp.decision(415,'oil_line');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(414,'oil_line',0.5,1) $q$,'DJ080');
SELECT pg_temp.put('oil_issue',pg_temp.post(414,'oil_line',1,1)->>'id');
SELECT pg_temp.post(416,'oil_line',1,2,pg_temp.get('oil_issue'));
-- Existing approved quote retains its decision and requires contextual evidence for subsequent issue.
SELECT pg_temp.reject($q$ SELECT pg_temp.post(417,'new_line',1,2) $q$,'DJ079');
SELECT pg_temp.put('legacy_issue',public.djm_post_pkb_stock(pg_temp.id(10),pg_temp.get('new_line'),NULL,pg_temp.id(417),1,2,NULL,true)->>'id');
RESET ROLE;
SELECT pg_temp.check(EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id=pg_temp.get('legacy_issue')
  AND action='pkb_issue_fitment_confirmed' AND actor_user_id=pg_temp.id(2))
  AND (SELECT count(*)=3 FROM djm.stock_movements WHERE sparepart_id=pg_temp.get('oil_four'))
  AND (SELECT on_hand=2 FROM djm.stock_balances WHERE sparepart_id=pg_temp.get('oil_four')),
  'Legacy issue lacked evidence or oil receipt, issue and return did not balance');
ROLLBACK;
SELECT 'PASS 042 whole packaging, distinct SKU balances, approved occasional purchase, receipt replay, contextual approval, stock and return';
