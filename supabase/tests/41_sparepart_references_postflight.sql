\set ON_ERROR_STOP on
\if :{?test_create}
\else
  \set test_create false
\endif

BEGIN READ WRITE;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT set_config('djm_release.test_create',:'test_create',true) IS NOT NULL;

DO $$
DECLARE f regprocedure; v_owner uuid; v_admin uuid; v_part uuid:=gen_random_uuid();
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.djm_list_sparepart_brands()'::regprocedure,
    'public.djm_create_sparepart_reference(text,text)'::regprocedure,
    'public.djm_register_inventory_sparepart_with_brand(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=f AND prosecdef AND 'search_path=""'=ANY(proconfig))
    THEN RAISE EXCEPTION 'Unexpected reference RPC privileges'; END IF;
  END LOOP;
  IF has_schema_privilege('authenticated','djm','USAGE')
    OR has_any_column_privilege('authenticated','djm.part_brands','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('authenticated','djm.rack_locations','SELECT,INSERT,UPDATE')
  THEN RAISE EXCEPTION 'Unexpected direct catalogue privileges'; END IF;
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'Active Owner and Admin required'; END IF;
  INSERT INTO djm.spareparts(id,sku,name,unit,procurement_method,master_status,active)
  VALUES(v_part,'QA030-'||v_part::text,'Uji Edit 030','pcs','stock',NULL,true);
  PERFORM set_config('djm_release.owner',v_owner::text,true);
  PERFORM set_config('djm_release.admin',v_admin::text,true);
  PERFORM set_config('djm_release.part',v_part::text,true);
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true) IS NOT NULL;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
  v_name text:='QA030-'||left(v_part::text,36); v_brand uuid; v_rack uuid;
  d jsonb; r jsonb; v_key uuid:=gen_random_uuid();
BEGIN
  v_brand:=(public.djm_create_sparepart_reference('brand',v_name)->>'id')::uuid;
  v_rack:=(public.djm_create_sparepart_reference('rack',lower(v_name))->>'id')::uuid;
  IF (public.djm_create_sparepart_reference('brand',lower(v_name))->>'id')::uuid IS DISTINCT FROM v_brand
    OR (public.djm_create_sparepart_reference('rack',v_name)->>'id')::uuid IS DISTINCT FROM v_rack
    OR NOT public.djm_list_sparepart_brands() @> jsonb_build_array(jsonb_build_object('id',v_brand,'name',v_name))
    OR NOT public.djm_list_inventory_racks() @> jsonb_build_array(jsonb_build_object('id',v_rack,'code',upper(v_name)))
  THEN RAISE EXCEPTION 'Reference lists or retry did not return same UUID'; END IF;
  d:=public.djm_get_sparepart_edit(v_part);
  r:=public.djm_save_sparepart_edit(v_key,v_part,d->>'edit_token','Uji Edit 030','pcs','stock',NULL,NULL,
    v_brand,v_rack,0,ARRAY[]::uuid[],ARRAY[]::uuid[],NULL,NULL,false,NULL,2.5,0,NULL,true,false);
  IF NOT r @> jsonb_build_object('id',v_part,'sku',v_name) OR r->>'movement_id' IS NULL
    OR r IS DISTINCT FROM public.djm_save_sparepart_edit(v_key,v_part,d->>'edit_token','Uji Edit 030','pcs','stock',NULL,NULL,
      v_brand,v_rack,0,ARRAY[]::uuid[],ARRAY[]::uuid[],NULL,NULL,false,NULL,2.5,0,NULL,true,false)
    OR NOT public.djm_get_sparepart_edit(v_part) @> jsonb_build_object('brand_id',v_brand,'rack_id',v_rack,'available_stock',2.5)
  THEN RAISE EXCEPTION 'Edit reference, stock or retry mismatch'; END IF;
  IF current_setting('djm_release.test_create')::boolean THEN
    v_key:=gen_random_uuid();
    r:=public.djm_register_inventory_sparepart_with_brand(v_key,'Uji Tambah 030','pcs','stock',
      v_brand,NULL,NULL,v_rack,ARRAY[]::uuid[],ARRAY[]::uuid[],80,120,false,3,true);
    IF NOT r @> jsonb_build_object('brand_id',v_brand,'master_status','active')
      OR r IS DISTINCT FROM public.djm_register_inventory_sparepart_with_brand(v_key,'Uji Tambah 030','pcs','stock',
        v_brand,NULL,NULL,v_rack,ARRAY[]::uuid[],ARRAY[]::uuid[],80,120,false,3,true)
      OR NOT public.djm_get_sparepart_edit((r->>'id')::uuid) @> jsonb_build_object('brand_id',v_brand,'rack_id',v_rack,'available_stock',3)
    THEN RAISE EXCEPTION 'New sparepart reference or retry mismatch'; END IF;
  END IF;
  PERFORM set_config('djm_release.brand',v_brand::text,true);
  PERFORM set_config('djm_release.rack',v_rack::text,true);
END;
$$;

SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true) IS NOT NULL;
DO $$
BEGIN
  BEGIN
    PERFORM public.djm_create_sparepart_reference('brand','QA030-Tidak Sah');
    RAISE EXCEPTION 'Admin created a brand';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_create_sparepart_reference('rack','QA030-Tidak Sah');
    RAISE EXCEPTION 'Admin created a rack';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_list_sparepart_brands();
    RAISE EXCEPTION 'Admin read Owner-only references endpoint';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=v_part AND movement_type='opening_stock' AND qty_delta=2.5)<>1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id IN
      (current_setting('djm_release.brand')::uuid,current_setting('djm_release.rack')::uuid)
      AND action IN ('sparepart_brand_created','rack_location_created'))<>2
  THEN RAISE EXCEPTION 'Duplicate ledger or audit rows'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 030 production privileges, reference creation/reuse, Edit and opening stock rollback';
