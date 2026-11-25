-- Jalankan sebagai operator database. Hasil tidak memuat nominal, kontak, atau identitas staf.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;

SELECT table_name, column_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema='djm' AND table_name IN ('spareparts','suppliers')
ORDER BY table_name, ordinal_position;

SELECT active, category, unit, count(*) AS jumlah,
  count(*) FILTER (WHERE selling_price IS NULL) AS harga_null,
  count(*) FILTER (WHERE selling_price=0) AS harga_nol,
  count(*) FILTER (WHERE selling_price>0) AS harga_positif_belum_terverifikasi
FROM djm.spareparts GROUP BY active, category, unit
ORDER BY active DESC, category, unit;

SELECT sku, active, CASE WHEN selling_price IS NULL THEN 'missing'
  WHEN selling_price=0 THEN 'zero_review' ELSE 'legacy_unverified' END AS verifikasi_harga
FROM djm.spareparts ORDER BY sku;

SELECT count(*) AS supplier, count(*) FILTER (WHERE is_active) AS supplier_aktif,
  count(*) FILTER (WHERE nullif(btrim(phone),'') IS NOT NULL) AS dengan_telepon,
  count(*) FILTER (WHERE nullif(btrim(address),'') IS NOT NULL) AS dengan_alamat
FROM djm.suppliers;

SELECT 'spareparts' AS tabel, count(*) FROM djm.spareparts
UNION ALL SELECT 'service_lines',count(*) FROM djm.service_lines WHERE sparepart_id IS NOT NULL
UNION ALL SELECT 'purchase_lines',count(*) FROM djm.purchase_lines WHERE sparepart_id IS NOT NULL
UNION ALL SELECT 'purchases',count(*) FROM djm.purchases
UNION ALL SELECT 'invoice_lines',count(*) FROM djm.invoice_lines WHERE sparepart_id IS NOT NULL
UNION ALL SELECT 'stock_movements',count(*) FROM djm.stock_movements;

SELECT c.conrelid::regclass AS tabel, c.conname
FROM pg_constraint c
WHERE c.contype='f' AND c.confrelid IN ('djm.spareparts'::regclass,'djm.suppliers'::regclass)
ORDER BY 1,2;

SELECT r.role_name, has_schema_privilege(r.role_name,'djm','USAGE') AS internal_usage,
  count(*) FILTER (WHERE has_any_column_privilege(r.role_name,c.oid,'SELECT')) AS internal_select,
  count(*) FILTER (WHERE has_any_column_privilege(r.role_name,c.oid,'INSERT,UPDATE')
    OR has_table_privilege(r.role_name,c.oid,'DELETE,TRUNCATE')) AS internal_write,
  count(*) FILTER (WHERE NOT c.relrowsecurity) AS internal_tanpa_rls,
  count(*) FILTER (WHERE EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid)) AS internal_dengan_policy
FROM (VALUES ('anon'),('authenticated')) r(role_name)
CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='djm' AND c.relkind IN ('r','p')
GROUP BY r.role_name;

SELECT n.nspname, c.relname, c.relkind, has_any_column_privilege('authenticated',c.oid,'SELECT') AS admin_select
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','graphql_public','djm') AND c.relkind IN ('v','m')
ORDER BY 1,2;

SELECT p.oid::regprocedure AS rpc, p.prosecdef, has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS staff_execute,
  p.prosrc ~* '\m(selling_price|sale_unit_snapshot|unit_price_snapshot)\M' AS referensi_harga_jual,
  p.prosrc ~* '\m(unit_cost|unit_cost_snapshot|cost_unit_snapshot|margin)\M' AS referensi_modal,
  p.prosrc ~* '\m(purchases|purchase_lines|supplier_service_costs)\M' AS referensi_pembelian
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f'
  AND p.prosrc ~* '\m(spareparts|suppliers|purchases|purchase_lines|stock_balances|stock_movements|invoice_lines|service_lines|unit_cost|margin|invoices|supplier_service_costs|audit_logs)\M'
ORDER BY (p.oid::regprocedure)::text;

SELECT set_config('request.jwt.claim.sub',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),''),true) <> '' AS admin_exists;
SET LOCAL ROLE authenticated;
-- Periksa keberadaan field saja, tanpa mencetak payload atau nominal.
SELECT count(*) AS sampel_admin,
  count(*) FILTER (WHERE item ? 'unit_cost') AS ada_field_modal,
  count(*) FILTER (WHERE item->>'unit_cost' IS NOT NULL) AS ada_nilai_modal
FROM jsonb_array_elements(CASE WHEN current_setting('request.jwt.claim.sub') <> ''
  THEN public.djm_list_spareparts(100,0) ELSE '[]'::jsonb END) item;
ROLLBACK;
