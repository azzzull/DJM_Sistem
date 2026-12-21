-- Uji lokal kandidat 055 (Master Sparepart Barang → Varian, nama lengkap di dokumen).
-- Urutan: migration 001–054, 80_sparepart_products_seed_local.sql, migration 055, lalu file ini. Bukan untuk produksi.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '55000000-0000-4000-8000-0000000000a1'
\set admin '55000000-0000-4000-8000-0000000000a2'
\set shell '55000000-0000-4000-8000-0000000000b1'
\set motul '55000000-0000-4000-8000-0000000000b2'

select case when count(*)=2 and bool_and(unit=case when name='Oli Mesin 1L' then 'botol' else 'pcs' end)
  and count(*) filter (where name='Oli Mesin 1L' and category='Mesin')=1
  then 'OK 1 data lama menjadi 2 Barang (nama sama digabung, satuan dari SKU terawal)' else 'GAGAL 1' end from djm.sparepart_products;
select case when count(*)=3 and bool_and(product_id is not null)
  and max(display_name) filter (where sku='SP-T2')='Oli Mesin 1L - Shell - 5W - 30'
  and max(unit) filter (where sku='SP-T2')='botol' and max(name) filter (where sku='SP-T2')='Oli Mesin 1L'
  and max(display_name) filter (where sku='SP-T3')='Fanbelt'
  then 'OK 2 SKU lama tertaut ke Barang, nama/satuan diseragamkan, nama lengkap terisi' else 'GAGAL 2' end from djm.spareparts;
select id as oil from djm.sparepart_products where name='Oli Mesin 1L' \gset

set role authenticated;
\echo --- 3 tabel Barang tidak dapat dibaca langsung (harus 42501)
select * from djm.sparepart_products;
select set_config('request.jwt.claim.sub',:'admin',false);
select r->>'id' as brake from public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000101',null,null,
  '  Kampas   Rem Depan ','set','Rem') r \gset
select case when r->>'name'='Kampas Rem Depan' and r->>'unit'='set' and (r->>'variant_count')::int=0
  then 'OK 4 Admin menambah Barang (spasi dirapikan)' else 'GAGAL 4' end
from public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000101',null,null,'  Kampas   Rem Depan ','set','Rem') r;
\echo --- 5 nama Barang ganda (harus 23505)
select public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000102',null,null,'kampas rem depan','pcs',null);
\echo --- 6 Admin mengubah Barang (harus 42501)
select public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000103',:'brake',1,'Kampas Rem Depan Baru','set','Rem');

select set_config('request.jwt.claim.sub',:'owner',false);
-- 7. Owner menambah dua varian dengan seri. Satuan selalu dari Barang.
select r as reg from public.djm_register_product_variants('55000000-0000-4000-8000-000000000107',:'oil',jsonb_build_array(
  jsonb_build_object('brand_id',:'shell','series','Helix  HX7','part_number','550046','specification','10W-40','unit','liter',
    'procurement_method','stock','rack_id',null,'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb,
    'unit_cost','80000','selling_price','115000','opening_stock','4','opening_verified',true),
  jsonb_build_object('brand_id',:'motul','series','8100 X-clean','part_number','M8100','specification','5W-40',
    'procurement_method','stock','rack_id',null,'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb,
    'unit_cost','100000','selling_price','140000'))) r \gset
select (:'reg'::jsonb->'items'->0->>'id') as v1, (:'reg'::jsonb->'items'->1->>'id') as v2 \gset
reset role;
select case when s.unit='botol' and s.series='Helix HX7' and s.display_name='Oli Mesin 1L - Shell Helix HX7 - 10W-40'
  and s.master_status='active' and s.product_id=:'oil'
  and (select display_name from djm.spareparts where id=:'v2')='Oli Mesin 1L - Motul 8100 X-clean - 5W-40'
  and (:'reg'::jsonb->'items'->0->>'display_name')=s.display_name
  then 'OK 7 varian baru: seri tersimpan, satuan ikut Barang, nama lengkap benar' else 'GAGAL 7' end
from djm.spareparts s where s.id=:'v1';
set role authenticated;
select case when (r->'items'->0->>'id')=:'v1' then 'OK 8 kirim ulang kunci yang sama tidak membuat SKU baru' else 'GAGAL 8' end
from public.djm_register_product_variants('55000000-0000-4000-8000-000000000107',:'oil',jsonb_build_array(
  jsonb_build_object('brand_id',:'shell','series','Helix  HX7','part_number','550046','specification','10W-40','unit','liter',
    'procurement_method','stock','rack_id',null,'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb,
    'unit_cost','80000','selling_price','115000','opening_stock','4','opening_verified',true),
  jsonb_build_object('brand_id',:'motul','series','8100 X-clean','part_number','M8100','specification','5W-40',
    'procurement_method','stock','rack_id',null,'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb,
    'unit_cost','100000','selling_price','140000'))) r;
select case when (select count(*) from jsonb_array_elements(public.djm_list_sparepart_products()) p
  where p->>'name'='Oli Mesin 1L' and (p->>'variant_count')::int=4 and (p->>'unit_locked')::boolean)=1
  then 'OK 9 daftar Barang: 4 varian, satuan terkunci karena ada stok' else 'GAGAL 9' end;
\echo --- 10 ubah satuan Barang yang sudah ada stok (harus DJ090)
select public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000110',:'oil',1,'Oli Mesin 1L','liter','Mesin');

-- 11. Owner mengganti nama dan kategori Barang: semua varian ikut.
select public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000111',:'oil',1,'Oli Mesin 1 Liter','Botol','Oli');
reset role;
select case when count(*)=4 and bool_and(name='Oli Mesin 1 Liter' and category='Oli' and unit='Botol')
  and max(display_name) filter (where id=:'v1')='Oli Mesin 1 Liter - Shell Helix HX7 - 10W-40'
  then 'OK 11 ganti nama/kategori Barang (dan huruf satuan) berlaku ke semua varian' else 'GAGAL 11' end
from djm.spareparts where product_id=:'oil';
set role authenticated;
\echo --- 12 versi lama (harus 40001)
select public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000112',:'oil',1,'Oli Mesin X','Botol','Oli');

-- 13. Owner mengubah seri varian lewat edit varian.
select e->>'edit_token' as tok from public.djm_get_sparepart_edit(:'v2') e \gset
select r->>'display_name' as d13 from public.djm_save_product_variant('55000000-0000-4000-8000-000000000113',:'v2',:'tok',
  jsonb_build_object('p_name','nama diabaikan','p_unit','pcs','p_procurement_method','stock','p_part_number','M8100','p_category','Lain',
    'p_brand_id',:'motul','p_rack_id',null,'p_minimum_stock',1,'p_supplier_ids','{}','p_unit_cost',100000,'p_selling_price',140000,
    'p_confirm_free',false,'p_opening_verified',false,'p_reactivate_rejected',false,'p_specification','5W-40'),'[]'::jsonb,' 8100 X-cess ') r \gset
reset role;
select case when :'d13'='Oli Mesin 1 Liter - Motul 8100 X-cess - 5W-40' and s.minimum_stock=1 and s.unit='Botol' and s.category='Oli'
  and s.name='Oli Mesin 1 Liter' then 'OK 13 edit varian menyimpan seri; nama/satuan/kategori tetap ikut Barang' else 'GAGAL 13 '||:'d13' end
from djm.spareparts s where s.id=:'v2';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 14 Admin memakai edit varian (harus 42501)
select public.djm_save_product_variant('55000000-0000-4000-8000-000000000114',:'v2','x','{}','[]',null);

-- 15. Admin menambah varian: menunggu ACC Owner, seri tetap tersimpan.
select r->'items'->0->>'id' as v3 from public.djm_register_product_variants('55000000-0000-4000-8000-000000000115',:'brake',jsonb_build_array(
  jsonb_build_object('brand_id',:'shell','series',null,'part_number','KR-1','specification','Keramik','procurement_method','stock',
    'rack_id',null,'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb))) r \gset
reset role;
select case when master_status='pending' and unit='set' and category='Rem' and display_name='Kampas Rem Depan - Shell - Keramik'
  then 'OK 15 varian dari Admin menunggu ACC, seri kosong dilewati di nama lengkap' else 'GAGAL 15' end from djm.spareparts where id=:'v3';
set role authenticated;
\echo --- 16 seri terlalu panjang (harus 22023)
select public.djm_register_product_variants('55000000-0000-4000-8000-000000000116',:'brake',jsonb_build_array(
  jsonb_build_object('series',repeat('x',81),'configuration_fitments','[]'::jsonb)));

-- 17. Jalur lama (registrasi tanpa Barang) tetap jalan dan membuat Barang otomatis.
select public.djm_register_sparepart_configurations('55000000-0000-4000-8000-000000000117','Busi Iridium','Pengapian',jsonb_build_array(
  jsonb_build_object('brand_id',:'motul','part_number','B-1','specification',null,'unit','pcs','procurement_method','stock',
    'rack_id',null,'supplier_ids','[]'::jsonb,'configuration_fitments','[]'::jsonb)));
reset role;
select case when p.unit='pcs' and p.category='Pengapian' and s.display_name='Busi Iridium - Motul'
  then 'OK 17 registrasi lama membuat Barang otomatis' else 'GAGAL 17' end
from djm.spareparts s join djm.sparepart_products p on p.id=s.product_id where s.part_number='B-1';

-- 18. Baris penawaran sparepart memakai nama lengkap; baris jasa tidak diubah.
set session_replication_role = replica;
insert into djm.customers(id,name) values ('55000000-0000-4000-8000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('55000000-0000-4000-8000-0000000000e1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 ('55000000-0000-4000-8000-0000000000d1','PKB-T55','55000000-0000-4000-8000-0000000000c1','55000000-0000-4000-8000-0000000000e1','diagnosing');
insert into djm.service_jobs(id,service_order_id,description,created_at) values ('55000000-0000-4000-8000-0000000000d2','55000000-0000-4000-8000-0000000000d1','Ganti oli',now());
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,created_by) values
 ('55000000-0000-4000-8000-0000000000e9','55000000-0000-4000-8000-0000000000d1',1,'55000000-0000-4000-8000-0000000000d2','draft',:'owner');
set session_replication_role = origin;
insert into djm.estimate_lines(id,estimate_id,item_type,description,sparepart_id,qty,unit_price) values
 ('55000000-0000-4000-8000-000000000201','55000000-0000-4000-8000-0000000000e9','part','Oli Mesin 1 Liter',:'v1',4,115000),
 ('55000000-0000-4000-8000-000000000202','55000000-0000-4000-8000-0000000000e9','labor','Jasa ganti oli',null,1,50000);
select case when string_agg(description,'|' order by id)='Oli Mesin 1 Liter - Shell Helix HX7 - 10W-40|Jasa ganti oli'
  then 'OK 18 baris penawaran sparepart memakai nama lengkap' else 'GAGAL 18' end
from djm.estimate_lines where estimate_id='55000000-0000-4000-8000-0000000000e9';

-- 19. Nota penjualan langsung dan pencarian kasir memakai nama lengkap.
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when (r->'items'->0->>'display_name')='Oli Mesin 1 Liter - Shell Helix HX7 - 10W-40'
  then 'OK 19 pencarian kasir menemukan nama lengkap (seri)' else 'GAGAL 19 '||r::text end
from public.djm_search_sale_spareparts('helix',5) r;
select r->>'id' as sale from public.djm_create_counter_sale('55000000-0000-4000-8000-000000000120','Andi',null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'v1','qty','1'))) r \gset
reset role;
select case when description='Oli Mesin 1 Liter - Shell Helix HX7 - 10W-40' and sku is not null
  then 'OK 20 baris nota penjualan memakai nama lengkap' else 'GAGAL 20' end from djm.counter_sale_lines where sale_id=:'sale';

-- 21. Dokumen yang sudah terbit tidak berubah saat Barang diganti nama.
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_save_sparepart_product('55000000-0000-4000-8000-000000000121',:'oil',2,'Oli Mesin 1L','Botol','Oli');
reset role;
select case when (select description from djm.estimate_lines where id='55000000-0000-4000-8000-000000000201')
  ='Oli Mesin 1 Liter - Shell Helix HX7 - 10W-40'
  and (select display_name from djm.spareparts where id=:'v1')='Oli Mesin 1L - Shell Helix HX7 - 10W-40'
  then 'OK 21 penawaran lama tetap; nama SKU baru mengikuti Barang' else 'GAGAL 21' end;

-- 22. Hak akses.
select case when not has_function_privilege('anon','public.djm_list_sparepart_products()','execute')
  and has_function_privilege('authenticated','public.djm_register_product_variants(uuid,uuid,jsonb)','execute')
  and not has_function_privilege('authenticated','djm.resolve_sparepart_product()','execute')
  and not has_table_privilege('authenticated','djm.sparepart_products','select')
  then 'OK 22 hak akses RPC dan tabel benar' else 'GAGAL 22' end;
