\set ON_ERROR_STOP on
\ir ../migrations/20261126003000_030_sparepart_references.sql

BEGIN;
INSERT INTO djm.rack_locations(id,code,is_active) VALUES(pg_temp.inv_id(313),'RAK-NONAKTIF',false);
CREATE FUNCTION pg_temp.register030(p_key integer,p_brand uuid,p_rack uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_register_inventory_sparepart_with_brand(pg_temp.inv_id(p_key),'Barang dengan referensi','pcs','stock',
    p_brand,NULL,NULL,p_rack,ARRAY[]::uuid[],ARRAY[]::uuid[],70,100,false,2,true)
$$;

DO $$
DECLARE signature regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_list_sparepart_brands()'::regprocedure,'public.djm_create_sparepart_reference(text,text)'::regprocedure,
    'public.djm_register_inventory_sparepart_with_brand(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Unexpected Sparepart reference ACL';
    END IF;
  END LOOP;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_reference(''brand'',''Tidak sah'')','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_reference(''rack'',''NO'')','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_sparepart_brands()','42501');
SELECT pg_temp.expect_inv_error('SELECT pg_temp.register030(309,NULL,NULL)','42501');
DO $$
BEGIN
  IF public.djm_register_inventory_sparepart(pg_temp.inv_id(310),'Usulan Admin','pcs','stock')->>'master_status' <> 'pending' THEN
    RAISE EXCEPTION 'Existing Admin proposal contract changed';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(1)::text,true);
DO $$
DECLARE v_brand uuid; v_rack uuid; result jsonb; v_part uuid; edit jsonb; v_old uuid;
BEGIN
  v_brand:=(public.djm_create_sparepart_reference('brand','  Merek Lokal  ')->>'id')::uuid;
  v_rack:=(public.djm_create_sparepart_reference('rack',' a-01 ')->>'id')::uuid;
  IF NOT public.djm_create_sparepart_reference('brand','mErEk lokal') @>
      jsonb_build_object('id',v_brand,'name','Merek Lokal')
    OR NOT public.djm_create_sparepart_reference('rack','a-01') @> jsonb_build_object('id',v_rack,'name','A-01')
    OR NOT public.djm_list_sparepart_brands() @> jsonb_build_array(jsonb_build_object('id',v_brand,'name','Merek Lokal'))
    OR NOT public.djm_list_inventory_racks() @> jsonb_build_array(jsonb_build_object('id',v_rack,'code','A-01'))
    OR NOT public.djm_create_sparepart_reference('brand','  merek PART  ') @> jsonb_build_object('id',pg_temp.inv_id(40)) THEN
    RAISE EXCEPTION 'Created references were not listed or not reused';
  END IF;
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_reference(''rack'',''rak-nonaktif'')','DJ037');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_reference(''invalid'',''x'')','22023');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_reference(''brand'',''  '')','22023');
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.register030(311,%L,%L)',pg_temp.inv_id(399),v_rack),'23514');
  result:=pg_temp.register030(311,v_brand,v_rack);
  v_part:=(result->>'id')::uuid;
  IF NOT result @> jsonb_build_object('brand_id',v_brand,'master_status','active')
    OR result IS DISTINCT FROM pg_temp.register030(311,v_brand,v_rack) THEN
    RAISE EXCEPTION 'Owner create or retry mismatch';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.register030(311,%L,%L)',pg_temp.inv_id(40),v_rack),'22023');
  PERFORM set_config('djm_test.references_part',v_part::text,true);
  PERFORM set_config('djm_test.references_brand',v_brand::text,true);
  PERFORM set_config('djm_test.references_rack',v_rack::text,true);

  v_old:=(public.djm_register_inventory_sparepart(pg_temp.inv_id(312),'Barang jalur lama','pcs','stock',p_selling_price=>100)->>'id')::uuid;
  PERFORM pg_temp.expect_inv_error(format('SELECT pg_temp.register030(312,%L,%L)',v_brand,v_rack),'22023');
  IF public.djm_get_sparepart_edit(v_old)->>'brand_id' IS NOT NULL THEN RAISE EXCEPTION 'Legacy request changed a previously saved item'; END IF;

  edit:=public.djm_get_sparepart_edit(v_part);
  IF NOT edit @> jsonb_build_object('brand_id',v_brand,'rack_id',v_rack,'available_stock',2) THEN
    RAISE EXCEPTION 'New references do not appear on Owner Edit';
  END IF;
  PERFORM public.djm_save_sparepart_edit(pg_temp.inv_id(314),v_part,edit->>'edit_token','Barang dengan referensi',
    'pcs','stock',NULL,NULL,pg_temp.inv_id(40),v_rack,0,ARRAY[]::uuid[],ARRAY[]::uuid[],70,100,false,NULL,NULL,NULL,NULL,false);
  IF public.djm_get_sparepart_edit(v_part)->>'brand_id' IS DISTINCT FROM pg_temp.inv_id(40)::text THEN
    RAISE EXCEPTION '029 Edit did not accept the existing catalogue reference';
  END IF;
END;
$$;

RESET ROLE;
DO $$
DECLARE v_part uuid:=current_setting('djm_test.references_part')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.part_brands WHERE lower(name)='merek lokal')<>1
    OR (SELECT count(*) FROM djm.rack_locations WHERE lower(code)='a-01')<>1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id IN (current_setting('djm_test.references_brand')::uuid,
      current_setting('djm_test.references_rack')::uuid) AND action IN ('sparepart_brand_created','rack_location_created'))<>2
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_part AND action='sparepart_brand_assigned')<>1
    OR (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=v_part AND movement_type='opening_stock' AND qty_delta=2)<>1
    OR (SELECT count(*) FROM djm.spareparts WHERE name='Barang dengan referensi')<>1 THEN
    RAISE EXCEPTION 'Duplicate reference, item, stock or audit detected';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 030 Owner references, canonical reuse, idempotent Save, ACL, and stock';
