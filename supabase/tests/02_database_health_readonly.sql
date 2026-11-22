-- DJM Database Schema v1.1 — Read-Only Health Check
-- Azzz Work | Run in Supabase SQL Editor AFTER v1.1 migrations.
-- SAFE: Only SELECT, no INSERT/UPDATE/DELETE, no test data created.
-- The SQL Editor runs with elevated database access: this is NOT a replacement for JWT-based owner/admin permission tests.

WITH checks AS (
 SELECT
   '01. Jumlah tabel djm' AS pemeriksaan,
   '47 tabel' AS target,
   (SELECT COUNT(*)::text FROM pg_catalog.pg_tables WHERE schemaname='djm') AS hasil,
   (SELECT COUNT(*)=47 FROM pg_catalog.pg_tables WHERE schemaname='djm') AS lulus
 UNION ALL SELECT
   '02. Semua tabel mengaktifkan RLS', '0 tabel tanpa RLS',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_tables WHERE schemaname='djm' AND NOT rowsecurity),
   (SELECT COUNT(*)=0 FROM pg_catalog.pg_tables WHERE schemaname='djm' AND NOT rowsecurity)
 UNION ALL SELECT
   '03. Role anon tidak punya akses schema djm', 'false',
   (SELECT has_schema_privilege('anon','djm','USAGE')::text),
   (SELECT NOT has_schema_privilege('anon','djm','USAGE'))
 UNION ALL SELECT
   '04. Role authenticated tidak punya akses langsung schema djm', 'false',
   (SELECT has_schema_privilege('authenticated','djm','USAGE')::text),
   (SELECT NOT has_schema_privilege('authenticated','djm','USAGE'))
 UNION ALL SELECT
   '05. Tidak ada direct SELECT tabel djm untuk client', '0 tabel',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='djm' AND c.relkind IN ('r','p')
      AND (has_table_privilege('anon',c.oid,'SELECT')
        OR has_table_privilege('authenticated',c.oid,'SELECT'))),
   (SELECT COUNT(*)=0 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='djm' AND c.relkind IN ('r','p')
      AND (has_table_privilege('anon',c.oid,'SELECT')
        OR has_table_privilege('authenticated',c.oid,'SELECT')))
 UNION ALL SELECT
   '06. Tidak ada RPC public djm_* untuk anon', '0 RPC',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND left(p.proname,4)='djm_'
      AND has_function_privilege('anon',p.oid,'EXECUTE')),
   (SELECT COUNT(*)=0 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND left(p.proname,4)='djm_'
      AND has_function_privilege('anon',p.oid,'EXECUTE'))
 UNION ALL SELECT
   '07. Total public RPC djm_* terpasang', '15 RPC',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND left(p.proname,4)='djm_'),
   (SELECT COUNT(*)=15 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND left(p.proname,4)='djm_')
 UNION ALL SELECT
   '08. Katalog Hyundai/Kia dengan contoh model', '4 pasangan merek/model',
   (SELECT COUNT(*)::text FROM djm.vehicle_models m
      JOIN djm.vehicle_brands b ON b.id=m.brand_id
      WHERE (lower(b.name)='hyundai' AND lower(m.name) IN ('trajet','avega'))
         OR (lower(b.name)='kia' AND lower(m.name) IN ('rio','carnival'))),
   (SELECT COUNT(*)=4 FROM djm.vehicle_models m
      JOIN djm.vehicle_brands b ON b.id=m.brand_id
      WHERE (lower(b.name)='hyundai' AND lower(m.name) IN ('trajet','avega'))
         OR (lower(b.name)='kia' AND lower(m.name) IN ('rio','carnival')))
 UNION ALL SELECT
   '09. Validasi model harus cocok dengan brand', 'FK composite ada',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_constraint
      WHERE conrelid='djm.vehicles'::regclass AND conname='vehicles_model_matches_brand' AND contype='f'),
   (SELECT COUNT(*)=1 FROM pg_catalog.pg_constraint
      WHERE conrelid='djm.vehicles'::regclass AND conname='vehicles_model_matches_brand' AND contype='f')
 UNION ALL SELECT
   '10. Satu owner aktif per kendaraan', 'unique partial index ada',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_indexes
      WHERE schemaname='djm' AND indexname='vehicle_current_owner_uq'),
   (SELECT COUNT(*)=1 FROM pg_catalog.pg_indexes
      WHERE schemaname='djm' AND indexname='vehicle_current_owner_uq')
 UNION ALL SELECT
   '11. VIN terverifikasi tidak boleh duplikat', 'unique partial index ada',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_indexes
      WHERE schemaname='djm' AND indexname='vehicles_verified_chassis_uq'),
   (SELECT COUNT(*)=1 FROM pg_catalog.pg_indexes
      WHERE schemaname='djm' AND indexname='vehicles_verified_chassis_uq')
 UNION ALL SELECT
   '12. Trigger histori append-only', 'minimal 6 trigger',
   (SELECT COUNT(*)::text FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='djm' AND NOT t.tgisinternal AND t.tgname LIKE 'protect_%'),
   (SELECT COUNT(*)>=6 FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='djm' AND NOT t.tgisinternal AND t.tgname LIKE 'protect_%')
)
SELECT pemeriksaan, target, hasil, CASE WHEN lulus THEN 'PASS' ELSE 'FAIL' END AS status
FROM checks ORDER BY pemeriksaan;

-- If the query above says PASS, next steps are AUTHENTICATED RPC tests, concurrency,
-- negative permissions, inventory, payment, and oil-reminder flows with test accounts.
