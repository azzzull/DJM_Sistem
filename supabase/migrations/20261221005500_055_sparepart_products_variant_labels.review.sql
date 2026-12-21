-- KANDIDAT 055 · Master Sparepart Barang → Varian dan nama lengkap di dokumen.
-- STATUS: kandidat. Bergantung pada 037–054. Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Keputusan pengguna 21 Desember 2026:
--  * Master Sparepart tersusun Barang (misalnya "Oli Mesin 1L") → Varian (merek + seri, spesifikasi, nomor part).
--  * Satuan dan kategori ditetapkan sekali di Barang dan berlaku untuk semua variannya.
--  * Nama di penawaran, invoice, kwitansi, dan nota: "Barang - Merek Seri - Spesifikasi",
--    misalnya "Oli Mesin 1L - Shell Helix HX7 - 10W-30". Bagian kosong dilewati.
--
-- Rancangan additive: kolom spareparts.name tetap berisi nama Barang sehingga RPC lama (registrasi, edit, oli kemasan,
-- pengadaan) tidak berubah. Trigger menautkan setiap SKU ke djm.sparepart_products, menyamakan satuan/kategori, dan
-- menyimpan nama lengkap di spareparts.display_name. Baris penawaran dan nota baru mengambil nama lengkap itu lewat
-- trigger; dokumen yang sudah terbit tidak diubah.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
DECLARE v_conflict text;
BEGIN
  IF to_regclass('djm.counter_sale_lines') IS NULL OR to_regclass('djm.pkb_final_bill_lines') IS NULL
    OR to_regprocedure('public.djm_register_sparepart_configurations(uuid,text,text,jsonb)') IS NULL
    OR to_regprocedure('public.djm_save_sparepart_configuration_edit(uuid,uuid,text,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Kandidat 055 memerlukan migration 039 dan 048–051.';
  END IF;
  -- Satu Barang hanya boleh memiliki satu satuan. Perbedaan huruf besar/kecil disamakan.
  SELECT string_agg(k,', ') INTO v_conflict FROM (
    SELECT lower(regexp_replace(btrim(name),'[[:space:]]+',' ','g')) k FROM djm.spareparts
    GROUP BY 1 HAVING count(DISTINCT lower(btrim(unit)))>1) x;
  IF v_conflict IS NOT NULL THEN
    RAISE EXCEPTION 'Nama sparepart dengan satuan berbeda perlu dirapikan dulu: %', v_conflict;
  END IF;
END;
$$;

-- 1. Barang ------------------------------------------------------------------------------------------------------
CREATE FUNCTION djm.sparepart_name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT lower(regexp_replace(btrim(p_name),'[[:space:]]+',' ','g'))
$$;

CREATE TABLE djm.sparepart_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200 AND name=btrim(name)),
  name_key text NOT NULL UNIQUE,
  unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 24 AND unit=btrim(unit)),
  category text CHECK (category IS NULL OR (length(btrim(category)) BETWEEN 1 AND 80 AND category=btrim(category))),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (name_key=djm.sparepart_name_key(name))
);
ALTER TABLE djm.sparepart_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.sparepart_products FROM PUBLIC, anon, authenticated;

ALTER TABLE djm.spareparts
  ADD COLUMN product_id uuid REFERENCES djm.sparepart_products(id) ON DELETE RESTRICT,
  ADD COLUMN series text CHECK (series IS NULL OR (length(series) BETWEEN 1 AND 80 AND series=btrim(series))),
  ADD COLUMN display_name text;
CREATE INDEX spareparts_product_idx ON djm.spareparts(product_id);

CREATE FUNCTION djm.sparepart_display_name(p_name text,p_brand uuid,p_series text,p_spec text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT concat_ws(' - ', btrim(p_name),
    nullif(btrim(concat_ws(' ',(SELECT b.name FROM djm.part_brands b WHERE b.id=p_brand),nullif(btrim(p_series),''))),''),
    nullif(btrim(p_spec),''))
$$;

-- Data lama: satu Barang per nama (tanpa beda spasi/huruf). Satuan dan kategori diambil dari yang paling sering dipakai,
-- seri dari SKU paling awal bila sama banyak.
WITH ranked AS (
  SELECT djm.sparepart_name_key(name) AS k, regexp_replace(btrim(name),'[[:space:]]+',' ','g') AS name, btrim(unit) AS unit,
    nullif(btrim(category),'') AS category, created_at, id FROM djm.spareparts
), names AS (
  SELECT DISTINCT ON (k) k, name, created_at FROM ranked ORDER BY k, created_at, id
), units AS (
  SELECT DISTINCT ON (k) k, unit FROM (SELECT k, unit, count(*) c, min(created_at) f FROM ranked GROUP BY k, unit) x ORDER BY k, c DESC, f
), categories AS (
  SELECT DISTINCT ON (k) k, category FROM (SELECT k, category, count(*) c, min(created_at) f FROM ranked WHERE category IS NOT NULL
    GROUP BY k, category) x ORDER BY k, c DESC, f
)
INSERT INTO djm.sparepart_products(name,name_key,unit,category,created_at)
SELECT n.name, n.k, u.unit, c.category, n.created_at FROM names n JOIN units u USING (k) LEFT JOIN categories c USING (k);

UPDATE djm.spareparts s SET product_id=p.id, name=p.name, unit=p.unit, category=p.category
FROM djm.sparepart_products p WHERE p.name_key=djm.sparepart_name_key(s.name);
UPDATE djm.spareparts SET display_name=djm.sparepart_display_name(name,brand_id,series,specification);
SET CONSTRAINTS ALL IMMEDIATE; -- jalankan validasi tertunda (oli kemasan, varian) sebelum ALTER TABLE.
ALTER TABLE djm.spareparts ALTER COLUMN product_id SET NOT NULL, ALTER COLUMN display_name SET NOT NULL;

-- 2. Sinkron SKU ↔ Barang ---------------------------------------------------------------------------------------
-- RPC lama mengirim nama Barang di p_name. SKU ditautkan ke Barang dengan nama itu (dibuat bila belum ada), lalu nama,
-- satuan, dan kategori SKU selalu mengikuti Barang. Pemindahan eksplisit (product_id berubah) memakai nama Barang tujuan.
CREATE FUNCTION djm.resolve_sparepart_product() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v djm.sparepart_products; v_key text := djm.sparepart_name_key(NEW.name);
BEGIN
  IF NEW.product_id IS NOT NULL THEN SELECT * INTO v FROM djm.sparepart_products WHERE id=NEW.product_id; END IF;
  IF v.id IS NOT NULL AND v.name_key<>coalesce(v_key,'') AND NOT (
    TG_OP='INSERT' OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.name IS NOT DISTINCT FROM OLD.name) THEN
    v := NULL; -- Nama diubah lewat RPC lama: pindah ke Barang bernama baru.
  END IF;
  IF v.id IS NULL THEN
    IF v_key IS NULL OR v_key='' THEN RAISE EXCEPTION 'Nama barang wajib diisi.' USING ERRCODE='22023'; END IF;
    SELECT * INTO v FROM djm.sparepart_products WHERE name_key=v_key;
    IF NOT FOUND THEN
      INSERT INTO djm.sparepart_products(name,name_key,unit,category,created_by)
      VALUES(regexp_replace(btrim(NEW.name),'[[:space:]]+',' ','g'),v_key,btrim(NEW.unit),nullif(btrim(NEW.category),''),auth.uid())
      ON CONFLICT (name_key) DO NOTHING;
      SELECT * INTO STRICT v FROM djm.sparepart_products WHERE name_key=v_key;
    END IF;
  END IF;
  NEW.product_id := v.id; NEW.name := v.name; NEW.unit := v.unit; NEW.category := v.category;
  NEW.series := nullif(regexp_replace(btrim(NEW.series),'[[:space:]]+',' ','g'),'');
  NEW.display_name := djm.sparepart_display_name(NEW.name,NEW.brand_id,NEW.series,NEW.specification);
  RETURN NEW;
END;
$$;
CREATE TRIGGER resolve_sparepart_product BEFORE INSERT OR UPDATE OF name,unit,category,product_id,brand_id,series,specification
  ON djm.spareparts FOR EACH ROW EXECUTE FUNCTION djm.resolve_sparepart_product();

CREATE FUNCTION djm.sync_sparepart_product() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE djm.spareparts SET name=NEW.name, unit=NEW.unit, category=NEW.category
  WHERE product_id=NEW.id AND (name,unit,category) IS DISTINCT FROM (NEW.name,NEW.unit,NEW.category);
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_sparepart_product AFTER UPDATE OF name,unit,category ON djm.sparepart_products
  FOR EACH ROW EXECUTE FUNCTION djm.sync_sparepart_product();

-- 3. Nama lengkap pada dokumen ----------------------------------------------------------------------------------
-- Baris sparepart penawaran (lalu tagihan aktual/invoice/kwitansi yang menyalinnya) dan nota penjualan langsung.
CREATE FUNCTION djm.sparepart_line_label() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_label text;
BEGIN
  -- counter_sale_lines tidak punya item_type; estimate_lines hanya baris sparepart.
  IF NEW.sparepart_id IS NOT NULL AND coalesce(to_jsonb(NEW)->>'item_type','part')='part' THEN
    SELECT display_name INTO v_label FROM djm.spareparts WHERE id=NEW.sparepart_id;
    NEW.description := coalesce(v_label,NEW.description);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sparepart_line_label BEFORE INSERT ON djm.estimate_lines
  FOR EACH ROW EXECUTE FUNCTION djm.sparepart_line_label();
CREATE TRIGGER sparepart_line_label BEFORE INSERT ON djm.counter_sale_lines
  FOR EACH ROW EXECUTE FUNCTION djm.sparepart_line_label();

-- 4. Data SKU untuk klien: Barang, seri, dan nama lengkap -------------------------------------------------------
CREATE OR REPLACE FUNCTION djm.inventory_sparepart_record(p djm.spareparts, p_owner boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id',p.id,'sku',p.sku,'name',p.name,'part_number',p.part_number,
    'brand_id',p.brand_id,'brand',(SELECT name FROM djm.part_brands WHERE id=p.brand_id),'category',p.category,'unit',p.unit,
    'procurement_method',p.procurement_method,'minimum_stock',p.minimum_stock,
    'active',p.active,'master_status',coalesce(p.master_status,CASE WHEN p.active THEN 'active' ELSE 'inactive' END),
    'selling_price',CASE WHEN p.price_set_at IS NOT NULL THEN p.selling_price END,
    'price_status',CASE WHEN p.price_set_at IS NOT NULL THEN 'official'
      WHEN p.selling_price IS NULL THEN 'missing'
      WHEN p.selling_price=0 THEN 'zero_review' ELSE 'legacy_unverified' END,
    'product_id',p.product_id,'series',p.series,'display_name',p.display_name
  ) || CASE WHEN p_owner THEN jsonb_build_object(
    'unit_cost',p.unit_cost,'recorded_selling_price',p.selling_price,
    'margin_amount',CASE WHEN p.price_set_at IS NOT NULL THEN p.selling_price-p.unit_cost END,
    'price_version',p.price_version,'price_set_at',p.price_set_at,'price_set_by',p.price_set_by
  ) ELSE '{}'::jsonb END;
$$;

CREATE OR REPLACE FUNCTION public.djm_search_sale_spareparts(p_query text, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_query text:=lower(btrim(p_query));
BEGIN
  PERFORM djm.require_staff();
  IF v_query IS NULL OR length(v_query)>80 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Pencarian tidak valid.' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(x.item ORDER BY x.name, x.id) FROM (
    SELECT p.id, p.display_name AS name, jsonb_build_object('id',p.id,'sku',p.sku,'name',p.name,'brand',b.name,'part_number',p.part_number,
      'unit',p.unit,'price',p.selling_price::text,'stock',coalesce(s.on_hand,0)::text,'display_name',p.display_name) AS item
    FROM djm.spareparts p LEFT JOIN djm.part_brands b ON b.id=p.brand_id LEFT JOIN djm.stock_balances s ON s.sparepart_id=p.id
    WHERE p.active AND p.selling_price IS NOT NULL
      AND (v_query='' OR strpos(lower(concat_ws(' ',p.sku,p.display_name,p.part_number)),v_query)>0)
    ORDER BY p.display_name, p.id LIMIT p_limit) x),'[]'::jsonb));
END;
$$;

-- 5. RPC Barang -------------------------------------------------------------------------------------------------
CREATE FUNCTION djm.sparepart_product_json(p djm.sparepart_products) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id',p.id,'name',p.name,'unit',p.unit,'category',p.category,'version',p.version,
    'variant_count',(SELECT count(*) FROM djm.spareparts s WHERE s.product_id=p.id),
    'unit_locked',EXISTS (SELECT 1 FROM djm.spareparts s WHERE s.product_id=p.id AND djm.sparepart_unit_lock_reason(s.id) IS NOT NULL))
$$;

CREATE FUNCTION public.djm_list_sparepart_products() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN coalesce((SELECT jsonb_agg(djm.sparepart_product_json(p) ORDER BY p.name_key, p.id) FROM djm.sparepart_products p),'[]'::jsonb);
END;
$$;

-- Tambah Barang: Owner/Admin. Ubah nama/satuan/kategori Barang: Owner (berlaku ke semua varian).
CREATE FUNCTION public.djm_save_sparepart_product(
  p_request_key uuid,p_product_id uuid,p_version integer,p_name text,p_unit text,p_category text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_role text:=djm.require_staff();
  v_actor uuid:=auth.uid();
  v_command constant text:='save_sparepart_product';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_product_id,p_version,p_name,p_unit,p_category)::text,'UTF8')),'hex');
  v_name text:=regexp_replace(btrim(p_name),'[[:space:]]+',' ','g');
  v_unit text:=btrim(p_unit);
  v_category text:=nullif(regexp_replace(btrim(p_category),'[[:space:]]+',' ','g'),'');
  v_before djm.sparepart_products; v_after djm.sparepart_products; v_result jsonb;
BEGIN
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Nama barang wajib diisi (maksimal 200 karakter).' USING ERRCODE='22023'; END IF;
  IF v_unit IS NULL OR length(v_unit) NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION 'Satuan wajib diisi (maksimal 24 karakter).' USING ERRCODE='22023'; END IF;
  IF length(v_category)>80 THEN RAISE EXCEPTION 'Kategori maksimal 80 karakter.' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM djm.sparepart_products WHERE name_key=djm.sparepart_name_key(v_name) AND id IS DISTINCT FROM p_product_id) THEN
    RAISE EXCEPTION 'Barang dengan nama ini sudah ada.' USING ERRCODE='23505';
  END IF;
  IF p_product_id IS NULL THEN
    INSERT INTO djm.sparepart_products(name,name_key,unit,category,created_by)
    VALUES(v_name,djm.sparepart_name_key(v_name),v_unit,v_category,v_actor) RETURNING * INTO v_after;
  ELSE
    IF v_role<>'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat mengubah data barang.' USING ERRCODE='42501'; END IF;
    SELECT * INTO v_before FROM djm.sparepart_products WHERE id=p_product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Barang tidak ditemukan.' USING ERRCODE='P0002'; END IF;
    IF v_before.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Data barang sudah berubah. Muat ulang.' USING ERRCODE='40001'; END IF;
    PERFORM 1 FROM djm.spareparts WHERE product_id=p_product_id ORDER BY id FOR UPDATE;
    IF lower(v_unit)<>lower(v_before.unit) AND EXISTS (SELECT 1 FROM djm.spareparts s WHERE s.product_id=p_product_id
      AND djm.sparepart_unit_lock_reason(s.id) IS NOT NULL) THEN
      RAISE EXCEPTION 'Satuan tidak dapat diubah karena varian sudah memiliki stok atau transaksi.' USING ERRCODE='DJ090';
    END IF;
    UPDATE djm.sparepart_products SET name=v_name,name_key=djm.sparepart_name_key(v_name),unit=v_unit,category=v_category,
      version=version+1,updated_at=clock_timestamp() WHERE id=p_product_id RETURNING * INTO v_after;
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,CASE WHEN p_product_id IS NULL THEN 'sparepart_product_created' ELSE 'sparepart_product_updated' END,
    'sparepart_product',v_after.id,CASE WHEN v_before.id IS NOT NULL THEN to_jsonb(v_before) END,to_jsonb(v_after));
  v_result:=djm.sparepart_product_json(v_after);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- Tambah varian ke Barang: memakai registrasi konfigurasi 039, lalu menyimpan seri tiap varian dalam transaksi yang sama.
CREATE FUNCTION public.djm_register_product_variants(p_request_key uuid,p_product_id uuid,p_variants jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_command constant text:='register_product_variants';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_product_id,p_variants)::text,'UTF8')),'hex');
  v_product djm.sparepart_products; v_transport jsonb; v_result jsonb; v_item record;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  SELECT * INTO v_product FROM djm.sparepart_products WHERE id=p_product_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Barang tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF jsonb_typeof(p_variants) IS DISTINCT FROM 'array' OR jsonb_array_length(p_variants)=0 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_variants) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
      OR (x ? 'series' AND jsonb_typeof(x->'series') NOT IN ('string','null'))
      OR length(btrim(x->>'series'))>80)
  THEN RAISE EXCEPTION 'Daftar varian tidak valid.' USING ERRCODE='22023'; END IF;
  SELECT jsonb_agg((x.item-'series')||jsonb_build_object('unit',v_product.unit) ORDER BY x.n) INTO v_transport
  FROM jsonb_array_elements(p_variants) WITH ORDINALITY x(item,n);
  v_result:=public.djm_register_sparepart_configurations(gen_random_uuid(),v_product.name,v_product.category,v_transport);
  FOR v_item IN SELECT (r.item->>'id')::uuid AS id, nullif(btrim(x.item->>'series'),'') AS series
    FROM jsonb_array_elements(v_result->'items') WITH ORDINALITY r(item,n)
    JOIN jsonb_array_elements(p_variants) WITH ORDINALITY x(item,n) USING (n)
  LOOP
    UPDATE djm.spareparts SET series=v_item.series WHERE id=v_item.id AND series IS DISTINCT FROM v_item.series;
  END LOOP;
  SELECT v_result||jsonb_build_object('product_id',v_product.id,'items',coalesce(jsonb_agg(r.item||jsonb_build_object(
      'series',s.series,'display_name',s.display_name) ORDER BY r.n),'[]'::jsonb))
  INTO v_result FROM jsonb_array_elements(v_result->'items') WITH ORDINALITY r(item,n) JOIN djm.spareparts s ON s.id=(r.item->>'id')::uuid;
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- Ubah varian (Owner): memakai edit konfigurasi 039 dengan nama/satuan/kategori Barang, lalu menyimpan seri.
CREATE FUNCTION public.djm_save_product_variant(
  p_request_key uuid,p_sparepart_id uuid,p_edit_token text,p_values jsonb,p_fitments jsonb,p_series text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_command constant text:='save_product_variant';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_sparepart_id,p_edit_token,p_values,p_fitments,p_series)::text,'UTF8')),'hex');
  v_series text:=nullif(regexp_replace(btrim(p_series),'[[:space:]]+',' ','g'),'');
  v_part djm.spareparts; v_result jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF length(v_series)>80 THEN RAISE EXCEPTION 'Seri maksimal 80 karakter.' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Data varian tidak valid.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SKU tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  v_result:=public.djm_save_sparepart_configuration_edit(gen_random_uuid(),p_sparepart_id,p_edit_token,
    p_values||jsonb_build_object('p_name',v_part.name,'p_unit',v_part.unit,'p_category',v_part.category),p_fitments);
  UPDATE djm.spareparts SET series=v_series WHERE id=p_sparepart_id AND series IS DISTINCT FROM v_series;
  SELECT v_result||jsonb_build_object('series',series,'display_name',display_name) INTO v_result
  FROM djm.spareparts WHERE id=p_sparepart_id;
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION djm.sparepart_name_key(text),djm.sparepart_display_name(text,uuid,text,text),
  djm.resolve_sparepart_product(),djm.sync_sparepart_product(),djm.sparepart_line_label(),
  djm.sparepart_product_json(djm.sparepart_products) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_list_sparepart_products(),public.djm_save_sparepart_product(uuid,uuid,integer,text,text,text),
  public.djm_register_product_variants(uuid,uuid,jsonb),public.djm_save_product_variant(uuid,uuid,text,jsonb,jsonb,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_sparepart_products(),public.djm_save_sparepart_product(uuid,uuid,integer,text,text,text),
  public.djm_register_product_variants(uuid,uuid,jsonb),public.djm_save_product_variant(uuid,uuid,text,jsonb,jsonb,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
