-- Database PostgreSQL loopback disposable setelah 023. Fixture lama dibuat sebelum kandidat.
\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),false) THEN
    RAISE EXCEPTION 'INV-01 tests require a dedicated loopback fixture';
  END IF;
END;
$$;
CREATE FUNCTION pg_temp.inv_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE
AS $$ SELECT ('02400000-0000-4000-a000-' || lpad(n::text,12,'0'))::uuid $$;

CREATE FUNCTION pg_temp.expect_inv_error(stmt text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'Expected SQLSTATE %, but statement succeeded', expected;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>expected THEN RAISE; END IF;
END;
$$;

BEGIN;
INSERT INTO auth.users(id) SELECT pg_temp.inv_id(n) FROM generate_series(1,4) n;
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  (pg_temp.inv_id(1),'Owner fixture','owner',true),
  (pg_temp.inv_id(2),'Admin fixture','admin',true),
  (pg_temp.inv_id(3),'Owner nonaktif','owner',false);
INSERT INTO djm.customers(id,name) VALUES(pg_temp.inv_id(10),'Pelanggan fixture');
INSERT INTO djm.vehicles(id,current_plate) VALUES(pg_temp.inv_id(11),'B 2401 AA');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id)
VALUES(pg_temp.inv_id(12),'PKB-INV01',pg_temp.inv_id(10),pg_temp.inv_id(11));
INSERT INTO djm.suppliers(id,name,phone,address,is_active) VALUES
  (pg_temp.inv_id(30),'Supplier A','+62-2401','Alamat A',true),
  (pg_temp.inv_id(31),'Supplier B',NULL,NULL,true),
  (pg_temp.inv_id(32),'Supplier C',NULL,NULL,false);
INSERT INTO djm.part_brands(id,name) VALUES(pg_temp.inv_id(40),'Merek part');
INSERT INTO djm.vehicle_brands(id,name,is_active) VALUES
  (pg_temp.inv_id(41),'Merek fixture aktif',true),(pg_temp.inv_id(42),'Merek fixture nonaktif',false);
INSERT INTO djm.vehicle_models(id,brand_id,name) VALUES
  (pg_temp.inv_id(43),pg_temp.inv_id(41),'Model A'),
  (pg_temp.inv_id(44),pg_temp.inv_id(41),'Model B'),
  (pg_temp.inv_id(45),pg_temp.inv_id(42),'Model C');
INSERT INTO djm.spareparts(id,sku,name,category,unit,unit_cost,selling_price,active) VALUES
  (pg_temp.inv_id(20),'SP-000001','Filter','Filter / Oli','Pcs ',65,100,true),
  (pg_temp.inv_id(21),'SKU-024-B','Filter',' filter ','PCS',8,0,false),
  (pg_temp.inv_id(22),'SKU-024-C','Klip',NULL,'set',0,0,true);
INSERT INTO djm.service_lines(id,service_order_id,kind,source_type,sparepart_id,description,qty,cost_unit_snapshot,sale_unit_snapshot)
VALUES(pg_temp.inv_id(13),pg_temp.inv_id(12),'part','inventory',pg_temp.inv_id(20),'Filter lama',1,65,100);
INSERT INTO djm.purchases(id,purchase_number,supplier_id,purchase_kind,service_order_id)
VALUES(pg_temp.inv_id(14),'PO-INV01',pg_temp.inv_id(30),'direct_for_service',pg_temp.inv_id(12));
INSERT INTO djm.purchase_lines(id,purchase_id,line_type,sparepart_id,description,qty,cost_unit,linked_service_line_id)
VALUES(pg_temp.inv_id(15),pg_temp.inv_id(14),'part',pg_temp.inv_id(20),'Filter lama',1,65,pg_temp.inv_id(13));
CREATE TEMP TABLE inv_before_parts AS SELECT p.id,to_jsonb(p) AS payload FROM djm.spareparts p;
CREATE TEMP TABLE inv_before_rpcs AS SELECT p.oid,p.proacl,p.proowner FROM pg_proc p
WHERE p.oid='public.djm_list_spareparts(integer,integer)'::regprocedure;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000002';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(public.djm_list_spareparts()) i WHERE i->>'unit_cost'='65.00') THEN
    RAISE EXCEPTION 'Baseline cost exposure was not reproduced';
  END IF;
END;
$$;
COMMIT;

\ir ../migrations/20261124002400_024_inv01_inventory_master.sql

BEGIN;
DO $$
DECLARE relation regclass; signature regprocedure; client text;
BEGIN
  IF EXISTS (SELECT FROM inv_before_parts b LEFT JOIN djm.spareparts p ON p.id=b.id
    WHERE p.id IS NULL OR NOT to_jsonb(p) @> b.payload)
    OR NOT EXISTS (SELECT FROM inv_before_rpcs b JOIN pg_proc p USING (oid)
      WHERE p.proacl IS NOT DISTINCT FROM b.proacl AND p.proowner=b.proowner) THEN
    RAISE EXCEPTION 'Historical row, legacy function identity or grant changed';
  END IF;
  FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(client,'djm','USAGE') OR has_sequence_privilege(client,'djm.sparepart_sku_seq','USAGE,SELECT,UPDATE') THEN
      RAISE EXCEPTION 'Internal schema or SKU sequence accessible';
    END IF;
    FOREACH relation IN ARRAY ARRAY['djm.spareparts'::regclass,'djm.suppliers'::regclass,
      'djm.sparepart_suppliers'::regclass,'djm.sparepart_vehicle_models'::regclass,
      'djm.purchase_lines'::regclass,'djm.audit_logs'::regclass,'djm.command_requests'::regclass] LOOP
      IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=relation)
        OR EXISTS(SELECT FROM pg_policy WHERE polrelid=relation)
        OR has_any_column_privilege(client,relation,'SELECT,INSERT,UPDATE')
        OR has_table_privilege(client,relation,'DELETE,TRUNCATE') THEN
        RAISE EXCEPTION 'Internal table ACL or RLS mismatch: %',relation;
      END IF;
    END LOOP;
    IF has_function_privilege(client,'djm.inventory_sparepart_record(djm.spareparts,boolean)','EXECUTE') THEN
      RAISE EXCEPTION 'Untrusted roles can bypass the projection guard';
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_list_spareparts(integer,integer)'::regprocedure,
    'public.djm_list_inventory_spareparts(integer,integer)'::regprocedure,
    'public.djm_get_inventory_sparepart(uuid)'::regprocedure,
    'public.djm_list_inventory_suppliers(integer,integer)'::regprocedure,
    'public.djm_create_sparepart_draft(uuid,text,text,text,text,uuid,text,numeric,uuid[],uuid[])'::regprocedure,
    'public.djm_set_sparepart_prices(uuid,integer,numeric,numeric,text,boolean)'::regprocedure,
    'public.djm_set_sparepart_procurement_method(uuid,text,text,text)'::regprocedure,
    'public.djm_save_inventory_supplier(uuid,integer,text,text,text,boolean)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'RPC boundary mismatch: %', signature;
    END IF;
  END LOOP;
END;
$$;
-- Simulasikan snapshot yang sudah memiliki NULL, tanpa mengubah fixture positif/nol.
UPDATE djm.spareparts SET selling_price=NULL,unit_cost=NULL WHERE id=pg_temp.inv_id(22);
SET LOCAL ROLE anon;
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_inventory_spareparts()','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000003';
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(NULL,NULL,NULL,NULL,NULL)','42501');
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000004';
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_inventory_spareparts()','42501');
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000002';
SELECT pg_temp.expect_inv_error('SELECT unit_cost FROM djm.spareparts','42501');
SELECT pg_temp.expect_inv_error('SELECT amount FROM djm.purchase_lines','42501');
SELECT pg_temp.expect_inv_error('SELECT after_data FROM djm.audit_logs','42501');
SELECT pg_temp.expect_inv_error('UPDATE djm.spareparts SET selling_price=1','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(pg_temp.inv_id(20),1,10,20,''Coba'')','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_procurement_method(pg_temp.inv_id(20),NULL,''stock'',''Coba'')','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_inventory_supplier(pg_temp.inv_id(30),1,''X'',NULL,NULL,true)','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_inventory_spareparts(NULL,0)','22023');
SELECT pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_draft(pg_temp.inv_id(50),''Draft'',''pcs'',''stock'',p_supplier_ids=>ARRAY[pg_temp.inv_id(32)])','23514');
SELECT pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_draft(pg_temp.inv_id(50),''Draft'',''pcs'',''stock'',p_vehicle_model_ids=>ARRAY[pg_temp.inv_id(45)])','23514');

DO $$
DECLARE draft jsonb; record jsonb; row_data jsonb;
BEGIN
  FOR row_data IN SELECT value FROM jsonb_array_elements(public.djm_list_spareparts() || public.djm_list_inventory_spareparts()) LOOP
    IF row_data ?| ARRAY['unit_cost','margin_amount','recorded_selling_price'] OR row_data->'selling_price' IS DISTINCT FROM 'null'::jsonb THEN
      RAISE EXCEPTION 'Admin list exposed cost, margin or unverified prices';
    END IF;
  END LOOP;
  IF public.djm_list_inventory_spareparts(1,0)->0->>'id' IS DISTINCT FROM pg_temp.inv_id(20)::text
    OR public.djm_list_inventory_spareparts(1,1)->0->>'id' IS DISTINCT FROM pg_temp.inv_id(21)::text THEN
    RAISE EXCEPTION 'Equal-name pagination moved stable IDs';
  END IF;
  IF public.djm_get_inventory_sparepart(pg_temp.inv_id(20))->>'price_status'<>'legacy_unverified'
    OR public.djm_get_inventory_sparepart(pg_temp.inv_id(21))->>'price_status'<>'zero_review'
    OR public.djm_get_inventory_sparepart(pg_temp.inv_id(22))->>'price_status'<>'missing'
    OR public.djm_get_inventory_sparepart(pg_temp.inv_id(22))->>'master_status'<>'active' THEN
    RAISE EXCEPTION 'Legacy flags and price states should remain distinct';
  END IF;
  draft := public.djm_create_sparepart_draft(pg_temp.inv_id(50),'Draft','pcs','by_order','OEM-24',
    pg_temp.inv_id(40),'Filter',2,ARRAY[pg_temp.inv_id(31),pg_temp.inv_id(30)],ARRAY[pg_temp.inv_id(43),pg_temp.inv_id(44)]);
  IF draft IS DISTINCT FROM public.djm_create_sparepart_draft(pg_temp.inv_id(50),'Draft','pcs','by_order','OEM-24',
    pg_temp.inv_id(40),'Filter',2,ARRAY[pg_temp.inv_id(30),pg_temp.inv_id(31)],ARRAY[pg_temp.inv_id(44),pg_temp.inv_id(43)])
    OR draft->>'sku' IS DISTINCT FROM 'SP-000002' OR draft->>'master_status' IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Draft replay or SKU collision handling failed';
  END IF;
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_create_sparepart_draft(pg_temp.inv_id(50),''Ubah'',''pcs'',''stock'')','22023');
  PERFORM set_config('djm_test.inv_part',draft->>'id',true);
  record := public.djm_get_inventory_sparepart((draft->>'id')::uuid);
  IF record ?| ARRAY['unit_cost','margin_amount','recorded_selling_price'] OR record->>'active'<>'false'
    OR record->'selling_price' IS DISTINCT FROM 'null'::jsonb OR record->>'part_number'<>'OEM-24'
    OR jsonb_array_length(record->'suppliers')<>2 OR jsonb_array_length(record->'vehicle_models')<>2 THEN
    RAISE EXCEPTION 'Draft data, supplier links, fitment or security mismatch';
  END IF;
  IF (public.djm_list_inventory_suppliers()->0)->>'phone' IS DISTINCT FROM '+62-2401' THEN
    RAISE EXCEPTION 'Supplier list lost historical contact';
  END IF;
END;
$$;

SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000001';
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(pg_temp.inv_id(21),1,8,0,''Gratis'')','22023');
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(pg_temp.inv_id(20),1,10,20.001,''Presisi'')','22023');
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(pg_temp.inv_id(20),1,''NaN'',20,''NaN'')','22023');
SELECT pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(current_setting(''djm_test.inv_part'')::uuid,1,10,20,''Draft'')','23514');
DO $$
DECLARE result jsonb; supplier jsonb;
BEGIN
  result := public.djm_get_inventory_sparepart(pg_temp.inv_id(20));
  IF (result->>'unit_cost')::numeric IS DISTINCT FROM 65
    OR (result->>'recorded_selling_price')::numeric IS DISTINCT FROM 100
    OR result->'margin_amount' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Owner legacy read failed'; END IF;
  result := public.djm_set_sparepart_prices(pg_temp.inv_id(20),1,70,120,'Verifikasi vendor');
  IF (result->>'unit_cost')::numeric IS DISTINCT FROM 70 OR (result->>'margin_amount')::numeric IS DISTINCT FROM 50
    OR (result->>'price_version')::int IS DISTINCT FROM 2 OR result->>'master_status' IS DISTINCT FROM 'active'
    OR result->>'price_status' IS DISTINCT FROM 'official' THEN RAISE EXCEPTION 'Owner price mutation failed'; END IF;
  PERFORM public.djm_set_sparepart_prices(pg_temp.inv_id(21),1,8,0,'Sampel gratis',true);
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_prices(pg_temp.inv_id(20),1,70,130,''Stale'')','40001');
  PERFORM public.djm_set_sparepart_procurement_method(pg_temp.inv_id(20),NULL,'stock','Simpan rutin');
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_set_sparepart_procurement_method(pg_temp.inv_id(20),NULL,''by_order'',''Stale'')','40001');
  supplier := public.djm_save_inventory_supplier(pg_temp.inv_id(33),0,'Supplier baru','0812','Alamat baru',true);
  IF supplier IS DISTINCT FROM public.djm_save_inventory_supplier(pg_temp.inv_id(33),0,'Supplier baru','0812','Alamat baru',true)
    OR supplier->>'row_version' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Supplier creation replay mismatch'; END IF;
  PERFORM public.djm_save_inventory_supplier(pg_temp.inv_id(30),1,'Supplier A','+62-2401','Alamat A',false);
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_save_inventory_supplier(pg_temp.inv_id(30),1,''Supplier A'',NULL,NULL,true)','40001');
END;
$$;

SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000002';
DO $$
DECLARE detail jsonb; old_list jsonb; posted jsonb;
BEGIN
  detail := public.djm_get_inventory_sparepart(pg_temp.inv_id(20));
  SELECT item INTO old_list FROM jsonb_array_elements(public.djm_list_spareparts()) item
  WHERE item->>'id'=pg_temp.inv_id(20)::text;
  IF (detail->>'selling_price')::numeric IS DISTINCT FROM 120 OR (old_list->>'selling_price')::numeric IS DISTINCT FROM 120
    OR detail->>'procurement_method' IS DISTINCT FROM 'stock'
    OR detail ?| ARRAY['unit_cost','margin_amount','recorded_selling_price'] OR old_list ? 'unit_cost' THEN
    RAISE EXCEPTION 'Admin official price or redaction mismatch';
  END IF;
  detail := public.djm_get_inventory_sparepart(pg_temp.inv_id(21));
  IF (detail->>'selling_price')::numeric IS DISTINCT FROM 0 OR detail->>'price_status' IS DISTINCT FROM 'official'
    OR detail->>'master_status' IS DISTINCT FROM 'inactive' THEN
    RAISE EXCEPTION 'Intentional free price should be official without reactivation';
  END IF;
  detail := public.djm_get_inventory_sparepart(current_setting('djm_test.inv_part')::uuid);
  IF detail->'suppliers'->0->>'active' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Deactivating a supplier removed the historical reference';
  END IF;
  posted := public.djm_post_purchase(pg_temp.inv_id(14));
  IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(posted) k) IS DISTINCT FROM ARRAY['id','replayed','status'] THEN
    RAISE EXCEPTION 'Legacy purchase response returned a sensitive field';
  END IF;
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM djm.service_lines sl JOIN djm.purchase_lines pl ON pl.linked_service_line_id=sl.id
    JOIN djm.purchases po ON po.id=pl.purchase_id JOIN djm.spareparts p ON p.id=sl.sparepart_id
    WHERE sl.id=pg_temp.inv_id(13) AND sl.sparepart_id=pl.sparepart_id AND po.supplier_id=pg_temp.inv_id(30)
      AND p.sku='SP-000001' AND p.category='Filter / Oli' AND p.unit='Pcs '
      AND sl.cost_unit_snapshot=65 AND sl.sale_unit_snapshot=100 AND pl.amount=65)
    OR (SELECT count(*) FROM djm.audit_logs WHERE action='sparepart_prices_set')<>2
    OR (SELECT count(*) FROM djm.audit_logs WHERE action IN ('sparepart_draft_created','supplier_created'))<>2
    OR NOT EXISTS (SELECT FROM djm.audit_logs WHERE action='sparepart_prices_set'
      AND metadata->>'free_price_approved'='true' AND metadata->>'reason'='Sampel gratis')
    OR EXISTS (SELECT FROM djm.stock_movements) THEN
    RAISE EXCEPTION 'Historical references, snapshots, audit or stock changed unexpectedly';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS INV-01 legacy mapping, API field security, price authorization, SKU, links and audit';
