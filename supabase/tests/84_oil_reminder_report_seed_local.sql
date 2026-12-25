-- Fixture kandidat 059: dijalankan pada database lokal 001–058 SEBELUM 059, agar pencatatan pekerjaan lama ikut diuji.
set session_replication_role = replica;
insert into auth.users(id,email) values ('59000000-0000-4000-8000-0000000000a1','o@x'),('59000000-0000-4000-8000-0000000000a2','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 ('59000000-0000-4000-8000-0000000000a1','Owner Uji','owner',true),('59000000-0000-4000-8000-0000000000a2','Admin Satu','admin',true);
insert into djm.customers(id,name,whatsapp_phone,phone) values
 ('59000000-0000-4000-8000-0000000000c1','Budi','0812-3456-7890',null),('59000000-0000-4000-8000-0000000000c2','Sari',null,'021');
insert into djm.vehicles(id,current_plate,make,model) values
 ('59000000-0000-4000-8000-0000000000e1','B 1 OLI','Kia','Rio'),('59000000-0000-4000-8000-0000000000e2','B 2 OLI','Kia','Carnival'),
 ('59000000-0000-4000-8000-0000000000e3','B 3 OLI','Hyundai','Avega');
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) values
 ('59000000-0000-4000-8000-0000000000e1','59000000-0000-4000-8000-0000000000c1','2026-01-01'),
 ('59000000-0000-4000-8000-0000000000e2','59000000-0000-4000-8000-0000000000c2','2026-01-01'),
 ('59000000-0000-4000-8000-0000000000e3','59000000-0000-4000-8000-0000000000c2','2026-01-01');
insert into djm.service_catalog(id,code,name,default_selling_price) values
 ('59000000-0000-4000-8000-0000000000d1','JAS-000001','Ganti Oli',50000),('59000000-0000-4000-8000-0000000000d2','JAS-000002','Tune Up',90000);
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 ('59000000-0000-4000-8000-0000000000b1','PKB-T591','59000000-0000-4000-8000-0000000000c1','59000000-0000-4000-8000-0000000000e1','in_progress'),
 ('59000000-0000-4000-8000-0000000000b2','PKB-T592','59000000-0000-4000-8000-0000000000c2','59000000-0000-4000-8000-0000000000e2','in_progress');
insert into djm.estimate_versions(id,service_order_id,version_no,status,workshop_job_id)
 select ('59000000-0000-4000-8000-0000000001a'||n)::uuid,('59000000-0000-4000-8000-0000000000b'||case when n<=2 then 1 else 2 end)::uuid,n,'accepted',
   ('59000000-0000-4000-8000-0000000002a'||n)::uuid from generate_series(1,5) n;
-- 1: oli PKB 1 (selesai lama) · 2: tune up PKB 1 (selesai) · 3: oli PKB 2 (berjalan) · 4: oli ditolak PKB 2 (berjalan) · 5: oli kedua PKB 2
insert into djm.estimate_lines(id,estimate_id,item_type,description,service_catalog_id,qty,unit_price)
 select ('59000000-0000-4000-8000-0000000003a'||n)::uuid,('59000000-0000-4000-8000-0000000001a'||n)::uuid,'labor','Jasa '||n,
   ('59000000-0000-4000-8000-0000000000d'||case when n=2 then 2 else 1 end)::uuid,1,50000 from generate_series(1,5) n;
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by)
 select ('59000000-0000-4000-8000-0000000003a'||n)::uuid,case when n=4 then 'rejected' else 'approved' end,'whatsapp',now(),now(),
   '59000000-0000-4000-8000-0000000000a2' from generate_series(1,5) n;
-- Selesai 30 Agustus 2026 pukul 23.30 UTC = 31 Agustus WIB.
insert into djm.service_jobs(id,service_order_id,description,status,created_at,started_at,completed_at,estimate_line_id,mechanic_assignment_id)
 select ('59000000-0000-4000-8000-0000000002a'||n)::uuid,('59000000-0000-4000-8000-0000000000b'||case when n<=2 then 1 else 2 end)::uuid,'Kerja '||n,
   case when n<=2 then 'completed' else 'in_progress' end,'2026-08-30 20:00Z','2026-08-30 21:00Z',case when n<=2 then timestamptz '2026-08-30 23:30Z' end,
   ('59000000-0000-4000-8000-0000000003a'||n)::uuid,gen_random_uuid() from generate_series(1,5) n;
set session_replication_role = origin;
