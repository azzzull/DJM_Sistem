\set ON_ERROR_STOP on
SELECT pg_temp.check(current_setting('djm_test.inv01',true)='fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),'Use only the disposable fixture');
\ir ../migrations/20261207003900_039_vehicle_configuration_fitment.sql

CREATE FUNCTION pg_temp.config_values(engine text,gearbox text,active boolean DEFAULT true) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('year_from',2016,'year_to',2020,'engine_type',engine,'transmission',gearbox,'active',active)
$$;

CREATE FUNCTION pg_temp.config_save(key integer,model integer,engine text,gearbox text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_vehicle_configuration(pg_temp.id(key),NULL,pg_temp.id(model),NULL,pg_temp.config_values(engine,gearbox))
$$;

CREATE FUNCTION pg_temp.config_fit(key text,verified boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('configuration_id',pg_temp.get(key),'verified',verified)
$$;

CREATE FUNCTION pg_temp.config_batch(key integer,name text,number text,with_stock boolean,second_fit jsonb) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.djm_register_sparepart_configurations(pg_temp.id(key),name,'Uji konfigurasi',
    jsonb_build_array(pg_temp.batch_row(201,number,CASE WHEN with_stock THEN 3000 END,
      CASE WHEN with_stock THEN 3 END,12)||jsonb_build_object('configuration_fitments',
        jsonb_build_array(pg_temp.config_fit('cfg_at',true),pg_temp.config_fit('cfg_cross',false))),
      pg_temp.batch_row(202,number,CASE WHEN with_stock THEN 5000 END,CASE WHEN with_stock THEN 5 END,242)
      ||jsonb_build_object('configuration_fitments',jsonb_build_array(second_fit))))
$$;

SET ROLE anon;
SELECT pg_temp.reject($q$ SELECT public.djm_list_vehicle_configurations() $q$,'42501');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT pg_temp.config_save(300,205,'1.5 Fixture','automatic') $q$,'42501');
SELECT pg_temp.reject($q$ SELECT * FROM djm.vehicle_configurations $q$,'42501');
SELECT pg_temp.actor(1);
SELECT pg_temp.put('cfg_at',pg_temp.config_save(301,205,'1.5 Fixture','automatic'));
SELECT pg_temp.put('cfg_18',pg_temp.config_save(302,205,'1.8 Fixture','automatic'));
SELECT pg_temp.put('cfg_cross',pg_temp.config_save(303,206,'1.5 Cross','cvt'));
SELECT pg_temp.check((pg_temp.config_save(301,205,'1.5 Fixture','automatic')->>'id')::uuid=pg_temp.get('cfg_at'),
  'Config retry changed its UUID');
SELECT pg_temp.reject($q$ SELECT pg_temp.config_save(304,205,' 1.5   fixture ','automatic') $q$,'23505');
RESET ROLE;

-- The source snapshot is retained both when review succeeds and when it is ambiguous.
UPDATE djm.sparepart_vehicle_models SET year_from=2016,year_to=2020,engine_type='1.5 Fixture',verified=false
  WHERE sparepart_id IN (pg_temp.id(20),pg_temp.get('variant_a')) AND vehicle_model_id=pg_temp.id(205);
SET ROLE authenticated;
SELECT pg_temp.actor(1);
SELECT pg_temp.check((public.djm_review_sparepart_legacy_fitment(pg_temp.id(20),pg_temp.id(205))->>'configuration_id')::uuid
  =pg_temp.get('cfg_at'),'Unambiguous legacy result was not linked');
SELECT pg_temp.put('cfg_mt',pg_temp.config_save(305,205,'1.5 Fixture','manual'));
SELECT pg_temp.check(jsonb_array_length(public.djm_list_vehicle_configurations(pg_temp.id(205)))=3,
  'Same model must allow both gearboxes and different engines in the same year');
SELECT pg_temp.put('cfg_18_mt',pg_temp.config_save(314,205,'1.8 Fixture','manual'));
SELECT pg_temp.check(public.djm_save_vehicle_configuration(pg_temp.id(315),pg_temp.get('cfg_18_mt'),
  pg_temp.id(205),1,pg_temp.config_values('1.8 Fixture','manual')||'{"generation":"Uji generasi"}')->>'id'
  =pg_temp.get('cfg_18_mt')::text,'Editing a configuration replaced its UUID');
SELECT pg_temp.check((SELECT count(*)=4 AND count(DISTINCT c->>'id')=4
  AND bool_and(c->>'model_id'=pg_temp.id(205)::text)
  AND count(*) FILTER (WHERE c->>'engine_type'='1.8 Fixture' AND c->>'transmission'='automatic'
    AND c->>'generation' IS NULL AND c->>'version'='1')=1
  FROM jsonb_array_elements(public.djm_list_vehicle_configurations(pg_temp.id(205))) AS c),
  'Distinct configurations must share the parent UUID and edit only the target UUID');
SELECT pg_temp.reject($q$ SELECT public.djm_review_sparepart_legacy_fitment(pg_temp.get('variant_a'),pg_temp.id(205)) $q$,'DJ065');
SELECT pg_temp.reject($q$ SELECT public.djm_review_sparepart_legacy_fitment(pg_temp.get('variant_a'),pg_temp.id(206)) $q$,'DJ065');
SELECT pg_temp.check(public.djm_get_inventory_sparepart(pg_temp.id(20))#>>'{vehicle_configurations,0,verified}'='false'
  AND public.djm_get_inventory_sparepart(pg_temp.id(20))#>>'{vehicle_models,0,legacy_review}'='false'
  AND jsonb_array_length(public.djm_get_inventory_sparepart(pg_temp.id(20))->'vehicle_configurations')=1,
  'Legacy was upgraded or automatically applied to a future configuration');
SELECT pg_temp.check((public.djm_get_inventory_sparepart(pg_temp.get('variant_a'))->'vehicle_models') @>
  jsonb_build_array(jsonb_build_object('id',pg_temp.id(205),'engine_type','1.5 Fixture','verified',false,'legacy_review',true)),
  'Ambiguous legacy row did not remain available for review');

SELECT set_config('djm_test.config_batch',pg_temp.config_batch(306,'Uji konfigurasi 039','CFG-039',true,pg_temp.config_fit('cfg_at',true))::text,false);
SELECT pg_temp.check(pg_temp.config_batch(306,'Uji konfigurasi 039','CFG-039',true,pg_temp.config_fit('cfg_at',true))
  =current_setting('djm_test.config_batch')::jsonb,'Batch replay changed its receipts');
SELECT pg_temp.put('cfg_part_a',current_setting('djm_test.config_batch')::jsonb#>'{items,0}');
SELECT pg_temp.put('cfg_part_b',current_setting('djm_test.config_batch')::jsonb#>'{items,1}');
SELECT pg_temp.check((public.djm_get_inventory_sparepart(pg_temp.get('cfg_part_a'))->'vehicle_configurations') @>
  jsonb_build_array(jsonb_build_object('id',pg_temp.get('cfg_cross'),'verified',false))
  AND jsonb_array_length(public.djm_get_inventory_sparepart(pg_temp.get('cfg_part_b'))->'vehicle_configurations')=1,
  'Batch linked a configuration to the wrong SKU or upgraded verification');
SELECT pg_temp.reject($q$ SELECT pg_temp.config_batch(307,'Uji batal 039','CFG-INVALID',true,
  jsonb_build_object('configuration_id',pg_temp.id(399),'verified',true)) $q$,'23514');
SELECT pg_temp.reject($q$ SELECT public.djm_save_sparepart_substitution(
  pg_temp.get('cfg_part_a'),pg_temp.get('cfg_part_a'),pg_temp.get('cfg_at'),true) $q$,'22023');
SELECT pg_temp.reject($q$ SELECT public.djm_save_sparepart_substitution(
  pg_temp.get('cfg_part_a'),pg_temp.get('cfg_part_b'),pg_temp.get('cfg_cross'),true) $q$,'23514');
SELECT public.djm_save_sparepart_substitution(pg_temp.get('cfg_part_a'),pg_temp.get('cfg_part_b'),pg_temp.get('cfg_at'),true);
SELECT public.djm_save_sparepart_substitution(pg_temp.get('cfg_part_b'),pg_temp.get('cfg_part_a'),pg_temp.get('cfg_at'),true);
SELECT pg_temp.reject($q$ SELECT public.djm_save_vehicle_configuration(pg_temp.id(308),pg_temp.get('cfg_at'),
  pg_temp.id(205),1,pg_temp.config_values('New identity','automatic')) $q$,'DJ064');

-- Edit the legacy SKU through 039; preserve both old fitment rows and the existing stock history.
SELECT set_config('djm_test.legacy_before',(r->'vehicle_models')::text,false),
  set_config('djm_test.legacy_edit_token',r->>'edit_token',false)
FROM (SELECT public.djm_get_sparepart_edit(pg_temp.get('variant_a')) AS r) old;
SELECT pg_temp.check(public.djm_save_sparepart_configuration_edit(pg_temp.id(309),pg_temp.get('variant_a'),
  current_setting('djm_test.legacy_edit_token'),jsonb_build_object(
    'p_name','Kampas Rem Depan','p_unit','pcs','p_procurement_method','stock','p_part_number','A-123','p_category','Rem',
    'p_brand_id',pg_temp.id(201),'p_rack_id',pg_temp.id(12),'p_minimum_stock',0,'p_supplier_ids',ARRAY[pg_temp.id(10)],
    'p_unit_cost',2000,'p_selling_price',3500,'p_confirm_free',false,'p_opening_verified',false,
    'p_reactivate_rejected',false,'p_specification','Keramik revisi'),
  jsonb_build_array(pg_temp.config_fit('cfg_at',true),pg_temp.config_fit('cfg_mt',true),pg_temp.config_fit('cfg_cross',false)))->>'id'
  =pg_temp.get('variant_a')::text,'Configuration edit changed identity');
SELECT pg_temp.check(public.djm_get_inventory_sparepart(pg_temp.get('variant_a'))->'vehicle_models'
  =current_setting('djm_test.legacy_before')::jsonb,'Configuration edit changed the original legacy rows');
SELECT pg_temp.check(jsonb_array_length(public.djm_get_inventory_sparepart(pg_temp.get('variant_a'))->'vehicle_configurations')=3,
  'One SKU must be able to fit multiple configurations and makes');

SELECT pg_temp.actor(2);
SELECT pg_temp.check(jsonb_array_length(public.djm_list_sparepart_substitutions(pg_temp.get('cfg_part_a'),pg_temp.get('cfg_at')))=1
  AND public.djm_list_sparepart_substitutions(pg_temp.get('cfg_part_a'),pg_temp.get('cfg_at'))#>>'{0,id}'=pg_temp.get('cfg_part_b')::text
  AND public.djm_list_sparepart_substitutions(pg_temp.get('cfg_part_a'),pg_temp.get('cfg_mt'))='[]',
  'Substitution leaked across configurations or duplicated');
SELECT pg_temp.reject($q$ SELECT public.djm_save_sparepart_substitution(
  pg_temp.get('cfg_part_a'),pg_temp.get('cfg_part_b'),pg_temp.get('cfg_at'),false) $q$,'42501');
SELECT pg_temp.reject($q$ SELECT public.djm_review_sparepart_legacy_fitment(pg_temp.id(20),pg_temp.id(205)) $q$,'42501');
SELECT pg_temp.reject($q$ SELECT pg_temp.config_batch(310,'Harga Admin','CFG-ADMIN-FAIL',true,pg_temp.config_fit('cfg_at',true)) $q$,'42501');
SELECT pg_temp.check(pg_temp.config_batch(311,'Usulan konfigurasi 039','CFG-ADMIN',false,pg_temp.config_fit('cfg_at',false))
  #>>'{items,0,master_status}'='pending','Admin must submit 038 proposals');
SELECT pg_temp.put('cfg_pr',pg_temp.submit_variant(312,pg_temp.get('cfg_part_b')));
SELECT pg_temp.check(public.djm_get_procurement(pg_temp.get('cfg_pr'))#>>'{items,0,sparepart_id}'
  =pg_temp.get('cfg_part_b')::text,'PR substituted a different SKU');
SELECT pg_temp.check(NOT (public.djm_get_inventory_sparepart(pg_temp.get('cfg_part_b')) ?| ARRAY['unit_cost','margin_amount']),
  'Admin received cost or margin');
SELECT pg_temp.actor(1);
SELECT public.djm_save_vehicle_configuration(pg_temp.id(313),pg_temp.get('cfg_at'),pg_temp.id(205),1,
  pg_temp.config_values('1.5 Fixture','automatic',false));
SELECT pg_temp.check(public.djm_list_sparepart_substitutions(pg_temp.get('cfg_part_a'),pg_temp.get('cfg_at'))='[]',
  'Inactive configuration is still recommended');
RESET ROLE;

SELECT pg_temp.check((SELECT count(*)=1 FROM djm.sparepart_substitutions WHERE configuration_id=pg_temp.get('cfg_at'))
  AND (SELECT count(DISTINCT sku)=2 FROM djm.spareparts WHERE id IN (pg_temp.get('cfg_part_a'),pg_temp.get('cfg_part_b')))
  AND (SELECT on_hand=3 FROM djm.stock_balances WHERE sparepart_id=pg_temp.get('cfg_part_a'))
  AND (SELECT on_hand=5 FROM djm.stock_balances WHERE sparepart_id=pg_temp.get('cfg_part_b'))
  AND (SELECT count(*)=2 FROM djm.stock_movements WHERE sparepart_id IN (pg_temp.get('cfg_part_a'),pg_temp.get('cfg_part_b'))),
  'SKUs merged, stock was altered, or opening posting was repeated');
SELECT pg_temp.check(NOT EXISTS(SELECT 1 FROM djm.spareparts WHERE name='Uji batal 039')
  AND NOT EXISTS(SELECT 1 FROM djm.command_requests WHERE request_key=pg_temp.id(307))
  AND NOT EXISTS(SELECT 1 FROM djm.stock_movements m JOIN djm.spareparts p ON p.id=m.sparepart_id WHERE p.name='Usulan konfigurasi 039')
  AND (SELECT count(*)=1 FROM djm.audit_logs WHERE entity_id=pg_temp.id(20) AND metadata->>'source'='legacy_review'),
  'Rollback, Admin stock permissions, or legacy audit failed');
SELECT 'PASS configuration identity, 039 atomic fitment, legacy review, scoped substitutes, Owner/Admin and exact PR SKU';
