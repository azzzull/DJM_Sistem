-- Uji lokal kandidat 058 (Belanja Material, harga modal rata-rata tertimbang, notifikasi stok menipis).
-- Urutan: migration 001–058 pada database lokal sekali pakai, lalu file ini. Bukan untuk produksi.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '58000000-0000-4000-8000-0000000000a1'
\set admin '58000000-0000-4000-8000-0000000000a2'
\set oil '58000000-0000-4000-8000-0000000000f1'
\set filter '58000000-0000-4000-8000-0000000000f2'
\set brand '58000000-0000-4000-8000-0000000000b1'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 (:'owner','Owner Uji','owner',true),(:'admin','Admin Satu','admin',true);
insert into djm.part_brands(id,name) values (:'brand','Shell');
set session_replication_role = origin;
-- Oli lama: stok 4 @ modal 50.000, minimum 3. Filter lama: stok 10, modal kosong, minimum 2.
insert into djm.spareparts(id,sku,name,unit,category,brand_id,specification,active,master_status,unit_cost,selling_price,price_set_by,
  price_set_at,procurement_method,minimum_stock)
values (:'oil','SP-T58001','Oli Mesin 1L','botol','Oli kemasan',:'brand','HX7 10W-30 1 L',true,'active',50000,75000,:'owner',now(),'stock',3),
       (:'filter','SP-T58002','Filter Oli','pcs',null,null,null,true,'active',null,40000,:'owner',now(),'stock',2);
select djm.apply_stock_delta(:'oil',4,'opening_stock','spareparts',:'oil','t58-open-oil',:'owner','awal');
select djm.apply_stock_delta(:'filter',10,'opening_stock','spareparts',:'filter','t58-open-filter',:'owner','awal');

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
-- 1. Admin mencatat belanja langsung diterima: oli 6 @ 60.000 → stok 10, modal (4×50.000+6×60.000)/10 = 56.000.
select r->>'id' as b1, r->>'number' as n1 from public.djm_save_material_purchase('58000000-0000-4000-8000-000000000101',null,null,'received',
  current_date,null,'Toko Maju',null,jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','6','unit_cost','60000'))) r \gset
reset role;
select case when p.status='received' and p.total=360000 and p.purchase_number ~ '^BLJ-[0-9]{6}-001$'
  and b.on_hand=10 and s.unit_cost=56000 and l.cost_before=50000 and l.cost_after=56000
  then 'OK 1 belanja diterima: stok masuk dan modal rata-rata tertimbang' else 'GAGAL 1' end
from djm.material_purchases p join djm.material_purchase_lines l on l.purchase_id=p.id
join djm.spareparts s on s.id=l.sparepart_id join djm.stock_balances b on b.sparepart_id=s.id where p.id=:'b1';
select case when count(*)=1 and min(movement_type)='purchase_in' and min(note)='Belanja '||:'n1'
  then 'OK 2 mutasi stok purchase_in bercatatan nomor belanja' else 'GAGAL 2' end
from djm.stock_movements where source_table='material_purchase_lines';
select case when count(*)=1 and min(title)='Belanja diterima' then 'OK 3 Owner menerima notifikasi belanja dari Admin' else 'GAGAL 3' end
from djm.notifications where kind='material_purchase' and recipient_role='owner';

-- 4. Ulang dengan kunci sama: hasil sama, stok tidak bertambah lagi.
set role authenticated;
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000101',null,null,'received',
  current_date,null,'Toko Maju',null,jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','6','unit_cost','60000')))->>'id'=:'b1' as replay_same \gset
reset role;
select case when :'replay_same' and (select on_hand from djm.stock_balances where sparepart_id=:'oil')=10
  then 'OK 4 kunci simpan idempoten' else 'GAGAL 4' end;

set role authenticated;
\echo --- 5 Admin mengisi harga jual barang baru (harus 42501)
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000105',null,null,'ordered',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('new',jsonb_build_object('product_name','Kampas Rem','unit','set','selling_price','90000'),
    'qty','1','unit_cost','60000')));
\echo --- 6 baris ganda barang sama (harus material_duplicate_line)
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000106',null,null,'ordered',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'filter','qty','1','unit_cost','1'),
    jsonb_build_object('sparepart_id',:'filter','qty','2','unit_cost','1')));
\echo --- 7 oli kemasan baru tanpa ukuran (harus DJ081)
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000107',null,null,'ordered',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('new',jsonb_build_object('product_name','Oli Gardan','unit','botol','category','Oli kemasan',
    'brand_id',:'brand','specification','80W-90'),'qty','1','unit_cost','1')));
reset role;
select product_id as oilproduct from djm.spareparts where id=:'oil' \gset
set role authenticated;
\echo --- 8 varian sudah ada (harus material_variant_exists)
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000108',null,null,'ordered',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('new',jsonb_build_object('product_id',:'oilproduct',
    'brand_id',:'brand','specification','HX7 10W-30 1 L'),'qty','1','unit_cost','1')));
\echo --- 9 tanggal masa depan (harus material_input_invalid)
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000109',null,null,'ordered',current_date+2,null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'filter','qty','1','unit_cost','1')));

-- 10. Admin memesan barang baru (tanpa harga jual) + filter lama, status Dipesan: stok belum masuk.
select r->>'id' as b2, (r->'lines'->0->>'sparepart_id') as newpart from public.djm_save_material_purchase('58000000-0000-4000-8000-000000000110',
  null,null,'ordered',current_date,null,'Bengkel Parts',null,jsonb_build_array(
    jsonb_build_object('new',jsonb_build_object('product_name','Kampas Rem Depan','unit','set','brand_id',:'brand','part_number','KR-01',
      'minimum_stock','2'),'qty','4','unit_cost','70000'),
    jsonb_build_object('sparepart_id',:'filter','qty','5','unit_cost','30000'))) r \gset
reset role;
select case when p.status='ordered' and p.total=430000 and s.master_status='pending' and not s.active and s.unit_cost is null
  and s.display_name='Kampas Rem Depan - Shell' and l.new_item and not exists (select 1 from djm.stock_balances where sparepart_id=s.id)
  and (select on_hand from djm.stock_balances where sparepart_id=:'filter')=10
  then 'OK 10 belanja Dipesan: SKU baru menunggu harga Owner, stok belum masuk' else 'GAGAL 10' end
from djm.material_purchases p join djm.material_purchase_lines l on l.purchase_id=p.id join djm.spareparts s on s.id=l.sparepart_id
where p.id=:'b2' and l.position=1;

-- 11. Ubah belanja Dipesan (versi 1): qty filter jadi 6, barang baru tetap bertanda baru.
set role authenticated;
select (public.djm_save_material_purchase('58000000-0000-4000-8000-000000000111',:'b2',1,'ordered',current_date,null,'Bengkel Parts','revisi',
  jsonb_build_array(jsonb_build_object('sparepart_id',:'newpart','qty','4','unit_cost','70000'),
    jsonb_build_object('sparepart_id',:'filter','qty','6','unit_cost','30000'))))->>'version' as v2 \gset
\echo --- 12 versi kedaluwarsa (harus material_version_stale)
select public.djm_set_material_purchase_status('58000000-0000-4000-8000-000000000112',:'b2',1,'received',null);
-- 13. Terima barang.
select public.djm_set_material_purchase_status('58000000-0000-4000-8000-000000000113',:'b2',:'v2'::integer,'received',null) is not null as r13 \gset
reset role;
select case when p.status='received' and p.total=460000 and p.version=3 and l1.new_item
  and (select on_hand from djm.stock_balances where sparepart_id=:'newpart')=4
  and (select on_hand from djm.stock_balances where sparepart_id=:'filter')=16
  and (select unit_cost from djm.spareparts where id=:'filter')=30000
  and (select unit_cost from djm.spareparts where id=:'newpart') is null
  then 'OK 13 ubah lalu terima: stok masuk, modal kosong langsung = harga beli, SKU pending tetap tanpa modal' else 'GAGAL 13' end
from djm.material_purchases p join djm.material_purchase_lines l1 on l1.purchase_id=p.id and l1.position=1 where p.id=:'b2';
set role authenticated;
\echo --- 14 terima ulang (harus material_state_invalid)
select public.djm_set_material_purchase_status('58000000-0000-4000-8000-000000000114',:'b2',3,'received',null);
\echo --- 15 ubah belanja yang sudah diterima (harus material_state_invalid)
select public.djm_save_material_purchase('58000000-0000-4000-8000-000000000115',:'b2',3,'ordered',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'filter','qty','1','unit_cost','1')));

-- 16. Owner menyetujui SKU baru tanpa mengisi modal: modal diambil dari belanja (70.000).
select set_config('request.jwt.claim.sub',:'owner',false);
reset role;
select encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') as tok from djm.spareparts s where id=:'newpart' \gset
set role authenticated;
select public.djm_approve_inventory_sparepart('58000000-0000-4000-8000-000000000116',:'newpart',:'tok',95000,null,false) is not null as r16 \gset
reset role;
select case when master_status='active' and active and selling_price=95000 and unit_cost=70000
  then 'OK 16 persetujuan Owner mengisi modal dari belanja' else 'GAGAL 16' end from djm.spareparts where id=:'newpart';

-- 17. Owner mencatat barang baru dengan harga jual: SKU langsung Aktif dengan modal = harga beli.
set role authenticated;
select r->'lines'->0->>'sparepart_id' as ownerpart from public.djm_save_material_purchase('58000000-0000-4000-8000-000000000117',null,null,'received',
  current_date,null,null,null,jsonb_build_array(jsonb_build_object('new',jsonb_build_object('product_name','Busi','unit','pcs',
    'brand_id',:'brand','part_number','BP-7','selling_price','35000'),'qty','10','unit_cost','20000'))) r \gset
reset role;
select case when s.master_status='active' and s.active and s.selling_price=35000 and s.unit_cost=20000 and b.on_hand=10
  and s.price_set_by=:'owner' then 'OK 17 barang baru Owner langsung Aktif' else 'GAGAL 17' end
from djm.spareparts s join djm.stock_balances b on b.sparepart_id=s.id where s.id=:'ownerpart';
select case when count(*)=3 then 'OK 18 notifikasi Owner hanya saat Admin membuat/menerima belanja' else 'GAGAL 18 '||count(*) end
from djm.notifications where kind='material_purchase';

-- 19. Batalkan belanja Dipesan.
set role authenticated;
select r->>'id' as b3 from public.djm_save_material_purchase('58000000-0000-4000-8000-000000000119',null,null,'ordered',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','2','unit_cost','55000'))) r \gset
\echo --- 20 batal tanpa alasan (harus material_input_invalid)
select public.djm_set_material_purchase_status('58000000-0000-4000-8000-000000000120',:'b3',1,'cancelled',' ');
select public.djm_set_material_purchase_status('58000000-0000-4000-8000-000000000121',:'b3',1,'cancelled','Toko tutup') is not null as r21 \gset
reset role;
select case when status='cancelled' and cancel_note='Toko tutup' and (select on_hand from djm.stock_balances where sparepart_id=:'oil')=10
  then 'OK 21 belanja dibatalkan tanpa mutasi stok' else 'GAGAL 21' end from djm.material_purchases where id=:'b3';

-- 22. Laporan: total diterima 360.000+460.000+200.000, dipesan 0 (yang dibatalkan tidak dihitung).
set role authenticated;
select public.djm_list_material_purchases(current_date-30,current_date) as rep \gset
reset role;
select case when (:'rep'::jsonb)->>'received_total'='1020000.00' and (:'rep'::jsonb)->>'ordered_total'='0'
  and jsonb_array_length((:'rep'::jsonb)->'items')=4 and (:'rep'::jsonb)->'days'->0->>'total'='1020000.00'
  and ((:'rep'::jsonb)->'days'->0->>'count')::int=3
  then 'OK 22 laporan pembelian dan total harian' else 'GAGAL 22 '||(:'rep'::jsonb)::text end;

-- 23. Stok menipis: oli 10 → 3 (= minimum) memicu satu notifikasi Owner + Admin, turun lagi tidak mengulang.
select djm.apply_stock_delta(:'oil',-7,'opname_adjustment','spareparts',:'oil','t58-low-1',:'owner','uji');
select djm.apply_stock_delta(:'oil',-1,'opname_adjustment','spareparts',:'oil','t58-low-2',:'owner','uji');
select case when count(*)=2 and count(*) filter (where recipient_role='owner')=1 and count(*) filter (where recipient_role='admin')=1
  and bool_and(actor_user_id is null) and min(link)='/belanja/baru?sku='||:'oil' and min(title)='Stok menipis'
  then 'OK 23 notifikasi stok menipis sekali untuk Owner dan Admin' else 'GAGAL 23 '||count(*) end
from djm.notifications where kind='low_stock';
-- 24. Naik di atas minimum lalu habis: notifikasi "Stok habis" baru.
select djm.apply_stock_delta(:'oil',5,'opname_adjustment','spareparts',:'oil','t58-low-3',:'owner','uji');
select djm.apply_stock_delta(:'oil',-7,'opname_adjustment','spareparts',:'oil','t58-low-4',:'owner','uji');
select case when count(*)=4 and count(*) filter (where title='Stok habis')=2 then 'OK 24 notifikasi berulang setelah stok pulih' else 'GAGAL 24 '||count(*) end
from djm.notifications where kind='low_stock';
-- 25. Admin melihat notifikasi sistem walau Admin yang memicu (actor kosong) dan daftar stok menipis.
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when jsonb_array_length(l)=1 and l->0->>'id'=:'oil' and l->0->>'last_cost'='60000.00'
  then 'OK 25 daftar stok menipis dengan harga beli terakhir' else 'GAGAL 25 '||l::text end from public.djm_list_low_stock() l;
select case when (select count(*) from jsonb_array_elements(public.djm_list_material_parts()))=4
  and (select e->>'last_cost' from jsonb_array_elements(public.djm_list_material_parts()) e where e->>'id'=:'oil')='60000.00'
  then 'OK 26a pilihan barang belanja dengan harga beli terakhir' else 'GAGAL 26a' end;
\echo --- 26 anon tidak dapat memanggil (harus permission denied)
reset role;
set role anon;
select public.djm_list_low_stock();
reset role;
select case when not has_table_privilege('authenticated','djm.material_purchases','select')
  and not has_function_privilege('authenticated','djm.material_receive(uuid,uuid)','execute')
  then 'OK 27 tabel dan helper tidak terbuka' else 'GAGAL 27' end;
