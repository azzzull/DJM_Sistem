-- Uji lokal kandidat 056 (status pengerjaan per pekerjaan).
-- Urutan: migration 001–056 pada database lokal sekali pakai, lalu file ini. Bukan untuk produksi.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '56000000-0000-4000-8000-0000000000a1'
\set admin '56000000-0000-4000-8000-0000000000a2'
\set pkb '56000000-0000-4000-8000-0000000000b1'
\set job1 '56000000-0000-4000-8000-0000000000d1'
\set job2 '56000000-0000-4000-8000-0000000000d2'
\set job3 '56000000-0000-4000-8000-0000000000d3'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 (:'owner','Owner Uji','owner',true),(:'admin','Admin Satu','admin',true);
insert into djm.customers(id,name) values ('56000000-0000-4000-8000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('56000000-0000-4000-8000-0000000000e1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 (:'pkb','PKB-T56','56000000-0000-4000-8000-0000000000c1','56000000-0000-4000-8000-0000000000e1','in_progress');
insert into djm.service_jobs(id,service_order_id,description,status,created_at,started_at,estimate_line_id,task_mechanics_defined) values
 (:'job1',:'pkb','Ganti kampas rem','in_progress',now()-interval '3 min',now(),'56000000-0000-4000-8000-0000000000f1',true),
 (:'job2',:'pkb','Ganti oli','planned',now()-interval '2 min',null,null,true),
 (:'job3',:'pkb','Servis AC','in_progress',now()-interval '1 min',now(),'56000000-0000-4000-8000-0000000000f3',true);
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
-- 1. Admin menandai pekerjaan menunggu sparepart; PKB ikut Menunggu sparepart.
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000101',:'job1',1,'waiting_parts','Kampas belum datang');
reset role;
select case when j.work_state='waiting_parts' and j.work_state_note='Kampas belum datang' and j.row_version=2
  and s.current_status='waiting_parts'
  and (select note from djm.service_job_events where job_id=:'job1' and job_version=2 and kind='progress')
    ='Status: Menunggu sparepart — Kampas belum datang'
  then 'OK 1 menunggu sparepart tercatat, riwayat progres, PKB Menunggu sparepart' else 'GAGAL 1' end
from djm.service_jobs j join djm.service_orders s on s.id=j.service_order_id where j.id=:'job1';
set role authenticated;
-- 2. Retry dengan kunci sama mengembalikan hasil yang sama tanpa riwayat baru.
select case when (public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000101',:'job1',1,'waiting_parts','Kampas belum datang')->>'version')='2'
  then 'OK 2 retry idempoten' else 'GAGAL 2' end;
reset role;
select case when count(*)=1 then 'OK 2b tidak ada riwayat ganda' else 'GAGAL 2b' end
from djm.service_job_events where job_id=:'job1' and kind='progress';
set role authenticated;
\echo --- 3 kunci sama untuk perubahan lain (harus 22023)
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000101',:'job1',1,'on_hold','Lain');
\echo --- 4 versi basi (harus 40001)
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000104',:'job1',1,'on_hold','Antre lift');
\echo --- 5 Ditunda tanpa catatan (harus 22023)
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000105',:'job1',2,'on_hold','  ');
\echo --- 6 pekerjaan belum dimulai (harus 23514)
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000106',:'job2',1,'waiting_parts',null);
\echo --- 7 status tidak berubah (harus 22023)
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000107',:'job1',2,'waiting_parts','Kampas belum datang');
-- 8. Owner menandai pekerjaan lain Ditunda dengan catatan; daftar status memuat keduanya.
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000108',:'job3',1,'on_hold','Menunggu lift kosong');
select case when jsonb_array_length(r)=2 and r->0->>'job_id'=:'job1' and r->0->>'work_state'='waiting_parts'
  and r->1->>'work_state'='on_hold' and r->1->>'note'='Menunggu lift kosong' and r->1->>'updated_by'='Owner Uji'
  and (r->1->>'version')::int=2
  then 'OK 8 Ditunda dengan catatan dan daftar status' else 'GAGAL 8 '||r::text end
from public.djm_list_service_job_states(:'pkb') r;
-- 9. Kembali Sedang dikerjakan: status tunda dilepas, PKB kembali Sedang dikerjakan.
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000109',:'job1',2,'working',null);
reset role;
select case when j.work_state is null and j.work_state_note is null and s.current_status='in_progress'
  then 'OK 9 kembali dikerjakan, PKB in_progress' else 'GAGAL 9 '||coalesce(j.work_state,'-')||' '||s.current_status end
from djm.service_jobs j join djm.service_orders s on s.id=j.service_order_id where j.id=:'job1';
-- 10. Pekerjaan selesai melepas status tunda otomatis.
update djm.service_jobs set status='completed', completed_at=now(), row_version=row_version+1 where id=:'job3';
select case when work_state is null and work_state_note is null then 'OK 10 selesai melepas status tunda' else 'GAGAL 10' end
from djm.service_jobs where id=:'job3';
-- 11. Hak akses.
select case when has_function_privilege('authenticated','public.djm_set_service_job_state(uuid,uuid,uuid,integer,text,text)','execute')
  and not has_function_privilege('anon','public.djm_set_service_job_state(uuid,uuid,uuid,integer,text,text)','execute')
  and has_function_privilege('authenticated','public.djm_list_service_job_states(uuid)','execute')
  and not has_function_privilege('anon','public.djm_list_service_job_states(uuid)','execute')
  and not has_function_privilege('authenticated','djm.derive_pkb_status(uuid)','execute')
  then 'OK 11 hak akses' else 'GAGAL 11' end;
-- 12. Constraint menolak status tunda pada pekerjaan yang belum dimulai.
\echo --- 12 status tunda pada pekerjaan planned (harus 23514)
update djm.service_jobs set work_state='on_hold', work_state_note='x', work_state_at=now(), work_state_by=:'admin' where id=:'job2';
-- 13. PKB ditutup.
update djm.service_orders set current_status='cancelled' where id=:'pkb';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 13 PKB ditutup (harus 23514)
select public.djm_set_service_job_state(:'pkb','56000000-0000-4000-8000-000000000113',:'job1',3,'on_hold','x');
reset role;
