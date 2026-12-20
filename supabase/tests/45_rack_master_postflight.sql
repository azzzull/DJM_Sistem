-- Run only as a release probe. Synthetic rows are rolled back, and no SKU is issued.
\set ON_ERROR_STOP on
BEGIN READ WRITE;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

DO $$
DECLARE
  v_rpc regprocedure; v_owner uuid; v_admin uuid; v_part uuid:=gen_random_uuid();
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY['public.djm_list_inventory_rack_master()'::regprocedure,
    'public.djm_get_inventory_rack(uuid)'::regprocedure,
    'public.djm_save_inventory_rack(uuid,uuid,text,text,text,text,boolean)'::regprocedure] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Unexpected Master Rak privileges';
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated','djm.rack_locations','INSERT,UPDATE,DELETE')
    OR NOT EXISTS(SELECT FROM pg_index WHERE indexrelid='djm.rack_locations_normalized_code_uidx'::regclass AND indisunique AND indisvalid)
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='djm.spareparts'::regclass
      AND tgname='validate_sparepart_rack_assignment' AND tgenabled='O') THEN
    RAISE EXCEPTION 'Master Rak table ACL, normalized uniqueness or assignment guard mismatch';
  END IF;
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'Active Owner and Admin required'; END IF;

  INSERT INTO djm.spareparts(id,sku,name,unit,procurement_method,master_status,active,
    selling_price,unit_cost,price_set_at,price_set_by)
  VALUES(v_part,'QA032-'||v_part::text,'Uji Master Rak 032','pcs','stock','active',true,35,17,clock_timestamp(),v_owner);
  PERFORM djm.apply_stock_delta(v_part,2.75,'opening_stock','spareparts',v_part,'opening-stock:'||v_part::text,v_owner,'Uji rilis 032');
  PERFORM set_config('djm_release.owner',v_owner::text,true);
  PERFORM set_config('djm_release.admin',v_admin::text,true);
  PERFORM set_config('djm_release.part',v_part::text,true);
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true) IS NOT NULL;
DO $$
DECLARE v_key uuid:=gen_random_uuid(); v_rack jsonb; v_code text:='QA032-O-'||current_setting('djm_release.part');
BEGIN
  v_rack:=public.djm_save_inventory_rack(v_key,NULL,NULL,v_code,'Area Owner',NULL,true);
  IF NOT v_rack @> jsonb_build_object('code',upper(v_code),'active',true,'name','Area Owner','part_count',0)
    OR length(v_rack->>'edit_token') IS DISTINCT FROM 64 THEN
    RAISE EXCEPTION 'Owner create or edit token failed';
  END IF;
  PERFORM set_config('djm_release.owner_rack',v_rack->>'id',true);
  PERFORM set_config('djm_release.owner_rack_token',v_rack->>'edit_token',true);
END;
$$;

SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true) IS NOT NULL;
DO $$
DECLARE v_key uuid:=gen_random_uuid(); v_rack jsonb; v_rack_id uuid;
  v_code text:='QA032-A-'||current_setting('djm_release.part');
  v_owner_rack uuid:=current_setting('djm_release.owner_rack')::uuid;
  v_owner_token text:=current_setting('djm_release.owner_rack_token');
BEGIN
  v_rack:=public.djm_save_inventory_rack(v_key,NULL,NULL,v_code,'Area Admin','Catatan Admin',true);
  v_rack_id:=(v_rack->>'id')::uuid;
  IF v_rack_id IS NULL OR v_rack->>'edit_token' IS NOT NULL
    OR v_rack IS DISTINCT FROM public.djm_save_inventory_rack(v_key,NULL,NULL,lower(v_code),'Area Admin','Catatan Admin',true)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.djm_list_inventory_racks()) r
      WHERE r @> jsonb_build_object('id',v_rack_id,'code',upper(v_code),'name','Area Admin')) THEN
    RAISE EXCEPTION 'Admin create, retry or picker visibility failed';
  END IF;
  BEGIN
    PERFORM public.djm_save_inventory_rack(gen_random_uuid(),NULL,NULL,lower(v_code),'Duplikat',NULL,true);
    RAISE EXCEPTION 'Normalized duplicate rack was accepted';
  EXCEPTION WHEN SQLSTATE 'DJ039' THEN NULL; END;
  BEGIN
    PERFORM public.djm_save_inventory_rack(gen_random_uuid(),v_owner_rack,v_owner_token,v_code,'Edit Admin',NULL,true);
    RAISE EXCEPTION 'Admin could edit a rack';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_save_inventory_rack(gen_random_uuid(),v_rack_id,repeat('0',64),v_code,'Area Admin',NULL,false);
    RAISE EXCEPTION 'Admin could deactivate the rack it created';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('djm_release.admin_rack',v_rack_id::text,true);
END;
$$;

SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true) IS NOT NULL;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
  v_rack_id uuid:=current_setting('djm_release.admin_rack')::uuid;
  v_other uuid:=current_setting('djm_release.owner_rack')::uuid;
  v_code text:='QA032-R-'||v_part::text;
  v_before jsonb; v_changed jsonb; v_part_read jsonb;
BEGIN
  PERFORM public.djm_move_part_rack(v_part,v_rack_id,'Uji tautan Rak 032');
  v_before:=public.djm_get_inventory_rack(v_rack_id);
  BEGIN
    PERFORM public.djm_save_inventory_rack(gen_random_uuid(),v_rack_id,v_before->>'edit_token',v_code,'Area baru',NULL,false);
    RAISE EXCEPTION 'Assigned rack deactivation succeeded';
  EXCEPTION WHEN SQLSTATE 'DJ040' THEN NULL; END;
  v_changed:=public.djm_save_inventory_rack(gen_random_uuid(),v_rack_id,v_before->>'edit_token',v_code,'Area baru',NULL,true);
  v_part_read:=public.djm_get_inventory_sparepart(v_part);
  IF NOT v_changed @> jsonb_build_object('id',v_rack_id,'part_count',1,'active',true)
    OR NOT v_part_read @> jsonb_build_object('id',v_part,'rack_code',upper(v_code),'rack_name','Area baru',
      'available_stock',2.75,'unit_cost',17) THEN
    RAISE EXCEPTION 'Rack edit changed identity, stock, or did not reach the Sparepart catalog';
  END IF;
  v_before:=public.djm_get_inventory_rack(v_other);
  v_changed:=public.djm_save_inventory_rack(gen_random_uuid(),v_other,v_before->>'edit_token',v_before->>'code','Area Owner',NULL,false);
  IF NOT v_changed @> '{"active":false}' OR EXISTS(SELECT FROM jsonb_array_elements(public.djm_list_inventory_racks()) r
    WHERE r->>'id'=v_other::text) THEN RAISE EXCEPTION 'Inactive unassigned Rack remains selectable'; END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true) IS NOT NULL;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
  v_rack_id uuid:=current_setting('djm_release.admin_rack')::uuid;
  v_detail jsonb:=public.djm_get_inventory_rack(v_rack_id);
  v_part_read jsonb:=public.djm_get_inventory_sparepart(v_part);
BEGIN
  IF v_detail->>'edit_token' IS NOT NULL OR v_detail->'spareparts'->0 IS DISTINCT FROM jsonb_build_object(
    'id',v_part,'sku','QA032-'||v_part::text,'name','Uji Master Rak 032','available_stock',2.75,'unit','pcs')
    OR v_part_read ?| ARRAY['unit_cost','margin_amount']
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.djm_list_inventory_rack_master()) r
      WHERE r @> jsonb_build_object('id',v_rack_id,'part_count',1) AND r->>'edit_token' IS NULL) THEN
    RAISE EXCEPTION 'Admin Rack or Sparepart projection mismatch';
  END IF;
END;
$$;
RESET ROLE;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
  v_rack uuid:=current_setting('djm_release.admin_rack')::uuid;
BEGIN
  IF NOT EXISTS(SELECT FROM djm.stock_balances WHERE sparepart_id=v_part AND on_hand=2.75 AND revision=1)
    OR (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=v_part)<>1
    OR NOT EXISTS(SELECT FROM djm.spareparts WHERE id=v_part AND rack_id=v_rack)
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_rack AND entity_type='rack_location')<>2
    OR NOT EXISTS(SELECT FROM djm.audit_logs WHERE entity_id=v_rack AND action='rack_location_created'
      AND actor_user_id=current_setting('djm_release.admin')::uuid) THEN
    RAISE EXCEPTION 'Rack stock history, association, or single-create audit mismatch';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 032 Owner/Admin, single-create retry, duplicate denial, rack linkage, safe deactivation and unchanged stock';
