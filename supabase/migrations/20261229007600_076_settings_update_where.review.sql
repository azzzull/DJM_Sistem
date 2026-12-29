-- KANDIDAT 076 · Perbaikan: tombol setelan Owner gagal disimpan dari aplikasi.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 074.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Koneksi API Supabase memuat `safeupdate`, yang menolak UPDATE tanpa WHERE, termasuk di dalam fungsi. Kedua tabel setelan
-- berisi satu baris dengan kunci `singleton`, jadi hasilnya sama.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $patch$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.djm_set_owner_approval_skip(boolean)','SET skip_owner_approval=p_on,updated_by=auth.uid(),updated_at=clock_timestamp();'),
    ('public.djm_set_pkb_quote_owner_review(boolean)','updated_by=v_actor, updated_at=clock_timestamp();')
  ) x(fn,lama) LOOP
    v_def:=pg_get_functiondef(v.fn::regprocedure);
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi % tidak sesuai.',v.fn; END IF;
    EXECUTE replace(v_def,v.lama,rtrim(v.lama,';')||' WHERE singleton;');
  END LOOP;
END;
$patch$;

COMMIT;
