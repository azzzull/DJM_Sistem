\set ON_ERROR_STOP on
\ir ../migrations/20261130003200_032_rack_master.sql

BEGIN;
INSERT INTO djm.rack_locations(id,code,is_active) VALUES(pg_temp.inv_id(325),'RAK-HISTORIS',false);
-- Historical assignment predates the new write guard. Use fixture-only trigger control.
ALTER TABLE djm.spareparts DISABLE TRIGGER validate_sparepart_rack_assignment;
UPDATE djm.spareparts SET rack_id=pg_temp.inv_id(325) WHERE id=pg_temp.inv_id(22);
ALTER TABLE djm.spareparts ENABLE TRIGGER validate_sparepart_rack_assignment;

DO $$
DECLARE signature regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.djm_list_inventory_rack_master()'::regprocedure,
    'public.djm_get_inventory_rack(uuid)'::regprocedure,
    'public.djm_save_inventory_rack(uuid,uuid,text,text,text,text,boolean)'::regprocedure] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Unexpected Master Rak ACL';
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated','djm.rack_locations','INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Direct write ACL exposed';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(320),NULL,NULL,''NO'',''Area'',NULL,false)','22023');
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(3)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_inventory_rack_master()','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(320),NULL,NULL,''NO'',''Area'',NULL,true)','42501');
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(1)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(320),NULL,NULL,''A-32'','' '',NULL,true)','22023');

DO $$
DECLARE saved jsonb; changed jsonb; detail jsonb; v_id uuid; v_part uuid; v_other uuid;
BEGIN
  saved := public.djm_save_inventory_rack(pg_temp.inv_id(321),NULL,NULL,' a-32 ','Area lama','Bagian atas',true);
  v_id := (saved->>'id')::uuid;
  PERFORM set_config('djm_test.rack32',v_id::text,true);
  IF saved->>'code' <> 'A-32' OR saved->>'name' <> 'Area lama' OR saved->>'notes' <> 'Bagian atas'
    OR saved IS DISTINCT FROM public.djm_save_inventory_rack(pg_temp.inv_id(321),NULL,NULL,'A-32','Area lama','Bagian atas',true)
    OR public.djm_create_sparepart_reference('rack','a-32')->>'id' IS DISTINCT FROM v_id::text THEN
    RAISE EXCEPTION 'Shared save retry or older client compatibility failed';
  END IF;
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(322),NULL,NULL,''a-32'',''Duplikat'',NULL,true)','DJ039');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(322),NULL,NULL,''rak-historis'',''Duplikat'',NULL,true)','DJ039');

  v_part := (public.djm_register_inventory_sparepart(pg_temp.inv_id(323),'Barang rak','pcs','stock',NULL,NULL,v_id,
    NULL,NULL,12,20,false,2.75,true)->>'id')::uuid;
  PERFORM set_config('djm_test.part32',v_part::text,true);
  detail := public.djm_get_inventory_rack(v_id);
  IF detail->>'part_count' <> '1' OR detail->'spareparts'->0 IS DISTINCT FROM jsonb_build_object(
    'id',v_part,'name','Barang rak','sku',public.djm_get_inventory_sparepart(v_part)->>'sku','unit','pcs','available_stock',2.75)
    OR detail->'spareparts'->0 ?| ARRAY['unit_cost','margin_amount','selling_price'] THEN
    RAISE EXCEPTION 'Wrong Rack linked item projection or stock value';
  END IF;
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(public.djm_list_inventory_rack_master()) r WHERE r->>'id'=v_id::text AND r->>'part_count'='1') THEN
    RAISE EXCEPTION 'Rack list lacks actual linked count';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(324),%L,%L,''A-32'',''Area'',NULL,false)',
    v_id,saved->>'edit_token'),'DJ040');

  changed := public.djm_save_inventory_rack(pg_temp.inv_id(324),v_id,saved->>'edit_token','B-32','Area baru',NULL,true);
  IF changed->>'id' IS DISTINCT FROM v_id::text OR changed->>'name' <> 'Area baru'
    OR public.djm_get_inventory_sparepart(v_part)->>'rack_code' <> 'B-32'
    OR public.djm_get_inventory_sparepart(v_part)->>'rack_name' <> 'Area baru'
    OR public.djm_get_inventory_sparepart(v_part)->>'available_stock' <> '2.750'
    OR changed IS DISTINCT FROM public.djm_save_inventory_rack(pg_temp.inv_id(324),v_id,saved->>'edit_token','B-32','Area baru',NULL,true) THEN
    RAISE EXCEPTION 'Rack rename changed identity, stock or failed to update Sparepart';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(326),%L,%L,''C-32'',''Stale'',NULL,true)',
    v_id,saved->>'edit_token'),'40001');
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_move_part_rack(pg_temp.inv_id(22),%L)',pg_temp.inv_id(325)),'P0001');
  v_other := (public.djm_save_inventory_rack(pg_temp.inv_id(327),NULL,NULL,'DEST-32','Area tujuan',NULL,true)->>'id')::uuid;
  PERFORM public.djm_move_part_rack(v_part,v_other);
  changed := public.djm_save_inventory_rack(pg_temp.inv_id(328),v_id,changed->>'edit_token','B-32','Area baru',NULL,false);
  IF changed->>'active' <> 'false' OR changed->>'part_count' <> '0'
    OR EXISTS (SELECT FROM jsonb_array_elements(public.djm_list_inventory_racks()) r WHERE r->>'id'=v_id::text) THEN
    RAISE EXCEPTION 'Inactive rack is still selectable or linked count is wrong';
  END IF;
  PERFORM set_config('djm_test.rack32_token',changed->>'edit_token',true);
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_register_inventory_sparepart(pg_temp.inv_id(329),''Barang baru'',''pcs'',''stock'',p_rack_id=>%L,p_selling_price=>20)',v_id),'23514');
END;
$$;
RESET ROLE;
SELECT pg_temp.expect_inv_error('UPDATE djm.spareparts SET rack_id=current_setting(''djm_test.rack32'')::uuid WHERE id=pg_temp.inv_id(22)','23514');
SELECT pg_temp.expect_inv_error('DELETE FROM djm.rack_locations WHERE id=current_setting(''djm_test.rack32'')::uuid','23503');
DO $$
BEGIN
  IF (SELECT count(*) FROM djm.audit_logs WHERE entity_id=current_setting('djm_test.rack32')::uuid AND entity_type='rack_location')<>3
    OR (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=current_setting('djm_test.part32')::uuid)<>1
    OR NOT EXISTS (SELECT FROM djm.spareparts WHERE id=pg_temp.inv_id(22) AND rack_id=pg_temp.inv_id(325)) THEN
    RAISE EXCEPTION 'Retry, stock ledger or historical rack reference failed';
  END IF;
END;
$$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
DO $$
DECLARE
  row_json jsonb := public.djm_get_inventory_rack(pg_temp.inv_id(325));
  v_saved jsonb; v_rack_id uuid; v_proposal jsonb; v_detail jsonb;
BEGIN
  IF row_json->>'edit_token' IS NOT NULL OR row_json->'spareparts'->0->>'sku' <> 'SKU-024-C'
    OR row_json->'spareparts'->0 ?| ARRAY['unit_cost','margin_amount','selling_price']
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(public.djm_list_inventory_rack_master()) r WHERE r->>'code'='RAK-HISTORIS') THEN
    RAISE EXCEPTION 'Admin historical Rack visibility does not match projection';
  END IF;
  v_saved := public.djm_save_inventory_rack(pg_temp.inv_id(333),NULL,NULL,' lower-32 ','Area Admin','Catatan Admin',true);
  v_rack_id := (v_saved->>'id')::uuid;
  IF v_saved->>'edit_token' IS NOT NULL OR v_saved->>'active' <> 'true' OR v_saved->>'code' <> 'LOWER-32'
    OR public.djm_get_inventory_rack(v_rack_id)->>'name' <> 'Area Admin'
    OR v_saved IS DISTINCT FROM public.djm_save_inventory_rack(pg_temp.inv_id(333),NULL,NULL,'LOWER-32','Area Admin','Catatan Admin',true)
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(public.djm_list_inventory_racks()) r WHERE r->>'id'=v_rack_id::text) THEN
    RAISE EXCEPTION 'Admin create, redacted retry or immediate picker availability failed';
  END IF;
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_save_inventory_rack(pg_temp.inv_id(334),NULL,NULL,''lower-32'',''Duplikat'',NULL,true)','DJ039');
  -- A valid edit token from an Owner response must not grant edit/reactivation to Admin.
  PERFORM pg_temp.expect_inv_error(format(
    'SELECT public.djm_save_inventory_rack(pg_temp.inv_id(334),%L,%L,''B-32'',''Ubah'',NULL,true)',
    current_setting('djm_test.rack32'),current_setting('djm_test.rack32_token')),'42501');
  PERFORM pg_temp.expect_inv_error(format(
    'SELECT public.djm_save_inventory_rack(pg_temp.inv_id(335),%L,%L,''LOWER-32'',''Area Admin'',NULL,false)',v_rack_id,repeat('0',64)),'42501');
  PERFORM pg_temp.expect_inv_error(format(
    'SELECT public.djm_save_inventory_rack(pg_temp.inv_id(336),%L,%L,''LOWER-32'',''Ubah rak sendiri'',NULL,true)',v_rack_id,repeat('0',64)),'42501');
  v_proposal := public.djm_register_inventory_sparepart(pg_temp.inv_id(337),'Usulan rak Admin','pcs','stock',p_rack_id=>v_rack_id);
  v_detail := public.djm_get_inventory_sparepart((v_proposal->>'id')::uuid);
  IF v_proposal->>'master_status' <> 'pending' OR v_detail->>'rack_code' <> 'LOWER-32' OR v_detail->>'rack_name' <> 'Area Admin'
    OR v_detail ?| ARRAY['unit_cost','margin_amount','legacy_price_input']
    OR public.djm_get_inventory_sparepart(current_setting('djm_test.part32')::uuid) ?| ARRAY['unit_cost','margin_amount']
    OR public.djm_get_inventory_rack(v_rack_id)->'spareparts'->0 ?| ARRAY['unit_cost','margin_amount'] THEN
    RAISE EXCEPTION 'Admin proposal Rack association or price privacy failed';
  END IF;
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM djm.audit_logs WHERE actor_user_id=pg_temp.inv_id(2) AND entity_type='rack_location'
    AND action='rack_location_created')<>1 THEN RAISE EXCEPTION 'Admin create retry wrote more than one audit'; END IF;
END;
$$;
ROLLBACK;
\echo PASS Master Rak 032 RPCs, ACL, stock, audit and inactive references

-- Two authenticated RPC sessions overlap on the same normalized code.
CREATE EXTENSION dblink WITH SCHEMA extensions;
CREATE FUNCTION public.test_rack32_save(p_key uuid,p_code text,p_staff uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',p_staff::text,true);
  PERFORM public.djm_save_inventory_rack(p_key,NULL,NULL,p_code,'Area konkuren',NULL,true);
  RETURN 'ok';
EXCEPTION WHEN SQLSTATE 'DJ039' THEN RETURN SQLSTATE;
END;
$$;
DO $$
DECLARE
  v_conn text := format('hostaddr=::1 port=%s dbname=%L user=%L',inet_server_port(),current_database(),current_user);
  v_status text;
BEGIN
  PERFORM extensions.dblink_connect('rack32_first',v_conn);
  PERFORM extensions.dblink_connect('rack32_second',v_conn);
  PERFORM extensions.dblink_exec('rack32_first','BEGIN');
  SELECT outcome INTO STRICT v_status FROM extensions.dblink('rack32_first',
    'SELECT public.test_rack32_save(''03200000-0000-4000-a000-000000000331'',''SAME-32'',''02400000-0000-4000-a000-000000000001'')') AS r(outcome text);
  IF v_status <> 'ok' THEN RAISE EXCEPTION 'First concurrent save failed'; END IF;
  IF extensions.dblink_send_query('rack32_second',
    'SELECT public.test_rack32_save(''03200000-0000-4000-a000-000000000332'','' same-32 '',''02400000-0000-4000-a000-000000000002'')') <> 1 THEN
    RAISE EXCEPTION 'Concurrent request could not start';
  END IF;
  PERFORM pg_sleep(0.2);
  IF extensions.dblink_is_busy('rack32_second') <> 1 THEN
    RAISE EXCEPTION 'Competing save did not wait for the uncommitted first save';
  END IF;
  PERFORM extensions.dblink_exec('rack32_first','COMMIT');
  SELECT outcome INTO STRICT v_status FROM extensions.dblink_get_result('rack32_second') AS r(outcome text);
  PERFORM extensions.dblink_disconnect('rack32_first');
  PERFORM extensions.dblink_disconnect('rack32_second');
  IF v_status <> 'DJ039' OR (SELECT count(*) FROM djm.rack_locations WHERE code='SAME-32') <> 1 THEN
    RAISE EXCEPTION 'Concurrent save did not reject duplicate code';
  END IF;
END;
$$;
\echo PASS Master Rak 032 concurrent normalized code
