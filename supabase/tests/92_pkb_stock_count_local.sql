-- Uji lokal kandidat 067 (stok fisik diisi atau dilewati saat pekerjaan selesai).
-- Urutan: migration 001–067 pada database kosong + stub, lalu file ini. Jalankan lewat tests/run_local.sh.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set part '92000000-0000-4000-8000-000000000020'
\set jasa '92000000-0000-4000-8000-000000000023'
\set jasa2 '92000000-0000-4000-8000-000000000024'
create schema u; grant usage on schema u to authenticated;
create function u.p(n int) returns uuid language sql immutable as $$select ('92000000-0000-4000-8000-0000000002'||lpad(n::text,2,'0'))::uuid$$;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('92000000-0000-4000-8000-000000000007','Pelanggan uji');
insert into djm.vehicle_brands(id,name) values ('92000000-0000-4000-8000-000000000008','Pabrikan uji');
insert into djm.vehicle_models(id,brand_id,name) values ('92000000-0000-4000-8000-000000000009','92000000-0000-4000-8000-000000000008','Model uji');
insert into djm.mechanics(id,name) values ('92000000-0000-4000-8000-000000000013','Mekanik uji');
insert into djm.rack_locations(id,code) values ('92000000-0000-4000-8000-000000000015','R-92');
insert into djm.sparepart_products(id,name,name_key,unit) values ('92000000-0000-4000-8000-000000000030','Kampas 92','kampas 92','pcs');
insert into djm.spareparts(id,product_id,sku,name,display_name,unit,rack_id,active,master_status,unit_cost,selling_price,price_set_by,price_set_at,procurement_method,fits_all_vehicles)
 values (:'part','92000000-0000-4000-8000-000000000030','SP-T92020','Kampas 92','Kampas 92','pcs','92000000-0000-4000-8000-000000000015',true,'active',50000,75000,:'owner',now(),'stock',true);
insert into djm.service_catalog(id,name,is_active,general_tariff) values (:'jasa','Ganti kampas',true,100000),(:'jasa2','Servis garansi',true,175000);
insert into djm.vehicles(id,current_plate,brand_id,model_id,production_year)
 select ('92000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid,'B '||n||' UJI','92000000-0000-4000-8000-000000000008','92000000-0000-4000-8000-000000000009',2020 from generate_series(1,8) n;
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
 select ('92000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid,'92000000-0000-4000-8000-000000000007',now()-interval '1 day' from generate_series(1,8) n;
insert into djm.service_orders(id,order_number,customer_id,vehicle_id)
 select u.p(n),'PKB-92-'||n,'92000000-0000-4000-8000-000000000007',('92000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid from generate_series(1,8) n;

create function u.act(r text) returns text language sql as $$select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||case r when 'owner' then 'a1' else 'a2' end,false)$$;
create function u.jv(j uuid) returns int language sql security definer as $$select row_version from djm.service_jobs where id=j$$;
create function u.est(j uuid) returns uuid language sql security definer as $$select id from djm.estimate_versions where workshop_job_id=j and status<>'superseded'$$;
create function u.line(j uuid,k text) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=u.est(j) and item_type=k$$;
create function u.st(p uuid) returns text language sql security definer as $$select current_status from djm.service_orders where id=p$$;
create function u.bill(p uuid) returns uuid language sql security definer as $$select id from djm.pkb_final_bills where service_order_id=p order by version_no desc limit 1$$;
create function u.rev() returns bigint language sql security definer as $$select revision from djm.stock_balances where sparepart_id='92000000-0000-4000-8000-000000000020'$$;
create function u.issue(l uuid) returns uuid language sql security definer as $$select id from djm.pkb_stock_events where line_id=l and original_issue_id is null$$;
create function u.job(p uuid,d text) returns uuid language sql volatile as $$select (public.djm_save_service_job(p,gen_random_uuid(),'create',null,null,d,null,null)->>'job_id')::uuid$$;
create function u.q(p uuid,j uuid,s uuid,price numeric,parts int default 0) returns jsonb language sql volatile as $$
 select public.djm_issue_pkb_estimate(p,j,u.jv(j),u.est(j),gen_random_uuid(),'whatsapp',null,jsonb_build_array(jsonb_build_object('kind','labor','ref',s,'qty',1,'expected_price',price))
  ||case when parts>0 then jsonb_build_array(jsonb_build_object('kind','part','ref','92000000-0000-4000-8000-000000000020','qty',parts,'expected_price',75000,'fitment_confirmed',true)) else '[]' end)$$;
create function u.dec(p uuid,l uuid,o text) returns jsonb language sql volatile as $$select public.djm_record_pkb_estimate_decision(p,l,gen_random_uuid(),o,'phone',clock_timestamp(),null)$$;
create function u.start(p uuid,j uuid) returns text language plpgsql as $$begin
 perform public.djm_save_workshop_task(p,gen_random_uuid(),'assign_job',j,u.jv(j),array['92000000-0000-4000-8000-000000000013'::uuid],null);
 return public.djm_save_service_job(p,gen_random_uuid(),'start',j,u.jv(j),null,null,null)->>'status'; end$$;
create function u.fin(p uuid,j uuid) returns text language sql volatile as $$select public.djm_complete_pkb_job(p,gen_random_uuid(),j,u.jv(j),u.est(j),'selesai','[]')->>'status'$$;
grant execute on all functions in schema u to authenticated;
create function u.stok() returns numeric language sql security definer as $$select coalesce((select on_hand from djm.stock_balances where sparepart_id='92000000-0000-4000-8000-000000000020'),0)$$;
create function u.moves() returns bigint language sql security definer as $$select count(*) from djm.stock_movements$$;
-- PKB n siap diselesaikan dengan k sparepart disetujui.
create function u.siap(n int,k int) returns uuid language plpgsql as $$declare j uuid; begin
 j:=u.job(u.p(n),'Ganti kampas'); perform u.q(u.p(n),j,'92000000-0000-4000-8000-000000000023',100000,k);
 perform u.dec(u.p(n),u.line(j,'labor'),'approved'); perform u.dec(u.p(n),u.line(j,'part'),'approved'); perform u.start(u.p(n),j); return j; end$$;
create function u.selesai(n int,j uuid,q numeric,extra jsonb,key uuid default gen_random_uuid()) returns text language sql volatile as $$
 select public.djm_complete_pkb_job(u.p(n),key,j,u.jv(j),u.est(j),'selesai',
  jsonb_build_array(jsonb_build_object('line_id',u.line(j,'part'),'qty',q,'stock_revision',coalesce(u.rev(),0))||extra))->>'status'$$;
create function u.retur(n int,j uuid,q numeric) returns jsonb language sql volatile as $$
 select public.djm_post_pkb_stock(u.p(n),u.line(j,'part'),u.issue(u.line(j,'part')),gen_random_uuid(),q,coalesce(u.rev(),0),'kembali',false)$$;
create function u.reviews(k text) returns jsonb language plpgsql as $$declare r jsonb; begin
 perform u.act('owner'); r:=public.djm_list_pkb_stock_reviews()->k; perform u.act('admin'); return r; end$$;
grant execute on all functions in schema u to authenticated;
set role authenticated;

select u.act('admin');
-- A. Lewati pada barang yang belum pernah punya stok.
select u.siap(1,2) as j1 \gset
\echo --- A1 stok 0 tanpa pilihan (harus DJ073)
select u.selesai(1,:'j1',2,'{}');
\echo --- A2 hitungan kurang dari yang terpakai (harus DJ073)
select u.selesai(1,:'j1',2,'{"counted":1}');
\echo --- A3 isi stok sekaligus lewati (harus 22023)
select u.selesai(1,:'j1',2,'{"counted":5,"uncounted":true}');
\echo --- A4 hitungan bukan angka wajar (harus 22023)
select u.selesai(1,:'j1',2,'{"counted":"NaN"}');
select case when u.stok()=0 and u.moves()=0 then 'OK A5 penolakan tidak mengubah stok' else 'GAGAL A5' end;
select case when u.selesai(1,:'j1',2,'{"uncounted":true}')='completed' and u.stok()=0 and u.moves()=0 then 'OK A6 dilewati: pekerjaan selesai, stok tidak minus' else 'GAGAL A6' end;
select case when i->>'uncounted'='true' and i->>'qty'='2.000' then 'OK A7 pemakaian ditandai belum diopname' else 'GAGAL A7' end
 from (select public.djm_get_pkb_estimation(u.p(1))->'jobs'->0->'issues'->0 i) x;
select case when jsonb_array_length(r)=1 and r->0->>'qty'='2.000' and r->0->>'pkb_number'='PKB-92-1' and r->0->>'actor'='Admin Uji' then 'OK A8 masuk daftar Owner' else 'GAGAL A8 '||r::text end from u.reviews('uncounted') r;
\echo --- A9 Admin membuka daftar tinjauan (harus 42501)
select public.djm_list_pkb_stock_reviews();
select u.retur(1,:'j1',1) is not null;
select case when u.stok()=0 and u.moves()=0 and u.reviews('uncounted')->0->>'qty'='1.000' then 'OK A10 retur sebelum opname tidak mengubah stok' else 'GAGAL A10' end;
select public.djm_submit_pkb_final_bill(u.p(1),gen_random_uuid()) is not null;
select u.act('owner');
select case when public.djm_decide_pkb_final_bill(u.p(1),u.bill(u.p(1)),gen_random_uuid(),'approved','[]',null,null,null)->>'grand_total'='175000.00' then 'OK A11 barang yang dilewati tetap ditagih' else 'GAGAL A11' end;
select case when (r->'parts'->0->>'qty')='1' then 'OK A12 laporan menghitung pemakaian tanpa mutasi' else 'GAGAL A12 '||(r->'parts')::text end
 from public.djm_get_owner_report((now() at time zone 'Asia/Jakarta')::date,(now() at time zone 'Asia/Jakarta')::date,'day') r;
select u.act('admin');

-- B. Contoh rencana: fisik 5, dipakai 2, sisa 3.
select u.siap(2,2) as j2 \gset
select u.siap(3,2) as j3 \gset
select u.siap(4,4) as j4 \gset
select u.jv(:'j2') as v2 \gset
select u.selesai(2,:'j2',2,'{"counted":5}');
select case when u.stok()=3 and u.moves()=2 then 'OK B1 fisik 5 dipakai 2 sisa 3' else 'GAGAL B1 '||u.stok() end;
select case when jsonb_array_length(u.reviews('uncounted'))=0 then 'OK B2 pemakaian lama selesai setelah opname' else 'GAGAL B2' end;
select case when r->0->>'before'='0.000' and r->0->>'counted'='5.000' and r->0->>'pkb_number'='PKB-92-2' and r->0->>'actor'='Admin Uji' then 'OK B3 hitungan tercatat untuk Owner' else 'GAGAL B3 '||r::text end from u.reviews('counted') r;
\echo --- B4 stok sudah cukup, Admin mengisi stok (harus 40001)
select u.selesai(3,:'j3',2,'{"counted":50}');
\echo --- B5 stok sudah cukup, dilewati (harus 40001)
select u.selesai(3,:'j3',2,'{"uncounted":true}');
select case when u.selesai(3,:'j3',2,'{}')='completed' and u.stok()=1 then 'OK B6 stok cukup: alur lama tetap' else 'GAGAL B6' end;
-- C. Stok ada tetapi kurang: dilewati tidak menyentuh sisa stok, lalu retur sesudah opname menambah stok.
select case when u.selesai(4,:'j4',4,'{"uncounted":true}')='completed' and u.stok()=1 then 'OK C1 stok kurang boleh dilewati' else 'GAGAL C1' end;
select u.act('owner');
select public.djm_record_inventory_opname(gen_random_uuid(),:'part',u.rev(),'pcs',6,'Hitung rak') is not null;
select u.act('admin');
select u.retur(4,:'j4',1) is not null;
select case when u.stok()=7 then 'OK C2 retur sesudah opname menambah stok' else 'GAGAL C2 '||u.stok() end;
select u.retur(2,:'j2',1) is not null;
select case when u.stok()=8 then 'OK C3 retur biasa tetap menambah stok' else 'GAGAL C3' end;
reset role;
select case when bool_and((movement_id is null)=(unit_cost is not null)) then 'OK D1 modal terkunci untuk pemakaian tanpa mutasi' else 'GAGAL D1' end from djm.pkb_stock_events where original_issue_id is null;
select case when bool_and(b.on_hand=(select sum(qty_delta) from djm.stock_movements m where m.sparepart_id=b.sparepart_id)) then 'OK D2 saldo sama dengan jumlah mutasi' else 'GAGAL D2' end from djm.stock_balances b;
set role anon;
\echo --- D3 tanpa login (harus 42501)
select public.djm_list_pkb_stock_reviews();
\echo --- D4 fungsi internal dipanggil langsung (harus 42501)
select djm.count_stock_from_pkb(null,null,0,1,1);
reset role;
