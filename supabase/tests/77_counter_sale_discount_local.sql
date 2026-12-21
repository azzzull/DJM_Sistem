-- Uji lokal kandidat 052 (diskon Owner pada nota penjualan langsung).
-- Urutan pada database lokal sekali pakai: migration 001–051, tests/73, tests/76, lalu migration 052, lalu file ini.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)". Jalankan lewat loopback TCP (-h 127.0.0.1).
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set p3 '00000000-0000-0000-0000-000000000f03'
\set p4 '00000000-0000-0000-0000-000000000f04'
set session_replication_role = replica;
insert into djm.spareparts(id,sku,name,unit,active,master_status,selling_price,price_set_by,price_set_at,procurement_method)
values (:'p3','SKU-052-A','Aki Uji','pcs',true,'active',50000,:'owner',now(),'stock'),
       (:'p4','SKU-052-B','Filter Uji','pcs',true,'active',20000,:'owner',now(),'stock');
set session_replication_role = origin;
select djm.apply_stock_delta(:'p3',10,'opening_stock','spareparts',:'p3','opening-stock-052:'||:'p3',:'owner');
select djm.apply_stock_delta(:'p4',10,'opening_stock','spareparts',:'p4','opening-stock-052:'||:'p4',:'owner');

select case when count(*)>0 and bool_and(grand_total=subtotal and line_discount_amount=0 and order_discount_amount=0)
  then 'OK 1 nota lama (051) total = subtotal' else 'GAGAL 1' end from djm.counter_sales;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select r->>'id' as sale from public.djm_create_counter_sale('52000000-0000-4000-8000-000000000001','Budi',null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p3','qty','2'),jsonb_build_object('sparepart_id',:'p4','qty','1'))) r \gset
\echo --- 2 overload lama tanpa diskon dari API (harus permission denied)
select public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000002','approved',null);
\echo --- 3 admin memberi diskon (harus 42501)
select public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000003','approved',null,
  jsonb_build_array(jsonb_build_object('line_id',:'p3','amount','10000')),null,null);
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- 4 diskon item melebihi nilai item (harus discount_invalid)
select public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000004','approved',null,
  jsonb_build_array(jsonb_build_object('line_id',:'p4','amount','20000.01')),null,null);
\echo --- 5 diskon untuk barang di luar nota (harus discount_invalid)
select public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000005','approved',null,
  jsonb_build_array(jsonb_build_object('line_id','00000000-0000-0000-0000-000000000f01','amount','1000')),null,null);
\echo --- 6 diskon persen 150 (harus discount_invalid)
select public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000006','approved',null,null,'percent',150);
\echo --- 7 diskon nominal melebihi total (harus discount_invalid)
select public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000007','approved',null,
  jsonb_build_array(jsonb_build_object('line_id',:'p3','amount','10000')),'amount',110000.01);
reset role;
select case when (select status from djm.counter_sales where id=:'sale')='pending'
  and (select on_hand from djm.stock_balances where sparepart_id=:'p3')=10
  and (select sum(discount_amount) from djm.counter_sale_lines where sale_id=:'sale')=0
  then 'OK 8 keputusan gagal tidak mengubah nota, diskon, atau stok' else 'GAGAL 8' end;
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select case when r->>'status'='approved' and r->>'grand_total'='99000.00' then 'OK 9 ACC: diskon item 10000 + 10% = total 99000'
  else 'GAGAL 9 '||r::text end
from public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000008','approved','Langganan',
  jsonb_build_array(jsonb_build_object('line_id',:'p3','amount','10000')),'percent',10) r;
select case when r->>'grand_total'='99000.00' then 'OK 10 replay ACC aman' else 'GAGAL 10' end
from public.djm_decide_counter_sale(:'sale','52000000-0000-4000-8000-000000000008','approved','Langganan',
  jsonb_build_array(jsonb_build_object('line_id',:'p3','amount','10000')),'percent',10) r;
reset role;
select case when (select on_hand from djm.stock_balances where sparepart_id=:'p3')=8 and (select on_hand from djm.stock_balances where sparepart_id=:'p4')=9
  then 'OK 11 stok keluar sekali (aki 8, filter 9)' else 'GAGAL 11' end;
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when r->>'subtotal'='120000.00' and r->>'line_discount_amount'='10000.00' and r->>'order_discount_amount'='11000.00'
  and r->>'grand_total'='99000.00' and r->>'discount_type'='percent' and r->>'discount_value'='10.00'
  and (select x->>'discount' from jsonb_array_elements(r->'lines') x where x->>'sparepart_id'=:'p3')='10000.00'
  and (select x->>'discount' from jsonb_array_elements(r->'lines') x where x->>'sparepart_id'=:'p4')='0.00'
  then 'OK 12 detail nota memuat diskon' else 'GAGAL 12 '||r::text end from public.djm_get_counter_sale(:'sale') r;
\echo --- 13 uang diterima kurang dari total setelah diskon (harus tendered_invalid)
select public.djm_pay_counter_sale(:'sale','52000000-0000-4000-8000-000000000009','cash',null,'98999');
select case when r->>'status'='paid' then 'OK 14 lunas dengan total setelah diskon' else 'GAGAL 14' end
from public.djm_pay_counter_sale(:'sale','52000000-0000-4000-8000-000000000010','cash',null,'100000') r;
select case when r->>'change'='1000.00' then 'OK 15 kembalian dari total setelah diskon (1000)' else 'GAGAL 15 '||r::text end
from public.djm_get_counter_sale(:'sale') r;
select case when x->>'grand_total'='99000.00' and x->>'subtotal'='120000.00' then 'OK 16 daftar memuat total setelah diskon' else 'GAGAL 16' end
from public.djm_list_counter_sales(null,'budi',20,0) r, jsonb_array_elements(r->'items') x;

-- Tanpa diskon dan penolakan.
select r->>'id' as sale2 from public.djm_create_counter_sale('52000000-0000-4000-8000-000000000011',null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p4','qty','2'))) r \gset
select r->>'id' as sale3 from public.djm_create_counter_sale('52000000-0000-4000-8000-000000000012',null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p4','qty','1'))) r \gset
select set_config('request.jwt.claim.sub',:'owner',false);
select case when r->>'grand_total'='40000.00' then 'OK 17 ACC tanpa diskon: total = subtotal' else 'GAGAL 17 '||r::text end
from public.djm_decide_counter_sale(:'sale2','52000000-0000-4000-8000-000000000013','approved',null,null,null,null) r;
select case when r->>'status'='rejected' then 'OK 18 tolak dengan alasan' else 'GAGAL 18' end
from public.djm_decide_counter_sale(:'sale3','52000000-0000-4000-8000-000000000014','rejected','Barang salah',
  jsonb_build_array(jsonb_build_object('line_id',:'p4','amount','5000')),'amount',1000) r;
reset role;
select case when s.grand_total=s.subtotal and s.discount_type is null and (select sum(discount_amount) from djm.counter_sale_lines where sale_id=s.id)=0
  and (select on_hand from djm.stock_balances where sparepart_id=:'p4')=7
  then 'OK 19 nota ditolak tanpa diskon dan tanpa stok keluar (filter 7)' else 'GAGAL 19' end
from djm.counter_sales s where s.id=:'sale3';
\echo --- 20 diskon langsung ke tabel melanggar batas (harus check_violation)
update djm.counter_sale_lines set discount_amount=amount+1 where sale_id=:'sale2';
set role anon;
\echo --- 21 anon memanggil keputusan (harus permission denied)
select public.djm_decide_counter_sale(:'sale2','52000000-0000-4000-8000-000000000015','approved',null,null,null,null);
reset role;
