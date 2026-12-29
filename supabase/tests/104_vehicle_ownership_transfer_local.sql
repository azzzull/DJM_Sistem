-- Uji lokal kandidat 080 (pindah tangan dan riwayat servis). Urutan: 001–080, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '98000000-0000-4000-8000-0000000000a1'
\set admin '98000000-0000-4000-8000-0000000000a2'
\set pkb '98000000-0000-4000-8000-0000000000b1'
\set jasa '98000000-0000-4000-8000-0000000000d1'
\set part '98000000-0000-4000-8000-0000000000f1'
create schema u; grant usage on schema u to authenticated;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('98000000-0000-4000-8000-0000000000c1','Pelanggan uji');
insert into djm.vehicle_brands(id,name) values ('98000000-0000-4000-8000-000000000008','Pabrikan uji');
insert into djm.vehicle_models(id,brand_id,name) values ('98000000-0000-4000-8000-000000000009','98000000-0000-4000-8000-000000000008','Model uji');
insert into djm.vehicles(id,current_plate,brand_id,model_id,production_year) values
 ('98000000-0000-4000-8000-0000000000e1','B 98 UJI','98000000-0000-4000-8000-000000000008','98000000-0000-4000-8000-000000000009',2020);
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) values
 ('98000000-0000-4000-8000-0000000000e1','98000000-0000-4000-8000-0000000000c1',now()-interval '1 day');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id) values
 (:'pkb','PKB-98-1','98000000-0000-4000-8000-0000000000c1','98000000-0000-4000-8000-0000000000e1');
insert into djm.service_catalog(id,name,is_active,general_tariff) values (:'jasa','Ganti kampas',true,100000);
insert into djm.mechanics(id,name) values ('98000000-0000-4000-8000-0000000000a9','Budi');
insert into djm.spareparts(id,sku,name,unit,active,master_status,selling_price,price_set_by,price_set_at,procurement_method)
values (:'part','SKU-98','Aki Uji','pcs',true,'active',50000,:'owner',now(),'stock');
select djm.apply_stock_delta(:'part',10,'opening_stock','spareparts',:'part','opening-98',:'owner') \g /dev/null
update djm.pkb_quote_review_settings set required=true,enabled_at=clock_timestamp()-interval '1 minute';

create function u.act(r text) returns text language sql as $$select set_config('request.jwt.claim.sub','98000000-0000-4000-8000-0000000000'||case r when 'owner' then 'a1' else 'a2' end,false)$$;
create function u.jv(j uuid) returns int language sql security definer as $$select row_version from djm.service_jobs where id=j$$;
create function u.line(e uuid) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=e$$;
create function u.v() returns int language sql security definer as $$select row_version from djm.vehicles where id='98000000-0000-4000-8000-0000000000e1'$$;
create function u.pindah(c text,ok boolean default true,v int default u.v()) returns jsonb language sql volatile as $$
 select public.djm_transfer_vehicle_ownership('98000000-0000-4000-8000-0000000000e1',v,('98000000-0000-4000-8000-0000000000'||c)::uuid,ok,'Jual beli, STNK dicocokkan')$$;
grant execute on all functions in schema u to authenticated;
update djm.customers set phone='0811',whatsapp_phone='0811' where id='98000000-0000-4000-8000-0000000000c1';
insert into djm.customers(id,name,is_active) values ('98000000-0000-4000-8000-0000000000c2','Pemilik baru',true),('98000000-0000-4000-8000-0000000000c3','Nonaktif',false);
update djm.service_orders set odometer_km=45200,complaint='Rem bunyi' where id=:'pkb';
insert into djm.maintenance_schedules(vehicle_id,next_followup_at,contact_customer_id) values
 ('98000000-0000-4000-8000-0000000000e1',current_date,'98000000-0000-4000-8000-0000000000c1');

set role authenticated;
select u.act('owner') \g /dev/null
select public.djm_set_owner_approval_skip(true) \g /dev/null
select u.act('admin') \g /dev/null
select public.djm_save_workshop_record_plan(:'pkb',gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],
 jsonb_build_array(jsonb_build_object('service_id',:'jasa')),array[]::text[])->'job_ids'->>0 as j \gset
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,
 jsonb_build_array(jsonb_build_object('kind','labor','ref',:'jasa','qty',1,'expected_price',100000)))->>'id' as e \gset
select public.djm_submit_pkb_quote_review(:'pkb',gen_random_uuid(),array[:'e']::uuid[]) \g /dev/null
select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0->>'id' as r \gset
select public.djm_decide_pkb_quote_review(:'pkb',:'r',gen_random_uuid(),'approved','[]','amount',10000,'Owner OK',array[:'e']::uuid[]) \g /dev/null
select public.djm_record_pkb_estimate_decision(:'pkb',u.line(:'e'),gen_random_uuid(),'approved','phone',clock_timestamp(),null) \g /dev/null
select public.djm_save_workshop_task(:'pkb',gen_random_uuid(),'assign_job',:'j',u.jv(:'j'),array['98000000-0000-4000-8000-0000000000a9']::uuid[],null) \g /dev/null
select public.djm_save_service_job(:'pkb',gen_random_uuid(),'start',:'j',u.jv(:'j'),null,null,null) \g /dev/null
select public.djm_complete_pkb_job(:'pkb',gen_random_uuid(),:'j',u.jv(:'j'),:'e','selesai','[]') \g /dev/null
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid()) \g /dev/null
select public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'id' as b \gset
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved','[]',null,null,'OK') \g /dev/null
\echo '1 PKB masih berjalan (harus 23514)'
select u.pindah('c2');
reset role;
update djm.service_orders set current_status='completed',completed_at=now() where id=:'pkb';
set role authenticated;
\echo '2 identitas belum dicocokkan (harus 22023)'
select u.pindah('c2',false);
\echo '3 pelanggan nonaktif (harus 23514)'
select u.pindah('c3');
\echo '4 data kendaraan sudah berubah (harus 40001)'
select u.pindah('c2',true,0);
select u.v() v0 \gset
select case when (u.pindah('c2')->>'row_version')::int=:v0+1 then 'OK 5 Admin memindahkan kepemilikan' else 'GAGAL 5' end;
select case when (u.pindah('c2',true,:v0)->>'row_version')::int=:v0+1 then 'OK 6 kirim ulang tidak mencatat dua kali' else 'GAGAL 6' end;
select case when jsonb_array_length(public.djm_list_customer_vehicles('98000000-0000-4000-8000-0000000000c1'))=0
 and jsonb_array_length(public.djm_list_customer_vehicles('98000000-0000-4000-8000-0000000000c2'))=1 then 'OK 7 pilihan kendaraan PKB mengikuti pemilik baru' else 'GAGAL 7' end;
select case when r->>'total'='1' and jsonb_array_length(r->'owners')=2 and r->'owners'->0->'valid_to'='null' and r->'owners'->1->>'valid_to' is not null
 and v->>'previous_owner'='true' and v->>'odometer_km'='45200' and v->>'complaint'='Rem bunyi' and v->'jobs'->0->>'done'='true'
 and v->'items'->0->>'description'='Ganti kampas' and v->'items'->0->>'service'='true' and (v->'items'->0->>'qty')::numeric=1 then 'OK 8 riwayat servis tetap ada untuk pemilik baru' else 'GAGAL 8 '||r::text end
 from (select r,r->'visits'->0 v from public.djm_get_vehicle_service_record('98000000-0000-4000-8000-0000000000e1') r) q;
select case when r !~ 'Pelanggan uji|0811|100000|price|amount|customer' then 'OK 9 nama, telepon, dan biaya pemilik lama tidak dikirim' else 'GAGAL 9' end
 from (select public.djm_get_vehicle_service_record('98000000-0000-4000-8000-0000000000e1')::text r) q;
\echo '10 kendaraan tidak dikenal (harus P0002)'
select public.djm_get_vehicle_service_record(gen_random_uuid());
reset role;
select case when (select customer_id from djm.service_orders where id=:'pkb')='98000000-0000-4000-8000-0000000000c1'
 and (select contact_customer_id from djm.maintenance_schedules)='98000000-0000-4000-8000-0000000000c2' and (select version from djm.maintenance_schedules)=2
 then 'OK 11 PKB lama tetap atas nama pemilik lama, pengingat ke pemilik baru' else 'GAGAL 11' end;
select case when count(*)=1 and min(metadata->>'note')='Jual beli, STNK dicocokkan' then 'OK 12 tercatat sekali di audit' else 'GAGAL 12' end from djm.audit_logs where action='vehicle_ownership_transferred';
select case when not has_function_privilege('anon','public.djm_transfer_vehicle_ownership(uuid,integer,uuid,boolean,text)','execute')
 and not has_function_privilege('anon','public.djm_get_vehicle_service_record(uuid)','execute') then 'OK 13 anon tertutup' else 'GAGAL 13' end;
