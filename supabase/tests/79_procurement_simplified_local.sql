-- Uji lokal kandidat 054 (pengadaan disederhanakan + status Menunggu sparepart).
-- Urutan: migration 001–054 pada database lokal sekali pakai, lalu file ini. Bukan untuk produksi.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
-- Aturan tanggal memakai WIB; tanpa ini current_date (UTC) tertinggal sehari antara 00.00 dan 07.00 WIB.
set timezone='Asia/Jakarta';
\set owner '54000000-0000-4000-8000-0000000000a1'
\set admin '54000000-0000-4000-8000-0000000000a2'
\set admin2 '54000000-0000-4000-8000-0000000000a3'
\set pkb '54000000-0000-4000-8000-0000000000b1'
\set job '54000000-0000-4000-8000-0000000000d1'
\set part '54000000-0000-4000-8000-0000000000f1'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x'),(:'admin2','b@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 (:'owner','Owner Uji','owner',true),(:'admin','Admin Satu','admin',true),(:'admin2','Admin Dua','admin',true);
insert into djm.customers(id,name) values ('54000000-0000-4000-8000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('54000000-0000-4000-8000-0000000000e1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 (:'pkb','PKB-T54','54000000-0000-4000-8000-0000000000c1','54000000-0000-4000-8000-0000000000e1','diagnosing');
insert into djm.service_jobs(id,service_order_id,description,created_at) values (:'job',:'pkb','Ganti kompresor AC',now());
insert into djm.spareparts(id,sku,name,unit,active,master_status,selling_price,price_set_by,price_set_at,procurement_method)
values (:'part','SKU-054','Filter Kabin Uji','pcs',true,'active',60000,:'owner',now(),'stock');
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
-- 1. Admin mengajukan barang pesan/inden dengan harga beli dan usulan harga jual.
select r->>'id' as ns1 from public.djm_save_pkb_non_stock(:'pkb',:'job',null,null,'54000000-0000-4000-8000-000000000101','add',
  jsonb_build_object('label','Kompresor AC','unit','unit','qty','1','sourcing','order','proposed_cost','3000000',
    'proposed_price','4000000','eta',(current_date+3)::text)) r \gset
reset role;
select case when state='proposed' and sourcing='order' and proposed_cost=3000000 and proposed_price=4000000 and eta=current_date+3
  then 'OK 1 Admin mengajukan barang inden dengan harga beli dan usulan harga jual' else 'GAGAL 1' end
from djm.pkb_non_stock_items where id=:'ns1';
set role authenticated;
\echo --- 2 Admin mencoba ACC (harus 42501)
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',1,'54000000-0000-4000-8000-000000000102','authorize',
  jsonb_build_object('selling_price','4000000'));
\echo --- 3 perkiraan datang di masa lalu (harus ditolak)
select public.djm_save_pkb_non_stock(:'pkb',:'job',null,null,'54000000-0000-4000-8000-000000000103','add',
  jsonb_build_object('label','X','unit','pcs','qty','1','sourcing','order','eta',(current_date-1)::text));

-- 4. Owner ACC cukup harga jual, tanpa batas anggaran.
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',1,'54000000-0000-4000-8000-000000000104','authorize',
  jsonb_build_object('selling_price','4100000'));
reset role;
select case when state='authorized' and selling_price=4100000 and budget is null
  then 'OK 4 Owner ACC dengan harga jual saja (tanpa batas anggaran)' else 'GAGAL 4' end
from djm.pkb_non_stock_items where id=:'ns1';
set role authenticated;
-- 5. Barang yang ditambahkan Owner langsung disetujui.
select r->>'id' as ns2 from public.djm_save_pkb_non_stock(:'pkb',:'job',null,null,'54000000-0000-4000-8000-000000000105','add',
  jsonb_build_object('label','Freon','unit','kaleng','qty','2','sourcing','direct','proposed_cost','80000','proposed_price','120000')) r \gset
reset role;
select case when state='authorized' and selling_price=120000 and authorized_by=:'owner'
  then 'OK 5 barang dari Owner langsung disetujui' else 'GAGAL 5' end from djm.pkb_non_stock_items where id=:'ns2';
set role authenticated;
\echo --- 6 Owner menambah tanpa harga jual (harus ditolak)
select public.djm_save_pkb_non_stock(:'pkb',:'job',null,null,'54000000-0000-4000-8000-000000000106','add',
  jsonb_build_object('label','Oring','unit','pcs','qty','1'));
reset role;
select case when count(*)=0 then 'OK 7 tidak ada notifikasi ACC untuk barang yang ditambahkan Owner' else 'GAGAL 7' end
from djm.notifications where entity_id=:'ns2' and recipient_role='owner';
set role authenticated;

select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 8 memesan sebelum pelanggan setuju (harus DJ087)
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',2,'54000000-0000-4000-8000-000000000108','order','{}');
reset role;

-- Penawaran memuat kedua barang lalu pelanggan menyetujui.
begin;
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,created_by) values
 ('54000000-0000-4000-8000-0000000000e9',:'pkb',1,:'job','sent',now(),'whatsapp',:'admin');
set local session_replication_role = replica;
insert into djm.estimate_lines(id,estimate_id,item_type,description,non_stock_item_id,qty,unit_price,quoted_unit) values
 ('54000000-0000-4000-8000-000000000201','54000000-0000-4000-8000-0000000000e9','non_stock','Kompresor AC',:'ns1',1,4100000,'unit'),
 ('54000000-0000-4000-8000-000000000202','54000000-0000-4000-8000-0000000000e9','non_stock','Freon',:'ns2',2,120000,'kaleng');
set local session_replication_role = origin;
commit;
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('54000000-0000-4000-8000-000000000201','approved','whatsapp',now(),now(),:'admin'),
 ('54000000-0000-4000-8000-000000000202','approved','whatsapp',now(),now(),:'admin');
select case when current_status='approved' then 'OK 9 PKB disetujui pelanggan' else 'GAGAL 9 '||current_status end
from djm.service_orders where id=:'pkb';

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',2,'54000000-0000-4000-8000-000000000110','order',
  jsonb_build_object('seller','Toko AC Jaya','eta',(current_date+5)::text));
reset role;
select case when n.ordered_at is not null and n.ordered_by=:'admin' and n.seller='Toko AC Jaya' and n.eta=current_date+5
  and o.current_status='waiting_parts' then 'OK 10 barang dipesan → PKB Menunggu sparepart' else 'GAGAL 10 '||o.current_status end
from djm.pkb_non_stock_items n, djm.service_orders o where n.id=:'ns1' and o.id=:'pkb';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 11 memesan dua kali (harus ditolak)
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',3,'54000000-0000-4000-8000-000000000111','order','{}');
\echo --- 12 beli + pasang saat pekerjaan belum dimulai (harus ditolak)
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',3,'54000000-0000-4000-8000-000000000112','buy',
  jsonb_build_object('seller','Toko AC Jaya','date',current_date::text,'unit_cost','3500000','install',true));
reset role;
set session_replication_role = replica;
update djm.service_jobs set status='in_progress',started_at=now(),estimate_line_id='54000000-0000-4000-8000-000000000201' where id=:'job';
set session_replication_role = origin;
select djm.sync_pkb_status(:'pkb');
select case when current_status='waiting_parts' then 'OK 13 pekerjaan dimulai tetapi barang belum datang → tetap Menunggu sparepart'
  else 'GAGAL 13 '||current_status end from djm.service_orders where id=:'pkb';

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
-- 14. Beli dan pasang sekaligus; harga beli di atas perkiraan tetap boleh karena tanpa batas anggaran.
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns1',3,'54000000-0000-4000-8000-000000000114','buy',
  jsonb_build_object('seller','Toko AC Jaya','date',current_date::text,'unit_cost','3500000','install',true));
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns2',1,'54000000-0000-4000-8000-000000000115','buy',
  jsonb_build_object('seller','Bengkel Sebelah','date',current_date::text,'unit_cost','80000'));
reset role;
select case when n.state='installed' and n.installed_at is not null and n.unit_cost=3500000 and o.current_status='in_progress'
  then 'OK 14 beli+pasang sekaligus → PKB kembali Dalam pengerjaan' else 'GAGAL 14 '||n.state||' '||o.current_status end
from djm.pkb_non_stock_items n, djm.service_orders o where n.id=:'ns1' and o.id=:'pkb';
select case when state='purchased' then 'OK 15 beli langsung tanpa pasang → Dibeli' else 'GAGAL 15' end
from djm.pkb_non_stock_items where id=:'ns2';
select case when (select count(*) from jsonb_array_elements(public.djm_get_pkb_estimation(:'pkb')->'jobs'->0->'non_stock_items') x
  where x ? 'sourcing' and x ? 'proposed_cost' and x ? 'eta' and x ? 'ordered_at')=2
  then 'OK 16 estimasi mengembalikan cara pengadaan, harga beli, perkiraan datang' else 'GAGAL 16' end;

-- Pengadaan sparepart stok terkait PKB, tanpa penugasan petugas dan tanpa batas anggaran.
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select r->>'id' as pr from public.djm_save_procurement_request('54000000-0000-4000-8000-000000000301',null,null,null,'PKB-T54',
  'Filter kabin habis',null,null,jsonb_build_array(jsonb_build_object('sparepart_id',:'part','qty','2','unit','pcs')),null) r \gset
select set_config('request.jwt.claim.sub',:'admin2',false);
select case when (public.djm_list_procurements(0)->'rows'->0->>'id')=:'pr'
  then 'OK 17 Admin lain melihat pengajuan (tanpa penugasan)' else 'GAGAL 17' end;
\echo --- 18 Admin memutuskan (harus 42501)
select public.djm_decide_procurement('54000000-0000-4000-8000-000000000302',:'pr',1,true,null,null,null,null);
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_decide_procurement('54000000-0000-4000-8000-000000000303',:'pr',1,true,null,null,null,null);
reset role;
select case when v.status='approved' and v.budget is null and v.buyer_id is null and o.current_status='waiting_parts'
  then 'OK 19 ACC tanpa anggaran/petugas → PKB Menunggu sparepart' else 'GAGAL 19 '||o.current_status end
from djm.procurement_versions v, djm.service_orders o where v.request_id=:'pr' and o.id=:'pkb';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin2',false);
select case when (d->>'can_buy')::boolean and d->>'budget' is null then 'OK 20 Admin mana pun dapat mencatat pembelian' else 'GAGAL 20' end
from public.djm_get_procurement(:'pr') d;
select d->'items'->0->>'id' as item from public.djm_get_procurement(:'pr') d \gset
select r->>'id' as purchase from public.djm_record_procurement_purchase('54000000-0000-4000-8000-000000000304',:'pr',1,null,current_date,
  'NOTA-54',null,null,null,null,jsonb_build_array(jsonb_build_object('item_id',:'item','qty','2','unit_price','45000')),'Toko Filter') r \gset
select (d->'purchase'->>'receiving_revision')::int as rev, d->'items'->0->>'purchase_line_id' as line
from public.djm_get_procurement(:'pr') d \gset
select case when (d->>'can_receive')::boolean and d->>'status'='purchased' then 'OK 21 pembelian tercatat, siap diterima' else 'GAGAL 21' end
from public.djm_get_procurement(:'pr') d;
reset role;
select case when current_status='waiting_parts' then 'OK 22 sudah dibeli, belum diterima → tetap Menunggu sparepart' else 'GAGAL 22' end
from djm.service_orders where id=:'pkb';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_receive_procurement_goods('54000000-0000-4000-8000-000000000305',:'pr',:'purchase',:'rev',
  jsonb_build_array(jsonb_build_object('purchase_line_id',:'line','qty','2')),null);
reset role;
select case when o.current_status='in_progress' and b.on_hand=2 then 'OK 23 barang diterima → stok bertambah, PKB Dalam pengerjaan'
  else 'GAGAL 23 '||o.current_status end
from djm.service_orders o, djm.stock_balances b where o.id=:'pkb' and b.sparepart_id=:'part';

-- Pembatalan barang inden mengakhiri status Menunggu sparepart.
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select r->>'id' as ns3 from public.djm_save_pkb_non_stock(:'pkb',:'job',null,null,'54000000-0000-4000-8000-000000000401','add',
  jsonb_build_object('label','Selang AC','unit','pcs','qty','1','sourcing','order','proposed_price','150000')) r \gset
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns3',1,'54000000-0000-4000-8000-000000000402','authorize',
  jsonb_build_object('selling_price','150000'));
reset role;
begin;
update djm.estimate_versions set status='superseded' where id='54000000-0000-4000-8000-0000000000e9';
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,created_by) values
 ('54000000-0000-4000-8000-0000000000ea',:'pkb',2,:'job','sent',now(),'whatsapp',:'admin');
set local session_replication_role = replica;
insert into djm.estimate_lines(id,estimate_id,item_type,description,non_stock_item_id,qty,unit_price,quoted_unit) values
 ('54000000-0000-4000-8000-000000000211','54000000-0000-4000-8000-0000000000ea','non_stock','Kompresor AC',:'ns1',1,4100000,'unit'),
 ('54000000-0000-4000-8000-000000000212','54000000-0000-4000-8000-0000000000ea','non_stock','Freon',:'ns2',2,120000,'kaleng'),
 ('54000000-0000-4000-8000-000000000213','54000000-0000-4000-8000-0000000000ea','non_stock','Selang AC',:'ns3',1,150000,'pcs');
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('54000000-0000-4000-8000-000000000211','approved','whatsapp',now(),now(),:'admin'),
 ('54000000-0000-4000-8000-000000000212','approved','whatsapp',now(),now(),:'admin');
set local session_replication_role = origin;
commit;
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('54000000-0000-4000-8000-000000000213','approved','whatsapp',now(),now(),:'admin');
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns3',2,'54000000-0000-4000-8000-000000000403','order','{}');
reset role;
select case when current_status='waiting_parts' then 'OK 24 barang inden kedua → Menunggu sparepart' else 'GAGAL 24 '||current_status end
from djm.service_orders where id=:'pkb';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_save_pkb_non_stock(:'pkb',:'job',:'ns3',3,'54000000-0000-4000-8000-000000000404','cancel',
  jsonb_build_object('note','Pelanggan batal'));
reset role;
select case when current_status='in_progress' then 'OK 25 barang inden dibatalkan → Dalam pengerjaan' else 'GAGAL 25 '||current_status end
from djm.service_orders where id=:'pkb';
\echo --- 26 constraint: versi ditolak tidak boleh punya anggaran (harus check violation)
update djm.procurement_versions set status='rejected',budget=1 where request_id=:'pr';
select case when (select count(*) from djm.service_status_events where service_order_id=:'pkb' and next_status='waiting_parts')=3
  then 'OK 27 riwayat status mencatat tiga kali Menunggu sparepart' else 'GAGAL 27' end;
