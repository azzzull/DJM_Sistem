-- Uji lokal kandidat 057 (rencana rekomendasi: jenis pekerjaan Master Jasa + komponen).
-- Urutan: migration 001–057 pada database lokal sekali pakai, lalu file ini. Bukan untuk produksi.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '57000000-0000-4000-8000-0000000000a1'
\set admin '57000000-0000-4000-8000-0000000000a2'
\set pkb '57000000-0000-4000-8000-0000000000b1'
\set pkb2 '57000000-0000-4000-8000-0000000000b2'
\set mech '57000000-0000-4000-8000-0000000000a9'
\set kaki '57000000-0000-4000-8000-0000000000d1'
\set mesin '57000000-0000-4000-8000-0000000000d2'
\set mati '57000000-0000-4000-8000-0000000000d3'
\set part1 '57000000-0000-4000-8000-0000000000e7'
\set part2 '57000000-0000-4000-8000-0000000000e8'
\set part3 '57000000-0000-4000-8000-0000000000e9'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 (:'owner','Owner Uji','owner',true),(:'admin','Admin Satu','admin',true);
insert into djm.mechanics(id,name,is_active) values (:'mech','Joko',true);
insert into djm.customers(id,name) values ('57000000-0000-4000-8000-0000000000c1','Budi');
insert into djm.vehicles(id) values ('57000000-0000-4000-8000-0000000000e1');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) values
 (:'pkb','PKB-T57','57000000-0000-4000-8000-0000000000c1','57000000-0000-4000-8000-0000000000e1','received'),
 (:'pkb2','PKB-T57B','57000000-0000-4000-8000-0000000000c1','57000000-0000-4000-8000-0000000000e1','in_progress');
insert into djm.service_catalog(id,code,name,default_selling_price,is_active) values
 (:'kaki','JAS-T1','Perbaikan kaki-kaki',350000,true),(:'mesin','JAS-T2','Perbaikan mesin',500000,true),
 (:'mati','JAS-T3','Jasa lama',100000,false);
insert into djm.sparepart_products(id,name,name_key,unit) values
 ('57000000-0000-4000-8000-0000000000f1','Tie rod','tie rod','pcs');
insert into djm.spareparts(id,sku,name,unit,product_id,display_name,active,master_status) values
 (:'part1','SKU-T1','Tie rod','pcs','57000000-0000-4000-8000-0000000000f1','Tie rod - 555',true,null),
 (:'part2','SKU-T2','Tie rod','pcs','57000000-0000-4000-8000-0000000000f1','Tie rod - Lama',false,null),
 (:'part3','SKU-T3','Tie rod','pcs','57000000-0000-4000-8000-0000000000f1','Tie rod - CTR',true,null);
set session_replication_role = origin;

set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
-- 1. Pengecekan dua rekomendasi: kaki-kaki (2 komponen master + 1 teks bebas) dan mesin (teks bebas).
select public.djm_save_workshop_record_plan(:'pkb','57000000-0000-4000-8000-000000000101','inspection',null,null,
  'Mobil limbung saat belok.',array[:'mech']::uuid[],
  jsonb_build_array(
    jsonb_build_object('service_id',:'kaki','finding','Tie rod oblak, bushing arm sobek',
      'parts',jsonb_build_array(jsonb_build_object('sparepart_id',:'part1','qty','2'),
        jsonb_build_object('sparepart_id',:'part3','qty','1'),jsonb_build_object('label','Bushing arm','qty','2'))),
    jsonb_build_object('service_id',:'mesin','finding','Oli bocor di head mesin',
      'parts',jsonb_build_array(jsonb_build_object('label','Packing head')))),
  array[]::text[]) as r1 \gset
reset role;
select case when jsonb_array_length((:'r1'::jsonb)->'job_ids')=2
  and (select string_agg(description,'|' order by created_at,id) from djm.service_jobs where service_order_id=:'pkb')
    in ('Perbaikan kaki-kaki|Perbaikan mesin','Perbaikan mesin|Perbaikan kaki-kaki')
  and (select findings from djm.diagnoses where service_order_id=:'pkb')
    = E'Mobil limbung saat belok.\n\n1. Perbaikan kaki-kaki: Tie rod oblak, bushing arm sobek\n2. Perbaikan mesin: Oli bocor di head mesin'
  and (select suspected_components from djm.workshop_records where id=((:'r1'::jsonb)->>'record_id')::uuid)
    = E'Perbaikan kaki-kaki: Tie rod - 555, Tie rod - CTR, Bushing arm\nPerbaikan mesin: Packing head'
  and (select count(*) from djm.workshop_job_plans)=2 and (select count(*) from djm.workshop_job_plan_parts)=4
  then 'OK 1 rekomendasi menjadi pekerjaan, temuan dan komponen tersusun' else 'GAGAL 1 '||:'r1' end;
set role authenticated;
-- 2. Retry dengan kunci sama: hasil sama, tanpa rencana ganda.
select case when public.djm_save_workshop_record_plan(:'pkb','57000000-0000-4000-8000-000000000101','inspection',null,null,
  'Mobil limbung saat belok.',array[:'mech']::uuid[],
  jsonb_build_array(
    jsonb_build_object('service_id',:'kaki','finding','Tie rod oblak, bushing arm sobek',
      'parts',jsonb_build_array(jsonb_build_object('sparepart_id',:'part1','qty','2'),
        jsonb_build_object('sparepart_id',:'part3','qty','1'),jsonb_build_object('label','Bushing arm','qty','2'))),
    jsonb_build_object('service_id',:'mesin','finding','Oli bocor di head mesin',
      'parts',jsonb_build_array(jsonb_build_object('label','Packing head')))),
  array[]::text[])=:'r1'::jsonb then 'OK 2 retry idempoten' else 'GAGAL 2' end;
reset role;
select case when (select count(*) from djm.workshop_job_plans)=2 then 'OK 2b tidak ada rencana ganda' else 'GAGAL 2b' end;
set role authenticated;
-- 3. Daftar rencana.
select case when jsonb_array_length(r)=2 and r->0->'service'->>'name'='Perbaikan kaki-kaki'
  and r->0->'service'->>'code'='JAS-T1' and r->0->>'finding'='Tie rod oblak, bushing arm sobek'
  and r->0->'parts'->0->>'sku'='SKU-T1' and r->0->'parts'->0->>'name'='Tie rod - 555' and r->0->'parts'->0->>'qty'='2.000'
  and r->0->'parts'->2->>'sparepart_id' is null and r->0->'parts'->2->>'name'='Bushing arm'
  and r->1->'parts'->0->>'qty'='1.000' and r->1->>'source'='inspection' and r->1->>'summary'='Mobil limbung saat belok.'
  then 'OK 3 daftar rencana' else 'GAGAL 3 '||r::text end
from public.djm_list_workshop_plans(:'pkb') r;
\echo --- 4 kunci sama untuk perubahan lain (harus 22023 workshop_request_mismatch)
select public.djm_save_workshop_record_plan(:'pkb','57000000-0000-4000-8000-000000000101','inspection',null,null,
  null,array[:'mech']::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'kaki','finding','Lain')),array[]::text[]);
\echo --- 5 jasa nonaktif (harus 22023 workshop_plan_service_invalid)
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000105','direct_request',null,null,
  null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'mati')),array[]::text[]);
\echo --- 6 sparepart nonaktif (harus 22023 workshop_plan_part_invalid)
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000106','direct_request',null,null,
  null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'kaki',
  'parts',jsonb_build_array(jsonb_build_object('sparepart_id',:'part2')))),array[]::text[]);
\echo --- 7 pengecekan tanpa deskripsi kerusakan (harus 22023)
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000107','inspection',null,null,
  null,array[:'mech']::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'kaki')),array[]::text[]);
\echo --- 8 komponen berisi SKU dan teks sekaligus / qty nol (harus 22023)
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000108','direct_request',null,null,
  null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'kaki',
  'parts',jsonb_build_array(jsonb_build_object('sparepart_id',:'part1','label','x')))),array[]::text[]);
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000118','direct_request',null,null,
  null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'kaki',
  'parts',jsonb_build_array(jsonb_build_object('label','Bearing','qty','0')))),array[]::text[]);
\echo --- 9 tanpa rekomendasi (harus 22023)
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000109','direct_request',null,null,
  null,array[]::uuid[],'[]'::jsonb,array[]::text[]);
-- 10. Permintaan langsung pelanggan saat pengerjaan: rencana tersimpan tanpa temuan.
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000110','direct_request',null,null,
  null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'mesin',
  'parts',jsonb_build_array(jsonb_build_object('sparepart_id',:'part1','qty','1.5')))),array[]::text[]) as r10 \gset
select case when jsonb_array_length(r)=1 and r->0->>'source'='direct_request' and r->0->>'finding' is null
  and r->0->'parts'->0->>'qty'='1.500'
  then 'OK 10 permintaan langsung dengan rencana' else 'GAGAL 10 '||r::text end
from public.djm_list_workshop_plans(:'pkb2') r;
reset role;
select case when (select suspected_components is null and diagnosis_id is null from djm.workshop_records
  where id=((:'r10'::jsonb)->>'record_id')::uuid) then 'OK 10b catatan 027 tetap tanpa temuan' else 'GAGAL 10b' end;
-- 11. Kegagalan di tengah membatalkan seluruh simpan (atomik): jasa nonaktif pada rekomendasi kedua.
select (select count(*) from djm.service_jobs) as jobs_before \gset
set role authenticated;
\echo --- 11 rekomendasi kedua tidak valid (harus 22023, tanpa pekerjaan baru)
select public.djm_save_workshop_record_plan(:'pkb2','57000000-0000-4000-8000-000000000111','direct_request',null,null,
  null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',:'kaki'),jsonb_build_object('service_id',:'mati')),array[]::text[]);
reset role;
select case when (select count(*) from djm.service_jobs)=:jobs_before then 'OK 11 atomik' else 'GAGAL 11' end;
-- 12. Hak akses dan RLS.
select case when has_function_privilege('authenticated','public.djm_save_workshop_record_plan(uuid,uuid,text,uuid,integer,text,uuid[],jsonb,text[])','execute')
  and not has_function_privilege('anon','public.djm_save_workshop_record_plan(uuid,uuid,text,uuid,integer,text,uuid[],jsonb,text[])','execute')
  and has_function_privilege('authenticated','public.djm_list_workshop_plans(uuid)','execute')
  and not has_function_privilege('anon','public.djm_list_workshop_plans(uuid)','execute')
  and not has_table_privilege('authenticated','djm.workshop_job_plans','select')
  and not has_table_privilege('authenticated','djm.workshop_job_plan_parts','select')
  and (select bool_and(relrowsecurity) from pg_class where oid in ('djm.workshop_job_plans'::regclass,'djm.workshop_job_plan_parts'::regclass))
  and (select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
    where proname in ('djm_save_workshop_record_plan','djm_list_workshop_plans'))
  then 'OK 12 hak akses' else 'GAGAL 12' end;
\echo --- 13 anon ditolak (harus 42501)
set role anon;
select public.djm_list_workshop_plans(:'pkb');
reset role;
