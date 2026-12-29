-- KANDIDAT 070 · Sparepart "ALL" di daftar harga = semua model satu merek mobil.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 065.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Hanya menambah fungsi baca; tidak mengubah data.
--
-- Pemasok menulis "ALL" untuk semua model mereknya (HMID hanya memuat Hyundai), bukan semua mobil.
-- Karena itu barang tidak ditandai universal (046): hanya ditampilkan lebih dulu, dan Admin tetap mengonfirmasi kecocokan.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.djm_list_brand_wide_spareparts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'brand_id',v.id,'brand',v.name) ORDER BY s.id),'[]'::jsonb)
    FROM djm.price_list_items i
    JOIN djm.spareparts s ON upper(btrim(s.part_number))=i.part_number
    JOIN djm.part_brands p ON p.id=s.brand_id AND lower(btrim(p.name))=lower(i.brand)
    JOIN djm.vehicle_brands v ON v.is_active
      AND lower(btrim(v.name))=CASE WHEN i.brand='HMID' THEN 'hyundai' ELSE lower(btrim(split_part(i.fitment,',',1))) END
    -- "ALL" sebagai isi terakhir; "ALL NEW RIO" tidak termasuk.
    WHERE i.fitment ~ '(^|,)\s*ALL\s*$');
END;
$$;
REVOKE ALL ON FUNCTION public.djm_list_brand_wide_spareparts() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_list_brand_wide_spareparts() TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
