-- Uji lokal kandidat 072 (tambahan lisan) dan 073 (pemasok HMID). Urutan: 001–073, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '93000000-0000-4000-8000-0000000000a1'
\set admin '93000000-0000-4000-8000-0000000000a2'
\set pkb '93000000-0000-4000-8000-0000000000b1'
\set pkb2 '93000000-0000-4000-8000-0000000000b2'
\set jasa '93000000-0000-4000-8000-0000000000d1'
create schema u; grant usage on schema u to authenticated;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('93000000-0000-4000-8000-0000000000c1','Pelanggan uji');
insert into djm.vehicle_brands(id,name) values ('93000000-0000-4000-8000-000000000008','Pabrikan uji');
insert into djm.vehicle_models(id,brand_id,name) values ('93000000-0000-4000-8000-000000000009','93000000-0000-4000-8000-000000000008','Model uji');
insert into djm.vehicles(id,current_plate,brand_id,model_id,production_year)
 select ('93000000-0000-4000-8000-0000000000e'||n)::uuid,'B '||n||' UJI','93000000-0000-4000-8000-000000000008','93000000-0000-4000-8000-000000000009',2020 from generate_series(1,2) n;
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
 select ('93000000-0000-4000-8000-0000000000e'||n)::uuid,'93000000-0000-4000-8000-0000000000c1',now()-interval '1 day' from generate_series(1,2) n;
insert into djm.service_orders(id,order_number,customer_id,vehicle_id) values
 (:'pkb','PKB-93-1','93000000-0000-4000-8000-0000000000c1','93000000-0000-4000-8000-0000000000e1'),
 (:'pkb2','PKB-93-2','93000000-0000-4000-8000-0000000000c1','93000000-0000-4000-8000-0000000000e2');
insert into djm.service_catalog(id,name,is_active,general_tariff) values (:'jasa','Ganti kampas',true,100000);

create function u.act(r text) returns text language sql as $$select set_config('request.jwt.claim.sub','93000000-0000-4000-8000-0000000000'||case r when 'owner' then 'a1' else 'a2' end,false)$$;
create function u.jv(j uuid) returns int language sql security definer as $$select row_version from djm.service_jobs where id=j$$;
create function u.est(j uuid) returns uuid language sql security definer as $$select id from djm.estimate_versions where workshop_job_id=j and status<>'superseded'$$;
create function u.line(j uuid) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=u.est(j)$$;
create function u.rec(p uuid) returns uuid language sql volatile as $$
 select (public.djm_save_workshop_record_plan(p,gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],jsonb_build_array(jsonb_build_object('service_id','93000000-0000-4000-8000-0000000000d1')),array[]::text[])->'job_ids'->>0)::uuid$$;
create function u.verbal(p uuid,j uuid,key uuid,nama text,price numeric default 100000,ver int default null,extra jsonb default '[]') returns uuid language sql volatile as $$
 select (public.djm_issue_pkb_verbal_quote(p,j,coalesce(ver,u.jv(j)),key,nama,'phone',null,jsonb_build_array(
  jsonb_build_object('kind','labor','ref','93000000-0000-4000-8000-0000000000d1','qty',1,'expected_price',price))||extra)->>'id')::uuid$$;
create function u.issue(p uuid,j uuid) returns jsonb language sql volatile as $$
 select public.djm_issue_pkb_estimate(p,j,u.jv(j),u.est(j),gen_random_uuid(),'whatsapp',null,'[{"kind":"labor","ref":"93000000-0000-4000-8000-0000000000d1","qty":1,"expected_price":100000}]')$$;
create function u.job(j uuid) returns djm.service_jobs language sql security definer as $$select * from djm.service_jobs where id=j$$;
create function u.ok(j uuid) returns jsonb language sql volatile as $$
 select public.djm_record_pkb_estimate_decision((select service_order_id from u.job(j)),u.line(j),gen_random_uuid(),'approved','phone',clock_timestamp(),null)$$;
create function u.state(e uuid) returns text language sql security definer as $$
 select concat_ws('|',e.status,e.verbal_approver,count(d.id),min(d.evidence_reference),min(d.channel),bool_and(d.recorded_by='93000000-0000-4000-8000-0000000000a2'),
  (select count(*) from djm.pkb_quote_review_items i where i.estimate_id=e.id),
  (select count(*) from djm.notifications n where n.entity_id=e.id and n.kind='verbal_addition' and n.recipient_role='owner' and not n.action_required))
 from djm.estimate_versions e join djm.estimate_lines l on l.estimate_id=e.id left join djm.pkb_estimate_decisions d on d.line_id=l.id where e.id=$1 group by e.id$$;
create function u.selesai(p uuid,j uuid) returns text language sql volatile as $$
 select public.djm_save_service_job(p,gen_random_uuid(),'start',j,u.jv(j),null,null,null);
 select public.djm_complete_pkb_job(p,gen_random_uuid(),j,u.jv(j),u.est(j),'selesai','[]')->>'status'$$;
create function u.siapkan(j uuid) returns void language sql volatile as $$
 select public.djm_save_workshop_task((select service_order_id from u.job(j)),gen_random_uuid(),'assign_job',j,u.jv(j),array['93000000-0000-4000-8000-0000000000a9']::uuid[],null)$$;
grant execute on all functions in schema u to authenticated;
insert into djm.mechanics(id,name) values ('93000000-0000-4000-8000-0000000000a9','Budi');

-- Pekerjaan utama disetujui lewat alur biasa, lalu ACC Owner diwajibkan untuk penawaran berikutnya.
update djm.pkb_quote_review_settings set required=false;
set role authenticated;
select u.act('admin') \g /dev/null
select u.rec(:'pkb') as j \gset
\echo '1 PKB belum punya pekerjaan disetujui (harus ditolak)'
select u.verbal(:'pkb',:'j',gen_random_uuid(),'Pak Budi');
select u.issue(:'pkb',:'j') \g /dev/null
select u.ok(:'j') \g /dev/null
reset role; update djm.pkb_quote_review_settings set required=true,enabled_at=clock_timestamp(); set role authenticated;

\echo '--- Tambahan lisan'
select u.rec(:'pkb') as j2 \gset
select u.jv(:'j2') as v2 \gset
\echo '2 tanpa nama penyetuju (harus ditolak)'
select u.verbal(:'pkb',:'j2',gen_random_uuid(),'  ');
\echo '3 harga berbeda dari Master (harus ditolak)'
select u.verbal(:'pkb',:'j2',gen_random_uuid(),'Pak Budi',90000);
select u.verbal(:'pkb',:'j2','97000000-0000-4000-8000-000000000101',' Pak Budi ',100000,:'v2') as e2 \gset
select case when u.state(:'e2')='accepted|Pak Budi|1|Disetujui lisan oleh Pak Budi|phone|t|0|1'
  then 'OK 4 langsung disetujui, tercatat nama, kanal, dan admin; Owner diberi tahu tanpa antrean ACC' else 'GAGAL 4 '||u.state(:'e2') end;
select case when u.verbal(:'pkb',:'j2','97000000-0000-4000-8000-000000000101',' Pak Budi ',100000,:'v2')=:'e2' and u.state(:'e2') like '%|0|1'
  then 'OK 5 simpan ulang tidak menggandakan' else 'GAGAL 5' end;
\echo '6 pekerjaan yang sudah punya penawaran (harus ditolak)'
select u.verbal(:'pkb',:'j2',gen_random_uuid(),'Pak Budi');
\echo '7 PKB lain yang belum disetujui (harus ditolak)'
select u.rec(:'pkb2') as lain \gset
select u.verbal(:'pkb2',:'lain',gen_random_uuid(),'Pak Budi');
select u.rec(:'pkb') as j3 \gset
select public.djm_save_pkb_non_stock(:'pkb',:'j3',null,null,gen_random_uuid(),'add','{"label":"Klip","unit":"pcs","qty":"2","proposed_cost":"10000","proposed_price":"12000"}')->>'id' as klip \gset
select u.verbal(:'pkb',:'j3',gen_random_uuid(),'Ibu Sari',100000,null,jsonb_build_array(jsonb_build_object('kind','non_stock','ref',:'klip','qty',2,'expected_price',12000))) as e3 \gset
select case when u.state(:'e3') like 'accepted|Ibu Sari|2|%' then 'OK 8 jasa dan barang manual sekaligus' else 'GAGAL 8' end;

\echo '--- Alur biasa tetap menunggu Owner'
select u.rec(:'pkb') as j4 \gset
select u.issue(:'pkb',:'j4') as x \g /dev/null
\echo '9 keputusan sebelum ACC Owner (harus ditolak)'
select u.ok(:'j4');
select u.issue(:'pkb',:'j2') \g /dev/null
\echo '10 revisi setelah tambahan lisan kembali menunggu Owner (harus ditolak)'
select u.ok(:'j2');

\echo '--- Tagihan'
reset role; update djm.pkb_quote_review_settings set required=false; set role authenticated;
select u.rec(:'pkb2') as m2 \gset
select u.issue(:'pkb2',:'lain'), u.ok(:'lain') \g /dev/null
select u.siapkan(:'lain'), u.siapkan(:'m2') \g /dev/null
select u.verbal(:'pkb2',:'m2',gen_random_uuid(),'Pak Budi') \g /dev/null
select u.selesai(:'pkb2',:'lain'), u.selesai(:'pkb2',:'m2') \g /dev/null
select case when public.djm_get_pkb_final_bill(:'pkb2')->'preview'->>'subtotal'='200000.00' then 'OK 11 tambahan lisan ikut tagihan' else 'GAGAL 11 '||(public.djm_get_pkb_final_bill(:'pkb2'))::text end;
select public.djm_submit_pkb_final_bill(:'pkb2',gen_random_uuid())->>'id' as bill \gset
select u.act('owner') \g /dev/null
select public.djm_decide_pkb_final_bill(:'pkb2',:'bill',gen_random_uuid(),'approved','[]',null,null,null) \g /dev/null
select u.act('admin') \g /dev/null
\echo '12 setelah tagihan di-ACC (harus ditolak)'
select u.rec(:'pkb2');

\echo '--- 073 dan hak akses'
reset role;
select case when s.name='Hyundai Motor Indonesia' then 'OK 13 daftar HMID terhubung ke pemasoknya' else 'GAGAL 13' end from djm.price_list_profiles p left join djm.suppliers s on s.id=p.supplier_id where p.brand='HMID';
select case when count(*)=2 then 'OK 14 pemasok MANDO dan HMI-QP tidak berubah' else 'GAGAL 14' end from djm.price_list_profiles p join djm.suppliers s on s.id=p.supplier_id where s.name='PT Cakra Indonesia Autopart';
set role anon;
\echo '15 tanpa login (harus ditolak)'
select public.djm_issue_pkb_verbal_quote(null,null,null,null,null,null,null,null);
reset role;
