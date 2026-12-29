-- Uji lokal kandidat 077 (tanda harga borongan jasa). Urutan: 001–077, lalu file ini. Bukan untuk produksi.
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
create function u.sale() returns uuid language sql volatile as $$
 select (public.djm_create_counter_sale(gen_random_uuid(),'Budi',null,null,'[{"sparepart_id":"98000000-0000-4000-8000-0000000000f1","qty":"1"}]')->>'id')::uuid$$;
create function u.stock() returns numeric language sql security definer as $$select on_hand from djm.stock_balances where sparepart_id='98000000-0000-4000-8000-0000000000f1'$$;
create function u.info(e uuid) returns text language sql security definer as $$
 select string_agg(kind||':'||recipient_role||':'||action_required,' ' order by kind collate "C") from djm.notifications where entity_id=e$$;
grant execute on all functions in schema u to authenticated;

create function u.flat(r uuid) returns boolean language sql security definer as $$select labor_flat from djm.pkb_quote_reviews where id=r$$;
create function u.setuju(r uuid,k uuid,e uuid,f boolean) returns text language sql volatile as $$
 select public.djm_decide_pkb_quote_review('98000000-0000-4000-8000-0000000000b1',r,k,'approved',jsonb_build_array(jsonb_build_object('line_id',u.line(e),'amount',25000)),null,null,null,array[e],f)->>'grand_total'$$;
grant execute on all functions in schema u to authenticated;
set role authenticated;
select u.act('admin') \g /dev/null
select public.djm_save_workshop_record_plan(:'pkb',gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],
 jsonb_build_array(jsonb_build_object('service_id',:'jasa')),array[]::text[])->'job_ids'->>0 as j \gset
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,
 jsonb_build_array(jsonb_build_object('kind','labor','ref',:'jasa','qty',1,'expected_price',100000)))->>'id' as e \gset
select public.djm_submit_pkb_quote_review(:'pkb',gen_random_uuid(),array[:'e']::uuid[]) \g /dev/null
select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0->>'id' as r \gset
\echo '1 Admin tanpa mode ACC (harus 42501)'
select u.setuju(:'r',gen_random_uuid(),:'e',true);
select case when u.flat(:'r')=false then 'OK 2 penolakan tidak meninggalkan tanda' else 'GAGAL 2' end;
select u.act('owner') \g /dev/null
select u.setuju(:'r','10100000-0000-4000-8000-000000000001',:'e',true) as g \gset
select case when :'g'='75000.00' and x->>'labor_flat'='true' and x->>'grand_total'='75000.00' then 'OK 3 tanda dan nominal tersimpan' else 'GAGAL 3 '||x::text end from (select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0 x) q;
select u.setuju(:'r','10100000-0000-4000-8000-000000000001',:'e',false) \g /dev/null
select case when u.flat(:'r') then 'OK 4 pengulangan permintaan tidak mengubah tanda' else 'GAGAL 4' end;
select u.act('admin') \g /dev/null
select public.djm_record_pkb_estimate_decision(:'pkb',u.line(:'e'),gen_random_uuid(),'approved','phone',clock_timestamp(),null) \g /dev/null
select public.djm_save_workshop_task(:'pkb',gen_random_uuid(),'assign_job',:'j',u.jv(:'j'),array['98000000-0000-4000-8000-0000000000a9']::uuid[],null) \g /dev/null
select public.djm_save_service_job(:'pkb',gen_random_uuid(),'start',:'j',u.jv(:'j'),null,null,null) \g /dev/null
select public.djm_complete_pkb_job(:'pkb',gen_random_uuid(),:'j',u.jv(:'j'),:'e','selesai','[]') \g /dev/null
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid()) \g /dev/null
select public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'id' as b \gset
\echo '5 Admin menyetujui tagihan tanpa mode ACC (harus 42501)'
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved','[]',null,null,null,true);
select case when public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'labor_flat'='false' then 'OK 6 tagihan belum bertanda' else 'GAGAL 6' end;
select u.act('owner') \g /dev/null
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved',jsonb_build_array(jsonb_build_object('line_id',u.line(:'e'),'amount',25000)),null,null,null,true) \g /dev/null
select case when x->'bill'->>'labor_flat'='true' and x->'bill'->>'grand_total'='75000.00' then 'OK 7 tagihan di Kasir bertanda' else 'GAGAL 7' end from public.djm_get_pkb_cashier(:'pkb') x;
select public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','75000','cash',null,null) \g /dev/null
select case when public.djm_get_pkb_cashier(:'pkb')->'receipt'->'bill'->>'labor_flat'='true' then 'OK 8 kwitansi ikut bertanda' else 'GAGAL 8' end;
reset role;
select case when not has_function_privilege('anon','public.djm_decide_pkb_final_bill(uuid,uuid,uuid,text,jsonb,text,numeric,text,boolean)','execute')
 and not has_function_privilege('anon','public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text,uuid[],boolean)','execute') then 'OK 9 anon ditolak' else 'GAGAL 9' end;
