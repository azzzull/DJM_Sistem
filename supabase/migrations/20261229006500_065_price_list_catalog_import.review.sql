-- KANDIDAT 065 · Katalog harga acuan pemasok dan import Excel.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 058.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Harga di Excel hanya acuan (keputusan pengguna 29 Des 2026). Tidak ada fungsi di sini yang menulis ke djm.spareparts atau tabel stok.
-- Baris dikirim dan disimpan bertahap karena batas waktu produksi 8 detik; satu langkah yang terputus aman diulang.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. Tabel ----------------------------------------------------------------------------------------------------------
-- sheet_key dan isi columns adalah judul yang dinormalkan (huruf besar, tanpa angka dan nama bulan), dihitung di aplikasi.
CREATE TABLE djm.price_list_profiles (
  sheet_key text PRIMARY KEY CHECK (length(sheet_key) BETWEEN 1 AND 120),
  brand text NOT NULL CHECK (length(brand) BETWEEN 1 AND 80),
  columns jsonb NOT NULL CHECK (jsonb_typeof(columns)='object'),
  updated_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO djm.price_list_profiles(sheet_key,brand,columns) VALUES
 ('MANDO','MANDO','{"part":["PART NO"],"name":["PART NAME"],"price":["HET TERMASUK PPN"],"category":["PRODUCT"],"references":["PART REFF","BEFORE PART"],"fitment":["BRAND","MODEL"]}'),
 ('HMI QP','HMI-QP','{"part":["PART NO"],"name":["PART NAME"],"price":["HET TERMASUK PPN"],"category":["PRODUCT"],"references":["PART REFF"],"fitment":["BRAND","MODEL"]}'),
 ('R PRICE','HMID','{"part":["PART NUMBER"],"name":["DESCRIPTION"],"price":["R PRICE INC PPN"],"category":[],"references":[],"fitment":["MODEL CODE"]}');

CREATE TABLE djm.price_list_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  price_date date NOT NULL,
  expected_rows integer NOT NULL CHECK (expected_rows BETWEEN 1 AND 200000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','applying','applied','reverting','reverted')),
  skip_unusual boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  applied_at timestamptz,
  reverted_at timestamptz
);

CREATE TABLE djm.price_list_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand text NOT NULL,
  part_number text NOT NULL,
  name text NOT NULL,
  category text,
  reference_numbers text,
  fitment text,
  price numeric(18,2) NOT NULL CHECK (price>0),
  price_date date NOT NULL,
  replaced boolean NOT NULL,
  active boolean NOT NULL DEFAULT true,
  search text NOT NULL,
  import_id uuid NOT NULL REFERENCES djm.price_list_imports(id) ON DELETE RESTRICT,
  UNIQUE (brand,part_number)
);

-- Baris file sekaligus riwayat: baris yang diterapkan menyimpan isi katalog sebelumnya.
CREATE TABLE djm.price_list_rows (
  import_id uuid NOT NULL REFERENCES djm.price_list_imports(id) ON DELETE CASCADE,
  sheet text NOT NULL,
  row_no integer NOT NULL CHECK (row_no>0),
  brand text NOT NULL,
  part_number text,
  name text,
  category text,
  reference_numbers text,
  fitment text,
  price numeric(18,2),
  old_price numeric(18,2),
  status text NOT NULL CHECK (status IN ('new','up','down','same','error')),
  unusual boolean NOT NULL DEFAULT false,
  note text,
  before_data jsonb,
  applied boolean NOT NULL DEFAULT false,
  PRIMARY KEY (import_id,sheet,row_no)
);
CREATE INDEX price_list_rows_part ON djm.price_list_rows(brand,part_number,import_id);
CREATE INDEX price_list_rows_status ON djm.price_list_rows(import_id,status);

ALTER TABLE djm.price_list_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.price_list_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.price_list_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.price_list_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.price_list_profiles,djm.price_list_imports,djm.price_list_items,djm.price_list_rows
  FROM PUBLIC,anon,authenticated,service_role;

-- 2. Helper ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION djm.price_list_key(p_text text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT regexp_replace(upper(coalesce(p_text,'')),'[^A-Z0-9 ]','','g')
$$;

-- Mengunci import yang masih boleh diproses.
CREATE FUNCTION djm.lock_price_list_import(p_id uuid,p_statuses text[]) RETURNS djm.price_list_imports
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_import djm.price_list_imports;
BEGIN
  SELECT * INTO v_import FROM djm.price_list_imports WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_import.status<>ALL(p_statuses) THEN RAISE EXCEPTION 'Status import sudah berubah.' USING ERRCODE='40001'; END IF;
  RETURN v_import;
END;
$$;

-- 3. Profil kolom ---------------------------------------------------------------------------------------------------
CREATE FUNCTION public.djm_list_price_list_profiles() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('sheet_key',sheet_key,'brand',brand,'columns',columns) ORDER BY sheet_key),'[]'::jsonb)
    FROM djm.price_list_profiles);
END;
$$;

CREATE FUNCTION public.djm_save_price_list_profile(p_sheet_key text,p_brand text,p_columns jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_brand text:=upper(btrim(p_brand)); v_key text;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF coalesce(v_brand,'')='' OR jsonb_typeof(p_columns) IS DISTINCT FROM 'object' OR length(p_columns::text)>4000 THEN
    RAISE EXCEPTION 'Profil kolom tidak valid.' USING ERRCODE='22023';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['part','name','price','category','references','fitment'] LOOP
    IF jsonb_typeof(p_columns->v_key) IS DISTINCT FROM 'array'
      OR (v_key IN ('part','name','price') AND jsonb_array_length(p_columns->v_key)<>1) THEN
      RAISE EXCEPTION 'Profil kolom tidak valid.' USING ERRCODE='22023';
    END IF;
  END LOOP;
  INSERT INTO djm.price_list_profiles(sheet_key,brand,columns,updated_by) VALUES(p_sheet_key,v_brand,p_columns,auth.uid())
  ON CONFLICT (sheet_key) DO UPDATE SET brand=EXCLUDED.brand,columns=EXCLUDED.columns,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp();
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,after_data)
  VALUES(auth.uid(),'price_list_profile_saved','price_list_profile',jsonb_build_object('sheet_key',p_sheet_key,'brand',v_brand,'columns',p_columns));
END;
$$;

-- 4. Unggah dan periksa ---------------------------------------------------------------------------------------------
-- p_id dibuat aplikasi, jadi permintaan yang diulang tidak membuat import kedua.
CREATE FUNCTION public.djm_start_price_list_import(p_id uuid,p_file_name text,p_price_date date,p_expected_rows integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_id IS NULL OR p_price_date IS NULL OR p_price_date NOT BETWEEN DATE '2000-01-01' AND DATE '2100-01-01' THEN
    RAISE EXCEPTION 'Data import tidak valid.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('price_list_import',0));
  IF EXISTS (SELECT 1 FROM djm.price_list_imports WHERE id=p_id) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM djm.price_list_imports WHERE status IN ('applying','reverting')) THEN
    RAISE EXCEPTION 'Selesaikan import sebelumnya.' USING ERRCODE='DJ092';
  END IF;
  -- Preview yang tidak pernah disimpan tidak punya nilai riwayat.
  DELETE FROM djm.price_list_imports WHERE status='draft';
  INSERT INTO djm.price_list_imports(id,file_name,price_date,expected_rows,created_by)
  VALUES(p_id,left(btrim(p_file_name),200),p_price_date,p_expected_rows,auth.uid());
END;
$$;

-- p_rows: [{"row":4,"part":"..","part_is_number":false,"name":"..","price":"1000","category":null,"references":null,"fitment":null}]
CREATE FUNCTION public.djm_upload_price_list_rows(p_id uuid,p_sheet text,p_brand text,p_rows jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_brand text:=upper(btrim(p_brand));
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF coalesce(v_brand,'')='' OR length(v_brand)>80 OR coalesce(btrim(p_sheet),'')='' OR length(p_sheet)>120
    OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Baris import tidak valid.' USING ERRCODE='22023';
  END IF;
  PERFORM djm.lock_price_list_import(p_id,ARRAY['draft']);

  INSERT INTO djm.price_list_rows(import_id,sheet,row_no,brand,part_number,name,category,reference_numbers,fitment,price,old_price,status,unusual,note)
  SELECT p_id,p_sheet,x.row_no,v_brand,x.part,x.name,x.category,x.refs,x.fitment,x.price,i.price,
    CASE WHEN x.note IS NOT NULL THEN 'error' WHEN i.id IS NULL THEN 'new' WHEN x.price>i.price THEN 'up'
      WHEN x.price<i.price THEN 'down' ELSE 'same' END,
    coalesce(x.note IS NULL AND abs(x.price-i.price)>i.price*0.3,false),x.note
  FROM (
    SELECT r.*,CASE WHEN r.part IS NULL THEN 'Part number kosong'
      WHEN r.is_number THEN 'Part number tersimpan sebagai angka, nol di depan mungkin hilang'
      WHEN length(r.part)>60 OR r.part !~ '^[A-Z0-9][A-Z0-9 ./()+*_-]*$' THEN 'Part number berisi karakter tidak wajar'
      WHEN r.name IS NULL THEN 'Nama kosong'
      WHEN r.price IS NULL THEN 'Harga kosong atau bukan angka'
      WHEN r.price<=0 THEN 'Harga nol' END AS note
    FROM (SELECT (e->>'row')::integer AS row_no,nullif(upper(btrim(e->>'part')),'') AS part,coalesce((e->>'part_is_number')::boolean,false) AS is_number,
        left(nullif(btrim(regexp_replace(e->>'name','\s+',' ','g')),''),200) AS name,left(nullif(btrim(e->>'category'),''),120) AS category,
        left(nullif(btrim(e->>'references'),''),500) AS refs,left(nullif(btrim(e->>'fitment'),''),500) AS fitment,
        CASE WHEN e->>'price' ~ '^[0-9]{1,13}(\.[0-9]+)?$' THEN round((e->>'price')::numeric,2) END AS price
      FROM jsonb_array_elements(p_rows) e) r
  ) x LEFT JOIN djm.price_list_items i ON i.brand=v_brand AND i.part_number=x.part AND i.active
  ON CONFLICT (import_id,sheet,row_no) DO NOTHING;

  -- Part number yang muncul lebih dari sekali: semua barisnya ditahan, termasuk yang terkirim di bagian sebelumnya.
  UPDATE djm.price_list_rows r SET status='error',unusual=false,note='Part number dobel di file'
  WHERE r.import_id=p_id AND r.brand=v_brand AND r.status<>'error'
    AND r.part_number IN (SELECT upper(btrim(e->>'part')) FROM jsonb_array_elements(p_rows) e)
    AND EXISTS (SELECT 1 FROM djm.price_list_rows d WHERE d.import_id=p_id AND d.brand=v_brand AND d.part_number=r.part_number
      AND (d.sheet,d.row_no)<>(r.sheet,r.row_no));
END;
$$;

CREATE FUNCTION public.djm_get_price_list_import(p_id uuid,p_group text DEFAULT 'all',p_query text DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_import djm.price_list_imports; v_query text:='%'||replace(replace(upper(btrim(coalesce(p_query,''))),'\','\\'),'%','\%')||'%';
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_offset IS NULL OR p_offset<0 OR p_group IS NULL OR p_group NOT IN ('all','new','up','down','same','error','unusual') THEN
    RAISE EXCEPTION 'Filter tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_import FROM djm.price_list_imports WHERE id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  RETURN (WITH hit AS (SELECT * FROM djm.price_list_rows r WHERE r.import_id=p_id
      AND (p_group='all' OR r.status=p_group OR (p_group='unusual' AND r.unusual))
      AND (v_query='%%' OR r.part_number LIKE v_query OR upper(r.name) LIKE v_query))
    SELECT jsonb_build_object('id',v_import.id,'file_name',v_import.file_name,'price_date',v_import.price_date,'status',v_import.status,
      'expected_rows',v_import.expected_rows,
      'counts',(SELECT jsonb_build_object('total',count(*),'new',count(*) FILTER (WHERE status='new'),'up',count(*) FILTER (WHERE status='up'),
        'down',count(*) FILTER (WHERE status='down'),'same',count(*) FILTER (WHERE status='same'),'error',count(*) FILTER (WHERE status='error'),
        'unusual',count(*) FILTER (WHERE unusual),'applied',count(*) FILTER (WHERE applied)) FROM djm.price_list_rows WHERE import_id=p_id),
      'matches',(SELECT count(*) FROM hit),
      'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',sheet||':'||row_no,'sheet',sheet,'row',row_no,'part_number',part_number,'name',name,
          'price',price,'old_price',old_price,'status',status,'unusual',unusual,'note',note) ORDER BY sheet,row_no),'[]'::jsonb)
        FROM (SELECT * FROM hit ORDER BY sheet,row_no LIMIT 50 OFFSET p_offset) page)));
END;
$$;

CREATE FUNCTION public.djm_list_price_list_imports() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'file_name',i.file_name,'price_date',i.price_date,'status',i.status,
      'expected_rows',i.expected_rows,'created_at',i.created_at,'actor',s.full_name) ORDER BY i.created_at DESC),'[]'::jsonb)
    FROM (SELECT * FROM djm.price_list_imports ORDER BY created_at DESC LIMIT 20) i LEFT JOIN djm.staff_profiles s ON s.user_id=i.created_by);
END;
$$;

-- 5. Simpan dan batalkan, 1000 baris per panggilan ------------------------------------------------------------------
CREATE FUNCTION public.djm_apply_price_list_import(p_id uuid,p_skip_unusual boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_import djm.price_list_imports; v_left integer; v_row record; v_item djm.price_list_items;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  -- Respons terakhir yang hilang aman diulang.
  IF EXISTS (SELECT 1 FROM djm.price_list_imports WHERE id=p_id AND status='applied') THEN RETURN jsonb_build_object('remaining',0); END IF;
  v_import:=djm.lock_price_list_import(p_id,ARRAY['draft','applying']);
  IF v_import.status='draft' THEN
    IF p_skip_unusual IS NULL THEN RAISE EXCEPTION 'Pilihan harga tidak wajar wajib.' USING ERRCODE='22023'; END IF;
    IF (SELECT count(*) FROM djm.price_list_rows WHERE import_id=p_id)<>v_import.expected_rows THEN
      RAISE EXCEPTION 'Baris belum terkirim semua.' USING ERRCODE='DJ093';
    END IF;
    UPDATE djm.price_list_imports SET status='applying',skip_unusual=p_skip_unusual WHERE id=p_id RETURNING * INTO v_import;
  END IF;
  FOR v_row IN SELECT * FROM djm.price_list_rows WHERE import_id=p_id AND status IN ('new','up','down') AND NOT applied
    AND NOT (unusual AND v_import.skip_unusual) ORDER BY sheet,row_no LIMIT 1000
  LOOP
    SELECT * INTO v_item FROM djm.price_list_items WHERE brand=v_row.brand AND part_number=v_row.part_number FOR UPDATE;
    -- Katalog berubah sejak preview (misalnya import lain dibatalkan): tahan baris ini.
    IF (CASE WHEN v_item.active THEN v_item.price END) IS DISTINCT FROM v_row.old_price THEN
      UPDATE djm.price_list_rows SET status='error',unusual=false,note='Harga acuan berubah sejak diperiksa'
      WHERE import_id=p_id AND sheet=v_row.sheet AND row_no=v_row.row_no;
      CONTINUE;
    END IF;
    INSERT INTO djm.price_list_items(brand,part_number,name,category,reference_numbers,fitment,price,price_date,replaced,search,import_id)
    VALUES(v_row.brand,v_row.part_number,v_row.name,v_row.category,v_row.reference_numbers,v_row.fitment,v_row.price,v_import.price_date,
      v_row.name ~* '(^|\*)\s*USE[* ]+\S*[0-9]', -- penulisan pemasok: **USE**11251-08206K, *** USE 97606-22051
      djm.price_list_key(concat_ws(' ',v_row.part_number,v_row.reference_numbers,v_row.name)),p_id)
    ON CONFLICT (brand,part_number) DO UPDATE SET name=EXCLUDED.name,category=EXCLUDED.category,reference_numbers=EXCLUDED.reference_numbers,
      fitment=EXCLUDED.fitment,price=EXCLUDED.price,price_date=EXCLUDED.price_date,replaced=EXCLUDED.replaced,active=true,
      search=EXCLUDED.search,import_id=EXCLUDED.import_id;
    UPDATE djm.price_list_rows SET applied=true,before_data=CASE WHEN v_item.id IS NOT NULL THEN to_jsonb(v_item) END
    WHERE import_id=p_id AND sheet=v_row.sheet AND row_no=v_row.row_no;
  END LOOP;
  SELECT count(*) INTO v_left FROM djm.price_list_rows WHERE import_id=p_id AND status IN ('new','up','down') AND NOT applied
    AND NOT (unusual AND v_import.skip_unusual);
  IF v_left=0 THEN
    UPDATE djm.price_list_imports SET status='applied',applied_at=clock_timestamp() WHERE id=p_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    SELECT auth.uid(),'price_list_applied','price_list_import',p_id,jsonb_build_object('file_name',v_import.file_name,
      'skip_unusual',v_import.skip_unusual,'applied',count(*) FILTER (WHERE applied)) FROM djm.price_list_rows WHERE import_id=p_id;
  END IF;
  RETURN jsonb_build_object('remaining',v_left);
END;
$$;

-- Hanya import terakhir yang boleh dibatalkan, jadi harga lama selalu kembali ke keadaan tepat sebelumnya.
CREATE FUNCTION public.djm_revert_price_list_import(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_import djm.price_list_imports; v_left integer; v_row record; v_old djm.price_list_items;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF EXISTS (SELECT 1 FROM djm.price_list_imports WHERE id=p_id AND status='reverted') THEN RETURN jsonb_build_object('remaining',0); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('price_list_import',0));
  v_import:=djm.lock_price_list_import(p_id,ARRAY['applying','applied','reverting']);
  IF EXISTS (SELECT 1 FROM djm.price_list_imports WHERE id<>p_id AND (status='applying' OR (status='applied' AND applied_at>v_import.created_at))) THEN
    RAISE EXCEPTION 'Batalkan import yang lebih baru lebih dulu.' USING ERRCODE='DJ094';
  END IF;
  UPDATE djm.price_list_imports SET status='reverting' WHERE id=p_id;
  FOR v_row IN SELECT * FROM djm.price_list_rows WHERE import_id=p_id AND applied ORDER BY sheet,row_no LIMIT 1000 LOOP
    IF v_row.before_data IS NULL THEN
      UPDATE djm.price_list_items SET active=false WHERE brand=v_row.brand AND part_number=v_row.part_number;
    ELSE
      v_old:=jsonb_populate_record(NULL::djm.price_list_items,v_row.before_data);
      UPDATE djm.price_list_items SET name=v_old.name,category=v_old.category,reference_numbers=v_old.reference_numbers,fitment=v_old.fitment,
        price=v_old.price,price_date=v_old.price_date,replaced=v_old.replaced,active=v_old.active,search=v_old.search,import_id=v_old.import_id
      WHERE id=v_old.id;
    END IF;
    UPDATE djm.price_list_rows SET applied=false WHERE import_id=p_id AND sheet=v_row.sheet AND row_no=v_row.row_no;
  END LOOP;
  SELECT count(*) INTO v_left FROM djm.price_list_rows WHERE import_id=p_id AND applied;
  IF v_left=0 THEN
    UPDATE djm.price_list_imports SET status='reverted',reverted_at=clock_timestamp() WHERE id=p_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(auth.uid(),'price_list_reverted','price_list_import',p_id,jsonb_build_object('file_name',v_import.file_name));
  END IF;
  RETURN jsonb_build_object('remaining',v_left);
END;
$$;

-- 6. Pencarian katalog untuk Owner dan Admin ------------------------------------------------------------------------
-- shortcut: tanpa indeks pencarian (±53 ribu baris), pakai pg_trgm bila katalog tumbuh beberapa kali lipat.
CREATE FUNCTION public.djm_search_price_list(p_query text DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_words text[];
BEGIN
  PERFORM djm.require_staff();
  IF p_offset IS NULL OR p_offset<0 OR length(p_query)>100 THEN RAISE EXCEPTION 'Pencarian tidak valid.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(array_agg('%'||w||'%'),'{}') INTO v_words FROM regexp_split_to_table(djm.price_list_key(p_query),' +') w WHERE w<>'';
  RETURN (WITH hit AS (SELECT * FROM djm.price_list_items WHERE active AND search LIKE ALL(v_words)),
    page AS (SELECT * FROM hit ORDER BY part_number,brand LIMIT 20 OFFSET p_offset)
    SELECT jsonb_build_object('total',(SELECT count(*) FROM hit),'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'brand',p.brand,
        'part_number',p.part_number,'name',p.name,'category',p.category,'reference_numbers',p.reference_numbers,'fitment',p.fitment,
        'price',p.price,'price_date',p.price_date,'replaced',p.replaced,'master',m.item) ORDER BY p.part_number,p.brand),'[]'::jsonb)
      FROM page p LEFT JOIN LATERAL (SELECT jsonb_build_object('id',s.id,'sku',s.sku,'unit',s.unit,'stock',coalesce(b.on_hand,0)) AS item
        FROM djm.spareparts s LEFT JOIN djm.stock_balances b ON b.sparepart_id=s.id
        WHERE upper(btrim(s.part_number))=p.part_number ORDER BY s.active DESC,s.sku LIMIT 1) m ON true)));
END;
$$;

CREATE FUNCTION public.djm_get_price_list_history(p_item_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'price',r.price,'old_price',r.old_price,'price_date',m.price_date,
      'file_name',m.file_name) ORDER BY m.applied_at DESC),'[]'::jsonb)
    FROM djm.price_list_items i JOIN djm.price_list_rows r ON r.brand=i.brand AND r.part_number=i.part_number AND r.applied
    JOIN djm.price_list_imports m ON m.id=r.import_id WHERE i.id=p_item_id);
END;
$$;

REVOKE ALL ON FUNCTION djm.price_list_key(text),djm.lock_price_list_import(uuid,text[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_list_price_list_profiles(),public.djm_save_price_list_profile(text,text,jsonb),
  public.djm_start_price_list_import(uuid,text,date,integer),public.djm_upload_price_list_rows(uuid,text,text,jsonb),
  public.djm_get_price_list_import(uuid,text,text,integer),public.djm_list_price_list_imports(),
  public.djm_apply_price_list_import(uuid,boolean),public.djm_revert_price_list_import(uuid),
  public.djm_search_price_list(text,integer),public.djm_get_price_list_history(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_price_list_profiles(),public.djm_save_price_list_profile(text,text,jsonb),
  public.djm_start_price_list_import(uuid,text,date,integer),public.djm_upload_price_list_rows(uuid,text,text,jsonb),
  public.djm_get_price_list_import(uuid,text,text,integer),public.djm_list_price_list_imports(),
  public.djm_apply_price_list_import(uuid,boolean),public.djm_revert_price_list_import(uuid),
  public.djm_search_price_list(text,integer),public.djm_get_price_list_history(uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
