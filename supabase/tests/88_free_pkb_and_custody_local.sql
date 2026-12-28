-- Uji lokal kandidat 063 (PKB Rp. 0 dan penitipan kendaraan).
-- Urutan: migration 001–063 pada database kosong + stub, lalu file ini. Jalankan lewat tests/run_local.sh.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set part '86000000-0000-4000-8000-000000000020'
\set jasa '86000000-0000-4000-8000-000000000023'
\set jasa2 '86000000-0000-4000-8000-000000000024'
create schema u; grant usage on schema u to authenticated;
create function u.p(n int) returns uuid language sql immutable as $$select ('86000000-0000-4000-8000-0000000002'||lpad(n::text,2,'0'))::uuid$$;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('86000000-0000-4000-8000-000000000007','Pelanggan uji');
insert into djm.vehicle_brands(id,name) values ('86000000-0000-4000-8000-000000000008','Pabrikan uji');
insert into djm.vehicle_models(id,brand_id,name) values ('86000000-0000-4000-8000-000000000009','86000000-0000-4000-8000-000000000008','Model uji');
insert into djm.mechanics(id,name) values ('86000000-0000-4000-8000-000000000013','Mekanik uji');
insert into djm.rack_locations(id,code) values ('86000000-0000-4000-8000-000000000015','R-86');
insert into djm.sparepart_products(id,name,name_key,unit) values ('86000000-0000-4000-8000-000000000030','Kampas 86','kampas 86','pcs');
insert into djm.spareparts(id,product_id,sku,name,display_name,unit,rack_id,active,master_status,unit_cost,selling_price,price_set_by,price_set_at,procurement_method,fits_all_vehicles)
 values (:'part','86000000-0000-4000-8000-000000000030','SP-T86020','Kampas 86','Kampas 86','pcs','86000000-0000-4000-8000-000000000015',true,'active',50000,75000,:'owner',now(),'stock',true);
select djm.apply_stock_delta(:'part',10,'opening_stock','spareparts',:'part','t86',:'owner','awal');
insert into djm.service_catalog(id,name,is_active,general_tariff) values (:'jasa','Ganti kampas',true,100000),(:'jasa2','Servis garansi',true,175000);
insert into djm.vehicles(id,current_plate,brand_id,model_id,production_year)
 select ('86000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid,'B '||n||' UJI','86000000-0000-4000-8000-000000000008','86000000-0000-4000-8000-000000000009',2020 from generate_series(1,8) n;
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
 select ('86000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid,'86000000-0000-4000-8000-000000000007',now()-interval '1 day' from generate_series(1,8) n;
insert into djm.service_orders(id,order_number,customer_id,vehicle_id)
 select u.p(n),'PKB-86-'||n,'86000000-0000-4000-8000-000000000007',('86000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid from generate_series(1,8) n;

create function u.act(r text) returns text language sql as $$select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||case r when 'owner' then 'a1' else 'a2' end,false)$$;
create function u.jv(j uuid) returns int language sql security definer as $$select row_version from djm.service_jobs where id=j$$;
create function u.est(j uuid) returns uuid language sql security definer as $$select id from djm.estimate_versions where workshop_job_id=j and status<>'superseded'$$;
create function u.line(j uuid,k text) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=u.est(j) and item_type=k$$;
create function u.st(p uuid) returns text language sql security definer as $$select current_status from djm.service_orders where id=p$$;
create function u.bill(p uuid) returns uuid language sql security definer as $$select id from djm.pkb_final_bills where service_order_id=p order by version_no desc limit 1$$;
create function u.rev() returns bigint language sql security definer as $$select revision from djm.stock_balances where sparepart_id='86000000-0000-4000-8000-000000000020'$$;
create function u.issue(l uuid) returns uuid language sql security definer as $$select id from djm.pkb_stock_events where line_id=l and original_issue_id is null$$;
create function u.job(p uuid,d text) returns uuid language sql volatile as $$select (public.djm_save_service_job(p,gen_random_uuid(),'create',null,null,d,null,null)->>'job_id')::uuid$$;
create function u.q(p uuid,j uuid,s uuid,price numeric,parts int default 0) returns jsonb language sql volatile as $$
 select public.djm_issue_pkb_estimate(p,j,u.jv(j),u.est(j),gen_random_uuid(),'whatsapp',null,jsonb_build_array(jsonb_build_object('kind','labor','ref',s,'qty',1,'expected_price',price))
  ||case when parts>0 then jsonb_build_array(jsonb_build_object('kind','part','ref','86000000-0000-4000-8000-000000000020','qty',parts,'expected_price',75000,'fitment_confirmed',true)) else '[]' end)$$;
create function u.dec(p uuid,l uuid,o text) returns jsonb language sql volatile as $$select public.djm_record_pkb_estimate_decision(p,l,gen_random_uuid(),o,'phone',clock_timestamp(),null)$$;
create function u.start(p uuid,j uuid) returns text language plpgsql as $$begin
 perform public.djm_save_workshop_task(p,gen_random_uuid(),'assign_job',j,u.jv(j),array['86000000-0000-4000-8000-000000000013'::uuid],null);
 return public.djm_save_service_job(p,gen_random_uuid(),'start',j,u.jv(j),null,null,null)->>'status'; end$$;
create function u.fin(p uuid,j uuid) returns text language sql volatile as $$select public.djm_complete_pkb_job(p,gen_random_uuid(),j,u.jv(j),u.est(j),'selesai','[]')->>'status'$$;
grant execute on all functions in schema u to authenticated;
set role authenticated;

reset role;
create function u.titip(p uuid,items text[],pv int default 0,cv int default 0) returns jsonb language sql volatile as $$
 select public.djm_save_vehicle_overnight_custody(p,gen_random_uuid(),pv,cv,'overnight',clock_timestamp(),null,null,null,items,null)$$;
grant execute on all functions in schema u to authenticated;
set role authenticated;

-- A. Pekerjaan garansi Rp. 0 dengan kendaraan dititip, dari penawaran sampai serah terima.
select u.act('admin');
select u.p(1) as pkb \gset
select u.job(:'pkb','Servis garansi') as j \gset
select u.titip(:'pkb',array['stnk','jack','spare_tire','toolkit','audio','dashcam','mats','accessories','etoll']) is not null;
select case when jsonb_array_length(public.djm_get_vehicle_overnight_custody(:'pkb')->'details'->'items')=9 then 'OK A1 sembilan barang titipan tersimpan' else 'GAGAL A1' end;
select u.act('owner');
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,
  jsonb_build_array(jsonb_build_object('kind','labor','ref',:'jasa2','qty',1,'expected_price',0,'custom_price',0,'custom_reason','Garansi'))) is not null;
select u.act('admin');
select u.dec(:'pkb',u.line(:'j','labor'),'approved') is not null;
select u.start(:'pkb',:'j'), u.fin(:'pkb',:'j');
select case when public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid())->>'status'='pending' then 'OK A2 tagihan Rp. 0 diajukan' else 'GAGAL A2' end;
\echo --- A3 serah terima sebelum kwitansi (harus ditolak)
select public.djm_release_pkb_vehicle(:'pkb',gen_random_uuid(),null);
select case when public.djm_get_vehicle_overnight_custody(:'pkb')->'custody'->>'status'='left' then 'OK A4 penolakan tidak mengubah titipan' else 'GAGAL A4' end;
select u.act('owner');
select case when public.djm_decide_pkb_final_bill(:'pkb',u.bill(:'pkb'),gen_random_uuid(),'approved','[]',null,null,null)->>'grand_total'='0.00' then 'OK A5 tagihan Rp. 0 di-ACC' else 'GAGAL A5' end;
select u.act('admin');
select case when public.djm_issue_pkb_receipt(:'pkb',gen_random_uuid())->>'receipt_number' is not null then 'OK A6 kwitansi Rp. 0 terbit' else 'GAGAL A6' end;
select case when public.djm_release_pkb_vehicle(:'pkb',gen_random_uuid(),null)->>'status'='completed' then 'OK A7 kendaraan diserahkan' else 'GAGAL A7' end;
select case when r->'custody'->>'status'='picked_up' and r->'custody'->>'actor_name'='Admin Uji' and r->>'status'='take_home' and not (r->>'reconfirm')::boolean
  and jsonb_typeof(r->'letter')='null' then 'OK A8 titipan selesai saat serah terima' else 'GAGAL A8 '||r::text end from public.djm_get_vehicle_overnight_custody(:'pkb') r;

-- B. Tagihan tanpa item terpakai tetap ditolak; PKB tanpa titipan tidak mendapat catatan titip.
select u.p(2) as pkb \gset
select u.job(:'pkb','Ganti kampas') as j \gset
select public.djm_issue_pkb_estimate(:'pkb',:'j',u.jv(:'j'),null,gen_random_uuid(),'whatsapp',null,
  jsonb_build_array(jsonb_build_object('kind','part','ref',:'part','qty',1,'expected_price',75000,'fitment_confirmed',true))) is not null;
select u.dec(:'pkb',u.line(:'j','part'),'approved') is not null;
select u.start(:'pkb',:'j');
select public.djm_complete_pkb_job(:'pkb',gen_random_uuid(),:'j',u.jv(:'j'),u.est(:'j'),'selesai',
  jsonb_build_array(jsonb_build_object('line_id',u.line(:'j','part'),'qty',0,'stock_revision',u.rev(),'reason','tidak terpakai'))) is not null;
\echo --- B1 sparepart disetujui tetapi tidak keluar (harus bill_empty)
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid());
select u.p(3) as pkb \gset
select u.job(:'pkb','Ganti kampas') as j \gset
select u.q(:'pkb',:'j',:'jasa',100000) is not null;
select u.dec(:'pkb',u.line(:'j','labor'),'approved') is not null;
select u.start(:'pkb',:'j'), u.fin(:'pkb',:'j');
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid()) is not null;
select u.act('owner');
select public.djm_decide_pkb_final_bill(:'pkb',u.bill(:'pkb'),gen_random_uuid(),'approved','[]',null,null,null) is not null;
select public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','100000','cash',null,null) is not null;
select public.djm_release_pkb_vehicle(:'pkb',gen_random_uuid(),null) is not null;
select case when public.djm_get_vehicle_overnight_custody(:'pkb')->>'custody_version'='0' then 'OK B2 tanpa titipan tidak ditambah catatan' else 'GAGAL B2' end;
\echo --- C1 barang titipan tidak dikenal (harus ditolak)
select u.titip(u.p(4),array['emas']);
