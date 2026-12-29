-- Uji lokal kandidat 066 (barang daftar harga masuk master). Urutan: 001–066, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '66000000-0000-4000-8000-0000000000a1'
\set admin '66000000-0000-4000-8000-0000000000a2'
\set imp '66000000-0000-4000-8000-000000000101'
\set k1 '66000000-0000-4000-8000-000000000201'
\set k2 '66000000-0000-4000-8000-000000000202'
\set k3 '66000000-0000-4000-8000-000000000203'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
set session_replication_role = origin;
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_start_price_list_import(:'imp','harga.xlsx','2026-03-04',2);
select public.djm_upload_price_list_rows(:'imp','MANDO','MANDO',
 '[{"row":4,"part":"MPH26","name":"PAD KIT","price":"300000","category":"BRAKE"},{"row":5,"part":"MPH27","name":"PAD KIT","price":"310000","category":"BRAKE"}]');
select public.djm_apply_price_list_import(:'imp',true)->>'remaining' as sisa;
reset role;
select id as i1 from djm.price_list_items where part_number='MPH26' \gset
select id as i2 from djm.price_list_items where part_number='MPH27' \gset
set role authenticated;
\echo --- 1 Owner tanpa harga jual (harus 22023)
select public.djm_add_price_list_item_to_master(:'k1',:'i1','pcs');
select public.djm_add_price_list_item_to_master(:'k1',:'i1','pcs',null,350000)->>'id' as p1 \gset
select case when public.djm_add_price_list_item_to_master(:'k1',:'i1','pcs',null,350000)->>'id'=:'p1' then 'OK 2 permintaan ulang tidak menggandakan barang' else 'GAGAL 2' end;
\echo --- 3 part number sudah ada (harus DJ095)
select public.djm_add_price_list_item_to_master(:'k3',:'i1','pcs',null,350000);
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 4 Admin mengisi harga (harus 42501)
select public.djm_add_price_list_item_to_master(:'k2',:'i2','pcs',null,350000);
select public.djm_add_price_list_item_to_master(:'k2',:'i2','pcs')->>'id' as p2 \gset
select case when m->>'id'=:'p2' and (m->>'stock')::numeric=0 then 'OK 5 daftar harga menunjuk barang master dengan stok 0' else 'GAGAL 5' end
from (select public.djm_search_price_list('mph27')->'items'->0->'master' m) x;
set role anon;
\echo --- 6 tanpa login (harus ditolak)
select public.djm_add_price_list_item_to_master(:'k3',:'i2','pcs');
reset role;
select case when s.master_status='active' and s.active and s.selling_price=350000 and s.unit_cost is null and b.name='MANDO' and s.category='BRAKE'
  then 'OK 7 Owner: aktif, harga jual dari Owner, modal tidak diisi harga acuan' else 'GAGAL 7' end
from djm.spareparts s join djm.part_brands b on b.id=s.brand_id where s.id=:'p1';
select case when s.master_status='pending' and not s.active and s.selling_price is null and s.unit_cost is null then 'OK 8 Admin: menunggu Owner tanpa harga' else 'GAGAL 8' end
from djm.spareparts s where s.id=:'p2';
select case when (select count(*) from djm.stock_movements)=0 and (select coalesce(sum(on_hand),0) from djm.stock_balances)=0
  and (select count(*) from djm.part_brands where name='MANDO')=1 then 'OK 9 tidak ada mutasi stok dan merek tidak dobel' else 'GAGAL 9' end;
