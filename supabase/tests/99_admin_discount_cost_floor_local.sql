-- Uji lokal kandidat 075 (diskon Admin tidak boleh di bawah modal). Urutan: 001–075, lalu file ini. Bukan untuk produksi.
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

-- Modal 40.000, jual 50.000: ruang diskon 10.000 per barang.
update djm.spareparts set unit_cost=40000 where id=:'part';
update djm.workshop_settings set skip_owner_approval=true;
create function u.decide(s uuid,item numeric,t text,v numeric) returns text language sql volatile as $$
 select public.djm_decide_counter_sale(s,gen_random_uuid(),'approved',null,jsonb_build_array(jsonb_build_object('line_id','98000000-0000-4000-8000-0000000000f1','amount',item)),t,v)->>'grand_total'$$;
create function u.modal(v numeric) returns void language sql security definer as $$update djm.spareparts set unit_cost=v where id='98000000-0000-4000-8000-0000000000f1'$$;
grant execute on all functions in schema u to authenticated;
set role authenticated;
select u.act('admin') \g /dev/null
select u.sale() s \gset
\echo '1 diskon item melewati modal (harus DJ098)'
select u.decide(:'s',10000.01,null,null);
\echo '2 diskon total persen melewati modal (harus DJ098)'
select u.decide(:'s',0,'percent',21);
\echo '3 gabungan diskon item dan total melewati modal (harus DJ098)'
select u.decide(:'s',5000,'amount',5000.01);
select case when public.djm_get_counter_sale(:'s')->>'status'='pending' and u.stock()=10 then 'OK 4 penolakan tidak mengubah nota dan stok' else 'GAGAL 4' end;
select case when u.decide(:'s',5000,'amount',5000)='40000.00' then 'OK 5 diskon tepat sampai modal diterima' else 'GAGAL 5' end;
select u.sale() s \gset
select u.act('owner') \g /dev/null
select case when u.decide(:'s',30000,null,null)='20000.00' then 'OK 6 Owner tetap boleh di bawah modal' else 'GAGAL 6' end;
select u.act('admin') \g /dev/null
select u.modal(null) \g /dev/null
select u.sale() s \gset
\echo '7 modal belum diisi, Admin memberi diskon (harus DJ098)'
select u.decide(:'s',1,null,null);
select case when u.decide(:'s',0,null,null)='50000.00' then 'OK 8 modal kosong tanpa diskon tetap jalan' else 'GAGAL 8' end;
select u.modal(60000) \g /dev/null
select u.sale() s \gset
select case when u.decide(:'s',0,null,null)='50000.00' then 'OK 9 harga jual di bawah modal tanpa diskon tetap jalan' else 'GAGAL 9' end;
select u.modal(40000) \g /dev/null

-- PKB: jasa 100.000 (tanpa modal) + 2 barang; ruang barang 20.000, ruang total 120.000.
select public.djm_save_workshop_record_plan(:'pkb',gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],
 jsonb_build_array(jsonb_build_object('service_id',:'jasa')),array[]::text[])->'job_ids'->>0 as j \gset
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,jsonb_build_array(
 jsonb_build_object('kind','labor','ref',:'jasa','qty',1,'expected_price',100000),
 jsonb_build_object('kind','part','ref',:'part','qty',2,'expected_price',50000,'fitment_confirmed',true)))->>'id' as e \gset
reset role;
select id as lp from djm.estimate_lines where estimate_id=:'e' and item_type='part' \gset
select id as lj from djm.estimate_lines where estimate_id=:'e' and item_type='labor' \gset
set role authenticated;
select public.djm_submit_pkb_quote_review(:'pkb',gen_random_uuid(),array[:'e']::uuid[]) \g /dev/null
select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0->>'id' as r \gset
\echo '10 penawaran: diskon barang melewati modal (harus DJ098)'
select public.djm_decide_pkb_quote_review(:'pkb',:'r',gen_random_uuid(),'approved',jsonb_build_array(jsonb_build_object('line_id',:'lp','amount',20000.01)),null,null,null,array[:'e']::uuid[]);
\echo '11 penawaran: diskon total melewati semua modal (harus DJ098)'
select public.djm_decide_pkb_quote_review(:'pkb',:'r',gen_random_uuid(),'approved','[]','amount',120000.01,null,array[:'e']::uuid[]);
select case when public.djm_decide_pkb_quote_review(:'pkb',:'r',gen_random_uuid(),'approved',jsonb_build_array(jsonb_build_object('line_id',:'lp','amount',20000),
 jsonb_build_object('line_id',:'lj','amount',100000)),null,null,null,array[:'e']::uuid[])->>'grand_total'='80000.00' then 'OK 12 penawaran tepat sampai modal; jasa boleh penuh' else 'GAGAL 12' end;
select public.djm_record_pkb_estimate_decision(:'pkb',l,gen_random_uuid(),'approved','phone',clock_timestamp(),null) from unnest(array[:'lp',:'lj']::uuid[]) l \g /dev/null
select public.djm_save_workshop_task(:'pkb',gen_random_uuid(),'assign_job',:'j',u.jv(:'j'),array['98000000-0000-4000-8000-0000000000a9']::uuid[],null) \g /dev/null
select public.djm_save_service_job(:'pkb',gen_random_uuid(),'start',:'j',u.jv(:'j'),null,null,null) \g /dev/null
reset role;
select revision as rev from djm.stock_balances where sparepart_id=:'part' \gset
set role authenticated;
-- Hanya 1 dari 2 barang terpakai: ruang barang tinggal 10.000.
select public.djm_complete_pkb_job(:'pkb',gen_random_uuid(),:'j',u.jv(:'j'),:'e','selesai',jsonb_build_array(jsonb_build_object('line_id',:'lp','qty',1,'stock_revision',:rev))) \g /dev/null
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid()) \g /dev/null
select public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'id' as b \gset
\echo '13 tagihan: diskon barang melewati modal jumlah terpakai (harus DJ098)'
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved',jsonb_build_array(jsonb_build_object('line_id',:'lp','amount',10000.01)),null,null,null);
select case when public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'status'='pending' then 'OK 14 tagihan tetap menunggu' else 'GAGAL 14' end;
select case when public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved',jsonb_build_array(jsonb_build_object('line_id',:'lp','amount',10000)),null,null,null)->>'grand_total'='140000.00' then 'OK 15 tagihan tepat sampai modal diterima' else 'GAGAL 15' end;
