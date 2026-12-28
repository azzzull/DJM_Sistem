-- Uji lokal kandidat 062 (kendali Owner atas penawaran, syarat ACC menyala).
-- Urutan: migration 001–062 pada database kosong + stub, lalu file ini. Jalankan lewat tests/run_local.sh.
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
insert into djm.service_catalog(id,name,is_active,general_tariff) values (:'jasa','Ganti kampas',true,100000),(:'jasa2','Servis AC',true,175000);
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
create function u.rv(e uuid) returns uuid language sql security definer as $$select review_id from djm.pkb_quote_review_items where estimate_id=e$$;
create function u.rs(r uuid) returns text language sql security definer as $$select status||' '||subtotal||' '||grand_total||' '||(select count(*) from djm.pkb_quote_review_items where review_id=r) from djm.pkb_quote_reviews where id=r$$;
create function u.sub(p uuid,e uuid[]) returns uuid language sql volatile as $$select (public.djm_submit_pkb_quote_review(p,gen_random_uuid(),e)->>'id')::uuid$$;
create function u.acc(p uuid,r uuid,e uuid[],pct numeric default null) returns text language sql volatile as $$
 select public.djm_decide_pkb_quote_review(p,r,gen_random_uuid(),'approved','[]',case when pct is not null then 'percent' end,pct,null,e)->>'grand_total'$$;
grant execute on all functions in schema u to authenticated;
set role authenticated;

-- A. Syarat mati: aplikasi lama (tanpa daftar) tetap jalan.
select u.act('admin');
select u.job(u.p(1),'Ganti kampas') as j \gset
select u.q(u.p(1),:'j',:'jasa',100000) is not null;
select u.sub(u.p(1),array[u.est(:'j')]) as r \gset
select u.act('owner');
select case when u.acc(u.p(1),:'r',null)='100000.00' then 'OK A1 tanpa daftar saat syarat mati' else 'GAGAL A1' end;
reset role; select public.djm_set_pkb_quote_owner_review(true) is not null; set role authenticated;

-- B. Owner menerbitkan sendiri: langsung disetujui beserta diskonnya.
select u.job(u.p(2),'Ganti kampas') as j \gset
select u.q(u.p(2),:'j',:'jasa',100000) is not null;
select u.sub(u.p(2),array[u.est(:'j')]) as r \gset
select case when :'r'::uuid=u.rv(u.est(:'j')) and u.rs(:'r')='pending 100000.00 100000.00 1' then 'OK B1 ajukan mengembalikan antrean otomatis' else 'GAGAL B1 '||u.rs(:'r') end;
select case when u.acc(u.p(2),:'r',array[u.est(:'j')],10)='90000.00' and u.rs(:'r')='approved 100000.00 90000.00 1' then 'OK B2 disetujui dengan diskon' else 'GAGAL B2 '||u.rs(:'r') end;
select 'B3 ajukan ulang yang sudah disetujui (harus ditolak)' t; select u.sub(u.p(2),array[u.est(:'j')]);
select case when u.dec(u.p(2),u.line(:'j','labor'),'approved') is not null then 'OK B4 keputusan pelanggan diterima' else 'GAGAL B4' end;

-- C. Isi antrean bertambah setelah Owner membukanya.
select u.act('admin');
select u.job(u.p(3),'Ganti kampas') as j1 \gset
select u.job(u.p(3),'Servis AC') as j2 \gset
select u.q(u.p(3),:'j1',:'jasa',100000) is not null;
select u.rv(u.est(:'j1')) as r \gset
select case when u.sub(u.p(3),array[u.est(:'j1')])=:'r'::uuid then 'OK C1 Admin mendapat antrean yang sama' else 'GAGAL C1' end;
select u.q(u.p(3),:'j2',:'jasa2',175000) is not null;
select case when u.sub(u.p(3),array[u.est(:'j2')])=:'r'::uuid and u.rs(:'r')='pending 275000.00 275000.00 2' then 'OK C2 Admin tidak memecah antrean' else 'GAGAL C2 '||u.rs(:'r') end;
select 'C3 Admin memutuskan (harus ditolak)' t; select u.acc(u.p(3),:'r',array[u.est(:'j1'),u.est(:'j2')]);
select 'C4 keputusan pelanggan sebelum ACC (harus DJ090)' t; select u.dec(u.p(3),u.line(:'j1','labor'),'approved');
select u.act('owner');
select 'C5 Owner hanya melihat isi lama (harus DJ091)' t; select u.acc(u.p(3),:'r',array[u.est(:'j1')],50);
select 'C6 aplikasi lama tanpa daftar (harus DJ091)' t; select u.acc(u.p(3),:'r',null,50);
select 'C7 daftar kosong (harus DJ091)' t; select u.acc(u.p(3),:'r','{}',50);
select case when u.rs(:'r')='pending 275000.00 275000.00 2' then 'OK C8 penolakan tidak mengubah antrean' else 'GAGAL C8 '||u.rs(:'r') end;
select case when u.acc(u.p(3),:'r',array[u.est(:'j2'),u.est(:'j1')],50)='137500.00' then 'OK C9 daftar lengkap diterima, urutan bebas' else 'GAGAL C9' end;

-- D. Owner menerbitkan saat penawaran Admin masih menunggu: hanya miliknya yang disetujui.
select u.act('admin');
select u.job(u.p(4),'Ganti kampas') as j1 \gset
select u.job(u.p(4),'Servis AC') as j2 \gset
select u.q(u.p(4),:'j1',:'jasa',100000) is not null;
select u.rv(u.est(:'j1')) as r1 \gset
select u.act('owner');
select u.q(u.p(4),:'j2',:'jasa2',175000) is not null;
select u.sub(u.p(4),array[u.est(:'j2')]) as r2 \gset
select case when :'r1'<>:'r2' and u.rs(:'r1')='pending 100000.00 100000.00 1' and u.rs(:'r2')='pending 175000.00 175000.00 1' then 'OK D1 antrean dipisah' else 'GAGAL D1 '||u.rs(:'r1')||' / '||u.rs(:'r2') end;
select case when u.acc(u.p(4),:'r2',array[u.est(:'j2')],20)='140000.00' and u.rs(:'r1') like 'pending%' then 'OK D2 penawaran Admin tetap menunggu' else 'GAGAL D2' end;
select 'D3 keputusan pelanggan atas penawaran Admin (harus DJ090)' t; select u.dec(u.p(4),u.line(:'j1','labor'),'approved');
select case when u.dec(u.p(4),u.line(:'j2','labor'),'approved') is not null then 'OK D4 penawaran Owner dapat diputuskan pelanggan' else 'GAGAL D4' end;
select case when jsonb_array_length(public.djm_get_pkb_quote_review(u.p(4))->'reviews')=2 then 'OK D5 kedua antrean terbaca' else 'GAGAL D5' end;

-- E. Permintaan sama diulang dan hak akses.
select u.job(u.p(5),'Ganti kampas') as j \gset
select u.q(u.p(5),:'j',:'jasa',100000) is not null;
select public.djm_submit_pkb_quote_review(u.p(5),'87000000-0000-4000-8000-000000000001',array[u.est(:'j')])=public.djm_submit_pkb_quote_review(u.p(5),'87000000-0000-4000-8000-000000000001',array[u.est(:'j')]) as sama \gset
select u.rv(u.est(:'j')) as r \gset
select public.djm_decide_pkb_quote_review(u.p(5),:'r','87000000-0000-4000-8000-000000000002','approved','[]',null,null,null,array[u.est(:'j')])
  =public.djm_decide_pkb_quote_review(u.p(5),:'r','87000000-0000-4000-8000-000000000002','approved','[]',null,null,null,array[u.est(:'j')]) as sama2 \gset
select case when :'sama'::boolean and :'sama2'::boolean then 'OK E1 pengulangan mengembalikan hasil yang sama' else 'GAGAL E1' end;
reset role;
select case when count(*)=1 and bool_and(has_function_privilege('authenticated',oid,'execute') and not has_function_privilege('anon',oid,'execute'))
  then 'OK E2 satu jalur keputusan, anon ditolak' else 'GAGAL E2' end from pg_proc where proname='djm_decide_pkb_quote_review' and has_function_privilege('authenticated',oid,'execute');
