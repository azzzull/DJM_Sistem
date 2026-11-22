-- Jalankan dengan db query --read-only sebelum dry-run dan deployment 011.
-- Hasil harus kosong. Jika berisi record, resolusikan nama secara eksplisit dengan menjaga UUID.
WITH names AS (
  SELECT 'merek' AS kind, NULL::uuid AS brand_id, id, name, pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(name, U&'[[:space:]\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+', ' ', 'g')) COLLATE pg_catalog."und-x-icu") AS name_key
  FROM djm.vehicle_brands
  UNION ALL
  SELECT 'model', brand_id, id, name, pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(name, U&'[[:space:]\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+', ' ', 'g')) COLLATE pg_catalog."und-x-icu")
  FROM djm.vehicle_models
), issues AS (
  SELECT kind, brand_id, name_key,
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',id,'name',name) ORDER BY id) AS records
  FROM names
  GROUP BY kind, brand_id, name_key
  HAVING COUNT(*) > 1 OR name_key = ''
)
SELECT kind, brand_id, name_key, records FROM issues ORDER BY kind, brand_id, name_key;
