\set ON_ERROR_STOP on
SELECT pg_temp.check(current_setting('djm_test.inv01',true)='fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),'Variant tests require the disposable 036 fixture');

INSERT INTO djm.part_brands(id,name) VALUES (pg_temp.id(201),'Merek A'),(pg_temp.id(202),'Merek B');
INSERT INTO djm.vehicle_brands(id,name) VALUES (pg_temp.id(203),'Pabrikan A'),(pg_temp.id(204),'Pabrikan B');
INSERT INTO djm.vehicle_models(id,brand_id,name) VALUES
  (pg_temp.id(205),pg_temp.id(203),'Mobil A'),(pg_temp.id(206),pg_temp.id(204),'Mobil B');
UPDATE djm.vehicles SET brand_id=pg_temp.id(203),model_id=pg_temp.id(205),production_year=2018 WHERE id=pg_temp.id(31);
UPDATE djm.spareparts SET brand_id=pg_temp.id(201),part_number='HIST-037' WHERE id=pg_temp.id(20);
INSERT INTO djm.sparepart_vehicle_models VALUES (pg_temp.id(20),pg_temp.id(205));
\ir ../migrations/20261205003700_037_sparepart_variant_identity.sql

CREATE FUNCTION pg_temp.fitments() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('model_id',pg_temp.id(205),'verified',true,'year_from',2016,'year_to',2020),
    jsonb_build_object('model_id',pg_temp.id(206),'verified',true,'engine_type','1.5L','vehicle_variant','Sport'))
$$;

CREATE FUNCTION pg_temp.variant(key integer, brand integer, number text, spec text, opening numeric DEFAULT NULL,
  unit_cost numeric DEFAULT NULL, selling numeric DEFAULT NULL, fitments jsonb DEFAULT pg_temp.fitments()) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.djm_register_sparepart_variant(pg_temp.id(key),'Kampas Rem Depan','pcs','stock',pg_temp.id(brand),
    number,'Rem',pg_temp.id(12),ARRAY[pg_temp.id(10)],
    ARRAY(SELECT (f->>'model_id')::uuid FROM jsonb_array_elements(fitments) f),spec,fitments,
    unit_cost,selling,false,opening,opening IS NOT NULL)
$$;

CREATE FUNCTION pg_temp.edit_variant(key integer,part uuid,token text,spec text,opening numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.djm_save_sparepart_variant(pg_temp.id(key),part,token,'Kampas Rem Depan','pcs','stock',
    'A-123','Rem',pg_temp.id(201),pg_temp.id(12),0,ARRAY[pg_temp.id(10)],ARRAY[pg_temp.id(205),pg_temp.id(206)],
    2000,3500,false,'Aktifkan varian',opening,CASE WHEN opening IS NOT NULL THEN 0 END,NULL,
    opening IS NOT NULL,false,spec,pg_temp.fitments())
$$;

SET ROLE anon;
SELECT pg_temp.reject($q$ SELECT public.djm_get_procurement_pkb_vehicle('PKB-QA-036') $q$,'42501');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.check(jsonb_array_length(public.djm_list_sparepart_brands())>=2,'Admin cannot read brand references');
SELECT pg_temp.check(public.djm_get_procurement_pkb_vehicle('PKB-QA-036')=
  jsonb_build_object('model_id',pg_temp.id(205),'vehicle_name','Pabrikan A Mobil A','year',2018),'PKB vehicle prefill returned wrong context');
SELECT pg_temp.reject($q$ SELECT pg_temp.variant(210,201,'A-123','Keramik',NULL,1000,3500) $q$,'42501');
SELECT pg_temp.put('variant_a',pg_temp.variant(211,201,'A-123','Keramik'));
SELECT pg_temp.check(pg_temp.variant(211,201,'A-123','Keramik')->>'id'=pg_temp.get('variant_a')::text,
  'Registration replay created a different UUID');
SELECT pg_temp.reject($q$ SELECT pg_temp.variant(211,201,'A-123','Beda spesifikasi') $q$,'22023');
SELECT pg_temp.reject($q$ SELECT pg_temp.edit_variant(208,pg_temp.get('variant_a'),'token','Keramik') $q$,'42501');
SELECT pg_temp.reject($q$ SELECT public.djm_get_sparepart_edit(pg_temp.get('variant_a')) $q$,'42501');
SELECT pg_temp.check(public.djm_get_inventory_sparepart(pg_temp.get('variant_a'))->>'master_status'='pending'
  AND NOT (public.djm_get_inventory_sparepart(pg_temp.get('variant_a')) ? 'unit_cost')
  AND NOT (public.djm_get_inventory_sparepart(pg_temp.get('variant_a')) ? 'margin_amount'),'Admin proposal or finance visibility changed');

SELECT pg_temp.actor(1);
SELECT set_config('djm_test.variant_token',public.djm_get_sparepart_edit(pg_temp.get('variant_a'))->>'edit_token',false);
SELECT pg_temp.check(pg_temp.edit_variant(212,pg_temp.get('variant_a'),current_setting('djm_test.variant_token'),'Keramik',5)->>'id'
  =pg_temp.get('variant_a')::text,'Approval replaced the existing SKU UUID');
SELECT pg_temp.check(pg_temp.edit_variant(212,pg_temp.get('variant_a'),current_setting('djm_test.variant_token'),'Keramik',5)->>'id'
  =pg_temp.get('variant_a')::text,'Edit replay failed');
SELECT pg_temp.put('variant_b',pg_temp.variant(213,202,'B-456','Semi-metal',11,2500,4500,'[]'));
SELECT pg_temp.reject($q$
  DO $duplicate$ BEGIN
    PERFORM pg_temp.variant(214,201,' a-123 ','keramik',NULL,2000,3500);
    SET CONSTRAINTS ALL IMMEDIATE;
  END $duplicate$
$q$,'23505');
SELECT pg_temp.reject($q$
  DO $legacy$ BEGIN
    PERFORM pg_temp.variant(215,201,'hist-037',NULL,NULL,2000,3500);
    SET CONSTRAINTS ALL IMMEDIATE;
  END $legacy$
$q$,'23505');
SELECT pg_temp.check(public.djm_get_inventory_sparepart(pg_temp.id(20))#>>'{vehicle_models,0,verified}'='false',
  'Legacy model was assumed verified');
SELECT pg_temp.check((
  SELECT count(*)=2 AND bool_and((x->>'verified')::boolean)
  FROM jsonb_array_elements(public.djm_get_inventory_sparepart(pg_temp.get('variant_a'))->'vehicle_models') x
),'Two model relationships did not survive approval');
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.get('variant_a'))->>'physical_stock'='5.000'
  AND public.djm_get_inventory_stock(pg_temp.get('variant_b'))->>'physical_stock'='11.000'
  AND public.djm_get_inventory_sparepart(pg_temp.get('variant_a'))->>'sku'
    <>public.djm_get_inventory_sparepart(pg_temp.get('variant_b'))->>'sku','Catalog balances or SKU were merged');

CREATE FUNCTION pg_temp.submit_variant(key integer,part uuid,request uuid DEFAULT NULL,revision integer DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.djm_save_procurement_request(pg_temp.id(key),request,revision,pg_temp.id(10),'PKB-QA-036','Kebutuhan kampas',
    NULL,NULL,jsonb_build_array(jsonb_build_object('sparepart_id',part,'qty',2,'unit','pcs')),NULL)
$$;

SELECT pg_temp.actor(2);
SELECT pg_temp.put('variant_pr',pg_temp.submit_variant(220,pg_temp.get('variant_b')));
SELECT pg_temp.check((
  SELECT count(*)=2 AND bool_and(NOT (p ? 'unit_cost'))
  FROM jsonb_array_elements(public.djm_get_inventory_rack(pg_temp.id(12))->'spareparts') p
  WHERE (p->>'id')::uuid IN (pg_temp.get('variant_a'),pg_temp.get('variant_b'))
    AND p->>'part_number' IN ('A-123','B-456')
),'Rack did not expose both variants without cost');
SELECT pg_temp.actor(1);
SELECT public.djm_decide_procurement(pg_temp.id(221),pg_temp.get('variant_pr'),1,true,10000,pg_temp.id(2),pg_temp.id(3),NULL);
SELECT pg_temp.actor(2);
SELECT pg_temp.submit_variant(222,pg_temp.get('variant_a'),pg_temp.get('variant_pr'),1);
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('variant_pr'))->>'decision'='pending',
  'Changing physical variant reused previous approval');
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('variant_pr'))#>>'{versions,0,items,0,variant,part_number}'='B-456',
  'Original revision lost its identity snapshot');

SELECT pg_temp.actor(1);
SELECT public.djm_decide_procurement(pg_temp.id(223),pg_temp.get('variant_pr'),2,true,10000,pg_temp.id(2),pg_temp.id(3),NULL);
SELECT pg_temp.edit_variant(224,pg_temp.get('variant_a'),public.djm_get_sparepart_edit(pg_temp.get('variant_a'))->>'edit_token','Keramik revisi');
SELECT pg_temp.actor(2);
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('variant_pr'))#>>'{items,0,variant,specification}'='Keramik',
  'Master edit rewrote an approved PR snapshot');
SELECT pg_temp.put('variant_purchase',public.djm_record_procurement_purchase(pg_temp.id(225),pg_temp.get('variant_pr'),2,pg_temp.id(10),
  (now() AT TIME ZONE 'Asia/Jakarta')::date,'FAKTUR-037',NULL,NULL,NULL,NULL,
  jsonb_build_array(jsonb_build_object('item_id',public.djm_get_procurement(pg_temp.get('variant_pr'))#>>'{items,0,id}',
    'qty',2,'unit_price',2400))));
SELECT pg_temp.check(public.djm_get_inventory_stock(pg_temp.get('variant_a'))->>'physical_stock'='5.000','Purchase mutated stock');
SELECT pg_temp.actor(3);
SELECT set_config('djm_test.variant_buy_line',public.djm_get_procurement(pg_temp.get('variant_pr'))#>>'{items,0,purchase_line_id}',false);
SELECT public.djm_receive_procurement_goods(pg_temp.id(226),pg_temp.get('variant_pr'),pg_temp.get('variant_purchase'),0,
  jsonb_build_array(jsonb_build_object('purchase_line_id',current_setting('djm_test.variant_buy_line'),'qty',2)),NULL);
SELECT public.djm_receive_procurement_goods(pg_temp.id(226),pg_temp.get('variant_pr'),pg_temp.get('variant_purchase'),0,
  jsonb_build_array(jsonb_build_object('purchase_line_id',current_setting('djm_test.variant_buy_line'),'qty',2)),NULL);
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('variant_pr'))#>>'{receipts,0,items,0,sparepart_id}'=pg_temp.get('variant_a')::text
  AND public.djm_get_procurement(pg_temp.get('variant_pr'))#>>'{receipts,0,items,0,variant,part_number}'='A-123'
  AND public.djm_get_inventory_stock(pg_temp.get('variant_a'))->>'physical_stock'='7.000'
  AND public.djm_get_inventory_stock(pg_temp.get('variant_b'))->>'physical_stock'='11.000',
  'Receipt changed another SKU or evidence diverged from the selected revision');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=pg_temp.get('variant_a') AND movement_type='purchase_in')=1,
  'Receipt replay created a second movement');
SELECT 'PASS variant identity, legacy uncertainty, duplicate protection, Owner/Admin, PR snapshots and SKU-isolated receipts';
