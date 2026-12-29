-- KANDIDAT 069 · Model mobil dan pemasok dari Daftar Harga masuk Master Data.
-- STATUS: kandidat. Bergantung pada 065/066. Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
--  1. Kamus kode dan nama mobil. Kode HMID berasal dari sheet "Code Unit" di PRICE LIST HMID JUNI 2026.xlsx;
--     nama Kia, Chevrolet, dan Hyundai dari kolom MODEL di file MANDO/HMI-QP.
--  2. Merek dan model yang belum ada ditambahkan ke Master Data. Yang sudah ada tidak diubah.
--  3. Pemasok PT Cakra Indonesia Autopart (judul file MANDO/HMI-QP). File HMID tidak menyebut nama pemasok.
--  4. Barang yang dimasukkan ke Master langsung terhubung ke model mobil dan pemasoknya, belum terverifikasi.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Tulisan yang bisa berarti beberapa model ("NEW TUCSON", "SANTAFE") sengaja tidak dipasangkan.
CREATE TABLE djm.price_list_vehicle_aliases (
  source text NOT NULL CHECK (source IN ('code','name')),
  alias text NOT NULL CHECK (length(alias) BETWEEN 1 AND 100),
  model_id uuid NOT NULL REFERENCES djm.vehicle_models(id) ON DELETE RESTRICT,
  PRIMARY KEY (source,alias,model_id)
);
ALTER TABLE djm.price_list_vehicle_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.price_list_vehicle_aliases FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE djm.price_list_profiles ADD COLUMN supplier_id uuid REFERENCES djm.suppliers(id) ON DELETE RESTRICT;

CREATE TEMP TABLE seed_models(brand text,model text,codes text[],names text[]) ON COMMIT DROP;
INSERT INTO seed_models VALUES
 ('Hyundai','Accent','{X3}','{ACCENT}'),
 ('Hyundai','Arya','{}','{ARYA}'),
 ('Hyundai','Atoz 1.0','{MX}','{ATOZ 1 0}'),
 ('Hyundai','Atoz 1.1','{MY}','{ATOZ 1 1}'),
 ('Hyundai','Atoz','{}','{ATOZ}'),
 ('Hyundai','Avega','{VD}','{AVEGA}'),
 ('Hyundai','Azera','{TG}','{AZERA}'),
 ('Hyundai','Centennial','{LZ}','{}'),
 ('Hyundai','Coupe','{AK}','{}'),
 ('Hyundai','Creta','{SU}','{CRETA}'),
 ('Hyundai','Elantra','{J1}','{ELANTRA}'),
 ('Hyundai','Genesis','{B1}','{}'),
 ('Hyundai','Genesis G80','{JI}','{}'),
 ('Hyundai','Genesis GV80','{JR}','{}'),
 ('Hyundai','Getz','{TB}','{GETZ}'),
 ('Hyundai','Grace','{AG}','{GRACE}'),
 ('Hyundai','Grand Avega','{RB}','{GRAND AVEGA,G AVEGA}'),
 ('Hyundai','Grand i10','{BA}','{GRAND I10,GRAND I 10,G I10}'),
 ('Hyundai','Grand i20','{IB}','{GRAND I20,I20 IB,I 20 IB}'),
 ('Hyundai','Grandeur XG','{XG}','{GRANDEUR}'),
 ('Hyundai','H-1','{TQ}','{H 1,H1}'),
 ('Hyundai','H100','{HA,HE}','{H100}'),
 ('Hyundai','HDMT','{MT}','{}'),
 ('Hyundai','i10','{PA}','{I10,I 10}'),
 ('Hyundai','i20','{PB}','{I20,I 20}'),
 ('Hyundai','Ioniq','{EV}','{IONIQ}'),
 ('Hyundai','Ioniq 5','{GI}','{IONIQ 5,IONIQ5}'),
 ('Hyundai','Ioniq 5 N','{9C}','{}'),
 ('Hyundai','Ioniq 6','{AL}','{}'),
 ('Hyundai','Kona','{OS}','{KONA GAS,KONA}'),
 ('Hyundai','Kona EV','{OS}','{KONA EV}'),
 ('Hyundai','Kona EV New','{5J}','{}'),
 ('Hyundai','Matrix','{FC}','{MATRIX}'),
 ('Hyundai','New Coupe','{GK}','{}'),
 ('Hyundai','New Elantra','{JD}','{NEW ELANTRA}'),
 ('Hyundai','New Tucson Ice','{GW}','{}'),
 ('Hyundai','New Tucson TL','{TL}','{NEW TUCSON TL,N TUCSON TL,TUCSON TL}'),
 ('Hyundai','Palisade','{LX}','{PALISADE,PALLISADE}'),
 ('Hyundai','Porter','{HR}','{}'),
 ('Hyundai','Santa Fe','{SM}','{SANTAFE SM,SANTA FE SM}'),
 ('Hyundai','Santa Fe CM','{CM}','{SANTAFE CM,SANTA FE CM}'),
 ('Hyundai','Santa Fe DM','{DM}','{SANTAFE DM,SANTA FE DM}'),
 ('Hyundai','Santa Fe TM','{TM}','{SANTAFE TM,SANTA FE TM}'),
 ('Hyundai','Santa Fe Hybrid','{4V}','{}'),
 ('Hyundai','Santa Fe Non Hybrid','{4U}','{}'),
 ('Hyundai','Sonata EF','{EF}','{}'),
 ('Hyundai','Sonata LF','{LF}','{}'),
 ('Hyundai','Sonata NF','{NF}','{SONATA NF}'),
 ('Hyundai','Sonata YF','{YF}','{SONATA YF}'),
 ('Hyundai','Sonata Old','{AB}','{}'),
 ('Hyundai','Stargazer','{I6}','{STARGAZER}'),
 ('Hyundai','Staria','{SZ}','{STARIA}'),
 ('Hyundai','Trajet','{FO}','{TRAJET}'),
 ('Hyundai','Tucson','{JM}','{TUCSON JM}'),
 ('Hyundai','Tucson Hybrid','{GW}','{}'),
 ('Hyundai','Tucson iX35','{LM}','{TUCSON LM}'),
 ('Hyundai','Veloster','{VS}','{}'),
 ('Hyundai','Verna','{LC}','{VERNA}'),
 ('Kia','All New Carens','{}','{ALL NEW CARENS,AN CARENS}'),
 ('Kia','All New Picanto','{}','{ALL NEW PICANTO,A N PICANTO}'),
 ('Kia','All New Rio','{}','{ALL NEW RIO}'),
 ('Kia','All New Sorento','{}','{ALL NEW SORENTO}'),
 ('Kia','All New Sportage','{}','{ALL NEW SPORTAGE}'),
 ('Kia','Big Up','{}','{BIG UP}'),
 ('Kia','Carens','{}','{CARENS}'),
 ('Kia','Carens II','{}','{CARENS II,CARENS 2,CARENS2}'),
 ('Kia','Carnival','{}','{CARNIVAL}'),
 ('Kia','Cerato','{}','{CERATO}'),
 ('Kia','Grand Carnival','{}','{GRAND CARNIVAL}'),
 ('Kia','Grand Sedona','{}','{GRAND SEDONA,G SEDONA}'),
 ('Kia','New Carens','{}','{NEW CARENS,N CARENS}'),
 ('Kia','New Cerato','{}','{NEW CERATO}'),
 ('Kia','New Optima','{}','{NEW OPTIMA}'),
 ('Kia','New Picanto','{}','{NEW PICANTO,N PICANTO}'),
 ('Kia','New Rio','{}','{NEW RIO,N RIO}'),
 ('Kia','New Sorento','{}','{NEW SORENTO,N SORENTO}'),
 ('Kia','New Sportage','{}','{NEW SPORTAGE,N SPORTAGE}'),
 ('Kia','Optima','{}','{OPTIMA}'),
 ('Kia','Picanto','{}','{PICANTO}'),
 ('Kia','Pregio','{}','{PREGIO}'),
 ('Kia','Pride','{}','{PRIDE}'),
 ('Kia','Rio','{}','{RIO}'),
 ('Kia','Seltos','{}','{SELTOS}'),
 ('Kia','Sonet','{}','{SONET}'),
 ('Kia','Sorento','{}','{SORENTO}'),
 ('Kia','Spectra','{}','{SPECTRA}'),
 ('Kia','Sportage','{}','{SPORTAGE 1}'),
 ('Kia','Sportage II','{}','{SPORTAGE II,SPORTAGE 2}'),
 ('Kia','Travello','{}','{TRAVELLO,TRAVELO}'),
 ('Kia','Visto','{}','{VISTO}'),
 ('Chevrolet','Aveo','{}','{AVEO}'),
 ('Chevrolet','Aveo Sonic','{}','{AVEO SONIC,SONIC}'),
 ('Chevrolet','Blazer','{}','{BLAZER}'),
 ('Chevrolet','Captiva','{}','{CAPTIVA}'),
 ('Chevrolet','Cruze','{}','{CRUZE}'),
 ('Chevrolet','Estate','{}','{ESTATE}'),
 ('Chevrolet','Kalos','{}','{KALOS}'),
 ('Chevrolet','Lova','{}','{LOVA}'),
 ('Chevrolet','New Aveo','{}','{NEW AVEO}'),
 ('Chevrolet','New Spark','{}','{NEW SPARK}'),
 ('Chevrolet','Optra','{}','{OPTRA}'),
 ('Chevrolet','Orlando','{}','{ORLANDO}'),
 ('Chevrolet','Spark 0.8','{}','{SPARK 0 8,SPARK 0 8L,SPARK 800,SPARK 800CC}'),
 ('Chevrolet','Spark 1.0','{}','{SPARK 1 0,SPARK 1 0L,SPARK 1000}'),
 ('Chevrolet','Spark 1.2','{}','{SPARK 1 2,SPARK 1 2L}'),
 ('Chevrolet','Spin','{}','{SPIN}'),
 ('Chevrolet','Tavera','{}','{TAVERA}'),
 ('Chevrolet','Trail Blazer','{}','{TRAIL BLAZER}'),
 ('Chevrolet','Trax','{}','{TRAX}'),
 ('Chevrolet','Zafira','{}','{ZAFIRA}');

WITH added AS (
  INSERT INTO djm.vehicle_brands(name) SELECT DISTINCT brand FROM seed_models s
  WHERE NOT EXISTS (SELECT 1 FROM djm.vehicle_brands b WHERE djm.vehicle_catalog_name_key(b.name)=djm.vehicle_catalog_name_key(s.brand)) RETURNING *)
INSERT INTO djm.audit_logs(action,entity_type,entity_id,after_data,metadata)
SELECT 'vehicle_brand_created','vehicle_brand',id,to_jsonb(added),'{"source":"price_list"}' FROM added;

WITH added AS (
  INSERT INTO djm.vehicle_models(brand_id,name) SELECT b.id,s.model FROM seed_models s
  JOIN djm.vehicle_brands b ON djm.vehicle_catalog_name_key(b.name)=djm.vehicle_catalog_name_key(s.brand)
  WHERE NOT EXISTS (SELECT 1 FROM djm.vehicle_models m WHERE m.brand_id=b.id AND djm.vehicle_catalog_name_key(m.name)=djm.vehicle_catalog_name_key(s.model)) RETURNING *)
INSERT INTO djm.audit_logs(action,entity_type,entity_id,after_data,metadata)
SELECT 'vehicle_model_created','vehicle_model',id,to_jsonb(added),'{"source":"price_list"}' FROM added;

-- Model lama yang hanya ditambah jenis transmisi (misalnya "Trajet MT") ikut dianggap model yang sama.
INSERT INTO djm.price_list_vehicle_aliases(source,alias,model_id)
SELECT DISTINCT x.source,x.alias,m.id FROM seed_models s
JOIN djm.vehicle_brands b ON djm.vehicle_catalog_name_key(b.name)=djm.vehicle_catalog_name_key(s.brand)
JOIN djm.vehicle_models m ON m.brand_id=b.id AND djm.vehicle_catalog_name_key(m.name) IN (djm.vehicle_catalog_name_key(s.model),
  djm.vehicle_catalog_name_key(s.model)||' mt',djm.vehicle_catalog_name_key(s.model)||' at')
CROSS JOIN LATERAL (SELECT 'code' AS source,unnest(s.codes) AS alias UNION ALL SELECT 'name',unnest(s.names)) x;

WITH added AS (
  INSERT INTO djm.suppliers(name) SELECT 'PT Cakra Indonesia Autopart'
  WHERE NOT EXISTS (SELECT 1 FROM djm.suppliers WHERE lower(btrim(name))='pt cakra indonesia autopart') RETURNING *)
INSERT INTO djm.audit_logs(action,entity_type,entity_id,after_data,metadata)
SELECT 'supplier_created','supplier',id,to_jsonb(added),'{"source":"price_list"}' FROM added;
UPDATE djm.price_list_profiles SET supplier_id=(SELECT id FROM djm.suppliers WHERE lower(btrim(name))='pt cakra indonesia autopart' ORDER BY created_at LIMIT 1)
WHERE sheet_key IN ('MANDO','HMI QP');

-- Daftar kode ("CM,DM") dibaca per kode. Daftar nama dibaca dari nama terpanjang supaya "GRAND AVEGA" tidak ikut menjadi "AVEGA".
-- shortcut: kode atau nama mobil baru di Excel berikutnya tidak terpasang otomatis, tambah layar kamus bila mulai sering muncul.
CREATE FUNCTION djm.price_list_vehicle_models(p_brand text,p_fitment text) RETURNS uuid[]
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE v_text text; v_alias text; v_found text[]:='{}'; v_source text:=CASE WHEN p_brand='HMID' THEN 'code' ELSE 'name' END;
BEGIN
  IF v_source='code' THEN
    v_found:=regexp_split_to_array(upper(coalesce(p_fitment,'')),'[^A-Z0-9]+');
  ELSE
    v_text:=' '||regexp_replace(replace(upper(coalesce(p_fitment,'')),'™','TM'),'[^A-Z0-9]+',' ','g')||' ';
    FOR v_alias IN SELECT DISTINCT alias,length(alias) FROM djm.price_list_vehicle_aliases
      WHERE source='name' AND strpos(v_text,' '||alias||' ')>0 ORDER BY length(alias) DESC,alias
    LOOP
      IF strpos(v_text,' '||v_alias||' ')>0 THEN
        v_found:=v_found||v_alias;
        v_text:=replace(v_text,' '||v_alias||' ',' | ');
      END IF;
    END LOOP;
  END IF;
  RETURN ARRAY(SELECT DISTINCT m.id FROM djm.price_list_vehicle_aliases a JOIN djm.vehicle_models m ON m.id=a.model_id AND m.is_active
    JOIN djm.vehicle_brands b ON b.id=m.brand_id AND b.is_active WHERE a.source=v_source AND a.alias=ANY(v_found) ORDER BY m.id);
END;
$$;
REVOKE ALL ON FUNCTION djm.price_list_vehicle_models(text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.djm_search_price_list(p_query text DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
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
        'price',p.price,'price_date',p.price_date,'replaced',p.replaced,'master',m.item,
        'models',(SELECT coalesce(jsonb_agg(b.name||' '||v.name ORDER BY b.name,v.name),'[]'::jsonb) FROM unnest(djm.price_list_vehicle_models(p.brand,p.fitment)) x(id)
          JOIN djm.vehicle_models v ON v.id=x.id JOIN djm.vehicle_brands b ON b.id=v.brand_id),
        'supplier',(SELECT s.name FROM djm.price_list_profiles f JOIN djm.suppliers s ON s.id=f.supplier_id AND s.is_active
          WHERE f.brand=p.brand ORDER BY f.sheet_key LIMIT 1)) ORDER BY p.part_number,p.brand),'[]'::jsonb)
      FROM page p LEFT JOIN LATERAL (SELECT jsonb_build_object('id',s.id,'sku',s.sku,'unit',s.unit,'stock',coalesce(b.on_hand,0)) AS item
        FROM djm.spareparts s LEFT JOIN djm.stock_balances b ON b.sparepart_id=s.id
        WHERE upper(btrim(s.part_number))=p.part_number ORDER BY s.active DESC,s.sku LIMIT 1) m ON true)));
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_add_price_list_item_to_master(p_key uuid,p_item_id uuid,p_unit text,
  p_unit_cost numeric DEFAULT NULL,p_selling_price numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid := auth.uid(); v_command constant text := 'add_price_list_item_to_master';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_item_id,p_unit,trim_scale(p_unit_cost),trim_scale(p_selling_price))::text,'UTF8')),'hex');
  v_result jsonb; v_item djm.price_list_items; v_brand uuid; v_models uuid[]; v_supplier uuid;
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
  -- 069: model mobil dan pemasok ikut terisi. Kecocokan dari pemasok belum terverifikasi, jadi tidak menutup mobil lain di PKB.
  v_models := djm.price_list_vehicle_models(v_item.brand,v_item.fitment);
  SELECT s.id INTO v_supplier FROM djm.price_list_profiles p JOIN djm.suppliers s ON s.id=p.supplier_id AND s.is_active
  WHERE p.brand=v_item.brand ORDER BY p.sheet_key LIMIT 1;
  v_result := public.djm_register_sparepart_variants(gen_random_uuid(),v_item.name,left(v_item.category,80),jsonb_build_array(jsonb_build_object(
    'brand_id',v_brand,'part_number',v_item.part_number,'unit',p_unit,'procurement_method','stock','supplier_ids',CASE WHEN v_supplier IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_supplier) END,
    'model_ids',to_jsonb(v_models),'fitments',(SELECT coalesce(jsonb_agg(jsonb_build_object('model_id',m,'verified',false)),'[]'::jsonb) FROM unnest(v_models) m),
    'unit_cost',p_unit_cost,'selling_price',p_selling_price)))->'items'->0;
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_key;
  RETURN v_result;
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
