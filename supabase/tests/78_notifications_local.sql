-- Uji lokal kandidat 053 (notifikasi terpusat + antrean push).
-- Urutan: migration 001–051, tests/73, tests/76, migration 052, tests/77, tests/78_notifications_seed_local.sql,
-- migration 053, lalu file ini. Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set p4 '00000000-0000-0000-0000-000000000f04'
\set ep 'https://push.example.test/send/'
\set key 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'
\set auth 'tBHItJI5svbpez7KI4CCXg'

select case when count(*)=1 and bool_and(action_required and resolved_at is null and link like '/kasir?tab=nota&id=%'
  and body='Pembeli Lama · Rp. 20.000')
  then 'OK 1 backfill: nota menunggu sebelum 053 masuk lonceng Owner' else 'GAGAL 1' end
from djm.notifications where recipient_role='owner';
select case when count(*)=0 then 'OK 2 backfill tidak membuat antrean push' else 'GAGAL 2' end from djm.push_deliveries;

\echo --- 3 anon membaca notifikasi (harus permission denied)
set role anon;
select public.djm_list_notifications(20);
\echo --- 4 authenticated memanggil RPC service_role (harus permission denied)
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_push_claim(10);
select public.djm_push_config();
\echo --- 5 tabel djm tidak bisa dibaca langsung (harus permission denied)
select count(*) from djm.notifications;
\echo --- 6 endpoint bukan https (harus subscription_invalid)
select public.djm_save_push_subscription('http://x.test/a',:'key',:'auth','UA');

select case when (public.djm_save_push_subscription(:'ep'||'owner',:'key',:'auth','Owner HP'))->>'id' is not null
  then 'OK 7 Owner menyimpan langganan push' else 'GAGAL 7' end;
select case when public.djm_push_public_key() is null then 'OK 8 kunci publik kosong sebelum Edge Function inisialisasi' else 'GAGAL 8' end;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when (public.djm_save_push_subscription(:'ep'||'admin',:'key',:'auth','Admin HP'))->>'id' is not null
  then 'OK 9 Admin menyimpan langganan push' else 'GAGAL 9' end;
select case when public.djm_notification_unread_count()=0 then 'OK 10 Admin tidak melihat notifikasi Owner' else 'GAGAL 10' end;

-- Admin membuat nota baru: Owner dapat notifikasi + push; Admin (pelaku) tidak.
select r->>'id' as sale from public.djm_create_counter_sale('53000000-0000-4000-8000-000000000002','Sari',null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'p4','qty','2'))) r \gset
select set_config('request.jwt.claim.sub',:'owner',false);
select case when public.djm_notification_unread_count()=2 then 'OK 11 Owner punya 2 notifikasi belum dibaca' else 'GAGAL 11 '||public.djm_notification_unread_count() end;
select case when x->>'title'='Nota penjualan menunggu ACC' and x->>'body'='Sari · Rp. 40.000' and x->>'link'='/kasir?tab=nota&id='||:'sale'
  and (x->>'read')::boolean=false then 'OK 12 isi notifikasi nota benar' else 'GAGAL 12 '||x::text end
from jsonb_array_elements(public.djm_list_notifications(20)->'items') x where x->>'link' like '%'||:'sale';
select case when public.djm_owner_inbox_count()=2 and jsonb_array_length(public.djm_owner_inbox_links())=2
  then 'OK 13 kotak masuk Owner menghitung nota menunggu' else 'GAGAL 13' end;
reset role;
select case when count(*)=1 and bool_and(s.user_agent='Owner HP' and d.status='pending')
  then 'OK 14 push hanya diantrikan untuk perangkat Owner' else 'GAGAL 14' end
from djm.push_deliveries d join djm.push_subscriptions s on s.id=d.subscription_id;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 15 Admin membuka kotak masuk Owner (harus 42501)
select public.djm_owner_inbox_links();
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_decide_counter_sale(:'sale','53000000-0000-4000-8000-000000000003','approved',null,null,'amount',5000);
select case when public.djm_notification_unread_count()=1 then 'OK 16 notifikasi nota yang sudah di-ACC tidak dihitung lagi'
  else 'GAGAL 16' end;
select case when (select count(*) from jsonb_array_elements(public.djm_list_notifications(20)->'items') x
  where (x->>'resolved')::boolean)=1 then 'OK 17 notifikasi ditandai selesai, tetap tampil di riwayat' else 'GAGAL 17' end;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when x->>'title'='Nota disetujui Owner, siap dibayar' and x->>'body'='Sari · Rp. 35.000'
  then 'OK 18 Admin mendapat kabar keputusan Owner' else 'GAGAL 18 '||coalesce(x::text,'kosong') end
from jsonb_array_elements(public.djm_list_notifications(20)->'items') x;
select public.djm_mark_notifications_read(null) as marked \gset
select case when :marked=1 and public.djm_notification_unread_count()=0 then 'OK 19a tandai semua dibaca' else 'GAGAL 19a '||:marked end;
select case when public.djm_mark_notifications_read(null)=0 then 'OK 19b tandai semua dibaca idempoten' else 'GAGAL 19b' end;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_mark_notifications_read(array(select (x->>'id')::uuid from jsonb_array_elements(public.djm_list_notifications(20)->'items') x
  where x->>'body' like 'Pembeli Lama%')) as marked \gset
select case when :marked=1 and public.djm_notification_unread_count()=0
  then 'OK 20 tandai satu notifikasi dibaca' else 'GAGAL 20 '||:marked end;
reset role;

-- Sumber lain: penawaran, tagihan, pengadaan, non-stok, harga jasa, sparepart.
select service_order_id as pkb from djm.pkb_quote_reviews limit 1 \gset
select set_config('request.jwt.claim.sub',:'admin',false);
insert into djm.pkb_quote_reviews(id,service_order_id,subtotal,grand_total,submitted_by)
values ('53000000-0000-4000-8000-0000000000a1',:'pkb',150000,150000,:'admin');
select case when count(*)=1 and bool_and(title='Penawaran menunggu ACC' and link='/servis/'||:'pkb' and body like '%Rp. 150.000')
  then 'OK 21 penawaran menunggu ACC → Owner' else 'GAGAL 21' end from djm.notifications where entity_id='53000000-0000-4000-8000-0000000000a1';
select set_config('request.jwt.claim.sub',:'owner',false);
update djm.pkb_quote_reviews set status='returned',decided_by=:'owner',decided_at=now(),decision_note='Cek ulang oli'
where id='53000000-0000-4000-8000-0000000000a1';
select case when count(*) filter (where recipient_role='owner' and resolved_at is not null)=1
  and count(*) filter (where recipient_role='admin' and title='Penawaran dikembalikan Owner' and body like '%Cek ulang oli')=1
  then 'OK 22 penawaran dikembalikan → Admin, notifikasi Owner selesai' else 'GAGAL 22' end
from djm.notifications where entity_id='53000000-0000-4000-8000-0000000000a1';

select set_config('request.jwt.claim.sub',:'admin',false);
set session_replication_role=replica;
insert into djm.spareparts(id,sku,name,unit,active,master_status,procurement_method)
values ('53000000-0000-4000-8000-0000000000b1','SKU-053','Busi Uji','pcs',false,'draft','stock');
set session_replication_role=origin;
update djm.spareparts set master_status='pending' where id='53000000-0000-4000-8000-0000000000b1';
select case when count(*)=1 and bool_and(link='/lainnya/master-data/sparepart/53000000-0000-4000-8000-0000000000b1' and body='SKU-053 · Busi Uji')
  then 'OK 23 sparepart baru menunggu → Owner' else 'GAGAL 23' end from djm.notifications where entity_type='sparepart';

-- Pengadaan: diajukan Admin → Owner; disetujui → Admin.
insert into djm.procurement_requests(id,created_by) values ('53000000-0000-4000-8000-0000000000c1',:'admin');
insert into djm.procurement_versions(request_id,version,reason,estimated_amount,submitted_by)
values ('53000000-0000-4000-8000-0000000000c1',1,'Stok kampas rem habis',750000,:'admin');
select case when count(*)=1 and bool_and(title='Pengadaan menunggu ACC' and link='/pengadaan/53000000-0000-4000-8000-0000000000c1'
  and body like 'PR-% · Stok kampas rem habis · Rp. 750.000') then 'OK 23a pengadaan menunggu ACC → Owner' else 'GAGAL 23a' end
from djm.notifications where entity_type='procurement_request';
select set_config('request.jwt.claim.sub',:'owner',false);
update djm.procurement_versions set status='approved',decided_by=:'owner',decided_at=now(),budget=700000,buyer_id=:'admin',receiver_id=:'admin'
where request_id='53000000-0000-4000-8000-0000000000c1';
select case when count(*) filter (where recipient_role='admin' and body like '%Anggaran Rp. 700.000')=1
  and count(*) filter (where recipient_role='owner' and resolved_at is not null)=1
  then 'OK 23b pengadaan disetujui → Admin' else 'GAGAL 23b' end from djm.notifications where entity_type='procurement_request';

-- Barang non-stok dan harga jasa: Owner diarahkan ke /persetujuan, Admin ke halaman PKB.
select set_config('request.jwt.claim.sub',:'admin',false);
select id as job from djm.service_jobs where service_order_id=:'pkb' limit 1 \gset
insert into djm.pkb_non_stock_items(id,job_id,label,unit,qty,proposed_price,created_by)
values ('53000000-0000-4000-8000-0000000000d1',:'job','Selang radiator','pcs',1,85000,:'admin');
select set_config('request.jwt.claim.sub',:'owner',false);
update djm.pkb_non_stock_items set state='authorized',selling_price=90000,authorized_by=:'owner',authorized_at=now()
where id='53000000-0000-4000-8000-0000000000d1';
select case when count(*) filter (where recipient_role='owner' and link='/persetujuan' and resolved_at is not null)=1
  and count(*) filter (where recipient_role='admin' and link='/servis/'||:'pkb' and body like 'Selang radiator · % · Rp. 90.000')=1
  then 'OK 23c barang non-stok: Owner → ACC → Admin' else 'GAGAL 23c' end from djm.notifications where entity_type='pkb_non_stock_item';
insert into djm.service_catalog(id,code,name) values ('53000000-0000-4000-8000-0000000000e1','JS-053','Spooring');
select set_config('request.jwt.claim.sub',:'admin',false);
insert into djm.pkb_service_price_requests(id,job_id,service_id,requested_by)
values ('53000000-0000-4000-8000-0000000000e2',:'job','53000000-0000-4000-8000-0000000000e1',:'admin');
select set_config('request.jwt.claim.sub',:'owner',false);
update djm.pkb_service_price_requests set status='rejected',decided_by=:'owner',decided_at=now(),reason='Pakai tarif umum'
where id='53000000-0000-4000-8000-0000000000e2';
select case when count(*) filter (where recipient_role='owner' and title='Harga jasa perlu ditetapkan' and resolved_at is not null)=1
  and count(*) filter (where recipient_role='admin' and body like 'Spooring · % · Pakai tarif umum')=1
  then 'OK 23d harga jasa: Owner → tolak → Admin' else 'GAGAL 23d' end from djm.notifications where entity_type='pkb_service_price_request';

-- Trigger hanya melihat perubahan status; tagihan, pengadaan, non-stok, harga jasa memakai pola yang sama.
select case when count(*)=7 then 'OK 24 tujuh trigger notifikasi terpasang' else 'GAGAL 24 '||count(*) end
from pg_trigger where tgname like 'notify\_%' and not tgisinternal;

-- Antrean push untuk Edge Function (service_role).
set role service_role;
select case when (public.djm_push_init_vapid(repeat('A',87),repeat('b',43)))->>'public'=repeat('A',87)
  and (public.djm_push_init_vapid(repeat('C',87),repeat('d',43)))->>'public'=repeat('A',87)
  then 'OK 25 kunci VAPID dibuat sekali, tidak tertimpa' else 'GAGAL 25' end;
select jsonb_array_length(public.djm_push_claim(50)) as claimed \gset
select case when :claimed>=3 then 'OK 26 Edge Function mengambil antrean ('||:claimed||')' else 'GAGAL 26' end;
select case when jsonb_array_length(public.djm_push_claim(50))=0 then 'OK 27 antrean yang sedang dikirim tidak diambil ganda' else 'GAGAL 27' end;
reset role;
select d.notification_id as n1, d.subscription_id as s1 from djm.push_deliveries d join djm.push_subscriptions s on s.id=d.subscription_id
  where s.user_agent='Owner HP' limit 1 \gset
select d.notification_id as n2, d.subscription_id as s2 from djm.push_deliveries d join djm.push_subscriptions s on s.id=d.subscription_id
  where s.user_agent='Admin HP' limit 1 \gset
set role service_role;
select public.djm_push_report(jsonb_build_array(
  jsonb_build_object('notification_id',:'n1','subscription_id',:'s1','ok',true),
  jsonb_build_object('notification_id',:'n2','subscription_id',:'s2','ok',false,'gone',true)));
reset role;
select case when (select status from djm.push_deliveries where notification_id=:'n1' and subscription_id=:'s1')='sent'
  and not exists (select 1 from djm.push_subscriptions where user_agent='Admin HP')
  then 'OK 28 terkirim dicatat; langganan kedaluwarsa (410) dihapus' else 'GAGAL 28' end;
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select case when public.djm_push_public_key()=repeat('A',87) then 'OK 29 kunci publik tersedia untuk klien' else 'GAGAL 29' end;
select case when public.djm_delete_push_subscription(:'ep'||'owner')=1 then 'OK 30 berhenti berlangganan' else 'GAGAL 30' end;
reset role;
