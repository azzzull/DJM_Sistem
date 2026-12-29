-- KANDIDAT 073 · Pemasok untuk daftar harga HMID (Hyundai Motor Indonesia, keterangan pengguna 29 Des 2026).
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 069.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Hanya mengisi pemasok yang masih kosong.
BEGIN;
SET LOCAL lock_timeout='5s';

WITH added AS (
  INSERT INTO djm.suppliers(name) SELECT 'Hyundai Motor Indonesia'
  WHERE NOT EXISTS (SELECT 1 FROM djm.suppliers WHERE lower(btrim(name))='hyundai motor indonesia') RETURNING *)
INSERT INTO djm.audit_logs(action,entity_type,entity_id,after_data,metadata)
SELECT 'supplier_created','supplier',id,to_jsonb(added),'{"source":"price_list"}' FROM added;
UPDATE djm.price_list_profiles SET supplier_id=(SELECT id FROM djm.suppliers WHERE lower(btrim(name))='hyundai motor indonesia' ORDER BY created_at LIMIT 1)
WHERE brand='HMID' AND supplier_id IS NULL;
COMMIT;
