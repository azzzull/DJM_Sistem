-- Uji lokal kandidat 048 di atas 001–047. Jalankan pada database lokal sekali pakai, bukan produksi.
-- Baris berawalan "OK" adalah pemeriksaan yang lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set pkb '00000000-0000-0000-0000-0000000000b1'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x'),('00000000-0000-0000-0000-0000000000a3','n@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('00000000-0000-0000-0000-0000000000c1','Budi'),('00000000-0000-0000-0000-0000000000c2','Sari');
insert into djm.vehicles(id) values ('00000000-0000-0000-0000-0000000000f1'),('00000000-0000-0000-0000-0000000000f2');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id) values
 (:'pkb','PKB-T1','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000f1'),
 ('00000000-0000-0000-0000-0000000000b2','PKB-T2','00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000f2');
insert into djm.service_jobs(id,service_order_id,description,created_at) values
 ('00000000-0000-0000-0000-0000000000d1',:'pkb','Ganti oli',now()-interval '2 min'),
 ('00000000-0000-0000-0000-0000000000d2',:'pkb','Servis rem',now()-interval '1 min');
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select 'OK 1 owner nyalakan syarat ACC' t, public.djm_set_pkb_quote_owner_review(true);
select set_config('request.jwt.claim.sub',:'admin',false);
reset role;

\echo --- 2 penawaran v1 dua pekerjaan otomatis masuk satu antrean ACC Owner
begin;
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,created_by) values
 ('00000000-0000-0000-0000-0000000000e1',:'pkb',1,'00000000-0000-0000-0000-0000000000d1','sent',now(),'whatsapp',:'admin'),
 ('00000000-0000-0000-0000-0000000000e2',:'pkb',2,'00000000-0000-0000-0000-0000000000d2','sent',now(),'whatsapp',:'admin');
set local session_replication_role = replica;
insert into djm.estimate_lines(id,estimate_id,item_type,description,sparepart_id,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-0000000000e1','labor','Jasa ganti oli',null,1,100000,'jasa'),
 ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-0000000000e1','part','Oli 1 L','00000000-0000-0000-0000-0000000000aa',2,50000,'botol'),
 ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-0000000000e2','labor','Jasa servis rem',null,1,80000,'jasa');
set local session_replication_role = origin;
update djm.estimate_versions set total_estimate=200000 where id='00000000-0000-0000-0000-0000000000e1';
update djm.estimate_versions set total_estimate=80000 where id='00000000-0000-0000-0000-0000000000e2';
commit;
select case when count(*)=1 and min(subtotal)=280000 and min(status)='pending' then 'OK 2 satu review pending 280000' else 'GAGAL 2' end
from djm.pkb_quote_reviews where service_order_id=:'pkb';

\echo --- 3 revisi v2 pekerjaan rem menggantikan v1 di antrean
begin;
update djm.estimate_versions set status='superseded' where id='00000000-0000-0000-0000-0000000000e2';
insert into djm.estimate_versions(id,service_order_id,version_no,workshop_job_id,status,sent_at,sent_channel,created_by) values
 ('00000000-0000-0000-0000-0000000000e3',:'pkb',3,'00000000-0000-0000-0000-0000000000d2','sent',now(),'whatsapp',:'admin');
set local session_replication_role = replica;
insert into djm.estimate_lines(id,estimate_id,item_type,description,qty,unit_price,quoted_unit) values
 ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-0000000000e3','labor','Jasa servis rem',1,70000,'jasa');
set local session_replication_role = origin;
update djm.estimate_versions set total_estimate=70000 where id='00000000-0000-0000-0000-0000000000e3';
commit;
select case when r.subtotal=270000 and (select array_agg(estimate_id order by estimate_id) from djm.pkb_quote_review_items where review_id=r.id)
  = '{00000000-0000-0000-0000-0000000000e1,00000000-0000-0000-0000-0000000000e3}'::uuid[] then 'OK 3 antrean e1+e3 subtotal 270000' else 'GAGAL 3' end
from djm.pkb_quote_reviews r where r.service_order_id=:'pkb';
select id as rid from djm.pkb_quote_reviews where service_order_id=:'pkb' \gset

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select 'OK 4 baca review (unsubmitted harus kosong)' t, jsonb_array_length(r->'unsubmitted') unsubmitted, r->'auto_submit' auto
from public.djm_get_pkb_quote_review(:'pkb') r;
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- 5 overload keputusan 047 dicabut (harus permission denied)
select public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000001','approved',null,null,null);
\echo --- 6 diskon item melebihi nilai item (harus ditolak)
select public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000002','approved',
  '[{"line_id":"00000000-0000-0000-0000-000000000012","amount":"100000.01"}]',null,null,null);
\echo --- 7 diskon item untuk baris di luar review (v1 rem yang digantikan, harus ditolak)
select public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000003','approved',
  '[{"line_id":"00000000-0000-0000-0000-000000000021","amount":"1000"}]',null,null,null);
\echo --- 8 dikembalikan dengan diskon (harus ditolak)
select public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000004','returned',
  '[{"line_id":"00000000-0000-0000-0000-000000000012","amount":"1000"}]',null,null,'kurang');
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 9 admin memutuskan (harus 42501)
select public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000005','approved','[]',null,null,null);
select set_config('request.jwt.claim.sub',:'owner',false);
select case when r->>'grand_total'='234000.00' and r->>'line_discount_amount'='10000.00' and r->>'discount_amount'='36000.00'
  then 'OK 10 setujui diskon oli 10000 + 10% = total 234000' else 'GAGAL 10 '||r::text end
from public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000006','approved',
  '[{"line_id":"00000000-0000-0000-0000-000000000012","amount":"10000"}]','percent',10,'ok') r;
select case when r->>'grand_total'='234000.00' then 'OK 11 replay kunci sama' else 'GAGAL 11' end
from public.djm_decide_pkb_quote_review(:'pkb',:'rid','20000000-0000-4000-8000-000000000006','approved',
  '[{"line_id":"00000000-0000-0000-0000-000000000012","amount":"10000"}]','percent',10,'ok') r;
select case when jsonb_array_length(r->'reviews'->0->'line_discounts')=1 then 'OK 12 baca diskon item' else 'GAGAL 12' end
from public.djm_get_pkb_quote_review(:'pkb') r;
reset role;

\echo --- 13 keputusan pelanggan: jasa oli & oli disetujui, rem ditolak
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-000000000011','approved','whatsapp',now(),now(),:'admin'),
 ('00000000-0000-0000-0000-000000000031','rejected','whatsapp',now(),now(),:'admin');
set session_replication_role = replica; -- lewati pemeriksaan fitment untuk SKU fiktif
insert into djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by) values
 ('00000000-0000-0000-0000-000000000012','approved','whatsapp',now(),now(),:'admin');
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select 'OK 14 tandai rem lain kali' t, public.djm_defer_pkb_estimate_line(:'pkb','30000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000031',current_date+30,'Kampas masih 30%');
\echo --- 15 tandai lagi (harus 40001)
select public.djm_defer_pkb_estimate_line(:'pkb','30000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000031',null,null);
\echo --- 16 tunda item yang disetujui (harus ditolak)
select public.djm_defer_pkb_estimate_line(:'pkb','30000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000011',null,null);
\echo --- 17 tanggal pengingat lampau (harus ditolak)
select public.djm_defer_pkb_estimate_line(:'pkb','30000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000031',current_date-1,null);
select case when jsonb_array_length(r->'items')=1 and r->'items'->0->>'quoted_amount'='70000.00' then 'OK 18 daftar lain kali kendaraan' else 'GAGAL 18 '||r::text end
from public.djm_list_vehicle_deferred_recommendations('00000000-0000-0000-0000-0000000000f1',false) r;
\echo --- 19 tagihan sebelum pekerjaan selesai (harus jobs_not_completed)
select public.djm_submit_pkb_final_bill(:'pkb','40000000-0000-4000-8000-000000000001');
reset role;

\echo --- 20 pekerjaan selesai; oli keluar 2 lalu retur 1 (bersih 1)
set session_replication_role = replica;
update djm.service_jobs set status='completed',started_at=created_at,completed_at=now(),task_mechanics_defined=true,
  estimate_line_id=case id when '00000000-0000-0000-0000-0000000000d1'::uuid then '00000000-0000-0000-0000-000000000011'::uuid
    else '00000000-0000-0000-0000-000000000031'::uuid end where service_order_id=:'pkb';
insert into djm.pkb_stock_events(id,line_id,original_issue_id,movement_id,qty,recorded_by,recorded_at,note,mechanics) values
 ('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000012',null,gen_random_uuid(),2,:'admin',now(),null,'[]'),
 ('00000000-0000-0000-0000-000000000052','00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000051',gen_random_uuid(),1,:'admin',now(),'utuh','[]');
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when p->>'subtotal'='150000.00' and p->>'suggested_line_discount'='5000.00' and p->>'suggested_order_discount'='14500.00'
  and jsonb_array_length(p->'lines')=2 and r->>'ready'='true' then 'OK 21 pratinjau 150000, diskon item 5000 (prorata), total 14500'
  else 'GAGAL 21 '||r::text end
from public.djm_get_pkb_final_bill(:'pkb') r, lateral (select r->'preview' p) x;
select case when r->>'grand_total'='130500.00' then 'OK 22 ajukan tagihan aktual 130500' else 'GAGAL 22 '||r::text end
from public.djm_submit_pkb_final_bill(:'pkb','40000000-0000-4000-8000-000000000002') r;
\echo --- 23 ajukan lagi (harus 40001)
select public.djm_submit_pkb_final_bill(:'pkb','40000000-0000-4000-8000-000000000003');
reset role;
select id as bid from djm.pkb_final_bills where service_order_id=:'pkb' \gset
set role authenticated;
\echo --- 24 admin menyetujui tagihan (harus 42501)
select public.djm_decide_pkb_final_bill(:'pkb',:'bid','50000000-0000-4000-8000-000000000001','approved','[]',null,null,null);
reset role;

\echo --- 25 pemakaian berubah setelah diajukan: owner menyetujui (harus bill_stale)
set session_replication_role = replica;
insert into djm.pkb_stock_events(id,line_id,original_issue_id,movement_id,qty,recorded_by,recorded_at,note,mechanics) values
 ('00000000-0000-0000-0000-000000000053','00000000-0000-0000-0000-000000000012',null,gen_random_uuid(),1,:'admin',now(),null,'[]');
set session_replication_role = origin;
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_decide_pkb_final_bill(:'pkb',:'bid','50000000-0000-4000-8000-000000000002','approved','[]',null,null,null);
reset role;
set session_replication_role = replica;
insert into djm.pkb_stock_events(id,line_id,original_issue_id,movement_id,qty,recorded_by,recorded_at,note,mechanics) values
 ('00000000-0000-0000-0000-000000000054','00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000053',gen_random_uuid(),1,:'admin',now(),'utuh','[]');
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- 26 diskon total melebihi sisa (harus ditolak)
select public.djm_decide_pkb_final_bill(:'pkb',:'bid','50000000-0000-4000-8000-000000000003','approved','[]','amount',150000.01,null);
select case when r->>'grand_total'='120000.00' then 'OK 27 owner setujui: diskon item dihapus, diskon total 30000 = 120000' else 'GAGAL 27 '||r::text end
from public.djm_decide_pkb_final_bill(:'pkb',:'bid','50000000-0000-4000-8000-000000000004','approved','[]','amount',30000,'ok') r;
select case when b->>'status'='approved' and b->'lines'->0->>'discount'='0.00' then 'OK 28 baca tagihan disetujui' else 'GAGAL 28 '||b::text end
from public.djm_get_pkb_final_bill(:'pkb') r, lateral (select r->'bills'->0 b) x;
reset role;
select id as did from djm.pkb_deferred_recommendations limit 1 \gset
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- 29 tutup lain kali dengan PKB kendaraan lain (harus ditolak)
select public.djm_close_deferred_recommendation(:'did','60000000-0000-4000-8000-000000000001','done','00000000-0000-0000-0000-0000000000b2',null);
select 'OK 30 abaikan rekomendasi' t, public.djm_close_deferred_recommendation(:'did','60000000-0000-4000-8000-000000000002','dismissed',null,'Pelanggan tidak berminat');
select case when jsonb_array_length(r->'items')=0 then 'OK 31 daftar terbuka kosong' else 'GAGAL 31' end
from public.djm_list_vehicle_deferred_recommendations('00000000-0000-0000-0000-0000000000f1',false) r;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a3',false);
\echo --- 32 non-staf membaca tagihan (harus ditolak)
select public.djm_get_pkb_final_bill(:'pkb');
reset role;
\echo --- 33 tabel internal tidak dapat dibaca langsung oleh authenticated (harus permission denied)
set role authenticated;
select count(*) from djm.pkb_final_bills;
reset role;
select string_agg(action,', ' order by id) audit from djm.audit_logs where action like 'pkb_%';
