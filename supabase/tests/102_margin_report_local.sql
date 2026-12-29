-- Uji lokal kandidat 078 (margin laporan). Urutan: 001–078, lalu file ini. Bukan untuk produksi.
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
select (now() at time zone 'Asia/Jakarta')::date as today \gset
create function u.modal(v numeric) returns void language sql security definer as $$update djm.spareparts set unit_cost=v where id='98000000-0000-4000-8000-0000000000f1'$$;
create function u.jual(p numeric) returns void language sql volatile as $$
 with s as materialized (select u.sale() id), d as materialized (select (public.djm_decide_counter_sale(id,gen_random_uuid(),'approved',null,'[]',case when p>0 then 'percent' end,nullif(p,0))->>'grand_total') g,id from s)
 select public.djm_pay_counter_sale(id,gen_random_uuid(),'transfer',null,null) from d$$;
create function u.barang(l uuid) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=l and item_type='part'$$;
create function u.jasa(l uuid) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=l and item_type='labor'$$;
create function u.rev() returns bigint language sql security definer as $$select revision from djm.stock_balances where sparepart_id='98000000-0000-4000-8000-0000000000f1'$$;
create function u.lap(d date) returns jsonb language sql stable as $$select public.djm_get_owner_report(d,d,'day')$$;
grant execute on all functions in schema u to authenticated;
update djm.workshop_settings set skip_owner_approval=true where singleton;
update djm.spareparts set unit_cost=30000 where id=:'part';
set role authenticated;
select u.act('admin') \g /dev/null
select public.djm_save_workshop_record_plan(:'pkb',gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],
 jsonb_build_array(jsonb_build_object('service_id',:'jasa')),array[]::text[])->'job_ids'->>0 as j \gset
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,jsonb_build_array(
 jsonb_build_object('kind','labor','ref',:'jasa','qty',1,'expected_price',100000),
 jsonb_build_object('kind','part','ref',:'part','qty',3,'expected_price',50000,'fitment_confirmed',true)))->>'id' as e \gset
select public.djm_submit_pkb_quote_review(:'pkb',gen_random_uuid(),array[:'e']::uuid[]) \g /dev/null
select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0->>'id' as r \gset
select public.djm_decide_pkb_quote_review(:'pkb',:'r',gen_random_uuid(),'approved','[]',null,null,null,array[:'e']::uuid[]) \g /dev/null
select public.djm_record_pkb_estimate_decision(:'pkb',x,gen_random_uuid(),'approved','phone',clock_timestamp(),null) from unnest(array[u.barang(:'e'),u.jasa(:'e')]) x \g /dev/null
select public.djm_save_workshop_task(:'pkb',gen_random_uuid(),'assign_job',:'j',u.jv(:'j'),array['98000000-0000-4000-8000-0000000000a9']::uuid[],null) \g /dev/null
select public.djm_save_service_job(:'pkb',gen_random_uuid(),'start',:'j',u.jv(:'j'),null,null,null) \g /dev/null
-- 2 barang keluar dengan modal 30.000 (1 diretur), lalu 1 barang dengan modal 40.000: terpakai 2, modal 70.000.
select public.djm_post_pkb_stock(:'pkb',u.barang(:'e'),null,gen_random_uuid(),2,u.rev(),null,true)->>'id' as i \gset
select public.djm_post_pkb_stock(:'pkb',u.barang(:'e'),:'i',gen_random_uuid(),1,u.rev(),'Lebih',true) \g /dev/null
select u.modal(40000) \g /dev/null
select public.djm_post_pkb_stock(:'pkb',u.barang(:'e'),null,gen_random_uuid(),1,u.rev(),null,true) \g /dev/null
select public.djm_complete_pkb_job(:'pkb',gen_random_uuid(),:'j',u.jv(:'j'),:'e','selesai',jsonb_build_array(jsonb_build_object('line_id',u.barang(:'e'),'qty',2,'stock_revision',u.rev()))) \g /dev/null
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid()) \g /dev/null
select public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'id' as b \gset
select u.act('owner') \g /dev/null
-- Jasa 100.000 − 20.000, barang 100.000; diskon total 10% dari 180.000.
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved',jsonb_build_array(jsonb_build_object('line_id',u.jasa(:'e'),'amount',20000)),'percent',10,null) \g /dev/null
select u.modal(99000) \g /dev/null
select public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','100000','cash',null,null) \g /dev/null
select case when u.lap(:'today')->'current'->'margin'->'labor'->>'sales'='0' then 'OK 1 belum lunas belum masuk margin' else 'GAGAL 1' end;
select public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','62000','cash',null,null) \g /dev/null
select case when m->'labor'='{"sales":"72000.00","cost":"0","unknown":"0"}' and m->'parts'='{"sales":"90000.00","cost":"70000.00","unknown":"0"}'
 then 'OK 2 jasa 72.000, barang 90.000 − 70.000; retur, dua modal, dan modal baru benar' else 'GAGAL 2 '||m::text end from (select u.lap(:'today')->'current'->'margin' m) q;
select u.modal(40000) \g /dev/null
select u.jual(10) \g /dev/null
select u.modal(null) \g /dev/null
select u.jual(0) \g /dev/null
select u.modal(1) \g /dev/null
select case when m->'counter'='{"sales":"45000.00","cost":"40000.00","unknown":"50000.00"}' then 'OK 3 nota langsung terpisah; modal kosong tidak dihitung Rp. 0 dan tidak ikut modal baru' else 'GAGAL 3 '||m::text end from (select u.lap(:'today')->'current'->'margin' m) q;
select case when (select sum((x.value->>'sales')::numeric+(x.value->>'unknown')::numeric) from jsonb_each(r->'current'->'margin') x)=(r->'current'->>'sales')::numeric
 and r->'series'->0->>'labor_margin'='72000.00' and r->'series'->0->>'parts_margin'='25000.00' and r->'series'->0->>'unknown_cost'='50000.00'
 and r->'previous'->'margin'->'parts'->>'sales'='0' then 'OK 4 jumlah margin cocok dengan penjualan dan seri harian' else 'GAGAL 4 '||r::text end from (select u.lap(:'today') r) q;
select case when (select sum((d->>'parts_margin')::numeric) from jsonb_array_elements(r->'series') d)=25000 then 'OK 5 laporan tahunan per bulan' else 'GAGAL 5' end
 from public.djm_get_owner_report(date_trunc('year',:'today'::date)::date,:'today','month') r;
select u.act('admin') \g /dev/null
\echo '6 Admin membuka laporan margin (harus 42501)'
select u.lap(:'today');
reset role;
select case when not has_function_privilege('authenticated','djm.margin_rows(date,date)','execute') and not has_function_privilege('anon','public.djm_get_owner_report(date,date,text)','execute') then 'OK 7 fungsi internal tertutup' else 'GAGAL 7' end;
-- Pembagian yang tidak habis: jumlah baris tetap sama dengan total dokumen.
set session_replication_role=replica;
insert into djm.counter_sales(id,status,subtotal,discount_type,discount_value,order_discount_amount,created_by,decided_by,decided_at,sale_number,payment_method,paid_by,paid_at)
 values ('98000000-0000-4000-8000-000000000077','paid',30000,'amount',0.01,0.01,:'admin',:'owner',now(),'NT-X','transfer',:'admin','2026-01-15 03:00Z');
insert into djm.counter_sale_lines(sale_id,line_no,sparepart_id,sku,description,unit,qty,unit_price,amount)
 select '98000000-0000-4000-8000-000000000077',n,gen_random_uuid(),'X','X','pcs',1,10000,10000 from generate_series(1,3) n;
set session_replication_role=origin;
select case when sum(sales)=29999.99 and count(*)=3 and count(cost)=0 then 'OK 8 pembulatan pas' else 'GAGAL 8 '||sum(sales) end from djm.margin_rows('2026-01-15','2026-01-15');
