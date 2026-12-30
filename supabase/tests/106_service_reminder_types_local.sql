-- Uji lokal kandidat 082. Urutan: 001–058, 84_..._seed_local.sql, 059–082, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '59000000-0000-4000-8000-0000000000a1'
\set admin '59000000-0000-4000-8000-0000000000a2'
\set v1 '59000000-0000-4000-8000-0000000000e1'
\set v3 '59000000-0000-4000-8000-0000000000e3'
\set oli '59000000-0000-4000-8000-0000000000d1'
select (now() at time zone 'Asia/Jakarta')::date as today \gset
select case when string_agg(maintenance_type||'='||last_actual_date||'>'||maintenance_due_at,' ' order by maintenance_type)
  ='engine_oil=2026-08-31>2027-02-28 tune_up=2026-08-31>2027-02-28' then 'OK 1 tune up lama ikut tercatat, jadwal oli tetap' else 'GAGAL 1' end from djm.maintenance_schedules;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false) \g /dev/null
select case when (public.djm_record_external_oil_change(:'v3','2024-02-29',null,null,'59000000-0000-4000-8000-000000000201','timing_belt')->>'maintenance_due_at')='2028-02-29'
  and (public.djm_record_external_oil_change(:'v3','2024-06-01',null,null,'59000000-0000-4000-8000-000000000202','power_steering')->>'maintenance_due_at')='2026-06-01'
  and (public.djm_record_external_oil_change(:'v3','2026-06-01',null,null,'59000000-0000-4000-8000-000000000203','brake')->>'maintenance_due_at')='2026-12-01'
  then 'OK 2 jarak 4 tahun, 2 tahun, dan 6 bulan' else 'GAGAL 2' end;
select case when (public.djm_record_external_oil_change(p_vehicle_id=>:'v3',p_actual_date=>'2026-08-01',p_note=>null,p_contact_method=>null,p_request_key=>'59000000-0000-4000-8000-000000000204')->>'maintenance_due_at')='2027-02-01'
  then 'OK 3 aplikasi versi lama tetap mencatat ganti oli' else 'GAGAL 3' end;
\echo --- kunci yang sama untuk jenis lain (harus ditolak)
select public.djm_record_external_oil_change(:'v3','2026-08-01',null,null,'59000000-0000-4000-8000-000000000204','brake');
\echo --- jenis tidak dikenal (harus ditolak)
select public.djm_record_external_oil_change(:'v3','2026-08-01',null,null,'59000000-0000-4000-8000-000000000205','aki');
select case when (select count(*) from jsonb_array_elements(public.djm_list_oil_reminders('due','',50,0,'all')->'items'))=
   (select count(*) filter (where d<=:'today'::date) from (values (date '2026-06-01'),('2026-12-01'),('2028-02-29'),('2027-02-01'),('2027-02-28'),('2027-02-28')) x(d))
  and not exists (select 1 from jsonb_array_elements(public.djm_list_oil_reminders('due','',50,0)->'items') i where i->>'maintenance_type'<>'engine_oil')
  and (public.djm_list_oil_reminders('due','',50,0,'power_steering')->'items'->0->>'maintenance_type')='power_steering'
  then 'OK 4 daftar semua, per jenis, dan bawaan ganti oli' else 'GAGAL 4' end;

-- Servis rem diulang: hanya jadwal rem yang bergeser.
select jsonb_object_agg(t,public.djm_get_oil_history(:'v3',t)->'schedule'->>'maintenance_due_at') as before from unnest(array['engine_oil','timing_belt','power_steering']) t \gset
select public.djm_record_external_oil_change(:'v3','2026-10-10',null,'phone','59000000-0000-4000-8000-000000000206','brake') \g /dev/null
select case when public.djm_get_oil_history(:'v3','brake')->'schedule'->>'maintenance_due_at'='2027-04-10'
  and :'before'::jsonb=(select jsonb_object_agg(t,public.djm_get_oil_history(:'v3',t)->'schedule'->>'maintenance_due_at') from unnest(array['engine_oil','timing_belt','power_steering']) t)
  and jsonb_array_length(public.djm_get_oil_history(:'v3','brake')->'followups')=1 and jsonb_array_length(public.djm_get_oil_history(:'v3')->'followups')=0
  then 'OK 5 servis ulang hanya menggeser jenis itu, riwayat kontak terpisah' else 'GAGAL 5' end;
select public.djm_get_oil_history(:'v3','brake')->'events'->0->>'id' as ev \gset
select case when public.djm_correct_oil_event(:'ev','2026-10-01','Salah tanggal','59000000-0000-4000-8000-000000000207')->>'maintenance_due_at'='2027-04-01'
  and public.djm_get_oil_history(:'v3')->'schedule'->>'last_actual_date'='2026-08-01' then 'OK 6 koreksi mengikuti jenis catatannya' else 'GAGAL 6' end;
select public.djm_get_oil_history(:'v3','brake')->'schedule'->>'schedule_id' as sid,public.djm_get_oil_history(:'v3','brake')->'schedule'->>'version' as ver \gset
select public.djm_record_oil_followup(:'sid',:ver,'opt_out') \g /dev/null
select case when public.djm_get_oil_history(:'v3','brake')->'schedule'->>'view'='inactive' and public.djm_get_oil_history(:'v3')->'schedule'->>'view'<>'inactive'
  then 'OK 7 berhenti diingatkan berlaku per jenis' else 'GAGAL 7' end;
select case when not exists (select 1 from jsonb_array_elements(public.djm_get_dashboard_summary()->'oil_items') i where i->>'maintenance_type' is null)
  and jsonb_array_length(public.djm_get_dashboard_summary()->'oil_items')=5 then 'OK 8 Beranda menyebut jenis' else 'GAGAL 8' end;
\echo --- Admin menandai jasa (harus ditolak)
select public.djm_set_service_maintenance_type(:'oli','brake');

-- Jasa yang baru ditandai setelah pekerjaannya selesai tetap membuat pengingat, sekali saja.
select set_config('request.jwt.claim.sub',:'owner',false) \g /dev/null
select public.djm_set_service_maintenance_type(:'oli','brake') \g /dev/null
select public.djm_set_service_maintenance_type(:'oli',null) \g /dev/null
select public.djm_set_service_maintenance_type(:'oli','brake') \g /dev/null
select case when jsonb_array_length(public.djm_get_oil_history(:'v1','brake')->'events')=1 and public.djm_get_oil_history(:'v1','brake')->'events'->0->>'pkb_number'='PKB-T591'
  and public.djm_list_service_maintenance_types()->>:'oli'='brake' and jsonb_array_length(public.djm_get_oil_history(:'v1')->'events')=1
  then 'OK 9 pekerjaan lama tercatat saat jasa ditandai, tidak ganda' else 'GAGAL 9' end;
\echo --- jenis tidak dikenal pada penanda (harus ditolak)
select public.djm_set_service_maintenance_type(:'oli','aki');
reset role;

-- Dua jenis dalam satu PKB (jasa rem dan tune up) → dua event.
alter table djm.service_jobs disable trigger require_pkb_actual_before_complete;
alter table djm.service_jobs disable trigger pkb_non_stock_before_complete;
alter table djm.service_jobs disable trigger pkb_status_sync_jobs;
insert into djm.estimate_lines(id,estimate_id,item_type,description,service_catalog_id,qty,unit_price)
 values ('59000000-0000-4000-8000-0000000003b3','59000000-0000-4000-8000-0000000001a3','labor','Tune up','59000000-0000-4000-8000-0000000000d2',1,50000);
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values ('59000000-0000-4000-8000-0000000003b3','approved','whatsapp',now(),now(),:'admin');
update djm.service_jobs set status='completed',completed_at=now() where id='59000000-0000-4000-8000-0000000002a3';
update djm.service_jobs set status='completed',completed_at=now() where id='59000000-0000-4000-8000-0000000002a5';
select case when string_agg(maintenance_type,',' order by maintenance_type)='brake,tune_up' then 'OK 10 dua jenis dalam satu PKB tercatat masing-masing sekali' else 'GAGAL 10 '||coalesce(string_agg(maintenance_type,','),'-') end
from djm.vehicle_maintenance_events where service_order_id='59000000-0000-4000-8000-0000000000b2';
set role anon;
\echo --- tanpa login (harus ditolak)
select public.djm_list_service_maintenance_types();
select public.djm_list_oil_reminders('due','',20,0,'all');
reset role;
