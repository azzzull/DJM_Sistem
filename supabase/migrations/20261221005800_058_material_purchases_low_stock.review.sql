-- KANDIDAT 058 · Belanja Material, laporan pembelian, dan notifikasi stok menipis.
-- STATUS: kandidat. Bergantung pada 028 (workflow sparepart), 042 (kunci varian), 053 (notifikasi), 055 (Barang → Varian).
-- Jangan dijalankan ke produksi tanpa izin eksplisit.
--
-- Disetujui pengguna 21 Desember 2026:
--  * Belanja Material tanpa ACC: Owner atau Admin mencatat belanja berstatus "Dipesan" (stok belum masuk) atau langsung
--    "Diterima" (stok masuk). Belanja yang masih Dipesan dapat diubah, diterima, atau dibatalkan.
--  * Setiap belanja menjadi satu nota dengan total; laporan pembelian per periode menjumlahkan pengeluaran menurut harga beli.
--  * Harga modal SKU diperbarui saat barang diterima dengan rata-rata tertimbang
--    (stok lama × modal lama + jumlah beli × harga beli) ÷ (stok lama + jumlah beli).
--  * Barang baru mengikuti format Barang → Varian (merek, seri, spesifikasi, nomor part). Owner boleh langsung mengisi harga
--    jual (SKU Aktif). Tanpa harga jual, SKU "Menunggu persetujuan" Owner; stok tetap masuk dan saat Owner menyetujui,
--    harga modal terisi dari belanja bila tidak diisi.
--  * Notifikasi "Stok menipis" untuk Owner dan Admin saat stok turun ke/di bawah stok minimum (minimum > 0); tidak diulang
--    sampai stok naik lagi di atas minimum.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $pre$
BEGIN
  IF to_regprocedure('djm.notify(text,text,text,text,text,text,uuid,boolean)') IS NULL
    OR to_regclass('djm.sparepart_products') IS NULL
    OR to_regprocedure('djm.workshop_variant_key(uuid,text,text,text,text)') IS NULL
    OR to_regprocedure('djm.inventory_command_replay(uuid,text,uuid,text)') IS NULL THEN
    RAISE EXCEPTION '058 memerlukan 028, 042, 053, dan 055.';
  END IF;
END
$pre$;

-- 1. Skema additive ------------------------------------------------------------------------------------------------
CREATE TABLE djm.material_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_number text NOT NULL UNIQUE CHECK (purchase_number ~ '^BLJ-[0-9]{6}-[0-9]{3,}$'),
  status text NOT NULL CHECK (status IN ('ordered','received','cancelled')),
  purchase_date date NOT NULL,
  supplier_id uuid REFERENCES djm.suppliers(id) ON DELETE RESTRICT,
  supplier_name text CHECK (supplier_name IS NULL OR char_length(supplier_name) BETWEEN 1 AND 160),
  note text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  total numeric(18,2) NOT NULL DEFAULT 0 CHECK (total>=0),
  version integer NOT NULL DEFAULT 1 CHECK (version>=1),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  received_at timestamptz,
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  cancel_note text CHECK (cancel_note IS NULL OR char_length(cancel_note) BETWEEN 1 AND 500),
  CHECK ((status='received')=(received_at IS NOT NULL)),
  CHECK ((status='cancelled')=(cancelled_at IS NOT NULL))
);
CREATE INDEX material_purchases_date_idx ON djm.material_purchases(purchase_date DESC, created_at DESC);

CREATE TABLE djm.material_purchase_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES djm.material_purchases(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 100),
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  qty numeric(16,3) NOT NULL CHECK (qty>0 AND qty<10000000000000),
  unit_cost numeric(18,2) NOT NULL CHECK (unit_cost>=0 AND unit_cost<10000000000000000),
  amount numeric(18,2) GENERATED ALWAYS AS (round(qty*unit_cost,2)) STORED,
  new_item boolean NOT NULL DEFAULT false,
  cost_before numeric(18,2),
  cost_after numeric(18,2),
  UNIQUE (purchase_id,position),
  UNIQUE (purchase_id,sparepart_id)
);
CREATE INDEX material_purchase_lines_part_idx ON djm.material_purchase_lines(sparepart_id);

-- Penanda notifikasi stok menipis: satu baris selama SKU berada di/bawah minimum.
CREATE TABLE djm.low_stock_alerts (
  sparepart_id uuid PRIMARY KEY REFERENCES djm.spareparts(id) ON DELETE CASCADE,
  alerted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE djm.material_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.material_purchase_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.low_stock_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE djm.material_purchases, djm.material_purchase_lines, djm.low_stock_alerts FROM PUBLIC, anon, authenticated;

-- Mutasi stok belanja memakai jenis 'purchase_in' yang sudah ada.

-- 2. Notifikasi tanpa pelaku (sistem): terlihat juga oleh staf yang memicunya -----------------------------------------
CREATE FUNCTION djm.notify_system(
  p_role text, p_kind text, p_title text, p_body text, p_link text, p_entity_type text, p_entity_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_url text; v_queued integer;
BEGIN
  INSERT INTO djm.notifications(recipient_role,kind,title,body,link,entity_type,entity_id,actor_user_id,action_required)
  VALUES (p_role,p_kind,left(p_title,120),left(coalesce(nullif(btrim(p_body),''),'-'),300),p_link,p_entity_type,p_entity_id,NULL,false)
  RETURNING id INTO v_id;
  INSERT INTO djm.push_deliveries(notification_id,subscription_id)
  SELECT v_id,s.id FROM djm.push_subscriptions s JOIN djm.staff_profiles p ON p.user_id=s.user_id
  WHERE p.role=p_role AND p.is_active AND s.failure_count<10;
  GET DIAGNOSTICS v_queued=ROW_COUNT;
  SELECT dispatch_url INTO v_url FROM djm.push_config;
  IF v_queued>0 AND v_url IS NOT NULL AND to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT net.http_post(url:=$1, body:=$2, headers:=$3, timeout_milliseconds:=10000)'
        USING v_url, '{}'::jsonb, '{"Content-Type":"application/json"}'::jsonb;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END;
$$;

CREATE FUNCTION djm.stock_quantity_text(p_qty numeric) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT replace(trim_scale(p_qty)::text,'.',',')
$$;

-- Stok turun melewati minimum → Owner dan Admin. Stok naik di atas minimum → penanda dilepas.
CREATE FUNCTION djm.low_stock_watch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v djm.spareparts; v_body text;
BEGIN
  SELECT * INTO v FROM djm.spareparts WHERE id=NEW.sparepart_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NEW.on_hand>v.minimum_stock THEN
    DELETE FROM djm.low_stock_alerts WHERE sparepart_id=NEW.sparepart_id;
  ELSIF NEW.on_hand<OLD.on_hand AND v.active AND v.minimum_stock>0 THEN
    INSERT INTO djm.low_stock_alerts(sparepart_id) VALUES (NEW.sparepart_id) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      v_body:=concat_ws(' · ',coalesce(v.display_name,v.name),v.sku,
        'sisa '||djm.stock_quantity_text(NEW.on_hand)||' '||v.unit||' (minimum '||djm.stock_quantity_text(v.minimum_stock)||')');
      PERFORM djm.notify_system('owner','low_stock',CASE WHEN NEW.on_hand=0 THEN 'Stok habis' ELSE 'Stok menipis' END,
        v_body,'/belanja/baru?sku='||v.id,'sparepart',v.id);
      PERFORM djm.notify_system('admin','low_stock',CASE WHEN NEW.on_hand=0 THEN 'Stok habis' ELSE 'Stok menipis' END,
        v_body,'/belanja/baru?sku='||v.id,'sparepart',v.id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER low_stock_watch AFTER UPDATE OF on_hand ON djm.stock_balances
  FOR EACH ROW WHEN (NEW.on_hand IS DISTINCT FROM OLD.on_hand) EXECUTE FUNCTION djm.low_stock_watch();

-- SKU yang sudah menipis sebelum 058 dicatat sebagai penanda (tanpa notifikasi), agar notifikasi baru hanya untuk penurunan berikutnya.
INSERT INTO djm.low_stock_alerts(sparepart_id)
SELECT s.id FROM djm.spareparts s JOIN djm.stock_balances b ON b.sparepart_id=s.id
WHERE s.active AND s.minimum_stock>0 AND b.on_hand<=s.minimum_stock;

-- 3. Harga modal SKU baru dari belanja saat Owner menyetujui tanpa mengisi harga modal --------------------------------
CREATE FUNCTION djm.material_cost_on_approval() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.master_status='active' AND OLD.master_status IN ('draft','pending') AND NEW.unit_cost IS NULL THEN
    SELECT round(sum(l.amount)/nullif(sum(l.qty),0),2) INTO NEW.unit_cost
    FROM djm.material_purchase_lines l JOIN djm.material_purchases p ON p.id=l.purchase_id
    WHERE l.sparepart_id=NEW.id AND p.status='received';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER material_cost_on_approval BEFORE UPDATE OF master_status ON djm.spareparts
  FOR EACH ROW EXECUTE FUNCTION djm.material_cost_on_approval();

-- 4. Helper belanja --------------------------------------------------------------------------------------------------
CREATE FUNCTION djm.material_purchase_number(p_date date) RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_prefix text:='BLJ-'||to_char(p_date,'YYMMDD')||'-'; v_next integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('material_purchase_number:'||p_date::text,0));
  SELECT coalesce(max(substring(purchase_number FROM length(v_prefix)+1)::integer),0)+1 INTO v_next
  FROM djm.material_purchases WHERE purchase_number LIKE v_prefix||'%';
  RETURN v_prefix||lpad(v_next::text,3,'0');
END;
$$;

-- Barang diterima: stok masuk dan harga modal rata-rata tertimbang (SKU yang sudah berharga resmi atau lama).
CREATE FUNCTION djm.material_receive(p_purchase uuid, p_actor uuid) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_line record; v_number text; v_before numeric; v_cost numeric;
BEGIN
  SELECT purchase_number INTO STRICT v_number FROM djm.material_purchases WHERE id=p_purchase;
  FOR v_line IN SELECT l.*,s.unit_cost AS part_cost,s.master_status FROM djm.material_purchase_lines l
    JOIN djm.spareparts s ON s.id=l.sparepart_id WHERE l.purchase_id=p_purchase ORDER BY l.sparepart_id FOR NO KEY UPDATE OF s
  LOOP
    SELECT coalesce((SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=v_line.sparepart_id),0) INTO v_before;
    PERFORM djm.apply_stock_delta(v_line.sparepart_id,v_line.qty,'purchase_in','material_purchase_lines',v_line.id,
      'material-in:'||v_line.id::text,p_actor,'Belanja '||v_number);
    IF coalesce(v_line.master_status,'active') IN ('draft','pending','rejected') THEN
      v_cost:=NULL; -- Harga modal SKU menunggu persetujuan Owner; diambil dari belanja saat disetujui.
    ELSIF v_line.part_cost IS NULL OR v_before<=0 THEN
      v_cost:=v_line.unit_cost;
    ELSE
      v_cost:=round((v_before*v_line.part_cost+v_line.qty*v_line.unit_cost)/(v_before+v_line.qty),2);
    END IF;
    UPDATE djm.material_purchase_lines SET cost_before=v_line.part_cost,cost_after=coalesce(v_cost,v_line.part_cost) WHERE id=v_line.id;
    IF v_cost IS NOT NULL AND v_cost IS DISTINCT FROM v_line.part_cost THEN
      UPDATE djm.spareparts SET unit_cost=v_cost,updated_at=clock_timestamp() WHERE id=v_line.sparepart_id;
      INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
      VALUES(p_actor,'sparepart_cost_averaged','sparepart',v_line.sparepart_id,jsonb_build_object('unit_cost',v_line.part_cost),
        jsonb_build_object('unit_cost',v_cost),jsonb_build_object('material_purchase_id',p_purchase,'qty',v_line.qty,
          'purchase_cost',v_line.unit_cost,'stock_before',v_before));
    END IF;
  END LOOP;
  UPDATE djm.material_purchases SET status='received',received_at=clock_timestamp(),received_by=p_actor,
    updated_at=clock_timestamp() WHERE id=p_purchase;
END;
$$;

-- Satu baris belanja → id SKU. Baris barang baru membuat SKU mengikuti format Barang → Varian.
CREATE FUNCTION djm.material_line_part(p_line jsonb, p_owner boolean, p_actor uuid, p_index integer) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_new jsonb:=p_line->'new'; v_product djm.sparepart_products; v_name text; v_unit text; v_category text;
  v_brand uuid; v_series text; v_spec text; v_number text; v_min numeric; v_price numeric; v_cost numeric;
  v_key text; v_sku text; v_part djm.spareparts; v_existing text;
BEGIN
  IF v_new IS NULL THEN
    SELECT * INTO v_part FROM djm.spareparts WHERE id=(p_line->>'sparepart_id')::uuid
      AND coalesce(master_status,'active') IN ('active','pending','draft') FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Barang pada baris % tidak ditemukan atau nonaktif.',p_index USING ERRCODE='22023', DETAIL='material_part_invalid';
    END IF;
    RETURN v_part.id;
  END IF;
  IF jsonb_typeof(v_new)<>'object' OR p_line ? 'sparepart_id' THEN
    RAISE EXCEPTION 'Baris % tidak valid.',p_index USING ERRCODE='22023', DETAIL='material_input_invalid';
  END IF;
  v_brand:=(v_new->>'brand_id')::uuid;
  v_series:=nullif(btrim(v_new->>'series'),''); v_spec:=nullif(btrim(v_new->>'specification'),'');
  v_number:=nullif(btrim(v_new->>'part_number'),'');
  v_min:=coalesce((v_new->>'minimum_stock')::numeric,0);
  v_price:=(v_new->>'selling_price')::numeric;
  v_cost:=(p_line->>'unit_cost')::numeric;
  IF v_price IS NOT NULL AND NOT p_owner THEN
    RAISE EXCEPTION 'Harga jual hanya ditetapkan Owner.' USING ERRCODE='42501';
  END IF;
  IF v_new->>'product_id' IS NOT NULL THEN
    SELECT * INTO v_product FROM djm.sparepart_products WHERE id=(v_new->>'product_id')::uuid FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Barang pada baris % tidak ditemukan.',p_index USING ERRCODE='22023', DETAIL='material_part_invalid'; END IF;
    v_name:=v_product.name; v_unit:=v_product.unit; v_category:=v_product.category;
  ELSE
    v_name:=nullif(regexp_replace(btrim(v_new->>'product_name'),'[[:space:]]+',' ','g'),'');
    v_unit:=nullif(btrim(v_new->>'unit'),''); v_category:=nullif(btrim(v_new->>'category'),'');
    IF v_name IS NULL OR length(v_name)>200 OR v_unit IS NULL OR length(v_unit)>24 OR length(v_category)>80 THEN
      RAISE EXCEPTION 'Isi nama barang dan satuan pada baris %.',p_index USING ERRCODE='22023', DETAIL='material_input_invalid';
    END IF;
    SELECT * INTO v_product FROM djm.sparepart_products WHERE name_key=djm.sparepart_name_key(v_name);
    IF FOUND THEN v_name:=v_product.name; v_unit:=v_product.unit; v_category:=v_product.category; END IF;
  END IF;
  IF length(v_series)>80 OR length(v_spec)>200 OR length(v_number)>100 OR NOT (v_min>=0 AND v_min=round(v_min,3) AND v_min<10000000000000)
    OR (v_price IS NOT NULL AND NOT (v_price>=0 AND v_price=round(v_price,2) AND v_price<10000000000000000)) THEN
    RAISE EXCEPTION 'Periksa merek, seri, spesifikasi, nomor part, minimum, atau harga jual baris %.',p_index
      USING ERRCODE='22023', DETAIL='material_input_invalid';
  END IF;
  IF v_brand IS NOT NULL THEN
    PERFORM 1 FROM djm.part_brands WHERE id=v_brand;
    IF NOT FOUND THEN RAISE EXCEPTION 'Merek pada baris % tidak ditemukan.',p_index USING ERRCODE='22023', DETAIL='material_input_invalid'; END IF;
  END IF;
  v_key:=djm.workshop_variant_key(v_brand,v_number,v_spec,v_category,v_name);
  IF djm.is_packaged_oil(v_category) AND (v_key IS NULL OR lower(v_unit) NOT IN ('botol','kemasan')) THEN
    RAISE EXCEPTION 'Oli kemasan (baris %) memerlukan merek, spesifikasi diakhiri ukuran (misalnya 1 L), dan satuan botol atau kemasan.',p_index
      USING ERRCODE='DJ081', DETAIL='material_variant_invalid';
  END IF;
  -- Sama seperti Master Sparepart: merek + nomor part (atau identitas oli kemasan) menjadi kunci varian bila lengkap.
  SELECT sku INTO v_existing FROM djm.spareparts WHERE v_key IS NOT NULL AND variant_key=v_key;
  IF FOUND THEN
    RAISE EXCEPTION 'Varian pada baris % sudah ada di Master Sparepart (%). Pilih dari daftar barang.',p_index,v_existing
      USING ERRCODE='23505', DETAIL='material_variant_exists';
  END IF;
  LOOP
    v_sku:=nextval('djm.sparepart_sku_seq'::regclass)::text;
    INSERT INTO djm.spareparts(sku,name,unit,category,product_id,brand_id,series,specification,part_number,minimum_stock,
      procurement_method,active,master_status,unit_cost,selling_price,price_set_at,price_set_by,free_price_approved)
    VALUES('SP-'||lpad(v_sku,greatest(6,length(v_sku)),'0'),v_name,v_unit,v_category,v_product.id,v_brand,v_series,v_spec,v_number,v_min,
      'stock',v_price IS NOT NULL,CASE WHEN v_price IS NOT NULL THEN 'active' ELSE 'pending' END,
      CASE WHEN v_price IS NOT NULL THEN v_cost END,v_price,CASE WHEN v_price IS NOT NULL THEN clock_timestamp() END,
      CASE WHEN v_price IS NOT NULL THEN p_actor END,coalesce(v_price=0,false))
    ON CONFLICT (sku) DO NOTHING RETURNING * INTO v_part;
    EXIT WHEN FOUND;
  END LOOP;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data,metadata)
  VALUES(p_actor,CASE WHEN v_price IS NOT NULL THEN 'sparepart_created_active' ELSE 'sparepart_proposed' END,'sparepart',v_part.id,
    to_jsonb(v_part),jsonb_build_object('source','material_purchase'));
  RETURN v_part.id;
END;
$$;

CREATE FUNCTION djm.material_purchase_json(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id',p.id,'number',p.purchase_number,'status',p.status,'purchase_date',p.purchase_date,
    'supplier_id',p.supplier_id,'supplier_name',p.supplier_name,'note',p.note,'total',p.total::text,'version',p.version,
    'created_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=p.created_by),'created_at',p.created_at,
    'received_at',p.received_at,'received_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=p.received_by),
    'cancelled_at',p.cancelled_at,'cancel_note',p.cancel_note,
    'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'sparepart_id',l.sparepart_id,'sku',s.sku,
        'name',coalesce(s.display_name,s.name),'product_id',s.product_id,'unit',s.unit,'qty',l.qty::text,'unit_cost',l.unit_cost::text,
        'amount',l.amount::text,'new_item',l.new_item,'master_status',coalesce(s.master_status,'active'),
        'cost_before',l.cost_before::text,'cost_after',l.cost_after::text,
        'stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=s.id),0)::text) ORDER BY l.position)
      FROM djm.material_purchase_lines l JOIN djm.spareparts s ON s.id=l.sparepart_id WHERE l.purchase_id=p.id),'[]'::jsonb))
  FROM djm.material_purchases p WHERE p.id=p_id
$$;

-- 5. RPC -------------------------------------------------------------------------------------------------------------
-- p_lines: [{"sparepart_id":uuid,"qty":"2","unit_cost":"45000"} | {"new":{...},"qty":..,"unit_cost":..}]
-- new: {"product_id":uuid} atau {"product_name","unit","category"}, plus brand_id, series, specification, part_number,
--      minimum_stock, selling_price (Owner).
CREATE FUNCTION public.djm_save_material_purchase(
  p_request_key uuid, p_id uuid, p_version integer, p_status text, p_date date,
  p_supplier_id uuid, p_supplier_name text, p_note text, p_lines jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_actor uuid:=auth.uid(); v_command constant text:='save_material_purchase';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_id,p_version,p_status,p_date,p_supplier_id,p_supplier_name,p_note,p_lines)::text,'UTF8')),'hex');
  v_result jsonb; v_row djm.material_purchases; v_supplier text:=nullif(btrim(p_supplier_name),''); v_note text:=nullif(btrim(p_note),'');
  v_line jsonb; v_index integer:=0; v_part uuid; v_qty numeric; v_cost numeric; v_parts uuid[]:=ARRAY[]::uuid[]; v_new boolean; v_created uuid[]:=ARRAY[]::uuid[];
  v_today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_status NOT IN ('ordered','received') OR p_date IS NULL OR p_date>v_today OR p_date<v_today-366
    OR length(v_supplier)>160 OR length(v_note)>500 OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 OR (p_id IS NULL)<>(p_version IS NULL) THEN
    RAISE EXCEPTION 'Periksa tanggal, toko, catatan, dan daftar barang.' USING ERRCODE='22023', DETAIL='material_input_invalid';
  END IF;
  IF p_supplier_id IS NOT NULL THEN
    SELECT name INTO v_supplier FROM djm.suppliers WHERE id=p_supplier_id AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Supplier aktif tidak ditemukan.' USING ERRCODE='22023', DETAIL='material_input_invalid'; END IF;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO djm.material_purchases(purchase_number,status,purchase_date,supplier_id,supplier_name,note,created_by)
    VALUES(djm.material_purchase_number(p_date),'ordered',p_date,p_supplier_id,v_supplier,v_note,v_actor) RETURNING * INTO v_row;
  ELSE
    SELECT * INTO v_row FROM djm.material_purchases WHERE id=p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Belanja tidak ditemukan.' USING ERRCODE='P0002'; END IF;
    IF v_row.version<>p_version THEN
      RAISE EXCEPTION 'Belanja sudah berubah. Muat ulang.' USING ERRCODE='40001', DETAIL='material_version_stale';
    END IF;
    IF v_row.status<>'ordered' THEN
      RAISE EXCEPTION 'Hanya belanja berstatus Dipesan yang dapat diubah.' USING ERRCODE='23514', DETAIL='material_state_invalid';
    END IF;
    UPDATE djm.material_purchases SET purchase_date=p_date,supplier_id=p_supplier_id,supplier_name=v_supplier,note=v_note,
      version=version+1,updated_at=clock_timestamp() WHERE id=p_id RETURNING * INTO v_row;
    -- SKU baru yang dibuat oleh belanja ini tetap ditandai "barang baru" setelah diubah.
    SELECT coalesce(array_agg(sparepart_id),ARRAY[]::uuid[]) INTO v_created FROM djm.material_purchase_lines WHERE purchase_id=p_id AND new_item;
    DELETE FROM djm.material_purchase_lines WHERE purchase_id=p_id;
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_index:=v_index+1;
    IF jsonb_typeof(v_line)<>'object' OR coalesce(v_line->>'qty','') !~ '^[0-9]{1,13}(\.[0-9]{1,3})?$'
      OR coalesce(v_line->>'unit_cost','') !~ '^[0-9]{1,16}(\.[0-9]{1,2})?$' THEN
      RAISE EXCEPTION 'Isi jumlah dan harga beli baris %.',v_index USING ERRCODE='22023', DETAIL='material_input_invalid';
    END IF;
    v_qty:=(v_line->>'qty')::numeric; v_cost:=(v_line->>'unit_cost')::numeric;
    IF v_qty<=0 THEN RAISE EXCEPTION 'Jumlah baris % harus lebih dari 0.',v_index USING ERRCODE='22023', DETAIL='material_input_invalid'; END IF;
    v_new:=v_line ? 'new';
    v_part:=djm.material_line_part(v_line,v_role='owner',v_actor,v_index);
    IF v_part=ANY(v_parts) THEN
      RAISE EXCEPTION 'Barang pada baris % sudah ada di daftar. Gabungkan jumlahnya.',v_index USING ERRCODE='22023', DETAIL='material_duplicate_line';
    END IF;
    v_parts:=array_append(v_parts,v_part);
    INSERT INTO djm.material_purchase_lines(purchase_id,position,sparepart_id,qty,unit_cost,new_item)
    VALUES(v_row.id,v_index,v_part,v_qty,v_cost,v_new OR v_part=ANY(v_created));
  END LOOP;
  UPDATE djm.material_purchases SET total=(SELECT sum(amount) FROM djm.material_purchase_lines WHERE purchase_id=v_row.id)
    WHERE id=v_row.id;
  IF p_status='received' THEN PERFORM djm.material_receive(v_row.id,v_actor); END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,CASE WHEN p_id IS NULL THEN 'material_purchase_created' ELSE 'material_purchase_updated' END,'material_purchase',v_row.id,
    djm.material_purchase_json(v_row.id));
  IF v_role<>'owner' AND (p_id IS NULL OR p_status='received') THEN
    SELECT * INTO v_row FROM djm.material_purchases WHERE id=v_row.id;
    PERFORM djm.notify('owner','material_purchase',CASE WHEN v_row.status='received' THEN 'Belanja diterima' ELSE 'Belanja dipesan' END,
      concat_ws(' · ',v_row.purchase_number,v_row.supplier_name,djm.notify_money(v_row.total)),'/belanja/'||v_row.id,
      'material_purchase',v_row.id,false);
  END IF;
  v_result:=djm.material_purchase_json(v_row.id);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_set_material_purchase_status(
  p_request_key uuid, p_id uuid, p_version integer, p_status text, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_actor uuid:=auth.uid(); v_command constant text:='set_material_purchase_status';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_id,p_version,p_status,p_note)::text,'UTF8')),'hex');
  v_result jsonb; v_row djm.material_purchases; v_note text:=nullif(btrim(p_note),'');
BEGIN
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_status NOT IN ('received','cancelled') OR length(v_note)>500 OR (p_status='cancelled' AND v_note IS NULL) THEN
    RAISE EXCEPTION 'Pembatalan memerlukan alasan.' USING ERRCODE='22023', DETAIL='material_input_invalid';
  END IF;
  SELECT * INTO v_row FROM djm.material_purchases WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Belanja tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_row.version<>p_version THEN RAISE EXCEPTION 'Belanja sudah berubah. Muat ulang.' USING ERRCODE='40001', DETAIL='material_version_stale'; END IF;
  IF v_row.status<>'ordered' THEN
    RAISE EXCEPTION 'Belanja sudah diterima atau dibatalkan.' USING ERRCODE='23514', DETAIL='material_state_invalid';
  END IF;
  IF p_status='received' THEN
    PERFORM djm.material_receive(p_id,v_actor);
  ELSE
    UPDATE djm.material_purchases SET status='cancelled',cancelled_at=clock_timestamp(),cancel_note=v_note WHERE id=p_id;
  END IF;
  UPDATE djm.material_purchases SET version=version+1,updated_at=clock_timestamp() WHERE id=p_id RETURNING * INTO v_row;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'material_purchase_'||p_status,'material_purchase',p_id,jsonb_build_object('note',v_note));
  IF v_role<>'owner' THEN
    PERFORM djm.notify('owner','material_purchase',CASE WHEN p_status='received' THEN 'Belanja diterima' ELSE 'Belanja dibatalkan' END,
      concat_ws(' · ',v_row.purchase_number,v_row.supplier_name,djm.notify_money(v_row.total),v_note),'/belanja/'||p_id,
      'material_purchase',p_id,false);
  END IF;
  v_result:=djm.material_purchase_json(p_id);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_get_material_purchase(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN djm.material_purchase_json(p_id);
END;
$$;

-- Laporan pembelian: belanja material + pembelian pengadaan lama (PB-), per tanggal belanja.
CREATE FUNCTION public.djm_list_material_purchases(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>400 THEN
    RAISE EXCEPTION 'Periode laporan tidak valid (maksimal 400 hari).' USING ERRCODE='22023';
  END IF;
  RETURN (WITH bills AS (
      SELECT p.id,'material'::text AS kind,p.purchase_number AS number,p.status,p.purchase_date AS day,p.supplier_name,p.total,
        (SELECT count(*) FROM djm.material_purchase_lines l WHERE l.purchase_id=p.id) AS items,p.created_at
      FROM djm.material_purchases p WHERE p.purchase_date BETWEEN p_from AND p_to
      UNION ALL
      SELECT p.id,'procurement',p.purchase_number,'received',p.purchased_on,coalesce(p.procurement_supplier_name,s.name),
        coalesce((SELECT sum(l.amount) FROM djm.purchase_lines l WHERE l.purchase_id=p.id),0),
        (SELECT count(*) FROM djm.purchase_lines l WHERE l.purchase_id=p.id),p.created_at
      FROM djm.purchases p LEFT JOIN djm.suppliers s ON s.id=p.supplier_id
      WHERE p.status='posted' AND p.purchased_on BETWEEN p_from AND p_to
    )
    SELECT jsonb_build_object(
      'from',p_from,'to',p_to,
      'received_total',coalesce(sum(total) FILTER (WHERE status='received'),0)::text,
      'ordered_total',coalesce(sum(total) FILTER (WHERE status='ordered'),0)::text,
      'days',coalesce((SELECT jsonb_agg(jsonb_build_object('date',d.day,'total',d.total::text,'count',d.c) ORDER BY d.day DESC)
        FROM (SELECT day,sum(total) AS total,count(*) AS c FROM bills WHERE status='received' GROUP BY day) d),'[]'::jsonb),
      'items',coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'number',number,'status',status,'date',day,
        'supplier_name',supplier_name,'total',total::text,'items',items) ORDER BY day DESC,created_at DESC),'[]'::jsonb))
    FROM bills);
END;
$$;

-- Stok menipis: SKU aktif dengan minimum > 0 dan stok ≤ minimum, beserta modal dan harga beli terakhir.
CREATE FUNCTION public.djm_list_low_stock() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'sku',s.sku,'name',coalesce(s.display_name,s.name),'unit',s.unit,
      'stock',coalesce(b.on_hand,0)::text,'minimum',s.minimum_stock::text,'unit_cost',s.unit_cost::text,
      'last_cost',(SELECT l.unit_cost FROM djm.material_purchase_lines l JOIN djm.material_purchases p ON p.id=l.purchase_id
        WHERE l.sparepart_id=s.id AND p.status='received' ORDER BY p.received_at DESC LIMIT 1)::text)
      ORDER BY coalesce(b.on_hand,0)/nullif(s.minimum_stock,0), s.name)
    FROM djm.spareparts s LEFT JOIN djm.stock_balances b ON b.sparepart_id=s.id
    WHERE s.active AND s.minimum_stock>0 AND coalesce(b.on_hand,0)<=s.minimum_stock),'[]'::jsonb);
END;
$$;

-- Pilihan barang di form belanja: SKU aktif/menunggu persetujuan beserta stok, modal, dan harga beli terakhir.
CREATE FUNCTION public.djm_list_material_parts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'sku',s.sku,'name',coalesce(s.display_name,s.name),'unit',s.unit,
      'part_number',s.part_number,'master_status',s.master_status,'whole_quantity',djm.is_packaged_oil(s.category),
      'stock',coalesce(b.on_hand,0)::text,'minimum',s.minimum_stock::text,'unit_cost',s.unit_cost::text,
      'last_cost',(SELECT l.unit_cost FROM djm.material_purchase_lines l JOIN djm.material_purchases p ON p.id=l.purchase_id
        WHERE l.sparepart_id=s.id AND p.status='received' ORDER BY p.received_at DESC LIMIT 1)::text)
      ORDER BY coalesce(s.display_name,s.name), s.sku)
    FROM djm.spareparts s LEFT JOIN djm.stock_balances b ON b.sparepart_id=s.id
    WHERE s.master_status IN ('active','pending','draft')),'[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION djm.notify_system(text,text,text,text,text,text,uuid), djm.low_stock_watch(), djm.material_cost_on_approval(),
  djm.material_purchase_number(date), djm.material_receive(uuid,uuid), djm.material_line_part(jsonb,boolean,uuid,integer),
  djm.material_purchase_json(uuid), djm.stock_quantity_text(numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_save_material_purchase(uuid,uuid,integer,text,date,uuid,text,text,jsonb),
  public.djm_set_material_purchase_status(uuid,uuid,integer,text,text), public.djm_get_material_purchase(uuid),
  public.djm_list_material_purchases(date,date), public.djm_list_low_stock(), public.djm_list_material_parts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_save_material_purchase(uuid,uuid,integer,text,date,uuid,text,text,jsonb),
  public.djm_set_material_purchase_status(uuid,uuid,integer,text,text), public.djm_get_material_purchase(uuid),
  public.djm_list_material_purchases(date,date), public.djm_list_low_stock(), public.djm_list_material_parts() TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
