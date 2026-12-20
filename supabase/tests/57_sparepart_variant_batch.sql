\set ON_ERROR_STOP on
SELECT pg_temp.check(current_setting('djm_test.inv01',true)='fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),'Batch tests require a disposable loopback database');
\ir ../migrations/20261205003800_038_sparepart_variant_batch.sql

INSERT INTO djm.part_brands(id,name) VALUES (pg_temp.id(241),'Merek batch C');
INSERT INTO djm.rack_locations(id,code) VALUES (pg_temp.id(242),'RAK-038-B'),(pg_temp.id(243),'RAK-038-C');

CREATE FUNCTION pg_temp.batch_row(brand integer,part_number text,price numeric,opening numeric,rack integer,extra_model boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'brand_id',CASE WHEN brand IS NOT NULL THEN pg_temp.id(brand) END,'part_number',part_number,'specification','Keramik','unit','pcs',
    'procurement_method','stock','rack_id',pg_temp.id(rack),'supplier_ids',jsonb_build_array(pg_temp.id(10)),
    'model_ids',ARRAY[pg_temp.id(205)] || CASE WHEN extra_model THEN ARRAY[pg_temp.id(206)] ELSE '{}'::uuid[] END,
    'fitments',jsonb_build_array(jsonb_build_object('model_id',pg_temp.id(205),'verified',true,'year_from',2016,'year_to',2020))
      || CASE WHEN extra_model THEN jsonb_build_array(jsonb_build_object(
        'model_id',pg_temp.id(206),'verified',false,'engine_type','1.5L','vehicle_variant','Sport')) ELSE '[]'::jsonb END,
    'selling_price',price,'opening_stock',opening,'opening_verified',opening IS NOT NULL)
$$;

CREATE FUNCTION pg_temp.batch_rows() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_array(pg_temp.batch_row(201,'BAT-123',3000,3,12,true),
    pg_temp.batch_row(202,'BAT-123',5000,5,242),pg_temp.batch_row(241,'BAT-123',7000,7,243))
$$;

CREATE FUNCTION pg_temp.batch_save(key integer,name text,parts jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_register_sparepart_variants(pg_temp.id(key),name,'Rem',parts)
$$;

SET ROLE anon;
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(245,'Legacy fixture',pg_temp.batch_rows()) $q$,'42501');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT set_config('djm_test.batch_receipt',pg_temp.batch_save(246,'Legacy fixture',pg_temp.batch_rows())::text,false);
SELECT pg_temp.check(pg_temp.batch_save(246,'Legacy fixture',pg_temp.batch_rows())=
  current_setting('djm_test.batch_receipt')::jsonb,'Retry returned different UUIDs or SKUs');
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(246,'Nama diubah',pg_temp.batch_rows()) $q$,'22023');
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(247,'Batch duplikat',
  jsonb_build_array(pg_temp.batch_row(201,'TEST-DUP',3000,5,12),pg_temp.batch_row(201,' test-dup ',4000,6,242,true))) $q$,'23505');
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(248,'Batch gagal',jsonb_build_array(
  pg_temp.batch_row(201,'TEST-VALID',6000,4,12),pg_temp.batch_row(202,'TEST-GAGAL',-1000,4,242))) $q$,'22023');
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(249,'Nomor kosong',
  jsonb_build_array(pg_temp.batch_row(201,E'\t',3000,5,12))) $q$,'DJ060');
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(250,'Merek kosong',
  jsonb_build_array(pg_temp.batch_row(NULL,'TEST-NO-BRAND',3000,5,12))) $q$,'DJ060');
SELECT pg_temp.reject($q$
  DO $dup$ BEGIN
    PERFORM pg_temp.batch_save(251,'Duplikat katalog',jsonb_build_array(
      pg_temp.batch_row(202,'TEMP-ROW',5000,2,242),pg_temp.batch_row(201,' bat-123 ',8000,8,242,true)));
    SET CONSTRAINTS ALL IMMEDIATE;
  END $dup$
$q$,'23505');

RESET ROLE;
SELECT pg_temp.check((
  SELECT count(*)=3 AND count(DISTINCT id)=3 AND count(DISTINCT sku)=3 AND count(DISTINCT rack_id)=3
    AND count(DISTINCT selling_price)=3 AND bool_and(master_status='active')
  FROM djm.spareparts WHERE name='Legacy fixture' AND part_number='BAT-123'
),'Owner batch did not create three separately priced SKU records and racks');
SELECT pg_temp.check((
  SELECT count(*)=3 AND count(DISTINCT b.on_hand)=3 AND bool_and(b.on_hand=p.selling_price/1000)
    AND bool_and(m.qty_delta=b.on_hand AND m.source_id=p.id AND m.actor_user_id=pg_temp.id(1))
  FROM djm.spareparts p JOIN djm.stock_balances b ON b.sparepart_id=p.id
  JOIN djm.stock_movements m ON m.sparepart_id=p.id AND m.movement_type='opening_stock'
  WHERE p.name='Legacy fixture' AND p.part_number='BAT-123'
),'Stock, audit or opening idempotency differed by SKU');
SELECT pg_temp.check((
  SELECT count(*)=4 AND count(*) FILTER (WHERE m.vehicle_model_id=pg_temp.id(205))=3
    AND count(*) FILTER (WHERE m.vehicle_model_id=pg_temp.id(206) AND NOT verified
      AND engine_type='1.5L' AND vehicle_variant='Sport')=1
  FROM djm.spareparts p JOIN djm.sparepart_vehicle_models m ON m.sparepart_id=p.id
  WHERE p.name='Legacy fixture' AND p.part_number='BAT-123'
),'Batch split a shared SKU or promoted unknown fitment');
SELECT pg_temp.check(NOT EXISTS(SELECT 1 FROM djm.spareparts WHERE name IN ('Batch duplikat','Batch gagal','Duplikat katalog','Nomor kosong','Merek kosong'))
  AND NOT EXISTS(SELECT 1 FROM djm.command_requests WHERE request_key IN (pg_temp.id(247),pg_temp.id(248),pg_temp.id(249),pg_temp.id(250),pg_temp.id(251))),
  'Failed batches wrote parts or retained request receipts');
SELECT pg_temp.check((SELECT part_number IS NULL FROM djm.spareparts WHERE id=pg_temp.id(22))
  AND (SELECT on_hand=2 FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(22)),'Batch modified the legacy part or its balances');

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(252,'Usulan harga',jsonb_build_array(pg_temp.batch_row(201,'ADM-PRICE',1000,NULL,12))) $q$,'42501');
SELECT pg_temp.reject($q$ SELECT pg_temp.batch_save(253,'Usulan stok',jsonb_build_array(pg_temp.batch_row(201,'ADM-STOCK',NULL,4,12))) $q$,'42501');
SELECT set_config('djm_test.admin_batch',pg_temp.batch_save(254,'Usulan batch',jsonb_build_array(
  pg_temp.batch_row(201,'ADM-038-A',NULL,NULL,12),pg_temp.batch_row(202,'ADM-038-B',NULL,NULL,242)))::text,false);
SELECT pg_temp.check((
  SELECT count(*)=2 AND bool_and(line->>'master_status'='pending'
    AND NOT (public.djm_get_inventory_sparepart((line->>'id')::uuid) ?| ARRAY['unit_cost','margin_amount']))
  FROM jsonb_array_elements(current_setting('djm_test.admin_batch')::jsonb->'items') line
),'Admin batch bypassed proposal workflow or returned costs');
RESET ROLE;
SELECT pg_temp.check((
  SELECT count(*)=2 AND bool_and(p.unit_cost IS NULL AND p.selling_price IS NULL
    AND NOT EXISTS(SELECT 1 FROM djm.stock_movements m WHERE m.sparepart_id=p.id))
  FROM djm.spareparts p WHERE p.name='Usulan batch'
),'Admin batch posted stock or official pricing');

SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT public.djm_save_sparepart_variant(pg_temp.id(255),pg_temp.id(22),r->>'edit_token',r->>'name',r->>'unit',r->>'procurement_method',
  'NOMOR-LEGACY-038',r->>'category',pg_temp.id(241),NULL,(r->>'minimum_stock_input')::numeric,'{}','{}',
  (r->>'unit_cost_input')::numeric,(r->>'selling_price_input')::numeric,false,NULL,NULL,NULL,NULL,false,false,NULL,'[]')
FROM (SELECT public.djm_get_sparepart_edit(pg_temp.id(22)) AS r) AS existing;
RESET ROLE;
SELECT pg_temp.check((SELECT sku='QA-036-OLD' AND part_number='NOMOR-LEGACY-038' FROM djm.spareparts WHERE id=pg_temp.id(22))
  AND (SELECT on_hand=2 FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(22))
  AND (SELECT count(*)=2 FROM djm.stock_movements WHERE sparepart_id=pg_temp.id(22)),
  'Legacy edit replaced SKU, UUID or history');
SELECT 'PASS atomic batch creation, per-SKU pricing/rack/stock, duplicate rollback, retry, legacy edit and Owner/Admin';
