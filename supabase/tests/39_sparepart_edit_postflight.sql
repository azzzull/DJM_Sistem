-- Production operator probe. Synthetic rows, receipts and audit stay within ROLLBACK.
\set ON_ERROR_STOP on
BEGIN READ WRITE;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '35s';

DO $$
DECLARE signature regprocedure; relation regclass; client text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_get_sparepart_edit(uuid)'::regprocedure,
    'public.djm_save_sparepart_edit(uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig))
    THEN RAISE EXCEPTION 'Unexpected Edit RPC privilege'; END IF;
  END LOOP;
  FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(client,'djm','USAGE') OR has_function_privilege(client,'djm.sparepart_edit_references(uuid)','EXECUTE')
      OR has_function_privilege(client,'djm.apply_stock_delta(uuid,numeric,text,text,uuid,text,uuid,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Private schema or functions available'; END IF;
    FOREACH relation IN ARRAY ARRAY['djm.spareparts'::regclass,'djm.stock_balances'::regclass,'djm.stock_movements'::regclass,
      'djm.stock_opnames'::regclass,'djm.stock_opname_lines'::regclass,'djm.audit_logs'::regclass] LOOP
      IF has_any_column_privilege(client,relation,'SELECT,INSERT,UPDATE') OR has_table_privilege(client,relation,'DELETE,TRUNCATE')
        OR NOT EXISTS(SELECT FROM pg_class WHERE oid=relation AND relrowsecurity)
      THEN RAISE EXCEPTION 'Unexpected internal table permission'; END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='djm.stock_movements'::regclass
    AND tgname='protect_stock_movements' AND tgenabled='O')
  THEN RAISE EXCEPTION 'Stock ledger is not append-only'; END IF;
END;
$$;

CREATE FUNCTION pg_temp.release_edit_call(p_part uuid,p_request uuid,p_token text,p_options jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_sparepart_edit(p_request,p_part,p_token,
    coalesce(p_options->>'name','Uji rilis Edit 029'),coalesce(p_options->>'unit','pcs'),'stock',NULL,
    'Uji rilis 029',NULL,(p_options->>'rack')::uuid,0,ARRAY[]::uuid[],ARRAY[]::uuid[],
    (p_options->>'cost')::numeric,(p_options->>'price')::numeric,false,
    p_options->>'reason',(p_options->>'counted')::numeric,(p_options->>'revision')::bigint,p_options->>'stock_reason',
    coalesce((p_options->>'opening')::boolean,false),(p_options->>'reactivate')::boolean)
$$;

CREATE FUNCTION pg_temp.release_edit_error(p_part uuid,p_token text,p_options jsonb,p_state text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.release_edit_call(p_part,gen_random_uuid(),p_token,p_options);
  RAISE EXCEPTION 'Expected denial: %',p_state USING ERRCODE='XX000';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>p_state THEN RAISE; END IF;
END;
$$;

DO $$
DECLARE owner_id uuid; admin_id uuid; rejected_id uuid:=gen_random_uuid(); legacy_id uuid:=gen_random_uuid();
  conflict_id uuid:=gen_random_uuid(); rack_id uuid:=gen_random_uuid();
BEGIN
  SELECT user_id INTO owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  IF owner_id IS NULL OR admin_id IS NULL THEN RAISE EXCEPTION 'Active staff profiles required for postflight'; END IF;
  INSERT INTO djm.rack_locations(id,code) VALUES(rack_id,'R029-'||rack_id::text);
  INSERT INTO djm.spareparts(id,sku,name,unit,procurement_method,master_status,active)
  VALUES(rejected_id,'R029-'||rejected_id::text,'Uji rilis Ditolak','pcs','stock','rejected',false),
    (legacy_id,'R029-'||legacy_id::text,'Uji rilis lama','','stock',NULL,true),
    (conflict_id,'R029-'||conflict_id::text,'Uji rilis konflik','pcs','stock',NULL,true);
  -- Occupy the rejected fixture's opening key on a different synthetic item.
  -- The ensuing failure occurs in the ledger after the proposed Master and price updates.
  PERFORM djm.apply_stock_delta(conflict_id,1,'opening_stock','spareparts',conflict_id,
    'opening-stock:'||rejected_id::text,owner_id,'Uji rollback 029');
  PERFORM set_config('djm_release.owner',owner_id::text,true);
  PERFORM set_config('djm_release.admin',admin_id::text,true);
  PERFORM set_config('djm_release.rejected',rejected_id::text,true);
  PERFORM set_config('djm_release.legacy',legacy_id::text,true);
  PERFORM set_config('djm_release.rack',rack_id::text,true);
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true) IS NOT NULL;
DO $$
DECLARE rejected_id uuid:=current_setting('djm_release.rejected')::uuid;
  legacy_id uuid:=current_setting('djm_release.legacy')::uuid;
  d jsonb; receipt jsonb; options jsonb; request_id uuid;
BEGIN
  d:=public.djm_get_sparepart_edit(rejected_id);
  PERFORM pg_temp.release_edit_call(rejected_id,gen_random_uuid(),d->>'edit_token','{"name":"Metadata Ditolak 029"}');
  d:=public.djm_get_sparepart_edit(rejected_id);
  IF NOT d @> '{"master_status":"rejected","name":"Metadata Ditolak 029","selling_price":null}' THEN
    RAISE EXCEPTION 'Metadata-only edit changed status or price';
  END IF;
  options:=jsonb_build_object('name','Reaktivasi 029','rack',current_setting('djm_release.rack'),
    'price',125,'cost',75,'reason','Verifikasi reaktivasi');
  PERFORM pg_temp.release_edit_error(rejected_id,d->>'edit_token',options,'DJ034');
  PERFORM pg_temp.release_edit_error(rejected_id,d->>'edit_token',
    options||'{"reactivate":true,"opening":true,"counted":2,"revision":0}','P0001');
  IF public.djm_get_sparepart_edit(rejected_id) IS DISTINCT FROM d THEN
    RAISE EXCEPTION 'Failed Save did not roll back';
  END IF;
  receipt:=pg_temp.release_edit_call(rejected_id,gen_random_uuid(),d->>'edit_token',options||'{"reactivate":true}');
  IF NOT receipt @> jsonb_build_object('id',rejected_id,'sku','R029-'||rejected_id::text)
    OR NOT public.djm_get_sparepart_edit(rejected_id) @> '{"master_status":"active","selling_price":125,"unit_cost":75,"margin_amount":50}'
  THEN RAISE EXCEPTION 'Explicit reactivation, price or identity mismatch'; END IF;

  d:=public.djm_get_sparepart_edit(legacy_id);
  request_id:=gen_random_uuid();
  options:='{"name":"Barang lama 029","unit":"set","opening":true,"counted":4.25,"revision":0,"price":125,"cost":75,"reason":"Lengkapi data lama"}';
  receipt:=pg_temp.release_edit_call(legacy_id,request_id,d->>'edit_token',options);
  IF receipt IS DISTINCT FROM pg_temp.release_edit_call(legacy_id,request_id,d->>'edit_token',options)
    OR receipt->>'movement_id' IS NULL OR NOT receipt @> jsonb_build_object('id',legacy_id,'sku','R029-'||legacy_id::text)
  THEN RAISE EXCEPTION 'Opening stock retry or identity mismatch'; END IF;
  d:=public.djm_get_sparepart_edit(legacy_id);
  IF NOT d @> '{"unit":"set","available_stock":4.25,"physical_stock":"4.250","unit_lock_reason":"stock","stock_revision":"1"}' THEN
    RAISE EXCEPTION 'Opening stock projection mismatch';
  END IF;
  PERFORM pg_temp.release_edit_error(legacy_id,d->>'edit_token',options||'{"revision":1}','DJ031');
  PERFORM pg_temp.release_edit_error(legacy_id,d->>'edit_token','{"unit":"pcs"}','DJ029');
  options:='{"name":"Barang lama 029","unit":"set","counted":3,"revision":1,"stock_reason":"Hasil hitung fisik","price":125,"cost":75}';
  request_id:=gen_random_uuid();
  receipt:=pg_temp.release_edit_call(legacy_id,request_id,d->>'edit_token',options);
  IF receipt IS DISTINCT FROM pg_temp.release_edit_call(legacy_id,request_id,d->>'edit_token',options)
    OR receipt->>'opname_id' IS NULL OR receipt->>'movement_id' IS NULL
    OR NOT public.djm_get_sparepart_edit(legacy_id) @> '{"available_stock":3,"physical_stock":"3.000","stock_revision":"2"}'
  THEN RAISE EXCEPTION 'Stocktake replay or projection mismatch'; END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true) IS NOT NULL;
DO $$
DECLARE part_id uuid:=current_setting('djm_release.rejected')::uuid; d jsonb;
BEGIN
  BEGIN
    PERFORM public.djm_get_sparepart_edit(part_id);
    RAISE EXCEPTION 'Admin received Owner Edit data';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM pg_temp.release_edit_error(part_id,NULL,'{"price":1,"cost":0,"reactivate":true}','42501');
  d:=public.djm_get_inventory_sparepart(part_id);
  IF d ?| ARRAY['unit_cost','margin_amount','recorded_selling_price','edit_token'] OR (d->>'selling_price')::numeric IS DISTINCT FROM 125::numeric
    OR EXISTS(SELECT FROM jsonb_array_elements(public.djm_list_spareparts()) AS t(row)
      WHERE row ?| ARRAY['unit_cost','margin_amount','recorded_selling_price'])
    OR EXISTS(SELECT FROM jsonb_array_elements(public.djm_list_inventory_spareparts()) AS t(row)
      WHERE row ?| ARRAY['unit_cost','margin_amount','recorded_selling_price'])
  THEN RAISE EXCEPTION 'Admin projection leaked protected data'; END IF;
END;
$$;

RESET ROLE;
DO $$
DECLARE rejected_id uuid:=current_setting('djm_release.rejected')::uuid; legacy_id uuid:=current_setting('djm_release.legacy')::uuid;
  owner_id uuid:=current_setting('djm_release.owner')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=legacy_id)<>2
    OR NOT EXISTS(SELECT FROM djm.stock_movements WHERE sparepart_id=legacy_id AND movement_type='opening_stock'
      AND balance_before=0 AND balance_after=4.25 AND actor_user_id=owner_id)
    OR NOT EXISTS(SELECT FROM djm.stock_movements m JOIN djm.stock_opname_lines l ON l.id=m.source_id
      JOIN djm.stock_opnames o ON o.id=l.opname_id WHERE m.sparepart_id=legacy_id AND m.source_table='stock_opname_lines'
      AND m.movement_type='opname_adjustment' AND m.qty_delta=-1.25 AND m.balance_after=3 AND o.decision_note='Hasil hitung fisik')
    OR EXISTS(SELECT FROM djm.stock_movements WHERE sparepart_id=rejected_id)
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=rejected_id AND action='sparepart_reactivated'
      AND actor_user_id=owner_id AND created_at IS NOT NULL AND metadata->>'reason'='Verifikasi reaktivasi')<>1
  THEN RAISE EXCEPTION 'Stock ledger or reactivation audit mismatch'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 029 production RPC/roles/ACL, reactivation, price, ledger, retry and rollback';
