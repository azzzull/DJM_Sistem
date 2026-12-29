-- KANDIDAT 066 · Masukkan barang dari Daftar Harga ke Master Sparepart.
-- STATUS: kandidat. Bergantung pada 065. Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Barang dibuat lewat registrasi sparepart yang sudah ada dengan stok 0. Owner mengisi harga jual dan barang langsung aktif;
-- usulan Admin menunggu persetujuan Owner. Harga acuan tidak pernah disalin menjadi modal atau harga jual.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.djm_add_price_list_item_to_master(p_key uuid,p_item_id uuid,p_unit text,
  p_unit_cost numeric DEFAULT NULL,p_selling_price numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid := auth.uid(); v_command constant text := 'add_price_list_item_to_master';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_item_id,p_unit,trim_scale(p_unit_cost),trim_scale(p_selling_price))::text,'UTF8')),'hex');
  v_result jsonb; v_item djm.price_list_items; v_brand uuid;
BEGIN
  PERFORM djm.require_staff();
  v_result := djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  SELECT * INTO v_item FROM djm.price_list_items WHERE id=p_item_id AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Barang tidak ada di daftar harga.' USING ERRCODE='P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('price-list-to-master:'||v_item.part_number,0));
  IF EXISTS (SELECT 1 FROM djm.spareparts WHERE upper(btrim(part_number))=v_item.part_number) THEN
    RAISE EXCEPTION 'Part number ini sudah ada di Master Sparepart.' USING ERRCODE='DJ095';
  END IF;
  -- Merek diambil dari daftar harga yang diimport Owner, jadi Admin tidak menambah merek bebas.
  PERFORM pg_advisory_xact_lock(hashtextextended('sparepart-reference:brand:'||lower(v_item.brand),0));
  SELECT id INTO v_brand FROM djm.part_brands WHERE lower(btrim(name))=lower(v_item.brand) ORDER BY id LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO djm.part_brands(name) VALUES(v_item.brand) RETURNING id INTO v_brand;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'sparepart_brand_created','sparepart_brand',v_brand,jsonb_build_object('name',v_item.brand));
  END IF;
  v_result := public.djm_register_sparepart_variants(gen_random_uuid(),v_item.name,left(v_item.category,80),jsonb_build_array(jsonb_build_object(
    'brand_id',v_brand,'part_number',v_item.part_number,'unit',p_unit,'procurement_method','stock','supplier_ids','[]'::jsonb,'model_ids','[]'::jsonb,
    'fitments','[]'::jsonb,'unit_cost',p_unit_cost,'selling_price',p_selling_price)))->'items'->0;
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_key;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.djm_add_price_list_item_to_master(uuid,uuid,text,numeric,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_add_price_list_item_to_master(uuid,uuid,text,numeric,numeric) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
