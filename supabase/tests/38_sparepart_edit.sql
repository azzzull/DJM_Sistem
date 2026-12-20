\set ON_ERROR_STOP on
\ir ../migrations/20261125002900_029_sparepart_edit.sql

BEGIN;
INSERT INTO djm.rack_locations(id,code,is_active) VALUES
  (pg_temp.inv_id(200),'RAK-LAMA',false),(pg_temp.inv_id(201),'RAK-BARU',true);
INSERT INTO djm.spareparts(id,sku,name,unit,category,part_number,minimum_stock,brand_id,rack_id,procurement_method,
  master_status,active,unit_cost,selling_price,price_set_at,price_set_by)
VALUES
  (pg_temp.inv_id(202),'EDIT-029','Filter lama','Pcs ','Filter','OEM-LAMA',1,pg_temp.inv_id(40),pg_temp.inv_id(200),'stock',
    'active',true,70,100,now(),pg_temp.inv_id(1)),
  (pg_temp.inv_id(203),'EDIT-NONAKTIF','Filter kosong','pcs',NULL,NULL,0,NULL,NULL,'stock',
    'inactive',false,NULL,NULL,NULL,NULL),
  (pg_temp.inv_id(204),'EDIT-PENDING','Usulan','pcs',NULL,NULL,0,NULL,NULL,'stock',
    'pending',false,NULL,NULL,NULL,NULL),
  (pg_temp.inv_id(216),'EDIT-LAMA-KOSONG','Part lama belum lengkap','',NULL,NULL,0,NULL,NULL,NULL,
    NULL,true,NULL,NULL,NULL,NULL),
  (pg_temp.inv_id(217),'EDIT-DRAFT','Draft lama','pcs',NULL,NULL,0,NULL,NULL,'stock',
    'draft',false,NULL,NULL,NULL,NULL),
  (pg_temp.inv_id(218),'EDIT-DITOLAK','Usulan lama ditolak','pcs',NULL,NULL,0,NULL,NULL,'stock',
    'rejected',false,NULL,NULL,NULL,NULL);
INSERT INTO djm.sparepart_suppliers VALUES(pg_temp.inv_id(202),pg_temp.inv_id(32));
INSERT INTO djm.sparepart_suppliers VALUES(pg_temp.inv_id(216),pg_temp.inv_id(30));
INSERT INTO djm.sparepart_vehicle_models VALUES(pg_temp.inv_id(202),pg_temp.inv_id(45));
INSERT INTO djm.estimate_versions(id,service_order_id,version_no,status)
VALUES(pg_temp.inv_id(205),pg_temp.inv_id(12),29,'draft');
INSERT INTO djm.estimate_lines(id,estimate_id,item_type,description,sparepart_id,qty,unit_price)
VALUES(pg_temp.inv_id(206),pg_temp.inv_id(205),'part','Snapshot harga sebelum edit',pg_temp.inv_id(202),2,100);
SELECT djm.apply_stock_delta(pg_temp.inv_id(202),4,'opening_stock','spareparts',pg_temp.inv_id(202),
  'opening-stock:fixture-edit-029',pg_temp.inv_id(1));

CREATE FUNCTION pg_temp.fail_edit_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.movement_type IN ('opname_adjustment','opening_stock') AND NEW.balance_after=13 THEN
    RAISE EXCEPTION 'Fixture ledger failure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER fixture_fail_edit_stock BEFORE INSERT ON djm.stock_movements
FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_edit_stock();

CREATE FUNCTION pg_temp.edit029(p_key integer,p_payload jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_sparepart_edit(pg_temp.inv_id(p_key),coalesce((p_payload->>'id')::uuid,pg_temp.inv_id(202)),
    p_payload->>'token',coalesce(p_payload->>'name','Filter diperbarui'),coalesce(p_payload->>'unit','Pcs '),
    CASE WHEN p_payload?'method' THEN p_payload->>'method' ELSE 'by_order' END,p_payload->>'oem',p_payload->>'category',
    (p_payload->>'brand')::uuid,(p_payload->>'rack')::uuid,coalesce((p_payload->>'minimum')::numeric,0),
    ARRAY(SELECT jsonb_array_elements_text(p_payload->'suppliers')::uuid),
    ARRAY(SELECT jsonb_array_elements_text(p_payload->'models')::uuid),
    (p_payload->>'cost')::numeric,(p_payload->>'price')::numeric,coalesce((p_payload->>'free')::boolean,false),
    p_payload->>'reason',(p_payload->>'counted')::numeric,(p_payload->>'revision')::bigint,p_payload->>'stock_reason',
    coalesce((p_payload->>'opening')::boolean,false),(p_payload->>'reactivate')::boolean)
$$;

DO $$
DECLARE v_save regprocedure := 'public.djm_save_sparepart_edit(uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean)'::regprocedure;
BEGIN
  IF has_function_privilege('anon',v_save,'EXECUTE')
    OR has_function_privilege('anon','public.djm_get_sparepart_edit(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated',v_save,'EXECUTE')
    OR NOT has_function_privilege('authenticated','public.djm_get_sparepart_edit(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','djm.sparepart_edit_references(uuid)','EXECUTE')
    OR has_any_column_privilege('authenticated','djm.stock_opname_lines','SELECT,UPDATE,INSERT')
    OR has_any_column_privilege('authenticated','djm.stock_movements','SELECT,UPDATE,INSERT') THEN
    RAISE EXCEPTION 'Unexpected edit ACL';
  END IF;
  IF pg_get_function_arguments(v_save) NOT LIKE '%p_reactivate_rejected boolean DEFAULT false' THEN
    RAISE EXCEPTION 'Reactivation must default to false';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(1)::text,true);
DO $$
DECLARE d jsonb; payload jsonb; r jsonb; untouched jsonb; v_legacy jsonb; v_inactive jsonb;
BEGIN
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(202));
  IF NOT d @> '{"unit":"Pcs ","unit_lock_reason":"stock","opening_stock_eligible":false,"part_number":"OEM-LAMA","selling_price_input":"100.00",
    "minimum_stock_input":"1.000","physical_stock":"4.000","available_stock":4,"unit_cost_input":"70.00","stock_revision":"1"}'::jsonb
    OR d->'part_brands'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(40)::text
    OR d->'suppliers'->0->>'active' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Owner prefill incomplete %', d;
  END IF;
  payload := jsonb_build_object('token',d->>'edit_token','oem','OEM-BARU','category','Filter baru',
    'brand',pg_temp.inv_id(40),'rack',pg_temp.inv_id(201),'minimum',2,'suppliers',ARRAY[pg_temp.inv_id(31),pg_temp.inv_id(32)],
    'models',ARRAY[pg_temp.inv_id(44),pg_temp.inv_id(45)],'cost',80.25,'price',150.50,'reason','Katalog baru',
    'counted',0,'revision',1,'stock_reason','Barang rusak terverifikasi');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(207,%L)',payload||'{"unit":"set"}'),'DJ029');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(207,%L)',payload||'{"revision":0}'),'DJ031');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(207,%L)',payload||'{"stock_reason":null}'),'22023');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(207,%L)',payload||'{"reason":null}'),'22023');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(207,%L)',payload||'{"counted":13}'),'23514');
  untouched := public.djm_get_sparepart_edit(pg_temp.inv_id(202));
  IF untouched IS DISTINCT FROM d THEN RAISE EXCEPTION 'Failed write did not roll back'; END IF;
  r := pg_temp.edit029(207,payload);
  IF r IS DISTINCT FROM pg_temp.edit029(207,payload||'{"cost":80.2500,"counted":0.000}') OR r->>'movement_id' IS NULL
    OR r->>'opname_id' IS NULL OR r->>'id' IS DISTINCT FROM pg_temp.inv_id(202)::text OR r->>'sku' IS DISTINCT FROM 'EDIT-029' THEN
    RAISE EXCEPTION 'Retry or identity mismatch %',r;
  END IF;
  PERFORM set_config('djm_test.opname029',r->>'opname_id',true);
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(207,%L)',payload||'{"counted":2}'),'22023');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(208,%L)',payload),'40001');
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(202));
  IF NOT d @> '{"name":"Filter diperbarui","category":"Filter baru","unit":"Pcs ","part_number":"OEM-BARU","procurement_method":"by_order",
    "selling_price":150.50,"unit_cost":80.25,"margin_amount":70.25,"rack_code":"RAK-BARU","physical_stock":"0.000","available_stock":0,
    "stock_revision":"2","unit_lock_reason":"stock","opening_stock_eligible":false}'::jsonb
    OR jsonb_array_length(d->'suppliers')<>2 OR jsonb_array_length(d->'vehicle_models')<>2 THEN
    RAISE EXCEPTION 'Reload lost edit, price, rack or references %',d;
  END IF;
  payload := payload||jsonb_build_object('token',d->>'edit_token','counted',NULL,'revision',NULL,'stock_reason',NULL);
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(209,%L)',payload||'{"unit":"set"}'),'DJ029');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(209,%L)',payload||'{"price":null}'),'22023');
  PERFORM pg_temp.edit029(209,payload||'{"cost":null}');
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(202));
  IF d->>'unit_cost' IS NOT NULL OR d->>'margin_amount' IS NOT NULL THEN RAISE EXCEPTION 'Missing cost became zero'; END IF;
  PERFORM pg_temp.edit029(210,payload||jsonb_build_object('token',d->>'edit_token','cost',NULL,
    'counted',0,'revision',2,'stock_reason','Jumlah sesuai'));

  v_inactive := public.djm_get_sparepart_edit(pg_temp.inv_id(203));
  PERFORM pg_temp.edit029(211,jsonb_build_object('id',pg_temp.inv_id(203),'token',v_inactive->>'edit_token','unit','set','method','stock'));
  IF NOT public.djm_get_sparepart_edit(pg_temp.inv_id(203)) @> '{"unit":"set","unit_lock_reason":null,"master_status":"inactive"}' THEN
    RAISE EXCEPTION 'Safe unit update failed';
  END IF;
  v_legacy := public.djm_get_sparepart_edit(pg_temp.inv_id(20));
  IF NOT v_legacy @> '{"unit_lock_reason":"transaction","selling_price_input":null,"legacy_price_input":"100.00"}' THEN
    RAISE EXCEPTION 'Historical dependencies or price reference missing';
  END IF;
  PERFORM pg_temp.edit029(212,jsonb_build_object('id',pg_temp.inv_id(20),'token',v_legacy->>'edit_token','unit','Pcs ',
    'method','stock','reason','Perbarui master historis','cost',v_legacy->>'unit_cost_input'));
  IF NOT public.djm_get_sparepart_edit(pg_temp.inv_id(20)) @> '{"unit":"Pcs ","price_status":"legacy_unverified"}' THEN
    RAISE EXCEPTION 'Legacy edit altered unit or certified an old price';
  END IF;
END;
$$;

DO $$
DECLARE d jsonb; payload jsonb; r jsonb; n integer;
BEGIN
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(216));
  IF NOT d @> '{"unit":"","unit_cost_input":null,"selling_price_input":null,"rack_id":null,
    "unit_lock_reason":null,"opening_stock_eligible":true,"stock_revision":"0"}'
    OR d->'suppliers'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(30)::text THEN
    RAISE EXCEPTION 'Incomplete historical prefill not usable %',d;
  END IF;
  payload := jsonb_build_object('id',pg_temp.inv_id(216),'token',d->>'edit_token','name','Part lama selesai',
    'unit','set','rack',pg_temp.inv_id(201),'suppliers',ARRAY[pg_temp.inv_id(30)],'models',ARRAY[pg_temp.inv_id(43)],
    'price',125,'cost',75,'reason','Melengkapi katalog lama','opening',true,'revision',0,'counted',4.25);
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(219,%L)',payload||'{"unit":""}'),'DJ033');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(219,%L)',payload||'{"opening":false}'),'22023');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(219,%L)',payload||'{"counted":13}'),'23514');
  IF public.djm_get_sparepart_edit(pg_temp.inv_id(216)) IS DISTINCT FROM d THEN RAISE EXCEPTION 'Opening failure did not roll back'; END IF;
  r := pg_temp.edit029(219,payload);
  IF r IS DISTINCT FROM pg_temp.edit029(219,payload||'{"counted":4.2500}')
    OR r->>'movement_id' IS NULL OR r->>'opname_id' IS NOT NULL
    OR r->>'id' IS DISTINCT FROM pg_temp.inv_id(216)::text OR r->>'sku' IS DISTINCT FROM 'EDIT-LAMA-KOSONG' THEN
    RAISE EXCEPTION 'Opening replay or identity mismatch %',r;
  END IF;
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(216));
  IF NOT d @> '{"name":"Part lama selesai","sku":"EDIT-LAMA-KOSONG","unit":"set","price_status":"official",
    "selling_price":125,"unit_cost":75,"margin_amount":50,"rack_code":"RAK-BARU","available_stock":4.25,
    "physical_stock":"4.250","opening_stock_eligible":false,"unit_lock_reason":"stock"}'
    OR d->'vehicle_models'->0->>'id' IS DISTINCT FROM pg_temp.inv_id(43)::text THEN
    RAISE EXCEPTION 'Completed historical data unavailable after Save %',d;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.djm_list_inventory_spareparts()) i
    WHERE i @> jsonb_build_object('id',pg_temp.inv_id(216),'unit','set','available_stock',4.25,'rack_code','RAK-BARU','selling_price',125)
    AND i->'vehicle_models'->0->>'id'=pg_temp.inv_id(43)::text) THEN
    RAISE EXCEPTION 'Catalog has stale historical data';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(220,%L)',
    payload||jsonb_build_object('token',d->>'edit_token','revision',1)),'DJ031');

  FOREACH n IN ARRAY ARRAY[204,217] LOOP
    d := public.djm_get_sparepart_edit(pg_temp.inv_id(n));
    PERFORM pg_temp.edit029(n+30,jsonb_build_object('id',pg_temp.inv_id(n),'token',d->>'edit_token',
      'unit','pcs','method','stock','name','Data usulan dilengkapi'));
    IF (public.djm_get_sparepart_edit(pg_temp.inv_id(n))->>'master_status') IS DISTINCT FROM d->>'master_status' THEN
      RAISE EXCEPTION 'Metadata-only edit changed proposal status';
    END IF;
    d := public.djm_get_sparepart_edit(pg_temp.inv_id(n));
    r := pg_temp.edit029(n+50,jsonb_build_object('id',pg_temp.inv_id(n),'token',d->>'edit_token',
      'unit','pcs','method','stock','price',50,'reason','Otorisasi Owner'));
    IF r->>'id' IS DISTINCT FROM pg_temp.inv_id(n)::text
      OR NOT public.djm_get_sparepart_edit(pg_temp.inv_id(n)) @> '{"master_status":"active","selling_price":50,"unit_cost":null}' THEN
      RAISE EXCEPTION 'Owner price did not authorize this existing item %',n;
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE d jsonb; v_metadata jsonb; v_pricing jsonb; v_explicit jsonb; r jsonb;
BEGIN
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(218));
  v_metadata := jsonb_build_object('id',pg_temp.inv_id(218),'token',d->>'edit_token',
    'unit','pcs','method','stock','name','Metadata barang ditolak');
  r := pg_temp.edit029(260,v_metadata);
  d := public.djm_get_sparepart_edit(pg_temp.inv_id(218));
  IF NOT d @> '{"master_status":"rejected","name":"Metadata barang ditolak","selling_price":null}'
    OR NOT r @> jsonb_build_object('id',pg_temp.inv_id(218),'sku','EDIT-DITOLAK') THEN
    RAISE EXCEPTION 'Metadata edit changed rejected status or identity';
  END IF;
  v_pricing := v_metadata||jsonb_build_object('token',d->>'edit_token','name','Barang diaktifkan kembali',
    'rack',pg_temp.inv_id(201),'price',75,'cost',40,'reason','Reaktivasi terverifikasi Owner');
  v_explicit := v_pricing||'{"reactivate":true}';
  PERFORM pg_temp.expect_inv_error(format(
    'SELECT public.djm_save_sparepart_edit(pg_temp.inv_id(261),pg_temp.inv_id(218),%L,
      ''Harga tanpa flag'',''pcs'',''stock'',NULL,NULL,NULL,NULL,0,ARRAY[]::uuid[],ARRAY[]::uuid[],
      40,75,false,''Harga saja'',NULL,NULL,NULL,false)',d->>'edit_token'),'DJ034');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(261,%L)',v_pricing||'{"reactivate":false,"opening":true,"counted":4,"revision":0}'),'DJ034');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(261,%L)',v_pricing||'{"cost":40,"price":null,"reactivate":null}'),'DJ034');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(261,%L)',v_explicit||'{"price":null}'),'DJ035');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(262,%L)',v_explicit||'{"opening":true,"counted":13,"revision":0}'),'23514');
  IF public.djm_get_sparepart_edit(pg_temp.inv_id(218)) IS DISTINCT FROM d THEN
    RAISE EXCEPTION 'Rejected or failed Save changed Master, rack, pricing, status or stock';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(264,%L)',v_explicit),'42501');
  PERFORM set_config('request.jwt.claim.sub',pg_temp.inv_id(3)::text,true);
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(264,%L)',v_explicit),'42501');
  PERFORM set_config('request.jwt.claim.sub',pg_temp.inv_id(1)::text,true);
  r := pg_temp.edit029(261,v_explicit);
  IF NOT r @> jsonb_build_object('id',pg_temp.inv_id(218),'sku','EDIT-DITOLAK')
    OR r IS DISTINCT FROM pg_temp.edit029(261,v_explicit)
    OR NOT public.djm_get_sparepart_edit(pg_temp.inv_id(218)) @>
      '{"master_status":"active","name":"Barang diaktifkan kembali","selling_price":75,"unit_cost":40,"rack_code":"RAK-BARU"}' THEN
    RAISE EXCEPTION 'Explicit Owner reactivation or retry failed';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.edit029(261,%L)',v_pricing||'{"reactivate":false}'),'22023');
END;
$$;

SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
DO $$
DECLARE d jsonb;
BEGIN
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_get_sparepart_edit(pg_temp.inv_id(202))','42501');
  PERFORM pg_temp.expect_inv_error('SELECT pg_temp.edit029(215,''{"cost":1,"price":2,"counted":3}'')','42501');
  PERFORM pg_temp.expect_inv_error('SELECT pg_temp.edit029(215,''{"id":"02400000-0000-4000-a000-000000000216","opening":true,"counted":3}'')','42501');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(pg_temp.inv_id(202),2,1,2,''Bypass'')','42501');
  d := public.djm_get_inventory_sparepart(pg_temp.inv_id(202));
  IF d ?| ARRAY['unit_cost','margin_amount','recorded_selling_price','edit_token','stock_revision']
    OR (d->>'selling_price')::numeric IS DISTINCT FROM 150.50::numeric THEN
    RAISE EXCEPTION 'Unexpected Admin projection';
  END IF;
END;
$$;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(3)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_sparepart_edit(pg_temp.inv_id(202))','42501');
SELECT pg_temp.expect_inv_error('SELECT pg_temp.edit029(215,''{}'')','42501');

RESET ROLE;
DO $$
DECLARE v_id uuid := pg_temp.inv_id(202); v_opname uuid := current_setting('djm_test.opname029')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.stock_opname_lines WHERE sparepart_id=v_id)<>2
    OR (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=v_id)<>2
    OR (SELECT count(*) FROM djm.rack_movements WHERE sparepart_id=v_id)<>1
    OR (SELECT count(*) FROM djm.spareparts WHERE sku='EDIT-029' AND id=v_id)<>1
    OR NOT EXISTS(SELECT FROM djm.stock_opnames o JOIN djm.stock_opname_lines l ON l.opname_id=o.id
      JOIN djm.stock_movements m ON m.source_table='stock_opname_lines' AND m.source_id=l.id
      WHERE o.id=v_opname AND o.status='approved' AND o.decided_by=pg_temp.inv_id(1)
      AND o.decision_note='Barang rusak terverifikasi' AND l.physical_qty=0 AND l.snapshot_qty=4
      AND m.movement_type='opname_adjustment' AND m.actor_user_id=pg_temp.inv_id(1) AND m.qty_delta=-4
      AND m.balance_before=4 AND m.balance_after=0)
    OR NOT EXISTS(SELECT FROM djm.estimate_lines WHERE id=pg_temp.inv_id(206)
      AND sparepart_id=v_id AND unit_price=100 AND line_total=200)
    OR NOT EXISTS(SELECT FROM djm.audit_logs WHERE action='sparepart_master_edited' AND entity_id=v_id
      AND before_data->>'name'='Filter lama' AND after_data->>'name'='Filter diperbarui')
    OR (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=pg_temp.inv_id(216))<>1
    OR NOT EXISTS(SELECT FROM djm.stock_movements WHERE sparepart_id=pg_temp.inv_id(216) AND movement_type='opening_stock'
      AND source_id=pg_temp.inv_id(216) AND actor_user_id=pg_temp.inv_id(1) AND balance_before=0 AND balance_after=4.25)
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=pg_temp.inv_id(216) AND action='sparepart_opening_stock_recorded')<>1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id IN (pg_temp.inv_id(204),pg_temp.inv_id(217))
      AND action='sparepart_approved')<>2
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=pg_temp.inv_id(218) AND action='sparepart_reactivated')<>1
    OR NOT EXISTS(SELECT FROM djm.audit_logs WHERE entity_id=pg_temp.inv_id(218) AND action='sparepart_reactivated'
      AND actor_user_id=pg_temp.inv_id(1) AND created_at IS NOT NULL AND before_data->>'master_status'='rejected'
      AND after_data->>'master_status'='active' AND after_data->>'price_set_at' IS NOT NULL
      AND metadata->>'reason'='Reaktivasi terverifikasi Owner')
    OR (SELECT count(*) FROM djm.rack_movements WHERE sparepart_id=pg_temp.inv_id(218))<>1
    OR EXISTS(SELECT FROM djm.stock_movements WHERE sparepart_id=pg_temp.inv_id(218))
    OR EXISTS(SELECT FROM djm.command_requests WHERE request_key IN
      (pg_temp.inv_id(208),pg_temp.inv_id(215),pg_temp.inv_id(262),pg_temp.inv_id(264))) THEN
    RAISE EXCEPTION 'Ledger, quote snapshot, SKU, rollback or audit mismatch';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS edit Owner 029, SKU/UUID, satuan, ACL, replay, snapshot, audit dan rollback';
SELECT 'PASS gerbang reaktivasi 029, default false, Owner aktif, audit dan Simpan atomik';
