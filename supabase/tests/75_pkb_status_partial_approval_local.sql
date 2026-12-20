-- Uji lokal kandidat 050 (di atas 049). Jalankan pada database sekali pakai: psql -h 127.0.0.1 -f ...
\set ON_ERROR_STOP 0
set session_replication_role = replica;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000a1','o@x'),('00000000-0000-0000-0000-0000000000a2','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 ('00000000-0000-0000-0000-0000000000a1','Owner Uji','owner',true),('00000000-0000-0000-0000-0000000000a2','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('00000000-0000-0000-0000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('00000000-0000-0000-0000-0000000000f1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 ('00000000-0000-0000-0000-0000000000b1','PKB-S1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1','diagnosing'),
 ('00000000-0000-0000-0000-0000000000b2','PKB-S2','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1','diagnosing'),
 ('00000000-0000-0000-0000-0000000000b3','PKB-S3','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1','received');
insert into djm.service_jobs(id,service_order_id,description,created_at) values
 ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000b1','Ganti oli',now()),
 ('00000000-0000-0000-0000-0000000000d2','00000000-0000-0000-0000-0000000000b2','Rem',now()),
 ('00000000-0000-0000-0000-0000000000d3','00000000-0000-0000-0000-0000000000b3','Tune up',now());
-- PKB-S3: data lama sebelum 049 (penawaran terkirim, status tertinggal 'received'), dibuat tanpa trigger.
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,total_estimate) values
 ('00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000b3',1,'00000000-0000-0000-0000-0000000000d3','sent',now(),'whatsapp',50000);
insert into djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-0000000000c3','00000000-0000-0000-0000-0000000000e3','labor','Jasa',1,50000,'jasa');
set session_replication_role = origin;

insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,total_estimate) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000b1',1,'00000000-0000-0000-0000-0000000000d1','sent',now(),'whatsapp',120000),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000b2',1,'00000000-0000-0000-0000-0000000000d2','sent',now(),'whatsapp',80000);
insert into djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-0000000000a9','00000000-0000-0000-0000-0000000000e1','labor','Jasa',1,100000,'jasa'),
 ('00000000-0000-0000-0000-0000000000aa','00000000-0000-0000-0000-0000000000e1','part','Filter',1,20000,'pcs'),
 ('00000000-0000-0000-0000-0000000000ab','00000000-0000-0000-0000-0000000000e2','labor','Rem',1,80000,'jasa');
select case when current_status='awaiting_customer_approval' then 'OK' else 'GAGAL' end||' 1 penawaran terkirim -> awaiting' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-0000000000a9','approved','phone',now()-interval '1 minute',now(),'00000000-0000-0000-0000-0000000000a2');
select case when current_status='awaiting_customer_approval' then 'OK' else 'GAGAL' end||' 2 satu item belum diputuskan -> awaiting' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-0000000000aa','rejected','phone',now()-interval '1 minute',now(),'00000000-0000-0000-0000-0000000000a2');
select case when current_status='approved' then 'OK' else 'GAGAL '||current_status end||' 3 sebagian disetujui, sisanya ditolak -> approved (050)' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-0000000000ab','rejected','phone',now()-interval '1 minute',now(),'00000000-0000-0000-0000-0000000000a2');
select case when current_status='awaiting_customer_approval' then 'OK' else 'GAGAL '||current_status end||' 4 semua ditolak -> tetap awaiting' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b2';
select case when current_status='received' then 'OK' else 'GAGAL' end||' 5 data lama belum disamakan' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b3';

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',false);
select '6 admin resync (harus ditolak)' t; select public.djm_resync_pkb_statuses();
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false);
select case when public.djm_resync_pkb_statuses()->>'changed'='1' then 'OK' else 'GAGAL' end||' 7 owner resync mengubah 1 PKB' t;
select case when public.djm_resync_pkb_statuses()->>'changed'='0' then 'OK' else 'GAGAL' end||' 8 resync kedua tidak mengubah apa pun' t;
reset role;
select case when current_status='awaiting_customer_approval' then 'OK' else 'GAGAL' end||' 9 data lama -> awaiting' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b3';

insert into djm.mechanics(id,name) values ('00000000-0000-0000-0000-0000000000e9','M');
insert into djm.mechanic_assignments(id,service_order_id,mechanic_id) values ('00000000-0000-0000-0000-0000000000e8','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000e9');
update djm.service_jobs set estimate_line_id='00000000-0000-0000-0000-0000000000a9', mechanic_assignment_id='00000000-0000-0000-0000-0000000000e8',
  status='in_progress', started_at=now() where id='00000000-0000-0000-0000-0000000000d1';
select case when current_status='in_progress' then 'OK' else 'GAGAL '||current_status end||' 10 pekerjaan dimulai -> in_progress' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
update djm.service_jobs set status='completed', completed_at=now() where id='00000000-0000-0000-0000-0000000000d1';
select case when current_status='ready_for_pickup' then 'OK' else 'GAGAL '||current_status end||' 11 semua selesai -> ready_for_pickup' t
  from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
select '12 events PKB-S1' t, string_agg(coalesce(previous_status,'-')||'>'||next_status, ', ' order by occurred_at)
  from djm.service_status_events where service_order_id='00000000-0000-0000-0000-0000000000b1';
