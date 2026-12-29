-- Uji lokal kandidat 071 (jasa di luar Master diketik di PKB). Urutan: 001–071, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '96000000-0000-4000-8000-0000000000a1'
\set admin '96000000-0000-4000-8000-0000000000a2'
\set pkb '96000000-0000-4000-8000-0000000000b1'
\set pkb2 '96000000-0000-4000-8000-0000000000b2'
\set jasa '96000000-0000-4000-8000-0000000000d1'
create schema u; grant usage on schema u to authenticated;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('96000000-0000-4000-8000-0000000000c1','Pelanggan uji');
insert into djm.vehicle_brands(id,name) values ('96000000-0000-4000-8000-000000000008','Pabrikan uji');
insert into djm.vehicle_models(id,brand_id,name) values ('96000000-0000-4000-8000-000000000009','96000000-0000-4000-8000-000000000008','Model uji');
insert into djm.vehicles(id,current_plate,brand_id,model_id,production_year)
 select ('96000000-0000-4000-8000-0000000000e'||n)::uuid,'B '||n||' UJI','96000000-0000-4000-8000-000000000008','96000000-0000-4000-8000-000000000009',2020 from generate_series(1,2) n;
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
 select ('96000000-0000-4000-8000-0000000000e'||n)::uuid,'96000000-0000-4000-8000-0000000000c1',now()-interval '1 day' from generate_series(1,2) n;
insert into djm.service_orders(id,order_number,customer_id,vehicle_id) values
 (:'pkb','PKB-96-1','96000000-0000-4000-8000-0000000000c1','96000000-0000-4000-8000-0000000000e1'),
 (:'pkb2','PKB-96-2','96000000-0000-4000-8000-0000000000c1','96000000-0000-4000-8000-0000000000e2');
insert into djm.service_catalog(id,name,is_active,general_tariff) values (:'jasa','Ganti kampas',true,100000);

create function u.act(r text) returns text language sql as $$select set_config('request.jwt.claim.sub','96000000-0000-4000-8000-0000000000'||case r when 'owner' then 'a1' else 'a2' end,false)$$;
create function u.sc(i uuid) returns djm.service_catalog language sql security definer as $$select * from djm.service_catalog where id=i$$;
create function u.jv(j uuid) returns int language sql security definer as $$select row_version from djm.service_jobs where id=j$$;
create function u.est(j uuid) returns uuid language sql security definer as $$select id from djm.estimate_versions where workshop_job_id=j and status<>'superseded'$$;
create function u.price(j uuid) returns numeric language sql security definer as $$select unit_price from djm.estimate_lines where estimate_id=u.est(j)$$;
create function u.open_notif(i uuid) returns bigint language sql security definer as $$select count(*) from djm.notifications where entity_id=i and kind='pkb_service' and recipient_role='owner' and resolved_at is null$$;
create function u.rec(p uuid,s uuid) returns uuid language sql volatile as $$
 select (public.djm_save_workshop_record_plan(p,gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id',s)),array[]::text[])->'job_ids'->>0)::uuid$$;
create function u.issue(p uuid,j uuid,s uuid,price numeric) returns jsonb language sql volatile as $$
 select public.djm_issue_pkb_estimate(p,j,u.jv(j),u.est(j),gen_random_uuid(),'whatsapp',null,jsonb_build_array(jsonb_build_object('kind','labor','ref',s,'qty',1,'expected_price',price)))$$;
grant execute on all functions in schema u to authenticated;

set role authenticated;
select u.act('admin') \g /dev/null
\echo '--- Admin mengetik jasa'
select public.djm_save_pkb_service(:'pkb','96000000-0000-4000-8000-000000000101','  Las   knalpot ',150000)->>'id' as las \gset
select case when (s).name='Las knalpot' and (s).master_status='pending' and (s).general_tariff=150000 and (s).proposed_by=:'admin' and u.open_notif(:'las')=1
  then 'OK 1 jasa tersimpan untuk PKB ini dan Owner diberi tahu' else 'GAGAL 1' end from (select u.sc(:'las') s) x;
select case when public.djm_save_pkb_service(:'pkb','96000000-0000-4000-8000-000000000101','Las knalpot',150000)->>'id'=:'las' and (u.sc(:'las')).pricing_version=1
  then 'OK 2 simpan ulang tidak menggandakan' else 'GAGAL 2' end;
select case when public.djm_list_service_catalog()::text not like '%knalpot%' and public.djm_list_pkb_services(:'pkb')->0->>'id'=:'las'
  and public.djm_list_pkb_services(:'pkb2')='[]' then 'OK 3 hanya terlihat di PKB asalnya' else 'GAGAL 3' end;
\echo '4 nama yang sudah ada di Master (harus ditolak)'
select public.djm_save_pkb_service(:'pkb',gen_random_uuid(),'GANTI KAMPAS',1000);
\echo '5 harga nol (harus ditolak)'
select public.djm_save_pkb_service(:'pkb',gen_random_uuid(),'Jasa gratis',0);

\echo '--- Dipakai di PKB'
select u.rec(:'pkb',:'las') as j \gset
select u.issue(:'pkb',:'j',:'las',150000) \g /dev/null
select case when u.price(:'j')=150000 then 'OK 6 jasa manual langsung bisa ditawarkan' else 'GAGAL 6' end;
select case when public.djm_save_pkb_service(:'pkb',gen_random_uuid(),'las knalpot',175000)->>'id'=:'las' and (u.sc(:'las')).general_tariff=175000 and u.price(:'j')=150000
  then 'OK 7 harga diganti tanpa mengubah penawaran yang sudah terbit' else 'GAGAL 7' end;
\echo '8 dicatat di PKB lain (harus ditolak)'
select u.rec(:'pkb2',:'las');
select u.rec(:'pkb2',:'jasa') as j2 \gset
\echo '9 ditawarkan di PKB lain (harus ditolak)'
select u.issue(:'pkb2',:'j2',:'las',175000);
\echo '10 Admin memasukkan ke Master (harus ditolak)'
select public.djm_review_pkb_service(:'las',gen_random_uuid(),2,true);

\echo '--- Keputusan Owner'
select public.djm_save_pkb_service(:'pkb',gen_random_uuid(),'Kuras tangki',90000)->>'id' as kuras \gset
select u.act('owner') \g /dev/null
select case when public.djm_owner_inbox_count()=jsonb_array_length(public.djm_owner_inbox_links())
  and (select count(*) from jsonb_array_elements(public.djm_owner_inbox_links()) x where x->>'kind'='pkb_service')=2 then 'OK 11 masuk kotak Persetujuan' else 'GAGAL 11' end;
\echo '12 versi lama (harus ditolak)'
select public.djm_review_pkb_service(:'las',gen_random_uuid(),1,true);
select public.djm_review_pkb_service(:'las',gen_random_uuid(),2,true) \g /dev/null
select case when public.djm_list_service_catalog()::text like '%Las knalpot%' and u.open_notif(:'las')=0 then 'OK 13 diterima dan masuk Master' else 'GAGAL 13' end;
select u.issue(:'pkb2',:'j2',:'las',175000) \g /dev/null
select case when u.price(:'j2')=175000 then 'OK 14 bisa dipakai PKB lain setelah masuk Master' else 'GAGAL 14' end;
select public.djm_review_pkb_service(:'kuras',gen_random_uuid(),1,false) \g /dev/null
select case when public.djm_list_service_catalog()::text not like '%Kuras%' and public.djm_list_pkb_services(:'pkb')->0->>'id'=:'kuras' and u.open_notif(:'kuras')=0
  then 'OK 15 khusus PKB tetap bisa dipakai di sana' else 'GAGAL 15' end;
select u.issue(:'pkb',u.rec(:'pkb',:'kuras'),:'kuras',90000) \g /dev/null
\echo '16 diputuskan dua kali (harus ditolak)'
select public.djm_review_pkb_service(:'kuras',gen_random_uuid(),2,true);
select case when (u.sc(:'jasa')).master_status='active' and (u.sc(:'jasa')).general_tariff=100000 and (u.sc(:'jasa')).pricing_version=1 then 'OK 17 jasa lama tidak berubah' else 'GAGAL 17' end;
reset role;
set role anon;
\echo '18 tanpa login (harus ditolak)'
select public.djm_list_pkb_services(:'pkb');
reset role;
