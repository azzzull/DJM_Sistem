-- Uji lokal kandidat 065 (katalog harga acuan dan import). Urutan: 001–065, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '65000000-0000-4000-8000-0000000000a1'
\set admin '65000000-0000-4000-8000-0000000000a2'
\set part '65000000-0000-4000-8000-0000000000f1'
\set imp1 '65000000-0000-4000-8000-000000000101'
\set imp2 '65000000-0000-4000-8000-000000000102'
\set imp3 '65000000-0000-4000-8000-000000000103'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
set session_replication_role = origin;
insert into djm.spareparts(id,sku,name,unit,part_number,active,master_status,unit_cost,selling_price,price_set_by,price_set_at,procurement_method)
values (:'part','SP-T65001','Busi','pcs','18855-10060',true,'active',30000,45000,:'owner',now(),'stock');
select djm.apply_stock_delta(:'part',7,'opening_stock','spareparts',:'part','t65-open',:'owner','awal');
create temp table awal as select (select md5(string_agg(s::text,'|' order by id)) from djm.spareparts s) s,
  (select md5(string_agg(b::text,'|')) from djm.stock_balances b) b, (select count(*) from djm.stock_movements) m,
  (select count(*) from djm.sparepart_price_history) h;

set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_start_price_list_import(:'imp1','harga.xlsx','2026-03-04',10);
select public.djm_upload_price_list_rows(:'imp1','R Price','HMID',
 '[{"row":5,"part":" 18855-10060 ","name":"PLUG  ASSY-SPARK ","price":"50000"},{"row":6,"part":"a-100","name":"BOLT","price":"1000.5"},
   {"row":7,"part":"00123","name":"NUT","price":"2000"},{"row":8,"part":"X=1","name":"BAD","price":"1"},{"row":9,"part":"12345","part_is_number":true,"name":"ANGKA","price":"1"},
   {"row":10,"part":"D-1","name":"DOBEL","price":"10"},{"row":11,"part":"E-1","name":"","price":"10"}]');
\echo --- 1 simpan sebelum semua baris terkirim (harus DJ093)
select public.djm_apply_price_list_import(:'imp1',true);
select public.djm_upload_price_list_rows(:'imp1','R Price','HMID',
 '[{"row":12,"part":"d-1","name":"DOBEL","price":"12"},{"row":13,"part":"F-1","name":"TANPA HARGA","price":"abc"},{"row":14,"part":"G-1","name":"**USE**H-1","price":"100"}]');
-- Kirim ulang bagian yang sama tidak menggandakan baris.
select public.djm_upload_price_list_rows(:'imp1','R Price','HMID','[{"row":14,"part":"G-1","name":"**USE**H-1","price":"100"}]');
select case when c->>'total'='10' and c->>'new'='4' and c->>'error'='6' then 'OK 2 preview memisahkan baru dan bermasalah' else 'GAGAL 2 '||c::text end
from (select public.djm_get_price_list_import(:'imp1')->'counts' c) x;
select case when string_agg(r->>'row','.' order by (r->>'row')::int)='10.12' then 'OK 3 kedua baris dobel ditahan lintas bagian' else 'GAGAL 3' end
from jsonb_array_elements(public.djm_get_price_list_import(:'imp1','error')->'rows') r where r->>'note'='Part number dobel di file';
select case when public.djm_search_price_list('')->>'total'='0' then 'OK 4 katalog belum berubah sebelum konfirmasi' else 'GAGAL 4' end;
select case when public.djm_apply_price_list_import(:'imp1',true)->>'remaining'='0' and public.djm_apply_price_list_import(:'imp1',true)->>'remaining'='0'
  then 'OK 5 simpan selesai dan aman diulang' else 'GAGAL 5' end;

select set_config('request.jwt.claim.sub',:'admin',false);
select case when s->>'total'='1' and s->'items'->0->>'name'='PLUG ASSY-SPARK' and s->'items'->0->'master'->>'sku'='SP-T65001'
  and (s->'items'->0->'master'->>'stock')::numeric=7 then 'OK 6 Admin mencari tanpa tanda hubung dan melihat stok master' else 'GAGAL 6 '||s::text end
from public.djm_search_price_list('1885510060 plug') s;
select case when s->'items'->0->>'part_number'='00123' and s->'items'->0->'master'='null'::jsonb then 'OK 7 nol di depan utuh, barang di luar master tanpa stok' else 'GAGAL 7' end
from public.djm_search_price_list('00123') s;
select case when (s->'items'->0->>'replaced')::boolean then 'OK 8 nomor USE ditandai sudah diganti' else 'GAGAL 8' end from public.djm_search_price_list('G-1') s;
\echo --- 9 Admin memulai import (harus 42501)
select public.djm_start_price_list_import(:'imp2','x','2026-12-01',1);
\echo --- 10 Admin menyimpan import (harus 42501)
select public.djm_apply_price_list_import(:'imp1',true);

-- Import kedua: naik 10%, turun, sama, naik 100% (tidak wajar); 00123 tidak ada di file.
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_start_price_list_import(:'imp2','harga2.xlsx','2026-12-01',3);
select public.djm_upload_price_list_rows(:'imp2','R Price','HMID',
 '[{"row":5,"part":"18855-10060","name":"PLUG ASSY-SPARK","price":"55000"},{"row":6,"part":"A-100","name":"BOLT","price":"900"},{"row":7,"part":"G-1","name":"**USE**H-1","price":"200"}]');
select case when c->>'up'='2' and c->>'down'='1' and c->>'unusual'='1' then 'OK 11 naik, turun, dan tidak wajar' else 'GAGAL 11 '||c::text end
from (select public.djm_get_price_list_import(:'imp2')->'counts' c) x;
select public.djm_apply_price_list_import(:'imp2',true) is not null as done \gset
select case when (public.djm_search_price_list('18855-10060')->'items'->0->>'price')::numeric=55000 and (public.djm_search_price_list('G-1')->'items'->0->>'price')::numeric=100
  and (public.djm_search_price_list('00123')->'items'->0->>'price')::numeric=2000
  then 'OK 12 harga tidak wajar dilewati, barang di luar file tetap' else 'GAGAL 12' end;
select case when jsonb_array_length(h)=2 and (h->0->>'old_price')::numeric=50000 and (h->0->>'price')::numeric=55000 then 'OK 13 riwayat harga acuan' else 'GAGAL 13 '||h::text end
from public.djm_get_price_list_history((public.djm_search_price_list('18855-10060')->'items'->0->>'id')::uuid) h;
\echo --- 14 membatalkan import lama saat ada yang lebih baru (harus DJ094)
select public.djm_revert_price_list_import(:'imp1');
select public.djm_revert_price_list_import(:'imp2') is not null as done \gset
select case when (public.djm_search_price_list('18855-10060')->'items'->0->>'price')::numeric=50000 and public.djm_search_price_list('')->>'total'='4'
  then 'OK 15 batalkan mengembalikan harga sebelumnya' else 'GAGAL 15' end;
select public.djm_revert_price_list_import(:'imp1') is not null as done \gset
select case when public.djm_search_price_list('')->>'total'='0' then 'OK 16 barang baru dinonaktifkan' else 'GAGAL 16' end;
-- Setelah dibatalkan, file yang sama masuk lagi sebagai barang baru.
select public.djm_start_price_list_import(:'imp3','harga.xlsx','2026-03-04',1);
select public.djm_upload_price_list_rows(:'imp3','R Price','HMID','[{"row":5,"part":"A-100","name":"BOLT","price":"1000"}]');
select public.djm_apply_price_list_import(:'imp3',false) is not null as done \gset
select case when public.djm_search_price_list('A100')->>'total'='1' then 'OK 17 import ulang setelah dibatalkan' else 'GAGAL 17' end;
select public.djm_save_price_list_profile('BARU','merek x','{"part":["A"],"name":["B"],"price":["C"],"category":[],"references":[],"fitment":[]}');
select case when jsonb_array_length(public.djm_list_price_list_profiles())=4 then 'OK 18 profil kolom tersimpan' else 'GAGAL 18' end;
\echo --- 19 profil tanpa kolom harga (harus 22023)
select public.djm_save_price_list_profile('BARU','x','{"part":["A"],"name":["B"],"price":[],"category":[],"references":[],"fitment":[]}');
reset role;
select case when a.s=(select md5(string_agg(p::text,'|' order by id)) from djm.spareparts p) and a.b=(select md5(string_agg(t::text,'|')) from djm.stock_balances t)
  and a.m=(select count(*) from djm.stock_movements) and a.h=(select count(*) from djm.sparepart_price_history)
  then 'OK 20 master, modal, harga jual, dan stok tidak tersentuh' else 'GAGAL 20' end from awal a;
set role anon;
\echo --- 21 tanpa login (harus 42501)
select public.djm_search_price_list('a');
reset role;
