-- Uji lokal kandidat 059. Urutan: 001–058, 84_..._seed_local.sql, 059, lalu file ini, pada database sekali pakai.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '59000000-0000-4000-8000-0000000000a1'
\set admin '59000000-0000-4000-8000-0000000000a2'
\set v1 '59000000-0000-4000-8000-0000000000e1'
\set v2 '59000000-0000-4000-8000-0000000000e2'
\set v3 '59000000-0000-4000-8000-0000000000e3'
\set b1 '59000000-0000-4000-8000-0000000000b1'
\set b2 '59000000-0000-4000-8000-0000000000b2'
select (now() at time zone 'Asia/Jakarta')::date as today \gset

select case when count(*)=1 and min(last_actual_date)='2026-08-31' and min(maintenance_due_at)='2027-02-28' and min(contact_customer_id::text) like '%c1'
  then 'OK 1 pekerjaan lama: tanggal WIB, akhir bulan 31 Agu → 28 Feb, tune up tidak dihitung' else 'GAGAL 1' end from djm.maintenance_schedules;
-- Trigger lain pada service_jobs (stok, status PKB) diuji di 67/75; di sini dimatikan karena fixture minimal.
alter table djm.service_jobs disable trigger require_pkb_actual_before_complete;
alter table djm.service_jobs disable trigger pkb_non_stock_before_complete;
alter table djm.service_jobs disable trigger pkb_status_sync_jobs;
select set_config('request.jwt.claim.sub',:'admin',false);
update djm.service_jobs set status='completed',completed_at=now() where id='59000000-0000-4000-8000-0000000002a4';
select case when not exists(select 1 from djm.vehicle_maintenance_events where vehicle_id=:'v2') then 'OK 2 jasa oli yang ditolak pelanggan tidak mencatat event' else 'GAGAL 2' end;
update djm.service_jobs set status='completed',completed_at=now() where id='59000000-0000-4000-8000-0000000002a3';
update djm.service_jobs set status='completed',completed_at=now() where id='59000000-0000-4000-8000-0000000002a5';
select case when count(*)=1 and min(e.recorded_by::text)=:'admin' and min(s.maintenance_due_at)=(:'today'::date+interval '6 months')::date
  then 'OK 3 selesai → satu event per PKB dan jadwal +6 bulan' else 'GAGAL 3' end
from djm.vehicle_maintenance_events e join djm.maintenance_schedules s on s.latest_event_id=e.id where e.vehicle_id=:'v2';

set role authenticated;
select case when (r->'counts'->>'upcoming')::int=2 and r->'items'->0->>'wa_number'='6281234567890' and r->'items'->0->>'customer_name'='Budi'
  and r->'items'->1->'wa_number'='null'::jsonb and r->'items'->0->>'source'='djm' then 'OK 4 daftar: urut, nomor WA valid dinormalkan, nomor tidak valid kosong' else 'GAGAL 4 '||r::text end
from public.djm_list_oil_reminders('upcoming','',20,0) r;
select case when jsonb_array_length(r->'items')=1 then 'OK 5 cari plat tanpa spasi' else 'GAGAL 5' end from public.djm_list_oil_reminders('upcoming','b1oli',20,0) r;

-- Ganti oli di luar, tanggal lama → jatuh tempo; kunci sama tidak mencatat dua kali.
select case when (r->>'is_latest')::boolean and r->>'maintenance_due_at'='2026-07-15' then 'OK 6 kendaraan tanpa riwayat: event luar membuat jadwal' else 'GAGAL 6' end
from public.djm_record_external_oil_change(:'v3','2026-01-15','Info pelanggan',null,'59000000-0000-4000-8000-000000000101') r;
select case when (select count(*) from jsonb_array_elements(h->'events'))=1 then 'OK 7 kiriman ulang tidak menggandakan' else 'GAGAL 7' end
from public.djm_record_external_oil_change(:'v3','2026-01-15','Info pelanggan',null,'59000000-0000-4000-8000-000000000101') r, public.djm_get_oil_history(:'v3') h;
select case when not (r->>'is_latest')::boolean and r->>'last_actual_date'='2026-01-15' then 'OK 8 event luar yang lebih lama tidak menimpa jadwal' else 'GAGAL 8' end
from public.djm_record_external_oil_change(:'v3','2025-06-01',null,'phone','59000000-0000-4000-8000-000000000102') r;
\echo --- 9 tanggal masa depan (harus oil_date)
select public.djm_record_external_oil_change(:'v3',:'today'::date+1,null,null,'59000000-0000-4000-8000-000000000103');
select r->'items'->0->>'schedule_id' as sid,(r->'items'->0->>'version')::int as ver,
  case when (r->'counts'->>'due')::int=1 and (r->'items'->0->>'overdue')::boolean then 'OK 10 jatuh tempo dan terlambat' else 'GAGAL 10' end as t
from public.djm_list_oil_reminders('due','',20,0) r \gset
\echo :t
\echo --- 11 versi basi (harus oil_stale)
select public.djm_record_oil_followup(:'sid',:ver-1,'no_response');
\echo --- 12 belum mau tanpa tanggal (harus oil_date)
select public.djm_record_oil_followup(:'sid',:ver,'not_ready');
\echo --- 13 aktifkan pengingat yang masih aktif (harus oil_state)
select public.djm_record_oil_followup(:'sid',:ver,'reactivated');
select case when r->>'next_followup_at'=((:'today'::date+interval '6 months')::date)::text and r->>'maintenance_due_at'='2026-07-15' and r->>'last_actual_date'='2026-01-15'
  then 'OK 14 tidak menjawab: tunda 6 bulan, jatuh tempo dan tanggal oli tetap' else 'GAGAL 14' end
from public.djm_record_oil_followup(:'sid',:ver,'no_response') r;
select case when (r->'counts'->>'due')::int=0 and (r->'counts'->>'snoozed')::int=1 then 'OK 15 pindah ke Ditunda' else 'GAGAL 15' end from public.djm_list_oil_reminders('snoozed','',20,0) r;
select case when (r->>'new_version')::int=:ver+2 then 'OK 16 jangan diingatkan' else 'GAGAL 16' end from public.djm_record_oil_followup(:'sid',:ver+1,'opt_out','phone',null,'Tidak mau dihubungi') r;
select case when r->>'maintenance_due_at' is not null and (l->'counts'->>'inactive')::int=1 then 'OK 17 event baru tidak mengaktifkan pengingat nonaktif' else 'GAGAL 17' end
from public.djm_record_external_oil_change(:'v3','2026-03-31',null,null,'59000000-0000-4000-8000-000000000104') r, lateral (select public.djm_list_oil_reminders('inactive','',20,0) l) x;
select (h->'schedule'->>'version')::int as ver2 from public.djm_get_oil_history(:'v3') h \gset
\echo --- 18 tunda pengingat nonaktif (harus oil_state)
select public.djm_record_oil_followup(:'sid',:ver2,'no_response');
select case when r->>'next_followup_at'='2026-09-30' then 'OK 19 aktif kembali memakai jatuh tempo event terakhir (31 Mar → 30 Sep)' else 'GAGAL 19' end
from public.djm_record_oil_followup(:'sid',:ver2,'reactivated') r;
-- Koreksi dan pembatalan
select h->'events'->0->>'id' as ev from public.djm_get_oil_history(:'v3') h \gset
\echo --- 20 koreksi tanpa alasan (harus oil_input)
select public.djm_correct_oil_event(:'ev','2026-04-01','','59000000-0000-4000-8000-000000000105');
select case when r->>'maintenance_due_at'='2026-10-01' then 'OK 21 koreksi tanggal menghitung ulang jadwal' else 'GAGAL 21' end
from public.djm_correct_oil_event(:'ev','2026-04-01','Salah tanggal','59000000-0000-4000-8000-000000000105') r;
select case when r->>'maintenance_due_at'='2026-10-01' then 'OK 22 kiriman ulang koreksi aman' else 'GAGAL 22' end
from public.djm_correct_oil_event(:'ev','2026-04-01','Salah tanggal','59000000-0000-4000-8000-000000000105') r;
\echo --- 23 koreksi kedua atas catatan yang sudah dibatalkan (harus oil_stale)
select public.djm_correct_oil_event(:'ev','2026-04-02','Lagi','59000000-0000-4000-8000-000000000106');
select x->>'id' as ev2 from public.djm_get_oil_history(:'v3') h, jsonb_array_elements(h->'events') x where x->>'status'='confirmed' order by x->>'actual_date' desc limit 1 \gset
select case when r->>'last_actual_date'='2026-01-15' then 'OK 24 pembatalan kembali ke event sah sebelumnya' else 'GAGAL 24' end
from public.djm_correct_oil_event(:'ev2',null,'Ternyata belum ganti','59000000-0000-4000-8000-000000000107') r;
select case when jsonb_array_length(h->'events')=4 and jsonb_array_length(h->'followups')=4 and h->'followups'->0->>'actor'='Admin Satu'
  then 'OK 25 riwayat lengkap, termasuk yang dibatalkan' else 'GAGAL 25 '||h::text end from public.djm_get_oil_history(:'v3') h;

-- Penanda jasa
\echo --- 26 Admin menandai jasa (harus 42501)
select public.djm_set_oil_service('59000000-0000-4000-8000-0000000000d2',true);
\echo --- 27 Admin membuka laporan (harus 42501)
select public.djm_get_owner_report(:'today',:'today','day');
select case when r->>'role'='admin' and (r->>'oil_due')::int=1 and not r ? 'cash_today' and not r ? 'sales_today' and r ? 'low_stock'
  then 'OK 28 ringkasan Admin tanpa angka keuangan' else 'GAGAL 28 '||r::text end from public.djm_get_dashboard_summary() r;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_set_oil_service('59000000-0000-4000-8000-0000000000d2',true) as marked \gset
select case when jsonb_array_length(public.djm_list_oil_service_ids())=2 then 'OK 29 Owner menandai jasa' else 'GAGAL 29' end;
reset role;

-- Uang: DP kemarin malam WIB dan pelunasan hari ini, refund, nota langsung berdiskon.
set session_replication_role = replica;
select (:'today'::date::timestamp at time zone 'Asia/Jakarta') as midnight \gset
insert into djm.pkb_payments(service_order_id,kind,amount,method,received_by,received_at) values
 (:'b1','payment',40000,'cash',:'admin',:'midnight'::timestamptz-interval '1 second'),
 (:'b1','payment',70000,'cash',:'admin',:'midnight'::timestamptz),(:'b1','refund',10000,'cash',:'admin',:'midnight'::timestamptz+interval '1 minute');
insert into djm.pkb_receipts(service_order_id,bill_id,receipt_number,grand_total,paid_total,bill_snapshot,issued_by,issued_at)
 values (:'b1',gen_random_uuid(),'KW-T59',100000,100000,'{}',:'admin',:'midnight'::timestamptz+interval '1 minute');
insert into djm.counter_sales(status,subtotal,line_discount_amount,created_by,decided_by,decided_at,sale_number,payment_method,paid_by,paid_at)
 values ('paid',30000,5000,:'admin',:'owner',now(),'NT-T59','cash',:'admin',:'midnight'::timestamptz+interval '2 minute');
insert into djm.counter_sales(status,subtotal,created_by) values ('pending',12000,:'admin');
insert into djm.material_purchases(purchase_number,status,purchase_date,supplier_name,total,created_by,received_at,received_by)
 values ('BLJ-261225-001','received',:'today','Toko',15000,:'admin',now(),:'admin');
set session_replication_role = origin;
set role authenticated;
select case when r->'current'->>'sales'='125000.00' and r->'current'->>'cash'='85000.00' and r->'previous'->>'cash'='40000.00' and r->'previous'->>'sales'='0'
  and r->'current'->>'service_sales'='100000.00' and r->'current'->>'counter_sales'='25000.00' and r->'current'->>'purchases'='15000.00'
  then 'OK 30 penjualan dan uang masuk terpisah, batas hari WIB, refund, diskon, belanja' else 'GAGAL 30 '||r::text end from public.djm_get_owner_report(:'today',:'today','day') r;
select case when jsonb_array_length(r->'series')=7 and (select sum((d->>'sales')::numeric) from jsonb_array_elements(r->'series') d)=(r->'current'->>'sales')::numeric
  and (select sum((d->>'cash')::numeric) from jsonb_array_elements(r->'series') d)=(r->'current'->>'cash')::numeric
  and r->'services'->0->>'name'='Ganti Oli' and (r->'services'->0->>'count')::int=2
  then 'OK 31 seri harian berisi hari nol dan jumlahnya sama dengan total; jasa ditolak tidak dihitung' else 'GAGAL 31 '||r::text end
from public.djm_get_owner_report(:'today'::date-6,:'today','day') r;
\echo --- 32 periode terlalu panjang (harus 22023)
select public.djm_get_owner_report('2026-01-01','2026-12-31','day');
select date_trunc('year',:'today'::date)::date as jan1 \gset
select case when jsonb_array_length(r->'series')=extract(month from :'today'::date) and r->>'previous_from'=((:'jan1'::date-interval '1 year')::date)::text
  and (select sum((d->>'sales')::numeric) from jsonb_array_elements(r->'series') d)=(r->'current'->>'sales')::numeric
  and (select sum((d->>'cash')::numeric) from jsonb_array_elements(r->'series') d)=(r->'current'->>'cash')::numeric
  and (select sum((d->>'purchases')::numeric) from jsonb_array_elements(r->'series') d)=15000
  then 'OK 35 laporan tahunan per bulan cocok dengan total, pembanding tahun sebelumnya' else 'GAGAL 35 '||r::text end
from public.djm_get_owner_report(:'jan1',:'today','month') r;
\echo --- 36 lebih dari satu tahun (harus 22023)
select public.djm_get_owner_report('2025-01-01','2026-12-31','month');
select case when r->>'cash_today'='85000.00' and r->>'sales_today'='125000.00' and (r->>'approvals')::int=public.djm_owner_inbox_count()
  and r->'activities'->0->>'title'='Nota penjualan menunggu ACC' and not r ? 'low_stock' then 'OK 33 ringkasan Owner cocok dengan laporan dan kotak masuk' else 'GAGAL 33 '||r::text end
from public.djm_get_dashboard_summary() r;
reset role;
set role anon;
\echo --- 34 anon (harus permission denied, 3 kali)
select public.djm_get_dashboard_summary();
select public.djm_list_oil_reminders('due','',20,0);
select public.djm_get_owner_report(:'today',:'today','day');
reset role;
