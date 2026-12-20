\set ON_ERROR_STOP on

-- Jalankan sesudah fixture 61 pada sesi lokal yang sama. Snapshot 040 sudah memiliki keputusan dan mutasi.
SELECT pg_temp.check(current_setting('djm_test.inv01',true) = 'fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet), 'Gunakan database fixture loopback');

CREATE TEMP VIEW old_data AS
  SELECT jsonb_build_object(
    'vehicles', (SELECT jsonb_agg(to_jsonb(t)-'vehicle_configuration_id' ORDER BY id) FROM djm.vehicles t),
    'ownership', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.vehicle_ownership_history t),
    'service_orders', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.service_orders t),
    'estimates', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.estimate_versions t),
    'lines', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.estimate_lines t),
    'decisions', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.pkb_estimate_decisions t),
    'stock', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.stock_movements t),
    'stock_events', (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.pkb_stock_events t)
  ) AS snapshot;
CREATE TEMP TABLE before_upgrade AS TABLE old_data;

\ir ../migrations/20261208004100_041_registered_vehicle_service_tariff.sql

SELECT pg_temp.check((SELECT snapshot FROM before_upgrade) = (SELECT snapshot FROM old_data)
  AND NOT EXISTS (SELECT 1 FROM djm.vehicles WHERE vehicle_configuration_id IS NOT NULL),
  'Upgrade changed existing records or inferred historical configurations');
SELECT pg_temp.check(NOT has_table_privilege('authenticated','djm.service_configuration_tariffs','select,insert,update,delete')
  AND NOT has_function_privilege('anon','public.djm_resolve_service_tariff(uuid,uuid,uuid)','execute')
  AND NOT has_function_privilege('service_role','public.djm_save_service_catalog(uuid,uuid,integer,text,text,text,boolean,numeric,boolean,jsonb,jsonb)','execute'),
  'Private tarifs must be accessible via staff RPC only');

BEGIN;
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES(pg_temp.id(6),pg_temp.id(7),'2020-01-01');
INSERT INTO djm.vehicle_models(id,brand_id,name) VALUES(pg_temp.id(301),pg_temp.id(8),'Model pembanding');
INSERT INTO djm.vehicle_configurations(id,model_id,year_from,year_to,engine_code,transmission)
VALUES (pg_temp.id(302),pg_temp.id(9),2019,2021,'041-AT','automatic'),
  (pg_temp.id(303),pg_temp.id(301),2019,2021,'041-MT','manual');
INSERT INTO djm.service_catalog(id,name,is_active,general_tariff) VALUES(pg_temp.id(304),'Jasa tarif umum saja',true,7000);

CREATE FUNCTION pg_temp.register_config(v_key integer, config integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_register_vehicle_checked(pg_temp.id(7),pg_temp.id(8),pg_temp.id(v_key),pg_temp.id(9),
    'B 41 FIX','VIN 041','SERIAL 041',2020,'Biru',true,pg_temp.id(config))
$$;
CREATE FUNCTION pg_temp.save_tariff(v_key integer, v_version integer, v_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_service_catalog(pg_temp.id(v_key),pg_temp.id(23),v_version,'Pasang filter','Perawatan',NULL,true,
    5000,false,jsonb_build_array(jsonb_build_object('model_id',pg_temp.id(9),'tariff',7500,'confirmed_free',false)),
    CASE WHEN v_amount IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
      'configuration_id',pg_temp.id(25),'tariff',v_amount,'confirmed_free',v_amount=0)) END)
$$;

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.check((public.djm_list_customer_vehicles(pg_temp.id(7))->0->'configuration') = 'null'::jsonb
  AND (public.djm_get_pkb_estimation(pg_temp.id(10))->'configuration') = 'null'::jsonb,
  'Legacy vehicle must remain explicitly unverified');
SELECT pg_temp.reject($q$ SELECT pg_temp.register_config(310,303) $q$,'DJ076');
SELECT pg_temp.reject($q$ SELECT pg_temp.register_config(310,26) $q$,'DJ076');
SELECT pg_temp.put('registered',pg_temp.register_config(310,302)->>'vehicle_id');
SELECT pg_temp.check((pg_temp.register_config(310,302)->>'vehicle_id')::uuid = pg_temp.get('registered'), 'Vehicle registration replay changed UUID');
SELECT pg_temp.reject($q$ SELECT pg_temp.register_config(310,25) $q$,'22023');
SELECT pg_temp.check(public.djm_get_vehicle_detail(pg_temp.get('registered'))#>>'{configuration,id}' = pg_temp.id(302)::text
  AND public.djm_get_vehicle_detail(pg_temp.get('registered'))->>'engine_number' = 'SERIAL 041',
  'Vehicle config and actual engine serial must survive registration independently');

SELECT pg_temp.reject($q$ SELECT public.djm_update_vehicle_details(pg_temp.get('registered'),1,pg_temp.id(8),pg_temp.id(9),2023,'Biru',pg_temp.id(302)) $q$,'DJ076');
SELECT pg_temp.check(public.djm_update_vehicle_details(pg_temp.get('registered'),1,pg_temp.id(8),pg_temp.id(9),2020,'Biru',pg_temp.id(25))->>'vehicle_id'
  = pg_temp.get('registered')::text,'Vehicle edit replaced the vehicle');
SELECT pg_temp.check(public.djm_get_vehicle_detail(pg_temp.get('registered')) @> jsonb_build_object(
  'plate','B 41 FIX','chassis_number','VIN 041','engine_number','SERIAL 041','configuration',jsonb_build_object('id',pg_temp.id(25))),
  'Vehicle edit changed plate, VIN or engine serial');
SELECT public.djm_update_vehicle_details(pg_temp.get('registered'),2,pg_temp.id(8),pg_temp.id(9),2022,'Biru');
SELECT pg_temp.check(public.djm_get_vehicle_detail(pg_temp.get('registered'))->'configuration' = 'null'::jsonb,
  'Legacy details RPC retained a mismatched configuration');

SELECT public.djm_update_vehicle_details(pg_temp.id(6),1,pg_temp.id(8),pg_temp.id(9),2020,NULL,pg_temp.id(25));
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10)) @> jsonb_build_object('vehicle_id',pg_temp.id(6),
  'brand_id',pg_temp.id(8),'model_id',pg_temp.id(9),'configuration',jsonb_build_object('id',pg_temp.id(25))),
  'PKB failed to resolve existing registered vehicle UUID and configuration');
SELECT pg_temp.check(public.djm_list_customer_vehicles(pg_temp.id(7)) @> jsonb_build_array(jsonb_build_object(
  'vehicle_id',pg_temp.id(6),'configuration',jsonb_build_object('id',pg_temp.id(25)))), 'PKB picker failed to resolve registered configuration');
SELECT pg_temp.reject($q$ SELECT pg_temp.save_tariff(311,1,9500) $q$,'42501');
SELECT pg_temp.reject($q$ SELECT public.djm_save_vehicle_configuration(pg_temp.id(329),pg_temp.id(25),pg_temp.id(9),1,'{}') $q$,'42501');
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.id(23),pg_temp.id(9),pg_temp.id(25))
  @> '{"tariff":"7500.00","source":"MODEL_SPECIFIC"}', 'Configuration did not inherit exact model default');
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.id(23),pg_temp.id(9),NULL)->>'tariff' = '7500.00',
  'Unverified vehicle lost its explicit model tariff');
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.id(304),pg_temp.id(9),NULL)->>'source' = 'UNAVAILABLE',
  'General tariff incorrectly filled missing model/configuration pricing');
SELECT pg_temp.reject($q$ SELECT public.djm_resolve_service_tariff(pg_temp.id(23),pg_temp.id(9),pg_temp.id(303)) $q$,'DJ076');

SELECT pg_temp.actor(1);
SELECT pg_temp.check(pg_temp.save_tariff(311,1,9500) @> jsonb_build_object('id',pg_temp.id(23),'edit_version',2),
  'Config tariff did not reuse the Master Jasa UUID');
SELECT pg_temp.check(pg_temp.save_tariff(311,1,9500)->>'edit_version' = '2','Service save replay changed pricing version');
SELECT pg_temp.reject($q$ SELECT pg_temp.save_tariff(312,1,9900) $q$,'40001');
SELECT pg_temp.reject($q$ SELECT public.djm_save_vehicle_configuration(pg_temp.id(329),pg_temp.id(25),pg_temp.id(9),1,
  '{"year_from":2019,"year_to":2021,"transmission":"cvt","active":true}') $q$,'DJ064');
SELECT pg_temp.put('override_only',public.djm_save_service_catalog(pg_temp.id(330),NULL,NULL,'Jasa khusus konfigurasi','Perawatan',NULL,
  true,NULL,false,'[]',jsonb_build_array(jsonb_build_object('configuration_id',pg_temp.id(302),'tariff',0,'confirmed_free',true)))->>'id');
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.get('override_only'),pg_temp.id(9),pg_temp.id(302))->>'tariff' = '0.00'
  AND public.djm_resolve_service_tariff(pg_temp.get('override_only'),pg_temp.id(9),NULL)->>'source' = 'UNAVAILABLE',
  'Free configuration-only rate must be explicit and never borrowed');

SELECT pg_temp.actor(2);
SELECT pg_temp.check(public.djm_get_service_catalog(pg_temp.id(23)) @> jsonb_build_object('edit_version',NULL,
  'configuration_tariffs',jsonb_build_array(jsonb_build_object('configuration',jsonb_build_object('id',pg_temp.id(25)),'tariff','9500.00'))),
  'Admin could not read rates or received Owner edit version');
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.id(23),pg_temp.id(9),pg_temp.id(25))
  @> '{"tariff":"9500.00","source":"CONFIGURATION_SPECIFIC"}', 'Override did not take priority over model default');
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.id(23),pg_temp.id(9),pg_temp.id(302))->>'tariff' = '7500.00',
  'Same-year configuration did not inherit the model default independently');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(314,'job',5,pg_temp.get('new_quote'),jsonb_build_array(pg_temp.line('labor',23,1,9500))) $q$,'DJ076');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(314,'job',5,pg_temp.get('new_quote'),jsonb_build_array(pg_temp.line('labor',23,1,9500)),10,pg_temp.id(302)) $q$,'DJ076');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(314,'job',5,pg_temp.get('new_quote'),jsonb_build_array(
  pg_temp.line('labor',304,1,7000),pg_temp.line('part',21,2,2000)),10,pg_temp.id(25)) $q$,'DJ070');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(314,'job',5,pg_temp.get('new_quote'),jsonb_build_array(
  pg_temp.line('labor',23,1,7500),pg_temp.line('part',21,2,2000)),10,pg_temp.id(25)) $q$,'40001');
SELECT pg_temp.reject($q$ SELECT pg_temp.quote(314,'job',5,pg_temp.get('new_quote'),jsonb_build_array(
  pg_temp.line('labor',23,1,9500),pg_temp.line('part',20,2,1000)),10,pg_temp.id(25)) $q$,'DJ077');
SELECT pg_temp.put('quote_041',pg_temp.quote(314,'job',5,pg_temp.get('new_quote'),jsonb_build_array(
  pg_temp.line('labor',23,1,9500),pg_temp.line('part',20,1,1000),pg_temp.line('part',21,2,2000)),10,pg_temp.id(25))->>'id');
SELECT pg_temp.check(public.djm_get_pkb_estimation(pg_temp.id(10))#>>'{jobs,0,work_approved}' = 'false',
  'New revision inherited old approval');
SELECT pg_temp.reject($q$ SELECT pg_temp.post(315,'new_line',1,2) $q$,'DJ071');
RESET ROLE;

SELECT pg_temp.check((SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.stock_movements t) =
  (SELECT snapshot->'stock' FROM before_upgrade), 'Vehicle, rate or quote change mutated stock');
SELECT pg_temp.check((SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM djm.pkb_estimate_decisions t) =
  (SELECT snapshot->'decisions' FROM before_upgrade), 'Revision altered existing approval records');
SELECT pg_temp.check((SELECT unit_price=9500 AND quoted_reference->>'source'='CONFIGURATION_SPECIFIC'
  FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('quote_041') AND service_catalog_id=pg_temp.id(23))
  AND (SELECT unit_price=7500 FROM djm.estimate_lines WHERE id=pg_temp.get('labor'))
  AND (SELECT quoted_reference->>'verified_fit'='true' FROM djm.estimate_lines
    WHERE estimate_id=pg_temp.get('quote_041') AND sparepart_id=pg_temp.id(20)), 'Estimate snapshot or verified SKU failed');
SELECT pg_temp.put('stock_issue_041',(SELECT id::text FROM djm.pkb_stock_events WHERE line_id=pg_temp.get('new_line')));

SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT pg_temp.save_tariff(316,2,NULL);
SELECT pg_temp.actor(2);
SELECT pg_temp.check(public.djm_resolve_service_tariff(pg_temp.id(23),pg_temp.id(9),pg_temp.id(25))->>'tariff' = '7500.00',
  'Removing override did not restore inheritance');
SELECT pg_temp.post(317,'new_line',1,2,pg_temp.get('stock_issue_041'));
-- A revision after clearing the override consumes the current rate and keeps both earlier price snapshots.
SELECT pg_temp.put('quote_default',pg_temp.quote(318,'job',6,pg_temp.get('quote_041'),jsonb_build_array(
  pg_temp.line('labor',23,1,7500),pg_temp.line('part',20,1,1000)),10,pg_temp.id(25))->>'id');
RESET ROLE;
SELECT pg_temp.check((SELECT unit_price=9500 FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('quote_041') AND service_catalog_id=pg_temp.id(23))
  AND (SELECT unit_price=7500 FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('quote_default') AND service_catalog_id=pg_temp.id(23))
  AND (SELECT vehicle_id=pg_temp.id(6) FROM djm.service_orders WHERE id=pg_temp.id(10))
  AND (SELECT on_hand=10 FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(21)), 'Price revision, historical vehicle or physical return failed');
ROLLBACK;
SELECT 'PASS 041 preserved 040 data, validated vehicle UUID, exact rate and fallback, authorization, revisions, SKU and returns';
