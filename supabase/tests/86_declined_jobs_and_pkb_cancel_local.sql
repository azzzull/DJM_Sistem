-- Uji lokal kandidat 061 (pekerjaan ditolak tidak menahan tagihan, pembatalan PKB oleh Owner).
-- Urutan: migration 001–061 pada database kosong + stub, lalu file ini. Jalankan lewat tests/run_local.sh.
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

-- A. Satu pekerjaan selesai, satu ditolak → tagihan sampai serah terima.
select u.act('admin');
select u.p(1) as pkb \gset
select u.job(:'pkb','Ganti kampas') as j1 \gset
select u.job(:'pkb','Servis AC') as j2 \gset
select u.q(:'pkb',:'j1',:'jasa',100000) is not null, u.q(:'pkb',:'j2',:'jasa2',175000) is not null;
select u.dec(:'pkb',u.line(:'j1','labor'),'approved') is not null;
select u.start(:'pkb',:'j1'), u.fin(:'pkb',:'j1');
select case when u.st(:'pkb')='in_progress' and not (public.djm_get_pkb_final_bill(:'pkb')->>'ready')::boolean
  then 'OK A1 penawaran belum diputuskan tetap menahan' else 'GAGAL A1 '||u.st(:'pkb') end;
\echo --- A2 tagihan sebelum keputusan (harus jobs_not_completed)
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid());
select u.dec(:'pkb',u.line(:'j2','labor'),'rejected') is not null;
select case when u.st(:'pkb')='ready_for_pickup' then 'OK A3 siap diambil setelah sisanya ditolak' else 'GAGAL A3 '||u.st(:'pkb') end;
select u.q(:'pkb',:'j2',:'jasa2',175000) is not null;
select case when u.st(:'pkb')='in_progress' and (r->>'open_jobs')::int=1 and not (r->>'ready')::boolean
  then 'OK A4 penawaran ulang kembali menahan' else 'GAGAL A4 '||u.st(:'pkb') end from public.djm_get_pkb_final_bill(:'pkb') r;
select u.dec(:'pkb',u.line(:'j2','labor'),'rejected') is not null;
select case when (r->>'ready')::boolean and r->'preview'->>'subtotal'='100000.00' and jsonb_array_length(r->'preview'->'lines')=1
  then 'OK A5 pratinjau hanya pekerjaan yang dikerjakan' else 'GAGAL A5 '||r::text end from public.djm_get_pkb_final_bill(:'pkb') r;
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid())->>'status';
select u.act('owner');
select case when public.djm_decide_pkb_final_bill(:'pkb',u.bill(:'pkb'),gen_random_uuid(),'approved','[]',null,null,null)->>'grand_total'='100000.00'
  then 'OK A6 tagihan di-ACC' else 'GAGAL A6' end;
select u.act('admin');
\echo --- A7 tawarkan ulang setelah tagihan di-ACC (harus bill_approved)
select u.q(:'pkb',:'j2',:'jasa2',175000);
select case when public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','100000','cash',null,null)->>'receipt_number' is not null then 'OK A8 lunas' else 'GAGAL A8' end;
select case when public.djm_release_pkb_vehicle(:'pkb',gen_random_uuid(),null)->>'status'='completed' then 'OK A9 Admin menyerahkan kendaraan' else 'GAGAL A9' end;

-- B. Pembatalan PKB kosong.
select u.p(2) as pkb \gset
\echo --- B1 Admin membatalkan (harus 42501)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Salah input');
select u.act('owner');
\echo --- B2 tanpa alasan (harus cancel_note_invalid)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),' ');
select case when public.djm_cancel_pkb(:'pkb','86000000-0000-4000-8000-000000000901','Salah input')->>'status'='cancelled' then 'OK B3 PKB kosong dibatalkan' else 'GAGAL B3' end;
select case when public.djm_cancel_pkb(:'pkb','86000000-0000-4000-8000-000000000901','Salah input')->>'status'='cancelled' then 'OK B4 kirim ulang kunci sama' else 'GAGAL B4' end;
\echo --- B5 batalkan lagi (harus DJ074)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Lagi');
\echo --- B6 tambah pekerjaan pada PKB batal (harus job_pkb_closed)
select u.job(:'pkb','Pekerjaan baru');
reset role;
select case when count(*)=1 and min(e.note)='Salah input' and (select count(*) from djm.audit_logs where action='pkb_cancelled' and entity_id=u.p(2))=1
  then 'OK B7 riwayat dan audit satu kali' else 'GAGAL B7' end from djm.service_status_events e where service_order_id=u.p(2) and next_status='cancelled';
set role authenticated;

-- C. Semua item ditolak.
select u.act('admin');
select u.p(3) as pkb \gset
select u.job(:'pkb','Servis AC') as j1 \gset
select u.q(:'pkb',:'j1',:'jasa2',175000) is not null;
select u.dec(:'pkb',u.line(:'j1','labor'),'rejected') is not null;
\echo --- C1 tagihan tanpa pekerjaan selesai (harus jobs_not_completed)
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid());
select case when not (public.djm_get_pkb_final_bill(:'pkb')->>'ready')::boolean and u.st(:'pkb')<>'ready_for_pickup' then 'OK C2 tidak dianggap siap diambil' else 'GAGAL C2 '||u.st(:'pkb') end;
select u.act('owner');
select case when public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Pelanggan menolak semua')->>'status'='cancelled' then 'OK C3 dibatalkan' else 'GAGAL C3' end;

-- D. Uang muka menahan pembatalan sampai dikembalikan.
select u.p(4) as pkb \gset
select public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','50000','cash',null,null) is not null;
\echo --- D1 ada uang muka (harus cancel_paid)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis');
select public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'refund','50000','cash',null,'Batal servis') is not null;
select case when public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis')->>'status'='cancelled' then 'OK D2 setelah uang dikembalikan' else 'GAGAL D2' end;

-- E. Sparepart keluar menahan pembatalan sampai diretur; pekerjaan selesai tidak dapat dibatalkan.
select u.act('admin');
select u.p(5) as pkb \gset
select u.job(:'pkb','Ganti kampas') as j1 \gset
select u.q(:'pkb',:'j1',:'jasa',100000,2) is not null;
select u.dec(:'pkb',u.line(:'j1','labor'),'approved') is not null, u.dec(:'pkb',u.line(:'j1','part'),'approved') is not null;
select u.start(:'pkb',:'j1');
select public.djm_post_pkb_stock(:'pkb',u.line(:'j1','part'),null,gen_random_uuid(),2,u.rev(),null,true) is not null;
select u.act('owner');
\echo --- E1 sparepart sudah keluar (harus cancel_stock_out)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis');
select public.djm_post_pkb_stock(:'pkb',u.line(:'j1','part'),u.issue(u.line(:'j1','part')),gen_random_uuid(),2,u.rev(),'retur utuh') is not null;
select case when public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis')->>'status'='cancelled' then 'OK E2 setelah retur' else 'GAGAL E2' end;
\echo --- E3 PKB sudah diserahkan (harus DJ074)
select public.djm_cancel_pkb(u.p(1),gen_random_uuid(),'Batal servis');
select u.p(6) as pkb \gset
select u.job(:'pkb','Ganti kampas') as j1 \gset
select u.q(:'pkb',:'j1',:'jasa',100000) is not null;
select u.dec(:'pkb',u.line(:'j1','labor'),'approved') is not null;
select u.start(:'pkb',:'j1'), u.fin(:'pkb',:'j1');
\echo --- E4 pekerjaan sudah selesai (harus cancel_job_completed)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis');
select public.djm_submit_pkb_final_bill(:'pkb',gen_random_uuid())->>'status';
\echo --- E5 tagihan sudah diajukan (harus cancel_bill_exists)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis');

-- F. Permintaan ACC yang menunggu ikut ditutup; barang yang sudah dibeli menahan pembatalan.
select u.act('admin');
select u.p(7) as pkb \gset
select u.job(:'pkb','Selang') as j1 \gset
select u.q(:'pkb',:'j1',:'jasa',100000) is not null;
reset role;
insert into djm.pkb_non_stock_items(id,job_id,label,unit,qty,state) values ('86000000-0000-4000-8000-000000000701',:'j1','Selang','pcs',1,'proposed');
insert into djm.pkb_service_price_requests(job_id,service_id,requested_by) values (:'j1',:'jasa',:'admin');
insert into djm.pkb_quote_reviews(service_order_id,subtotal,grand_total,submitted_by)
  select u.p(7),100000,100000,:'admin' where not exists (select 1 from djm.pkb_quote_reviews where service_order_id=u.p(7) and status='pending');
update djm.pkb_non_stock_items set state='purchased' where id='86000000-0000-4000-8000-000000000701';
set role authenticated;
select u.act('owner');
\echo --- F1 barang non-stok sudah dibeli (harus cancel_non_stock)
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis');
reset role; update djm.pkb_non_stock_items set state='proposed' where id='86000000-0000-4000-8000-000000000701'; set role authenticated;
select public.djm_owner_inbox_count() as sebelum \gset
select public.djm_cancel_pkb(:'pkb',gen_random_uuid(),'Batal servis')->>'status';
reset role;
select case when (select count(*) from djm.pkb_quote_reviews where service_order_id=u.p(7) and status='pending')=0
  and (select status from djm.pkb_service_price_requests where job_id=:'j1')='rejected'
  and (select state from djm.pkb_non_stock_items where id='86000000-0000-4000-8000-000000000701')='cancelled'
  and u.st(u.p(7))='cancelled' then 'OK F2 permintaan ACC ditutup' else 'GAGAL F2' end;
set role authenticated;
select case when public.djm_owner_inbox_count()=:sebelum-3 then 'OK F3 kotak masuk Owner bersih' else 'GAGAL F3 '||public.djm_owner_inbox_count()||' dari '||:sebelum end;
reset role;

select case when has_function_privilege('authenticated','public.djm_cancel_pkb(uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('anon','public.djm_cancel_pkb(uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('authenticated','djm.service_job_declined(uuid)','EXECUTE') then 'OK G1 hak akses' else 'GAGAL G1' end;
