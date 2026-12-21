-- Uji lokal kandidat 051 (kasir). Jalankan pada database lokal sekali pakai SETELAH tests/73 pada database yang sama:
-- 73 meninggalkan PKB-T1 dengan semua pekerjaan selesai dan tagihan aktual v1 di-ACC Owner (total 120000).
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)". Jalankan lewat loopback TCP (-h 127.0.0.1).
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set pkb '00000000-0000-0000-0000-0000000000b1'
\set pkb2 '00000000-0000-0000-0000-0000000000b2'
\set p1 '00000000-0000-0000-0000-000000000f01'
\set p2 '00000000-0000-0000-0000-000000000f02'
set session_replication_role = replica;
insert into djm.spareparts(id,sku,name,unit,active,master_status,selling_price,price_set_by,price_set_at,procurement_method)
values (:'p1','SKU-051-A','Busi Uji','pcs',true,'active',25000,:'owner',now(),'stock'),
       (:'p2','SKU-051-B','Oli Uji 1L','botol',true,'active',60000,:'owner',now(),'stock');
set session_replication_role = origin;
select djm.apply_stock_delta(:'p1',5,'opening_stock','spareparts',:'p1','opening-stock-051:'||:'p1',:'owner');
select djm.apply_stock_delta(:'p2',2,'opening_stock','spareparts',:'p2','opening-stock-051:'||:'p2',:'owner');

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when jsonb_array_length(r->'items')=1 and r->'items'->0->>'price'='25000.00' and r->'items'->0->>'stock'='5.000'
  and not (r->'items'->0 ? 'unit_cost') then 'OK 1 cari sparepart jual (tanpa modal)' else 'GAGAL 1 '||r::text end
from public.djm_search_sale_spareparts('busi',20) r;

\echo --- 2 nota stok kurang (harus stock_insufficient)
select public.djm_create_counter_sale('51000000-0000-4000-8000-000000000001',null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p2','qty','3')));
\echo --- 3 telepon tidak valid (harus phone_invalid)
select public.djm_create_counter_sale('51000000-0000-4000-8000-000000000002','Andi','08ab',null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p1','qty','1')));
\echo --- 4 barang ganda (harus lines_duplicate)
select public.djm_create_counter_sale('51000000-0000-4000-8000-000000000003',null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p1','qty','1'),jsonb_build_object('sparepart_id',:'p1','qty','1')));

select case when r->>'status'='pending' then 'OK 5 nota tersimpan menunggu ACC' else 'GAGAL 5' end, r->>'id' as sale
from public.djm_create_counter_sale('51000000-0000-4000-8000-000000000004','Andi','0812-3456-789',null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p1','qty','2'),jsonb_build_object('sparepart_id',:'p2','qty','1'))) r \gset
select case when r->>'id'=:'sale' then 'OK 6 replay kunci sama tidak membuat nota baru' else 'GAGAL 6' end
from public.djm_create_counter_sale('51000000-0000-4000-8000-000000000004','Andi','0812-3456-789',null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p1','qty','2'),jsonb_build_object('sparepart_id',:'p2','qty','1'))) r;
reset role;
select case when (select count(*) from djm.counter_sales)=1 and (select on_hand from djm.stock_balances where sparepart_id=:'p1')=5
  and (select subtotal from djm.counter_sales)=110000 and (select buyer_phone from djm.counter_sales)='08123456789'
  then 'OK 7 stok belum berkurang, total 110000, telepon dinormalkan' else 'GAGAL 7' end;
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 8 admin menyetujui nota (harus 42501)
select public.djm_decide_counter_sale(:'sale','51000000-0000-4000-8000-000000000005','approved',null);
\echo --- 9 bayar sebelum ACC (harus sale_not_approved)
select public.djm_pay_counter_sale(:'sale','51000000-0000-4000-8000-000000000006','cash',null,null);
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- 10 tolak tanpa alasan (harus decision_invalid)
select public.djm_decide_counter_sale(:'sale','51000000-0000-4000-8000-000000000007','rejected',null);
select case when r->>'status'='approved' then 'OK 11 owner ACC nota' else 'GAGAL 11' end
from public.djm_decide_counter_sale(:'sale','51000000-0000-4000-8000-000000000008','approved',null) r;
select case when r->>'status'='approved' then 'OK 12 replay ACC tidak mengeluarkan stok lagi' else 'GAGAL 12' end
from public.djm_decide_counter_sale(:'sale','51000000-0000-4000-8000-000000000008','approved',null) r;
reset role;
select case when (select on_hand from djm.stock_balances where sparepart_id=:'p1')=3 and (select on_hand from djm.stock_balances where sparepart_id=:'p2')=1
  and (select count(*) from djm.stock_movements where source_table='counter_sales')=2
  then 'OK 13 stok keluar sekali saat ACC (busi 3, oli 1)' else 'GAGAL 13' end;
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 14 uang diterima kurang (harus tendered_invalid)
select public.djm_pay_counter_sale(:'sale','51000000-0000-4000-8000-000000000009','cash',null,'100000');
select case when r->>'sale_number' ~ '^NT-[0-9]{4}-00001$' then 'OK 15 lunas, nomor nota '||(r->>'sale_number') else 'GAGAL 15 '||r::text end
from public.djm_pay_counter_sale(:'sale','51000000-0000-4000-8000-000000000010','cash',null,'120000') r;
select case when r->>'change'='10000.00' and r->>'status'='paid' and jsonb_array_length(r->'lines')=2 and r->>'can_decide'='false'
  then 'OK 16 detail nota: kembalian 10000' else 'GAGAL 16 '||r::text end from public.djm_get_counter_sale(:'sale') r;
\echo --- 17 bayar lagi (harus sale_paid)
select public.djm_pay_counter_sale(:'sale','51000000-0000-4000-8000-000000000011','transfer','TRF1',null);

-- Nota kedua: stok cukup saat disimpan, habis sebelum ACC; lalu ditolak tanpa mengubah stok.
select r->>'id' as sale2 from public.djm_create_counter_sale('51000000-0000-4000-8000-000000000012',null,null,'Bengkel tetangga',
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p2','qty','1'))) r \gset
select r->>'id' as sale3 from public.djm_create_counter_sale('51000000-0000-4000-8000-000000000013',null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p2','qty','1'))) r \gset
select set_config('request.jwt.claim.sub',:'owner',false);
select 'OK 18 ACC nota kedua' t, public.djm_decide_counter_sale(:'sale2','51000000-0000-4000-8000-000000000014','approved',null)->>'status';
\echo --- 19 ACC nota ketiga saat stok sudah habis (harus stock_insufficient)
select public.djm_decide_counter_sale(:'sale3','51000000-0000-4000-8000-000000000015','approved',null);
select case when r->>'status'='rejected' then 'OK 20 tolak nota ketiga dengan alasan' else 'GAGAL 20' end
from public.djm_decide_counter_sale(:'sale3','51000000-0000-4000-8000-000000000016','rejected','Stok habis') r;
select case when (r->>'total')::int=3 and (r->>'pending')::int=0 and r->>'can_decide'='true' then 'OK 21 daftar nota' else 'GAGAL 21 '||r::text end
from public.djm_list_counter_sales(null,'',20,0) r;
reset role;
select case when (select on_hand from djm.stock_balances where sparepart_id=:'p2')=0 then 'OK 22 stok oli 0, nota ditolak tidak mengubah stok' else 'GAGAL 22' end;

-- PKB: DP sebelum tagihan pada PKB-T2 (belum ada tagihan), lalu PKB-T1 (tagihan ACC 120000).
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when r->>'receipt_id' is null then 'OK 23 DP PKB tanpa tagihan diterima' else 'GAGAL 23' end
from public.djm_record_pkb_payment(:'pkb2','52000000-0000-4000-8000-000000000001','payment','500000','transfer','BCA-1',null) r;
\echo --- 24 pengembalian melebihi pembayaran (harus refund_exceeds)
select public.djm_record_pkb_payment(:'pkb2','52000000-0000-4000-8000-000000000002','refund','500000.01','cash',null,null);
\echo --- 25 serah terima sebelum lunas (harus not_paid)
select public.djm_release_pkb_vehicle(:'pkb2','52000000-0000-4000-8000-000000000003',null);

select 'OK 26 DP 100000 pada PKB-T1' t, public.djm_record_pkb_payment(:'pkb','52000000-0000-4000-8000-000000000004','payment','100000','cash',null,'DP')->>'id' is not null;
\echo --- 27 bayar melebihi sisa 20000 (harus payment_exceeds_balance)
select public.djm_record_pkb_payment(:'pkb','52000000-0000-4000-8000-000000000005','payment','20000.01','cash',null,null);
\echo --- 28 nominal tidak valid (harus amount_invalid)
select public.djm_record_pkb_payment(:'pkb','52000000-0000-4000-8000-000000000006','payment','1.234','cash',null,null);
select case when r->>'balance'='20000.00' and r->>'net_paid'='100000.00' and r->'receipt' = 'null'::jsonb and r->>'can_release'='false'
  then 'OK 29 kasir PKB: sisa 20000' else 'GAGAL 29 '||r::text end from public.djm_get_pkb_cashier(:'pkb') r;
select case when r->>'receipt_number' ~ '^KW-[0-9]{4}-00001$' then 'OK 30 pelunasan menerbitkan kwitansi '||(r->>'receipt_number') else 'GAGAL 30 '||r::text end
from public.djm_record_pkb_payment(:'pkb','52000000-0000-4000-8000-000000000007','payment','20000','qris','QR-9',null) r;
\echo --- 31 bayar setelah kwitansi terbit (harus receipt_issued)
select public.djm_record_pkb_payment(:'pkb','52000000-0000-4000-8000-000000000008','payment','1','cash',null,null);
select case when r->'receipt'->'bill'->>'grand_total'='120000.00' and jsonb_array_length(r->'payments')=2 and r->>'can_release'='true'
  and r->>'can_pay'='false' then 'OK 32 kwitansi memuat salinan tagihan' else 'GAGAL 32 '||r::text end from public.djm_get_pkb_cashier(:'pkb') r;
select case when (r->>'total')::int=2 then 'OK 33 daftar kasir: dua PKB' else 'GAGAL 33 '||r::text end from public.djm_list_cashier_pkbs('',20,0) r;
select case when r->>'status'='completed' then 'OK 34 serah terima kendaraan' else 'GAGAL 34' end
from public.djm_release_pkb_vehicle(:'pkb','52000000-0000-4000-8000-000000000009','Diambil pemilik') r;
\echo --- 35 serah terima ulang dengan kunci lain (harus pkb_closed)
select public.djm_release_pkb_vehicle(:'pkb','52000000-0000-4000-8000-000000000010',null);
select case when (r->>'total')::int=1 then 'OK 36 PKB selesai keluar dari daftar kasir' else 'GAGAL 36' end from public.djm_list_cashier_pkbs('',20,0) r;
select case when (r->>'total')::int>=1 then 'OK 37 PKB selesai masuk riwayat' else 'GAGAL 37' end from public.djm_list_pkb_scoped('history') r;
reset role;
select case when (select current_status from djm.service_orders where id=:'pkb')='completed'
  and (select next_status from djm.service_status_events where service_order_id=:'pkb' order by occurred_at desc limit 1)='completed'
  and djm.derive_pkb_status(:'pkb')='completed' then 'OK 38 status completed bertahan terhadap sinkron 049/050' else 'GAGAL 38' end;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a3',false);
\echo --- 39 non-staf membaca kasir (harus ditolak)
select public.djm_list_cashier_pkbs('',20,0);
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 40 tabel kasir tidak dapat dibaca langsung (harus permission denied)
select count(*) from djm.pkb_payments;
reset role;
set role anon;
\echo --- 41 anon memanggil RPC kasir (harus permission denied)
select public.djm_list_counter_sales(null,'',20,0);
reset role;
select 'audit' t, string_agg(action, ', ' order by id) from djm.audit_logs
where action like 'counter_sale%' or action like 'pkb_%recorded' or action in ('pkb_receipt_issued','pkb_vehicle_released');
