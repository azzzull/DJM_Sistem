-- Uji lokal kandidat 074 (selesaikan tagihan tanpa ACC Owner). Urutan: 001–074, lalu file ini. Bukan untuk produksi.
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

set role authenticated;
select u.act('admin') \g /dev/null
select case when public.djm_get_workshop_settings()='{"skip_owner_approval":false}' then 'OK 1 nilai awal mati' else 'GAGAL 1' end;
\echo '2 Admin mengubah setelan (harus 42501)'
select public.djm_set_owner_approval_skip(true);
select u.sale() s0 \gset
\echo '3 mode mati, Admin menyetujui nota (harus 42501)'
select public.djm_decide_counter_sale(:'s0',gen_random_uuid(),'approved',null,null,null,null);
select case when public.djm_get_counter_sale(:'s0')->>'can_decide'='false' then 'OK 4 mode mati: Admin tidak dapat memutuskan' else 'GAGAL 4' end;
select u.act('owner') \g /dev/null
select public.djm_set_owner_approval_skip(true),public.djm_set_owner_approval_skip(true) \g /dev/null
select u.act('admin') \g /dev/null

select u.sale() s1 \gset
select case when public.djm_get_counter_sale(:'s1')->>'can_decide'='true' and public.djm_list_counter_sales(null,'budi',20,0)->>'can_decide'='true' then 'OK 5 mode menyala: Admin dapat memutuskan' else 'GAGAL 5' end;
select public.djm_decide_counter_sale(:'s1',gen_random_uuid(),'approved','Owner OK lewat telepon',null,'amount',5000) \g /dev/null
select case when r->>'grand_total'='45000.00' and r->>'decided_by'='Admin Uji' and r->>'decision_note'='Owner OK lewat telepon' and u.stock()=9
 and u.info(:'s1')='counter_sale_by_admin:owner:false' then 'OK 6 nota: diskon, pelaku, catatan, stok, kabar Owner' else 'GAGAL 6 '||r::text||u.info(:'s1') end from public.djm_get_counter_sale(:'s1') r;
\echo '7 pembatalan nota tetap khusus Owner (harus 42501)'
select public.djm_cancel_counter_sale(:'s1',gen_random_uuid(),'salah input');

-- PKB penuh oleh Admin: penawaran, tagihan, keduanya dengan diskon.
select public.djm_save_workshop_record_plan(:'pkb',gen_random_uuid(),'direct_request',null,null,null,array[]::uuid[],
 jsonb_build_array(jsonb_build_object('service_id',:'jasa')),array[]::text[])->'job_ids'->>0 as j \gset
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,
 jsonb_build_array(jsonb_build_object('kind','labor','ref',:'jasa','qty',1,'expected_price',100000)))->>'id' as e \gset
select public.djm_submit_pkb_quote_review(:'pkb',gen_random_uuid(),array[:'e']::uuid[]) \g /dev/null
select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0->>'id' as r \gset
select case when public.djm_get_pkb_quote_review(:'pkb')->>'can_decide'='true' and u.info(:'r') is null then 'OK 8 penawaran tidak menagih ACC Owner' else 'GAGAL 8' end;
select public.djm_decide_pkb_quote_review(:'pkb',:'r',gen_random_uuid(),'approved','[]','amount',10000,'Owner OK',array[:'e']::uuid[]) \g /dev/null
select case when x->>'status'='approved' and x->>'decided_by'='Admin Uji' and u.info(:'r')='quote_review_by_admin:owner:false' then 'OK 9 penawaran disetujui Admin' else 'GAGAL 9 '||x::text end
 from (select public.djm_get_pkb_quote_review(:'pkb')->'reviews'->0 x) q;
select public.djm_record_pkb_estimate_decision(:'pkb',u.line(:'e'),gen_random_uuid(),'approved','phone',clock_timestamp(),null) \g /dev/null
select public.djm_save_workshop_task(:'pkb',gen_random_uuid(),'assign_job',:'j',u.jv(:'j'),array['98000000-0000-4000-8000-0000000000a9']::uuid[],null) \g /dev/null
select public.djm_save_service_job(:'pkb',gen_random_uuid(),'start',:'j',u.jv(:'j'),null,null,null) \g /dev/null
select public.djm_complete_pkb_job(:'pkb',gen_random_uuid(),:'j',u.jv(:'j'),:'e','selesai','[]') \g /dev/null
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid()) \g /dev/null
select public.djm_get_pkb_final_bill(:'pkb')->'bills'->0->>'id' as b \gset
select u.act('owner') \g /dev/null
select public.djm_set_owner_approval_skip(false) \g /dev/null
select u.act('admin') \g /dev/null
\echo '10 mode dimatikan di tengah jalan, Admin menyetujui tagihan (harus 42501)'
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved','[]','amount',10000,null);
select u.act('owner') \g /dev/null
select public.djm_set_owner_approval_skip(true) \g /dev/null
select u.act('admin') \g /dev/null
select public.djm_decide_pkb_final_bill(:'pkb',:'b',gen_random_uuid(),'approved','[]','amount',10000,'Owner OK') \g /dev/null
select u.act('owner') \g /dev/null
select public.djm_set_owner_approval_skip(false) \g /dev/null
select u.act('admin') \g /dev/null
select case when x->>'status'='approved' and x->>'grand_total'='90000.00' and x->>'decided_by'='Admin Uji' and u.info(:'b')='final_bill_by_admin:owner:false'
 then 'OK 11 tagihan disetujui Admin tetap berlaku setelah mode mati' else 'GAGAL 11 '||x::text||u.info(:'b') end from (select public.djm_get_pkb_final_bill(:'pkb')->'bills'->0 x) q;
reset role;
select case when count(*)=4 then 'OK 12 setiap perubahan setelan diaudit, pengulangan tidak' else 'GAGAL 12 '||count(*) end from djm.audit_logs where action='owner_approval_skip_setting';
select case when not has_function_privilege('anon','public.djm_set_owner_approval_skip(boolean)','execute') and not has_function_privilege('anon','public.djm_get_workshop_settings()','execute')
 and not has_function_privilege('authenticated','djm.can_approve(text)','execute') and not has_table_privilege('authenticated','djm.workshop_settings','select') then 'OK 13 izin tertutup' else 'GAGAL 13' end;
