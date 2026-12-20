\set ON_ERROR_STOP 0
set session_replication_role = replica;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000a1','o@x'),('00000000-0000-0000-0000-0000000000a2','a@x'),('00000000-0000-0000-0000-0000000000a3','n@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 ('00000000-0000-0000-0000-0000000000a1','Owner Uji','owner',true),('00000000-0000-0000-0000-0000000000a2','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('00000000-0000-0000-0000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('00000000-0000-0000-0000-0000000000f1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id) values ('00000000-0000-0000-0000-0000000000b1','PKB-T1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1');
insert into djm.service_jobs(id,service_order_id,description,created_at) values
 ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000b1','Ganti oli',now()),
 ('00000000-0000-0000-0000-0000000000d2','00000000-0000-0000-0000-0000000000b1','Servis rem',now());
set session_replication_role = origin;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false);
select '1 owner nyalakan syarat' t, public.djm_set_pkb_quote_owner_review(true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',false);
select '2 admin tidak boleh ubah syarat' t, public.djm_set_pkb_quote_owner_review(false);
reset role;
set session_replication_role = replica;
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,total_estimate) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000b1',1,'00000000-0000-0000-0000-0000000000d1','sent',now(),'whatsapp',100000),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000b1',2,'00000000-0000-0000-0000-0000000000d2','sent',now(),'whatsapp',50000);
insert into djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-0000000000a9','00000000-0000-0000-0000-0000000000e1','labor','Jasa',1,100000,'jasa'),
 ('00000000-0000-0000-0000-0000000000aa','00000000-0000-0000-0000-0000000000e2','labor','Jasa',1,50000,'jasa');
set session_replication_role = origin;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',false);
select '3 sebelum diajukan' t, public.djm_get_pkb_quote_review('00000000-0000-0000-0000-0000000000b1');
select '4 admin ajukan' t, public.djm_submit_pkb_quote_review('00000000-0000-0000-0000-0000000000b1','10000000-0000-4000-8000-000000000001','{00000000-0000-0000-0000-0000000000e1,00000000-0000-0000-0000-0000000000e2}');
select '5 ulang kunci sama (replay)' t, public.djm_submit_pkb_quote_review('00000000-0000-0000-0000-0000000000b1','10000000-0000-4000-8000-000000000001','{00000000-0000-0000-0000-0000000000e1,00000000-0000-0000-0000-0000000000e2}');
select '6 ajukan lagi kunci baru (harus 40001)' t, public.djm_submit_pkb_quote_review('00000000-0000-0000-0000-0000000000b1','10000000-0000-4000-8000-000000000002','{00000000-0000-0000-0000-0000000000e1}');
reset role;
select id as rid from djm.pkb_quote_reviews limit 1 \gset
set role authenticated;
select '7 non-staf' t; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a3',false);
select public.djm_get_pkb_quote_review('00000000-0000-0000-0000-0000000000b1');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',false);
select '8 admin tidak boleh putuskan' t, public.djm_decide_pkb_quote_review('00000000-0000-0000-0000-0000000000b1',:'rid','10000000-0000-4000-8000-000000000003','approved',null,null,null);
reset role;
\echo --- 9 keputusan pelanggan sebelum ACC Owner (harus DJ090)
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values ('00000000-0000-0000-0000-0000000000a9','approved','whatsapp',now(),now(),'00000000-0000-0000-0000-0000000000a2');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false);
select '10 diskon > subtotal' t, public.djm_decide_pkb_quote_review('00000000-0000-0000-0000-0000000000b1',:'rid','10000000-0000-4000-8000-000000000004','approved','amount',150001,null);
select '11 persen 101' t, public.djm_decide_pkb_quote_review('00000000-0000-0000-0000-0000000000b1',:'rid','10000000-0000-4000-8000-000000000005','approved','percent',101,null);
select '12 kembalikan tanpa alasan' t, public.djm_decide_pkb_quote_review('00000000-0000-0000-0000-0000000000b1',:'rid','10000000-0000-4000-8000-000000000006','returned',null,null,null);
select '13 setujui diskon 10 persen' t, public.djm_decide_pkb_quote_review('00000000-0000-0000-0000-0000000000b1',:'rid','10000000-0000-4000-8000-000000000007','approved','percent',10,'ok');
select '14 putuskan lagi (40001)' t, public.djm_decide_pkb_quote_review('00000000-0000-0000-0000-0000000000b1',:'rid','10000000-0000-4000-8000-000000000008','approved',null,null,null);
select '15 baca sesudah' t, public.djm_get_pkb_quote_review('00000000-0000-0000-0000-0000000000b1');
reset role;
\echo --- 16 keputusan pelanggan sesudah ACC (harus lolos)
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values ('00000000-0000-0000-0000-0000000000a9','approved','whatsapp',now(),now(),'00000000-0000-0000-0000-0000000000a2') returning outcome;
\echo --- 17 syarat mati: keputusan tanpa review lolos
update djm.pkb_quote_review_settings set required=false;
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values ('00000000-0000-0000-0000-0000000000aa','rejected','whatsapp',now(),now(),'00000000-0000-0000-0000-0000000000a2') returning outcome;
select grand_total,discount_amount,status from djm.pkb_quote_reviews;
select action from djm.audit_logs where action like 'pkb_quote%' order by id;
