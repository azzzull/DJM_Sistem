\set ON_ERROR_STOP 0
set session_replication_role = replica;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000a1','o@x'),('00000000-0000-0000-0000-0000000000a2','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 ('00000000-0000-0000-0000-0000000000a1','Owner Uji','owner',true),('00000000-0000-0000-0000-0000000000a2','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('00000000-0000-0000-0000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('00000000-0000-0000-0000-0000000000f1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 ('00000000-0000-0000-0000-0000000000b1','PKB-T1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1','diagnosing'),
 ('00000000-0000-0000-0000-0000000000b2','PKB-T2','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1','received');
insert into djm.service_jobs(id,service_order_id,description,created_at) values
 ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000b1','Ganti oli',now());
set session_replication_role = origin;
select '0 awal' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,total_estimate) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000b1',1,'00000000-0000-0000-0000-0000000000d1','sent',now(),'whatsapp',100000);
insert into djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-0000000000a9','00000000-0000-0000-0000-0000000000e1','labor','Jasa',1,100000,'jasa'),
 ('00000000-0000-0000-0000-0000000000aa','00000000-0000-0000-0000-0000000000e1','part','Filter',1,20000,'pcs');
select '1 penawaran dibuat (awaiting)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-0000000000a9','approved','phone',now()-interval '1 minute',now(),'00000000-0000-0000-0000-0000000000a2');
select '2 satu item diputuskan (awaiting)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-0000000000aa','rejected','phone',now()-interval '1 minute',now(),'00000000-0000-0000-0000-0000000000a2');
select '3 ada yang ditolak (awaiting)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
update djm.estimate_versions set status='superseded' where id='00000000-0000-0000-0000-0000000000e1';
select '4 v1 digantikan tanpa v2 (diagnosing)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,total_estimate) values
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000b1',2,'00000000-0000-0000-0000-0000000000d1','sent',now(),'whatsapp',100000);
insert into djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-0000000000ab','00000000-0000-0000-0000-0000000000e2','labor','Jasa',1,100000,'jasa');
select '5 v2 dibuat (awaiting)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-0000000000ab','approved','phone',now()-interval '1 minute',now(),'00000000-0000-0000-0000-0000000000a2');
select '6 semua disetujui (approved)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
select '7 events' t, previous_status, next_status from djm.service_status_events where service_order_id='00000000-0000-0000-0000-0000000000b1' order by occurred_at;
select '8 PKB tanpa data tetap received' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b2';
-- scoped list + resync as roles
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',false);
select '9 admin resync ditolak' t; select public.djm_resync_pkb_statuses();
select '10 list active total' t, (public.djm_list_pkb_scoped('active'))->>'total';
select '11 list history total' t, (public.djm_list_pkb_scoped('history'))->>'total';
select '12 scope salah' t; select public.djm_list_pkb_scoped('x');
reset role;
update djm.service_orders set current_status='completed' where id='00000000-0000-0000-0000-0000000000b2';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',false);
select '13 history total (1)' t, (public.djm_list_pkb_scoped('history'))->>'total';
select '14 active total (1)' t, (public.djm_list_pkb_scoped('active'))->>'total';
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false);
select '15 owner resync' t, public.djm_resync_pkb_statuses();
reset role;
-- pekerjaan mulai dan selesai
update djm.service_orders set current_status='approved' where id='00000000-0000-0000-0000-0000000000b1';
insert into djm.mechanics(id,name) values ('00000000-0000-0000-0000-0000000000e9','M');
insert into djm.mechanic_assignments(id,service_order_id,mechanic_id) values ('00000000-0000-0000-0000-0000000000e8','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000e9');
update djm.service_jobs set estimate_line_id='00000000-0000-0000-0000-0000000000ab', mechanic_assignment_id='00000000-0000-0000-0000-0000000000e8', status='in_progress', started_at=now() where id='00000000-0000-0000-0000-0000000000d1';
select '16 dimulai (in_progress)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
update djm.service_orders set current_status='waiting_parts' where id='00000000-0000-0000-0000-0000000000b1';
update djm.service_jobs set status='in_progress' where id='00000000-0000-0000-0000-0000000000d1';
select '17 manual waiting_parts dipertahankan' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
update djm.service_jobs set status='completed', completed_at=now() where id='00000000-0000-0000-0000-0000000000d1';
select '18 semua selesai (ready_for_pickup)' t, current_status from djm.service_orders where id='00000000-0000-0000-0000-0000000000b1';
