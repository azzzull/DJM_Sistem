-- Eksekusi sebagai operator. Tidak mencetak ID staf, data katalog, maupun nominal.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$
DECLARE
  table_name regclass;
  signature regprocedure;
BEGIN
  IF has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE') THEN
    RAISE EXCEPTION 'Akses schema djm terbuka';
  END IF;
  FOREACH table_name IN ARRAY ARRAY[
    'djm.spareparts'::regclass,'djm.suppliers'::regclass,'djm.sparepart_suppliers'::regclass,
    'djm.sparepart_vehicle_models'::regclass,'djm.purchase_lines'::regclass,'djm.audit_logs'::regclass,
    'djm.estimate_lines'::regclass,'djm.estimate_versions'::regclass
  ] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=table_name)
      OR EXISTS(SELECT FROM pg_policy WHERE polrelid=table_name)
      OR has_any_column_privilege('authenticated',table_name,'SELECT,INSERT,UPDATE')
      OR has_any_column_privilege('anon',table_name,'SELECT,INSERT,UPDATE')
      OR has_table_privilege('authenticated',table_name,'DELETE,TRUNCATE')
      OR has_table_privilege('anon',table_name,'DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'Batas akses tabel tidak sesuai';
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','graphql_public','djm') AND c.relkind IN ('v','m')
      AND (has_any_column_privilege('authenticated',c.oid,'SELECT')
        OR has_any_column_privilege('anon',c.oid,'SELECT'))
  ) THEN
    RAISE EXCEPTION 'View dapat diakses klien, perlu review';
  END IF;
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
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'ACL RPC katalog tidak sesuai';
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated','djm.inventory_sparepart_record(djm.spareparts,boolean)','EXECUTE')
    OR has_function_privilege('anon','djm.inventory_sparepart_record(djm.spareparts,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'Helper proyeksi biaya dapat dijalankan klien';
  END IF;
END $$;

SELECT set_config('djm_probe.owner',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),''),true) <> '' AS owner_exists,
  set_config('djm_probe.admin',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),''),true) <> '' AS admin_exists;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  role_name text;
  idx integer;
  legacy_rows jsonb;
  rows jsonb;
  item jsonb;
  detail jsonb;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['admin','owner'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN
      RAISE EXCEPTION 'Konteks staf tidak tersedia';
    END IF;
    BEGIN
      PERFORM public.djm_set_sparepart_prices(NULL,NULL,NULL,NULL,NULL);
      RAISE EXCEPTION 'Mutasi harga dengan input kosong berhasil';
    EXCEPTION WHEN insufficient_privilege THEN
      IF role_name<>'admin' THEN RAISE; END IF;
    WHEN invalid_parameter_value THEN
      IF role_name<>'owner' THEN RAISE; END IF;
    END;
    idx := 0;
    LOOP
      legacy_rows := public.djm_list_spareparts(100,idx);
      rows := public.djm_list_inventory_spareparts(100,idx);
      IF jsonb_typeof(legacy_rows) IS DISTINCT FROM 'array' OR jsonb_typeof(rows) IS DISTINCT FROM 'array'
        OR jsonb_array_length(rows)<>jsonb_array_length(legacy_rows) THEN
        RAISE EXCEPTION 'Bentuk daftar sparepart tidak sesuai';
      END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(legacy_rows) LOOP
        IF (item ? 'unit_cost') IS DISTINCT FROM (role_name='owner') THEN RAISE EXCEPTION 'Proyeksi RPC lama tidak sesuai'; END IF;
      END LOOP;
      FOR item IN SELECT value FROM jsonb_array_elements(rows) LOOP
        detail := public.djm_get_inventory_sparepart((item->>'id')::uuid);
        IF (item ?& ARRAY['unit_cost','margin_amount','recorded_selling_price']) IS DISTINCT FROM (role_name='owner')
          OR (detail ?& ARRAY['unit_cost','margin_amount','recorded_selling_price']) IS DISTINCT FROM (role_name='owner')
          OR (role_name='admin' AND (item ?| ARRAY['unit_cost','margin_amount','recorded_selling_price']
            OR detail ?| ARRAY['unit_cost','margin_amount','recorded_selling_price']))
          OR item->'selling_price' IS DISTINCT FROM detail->'selling_price' THEN
          RAISE EXCEPTION 'Proyeksi katalog tidak sesuai';
        END IF;
      END LOOP;
      EXIT WHEN jsonb_array_length(rows)<100;
      idx := idx+100;
    END LOOP;
    RAISE NOTICE 'PASS profil %, guard mutasi harga, % baris katalog',role_name,idx+jsonb_array_length(rows);
  END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS batas API INV-01';
