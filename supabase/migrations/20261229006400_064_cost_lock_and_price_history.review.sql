-- KANDIDAT 064 · Modal terkunci saat barang keluar dan riwayat harga sparepart.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 028/029/058.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Tidak mengubah stok, transaksi, atau harga yang sudah ada.
--
--  1. Setiap mutasi stok keluar (PKB, nota langsung) menyimpan modal per satuan saat itu. Mutasi lama tetap NULL: modalnya memang tidak tercatat.
--  2. Setiap perubahan modal atau harga jual dicatat database, dari jalur mana pun, dan tidak bisa diubah atau dihapus.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. Modal saat barang keluar ---------------------------------------------------------------------------------------
ALTER TABLE djm.stock_movements ADD COLUMN unit_cost numeric(18,2) CHECK (unit_cost>=0);
COMMENT ON COLUMN djm.stock_movements.unit_cost IS
  'Modal per satuan saat barang keluar. NULL: barang masuk, mutasi sebelum 064, atau modal belum diisi.';

CREATE FUNCTION djm.lock_movement_cost() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  SELECT unit_cost INTO NEW.unit_cost FROM djm.spareparts WHERE id=NEW.sparepart_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER lock_movement_cost BEFORE INSERT ON djm.stock_movements
  FOR EACH ROW WHEN (NEW.qty_delta<0) EXECUTE FUNCTION djm.lock_movement_cost();

-- 2. Riwayat harga --------------------------------------------------------------------------------------------------
CREATE TABLE djm.sparepart_price_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('initial','manual','purchase')),
  old_cost numeric(18,2), new_cost numeric(18,2),
  old_price numeric(18,2), new_price numeric(18,2),
  changed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX sparepart_price_history_part ON djm.sparepart_price_history(sparepart_id,id DESC);
ALTER TABLE djm.sparepart_price_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.sparepart_price_history FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO djm.sparepart_price_history(sparepart_id,source,new_cost,new_price)
SELECT id,'initial',unit_cost,selling_price FROM djm.spareparts WHERE unit_cost IS NOT NULL OR selling_price IS NOT NULL;

CREATE FUNCTION djm.protect_price_history() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'Riwayat harga tidak dapat diubah.' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER sparepart_price_history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.sparepart_price_history
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_price_history();

CREATE FUNCTION djm.record_sparepart_price() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_source text:='manual'; v_cost numeric; v_price numeric;
BEGIN
  IF TG_OP='UPDATE' THEN
    v_cost:=OLD.unit_cost; v_price:=OLD.selling_price;
    -- Penetapan harga oleh Owner selalu menaikkan price_version; modal rata-rata dari belanja tidak.
    IF NEW.price_version=OLD.price_version THEN v_source:='purchase'; END IF;
  END IF;
  IF (v_cost,v_price) IS DISTINCT FROM (NEW.unit_cost,NEW.selling_price) THEN
    INSERT INTO djm.sparepart_price_history(sparepart_id,source,old_cost,new_cost,old_price,new_price,changed_by)
    VALUES(NEW.id,v_source,v_cost,NEW.unit_cost,v_price,NEW.selling_price,auth.uid());
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER record_sparepart_price AFTER INSERT OR UPDATE ON djm.spareparts
  FOR EACH ROW EXECUTE FUNCTION djm.record_sparepart_price();

-- shortcut: 50 perubahan terakhir, tambah halaman bila Owner perlu melihat lebih lama.
CREATE FUNCTION public.djm_list_sparepart_price_history(p_sparepart_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id::text,'source',h.source,
      'old_cost',h.old_cost,'new_cost',h.new_cost,'old_price',h.old_price,'new_price',h.new_price,
      'actor',(SELECT full_name FROM djm.staff_profiles WHERE user_id=h.changed_by),'changed_at',h.changed_at) ORDER BY h.id DESC),'[]'::jsonb)
    FROM (SELECT * FROM djm.sparepart_price_history WHERE sparepart_id=p_sparepart_id ORDER BY id DESC LIMIT 50) h);
END;
$$;

REVOKE ALL ON FUNCTION djm.lock_movement_cost(),djm.protect_price_history(),djm.record_sparepart_price() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_list_sparepart_price_history(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_sparepart_price_history(uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
