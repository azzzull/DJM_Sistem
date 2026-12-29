-- Uji lokal kandidat 068 (mekanik sekali pilih, batas harga non-stok).
-- Urutan: migration 001–068 pada database kosong + stub, lalu file ini. Jalankan lewat tests/run_local.sh.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)".
\set ON_ERROR_STOP 0
\set owner '93000000-0000-4000-8000-0000000000a1'
\set admin '93000000-0000-4000-8000-0000000000a2'
\set joko '93000000-0000-4000-8000-0000000000a8'
\set budi '93000000-0000-4000-8000-0000000000a9'
\set pkb '93000000-0000-4000-8000-0000000000b1'
\set pkb2 '93000000-0000-4000-8000-0000000000b2'
\set jasa '93000000-0000-4000-8000-0000000000d1'
create schema u; grant usage on schema u to authenticated;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.mechanics(id,name) values (:'joko','Joko'),(:'budi','Budi');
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
create function u.mek(j uuid) returns text language sql security definer as $$
 select string_agg(m.name,',' order by m.name) from djm.workshop_mechanic_links l join djm.mechanics m on m.id=l.mechanic_id where l.job_id=j and l.removed_at is null$$;
create function u.jv(j uuid) returns int language sql security definer as $$select row_version from djm.service_jobs where id=j$$;
create function u.est(j uuid) returns uuid language sql security definer as $$select id from djm.estimate_versions where workshop_job_id=j and status<>'superseded'$$;
create function u.line(j uuid,k text) returns uuid language sql security definer as $$select id from djm.estimate_lines where estimate_id=u.est(j) and item_type=k$$;
create function u.item(i uuid) returns djm.pkb_non_stock_items language sql security definer as $$select * from djm.pkb_non_stock_items where id=i$$;
create function u.notif(i uuid,k text) returns bigint language sql security definer as $$select count(*) from djm.notifications where entity_id=i and kind=k and recipient_role='owner'$$;
create function u.rec(p uuid,src text,ids uuid[],key uuid default gen_random_uuid(),insp uuid default null,ver int default null) returns jsonb language sql volatile as $$
 select public.djm_save_workshop_record_plan(p,key,src,insp,ver,null,ids,jsonb_build_array(jsonb_build_object('service_id','93000000-0000-4000-8000-0000000000d1','finding','Kampas tipis')),array[]::text[])$$;
create function u.ns(j uuid,d jsonb,i uuid default null,act text default 'add') returns uuid language sql volatile as $$
 select (public.djm_save_pkb_non_stock('93000000-0000-4000-8000-0000000000b1',j,i,(u.item(i)).version,gen_random_uuid(),act,
  case act when 'add' then jsonb_build_object('label','Klip','unit','pcs','qty','2') else '{}' end||d)->>'id')::uuid$$;
create function u.selesai_setuju(j uuid,i uuid,price numeric) returns void language plpgsql as $$begin
 perform public.djm_issue_pkb_estimate('93000000-0000-4000-8000-0000000000b1',j,u.jv(j),u.est(j),gen_random_uuid(),'whatsapp',null,jsonb_build_array(
  jsonb_build_object('kind','labor','ref','93000000-0000-4000-8000-0000000000d1','qty',1,'expected_price',100000),
  jsonb_build_object('kind','non_stock','ref',i,'qty',2,'expected_price',price)));
 perform public.djm_record_pkb_estimate_decision('93000000-0000-4000-8000-0000000000b1',u.line(j,'labor'),gen_random_uuid(),'approved','phone',clock_timestamp(),null);
 perform public.djm_record_pkb_estimate_decision('93000000-0000-4000-8000-0000000000b1',u.line(j,'non_stock'),gen_random_uuid(),'approved','phone',clock_timestamp(),null);
end$$;
grant execute on all functions in schema u to authenticated;

set role authenticated;
select u.act('admin') \g /dev/null
\echo '--- Mekanik'
select u.rec(:'pkb','inspection',array[:'joko',:'budi']::uuid[],'93000000-0000-4000-8000-000000000101')->'job_ids'->>0 as j \gset
select case when u.mek(:'j')='Budi,Joko' then 'OK 1 pemeriksa menjadi mekanik pekerjaan' else 'GAGAL 1' end;
select case when u.rec(:'pkb','inspection',array[:'joko',:'budi']::uuid[],'93000000-0000-4000-8000-000000000101')->'job_ids'->>0=:'j' and u.jv(:'j')=2
  then 'OK 2 simpan ulang tidak menggandakan penugasan' else 'GAGAL 2' end;
select u.rec(:'pkb','direct_request',array[]::uuid[])->'job_ids'->>0 as j2 \gset
select case when u.mek(:'j2')='Budi,Joko' then 'OK 3 permintaan susulan memakai mekanik pemeriksa PKB' else 'GAGAL 3' end;
select u.rec(:'pkb2','direct_request',array[]::uuid[])->'job_ids'->>0 as j3 \gset
select case when u.mek(:'j3') is null then 'OK 4 tanpa pengecekan, mekanik dipilih saat mulai' else 'GAGAL 4' end;
select public.djm_save_workshop_task(:'pkb',gen_random_uuid(),'assign_job',:'j2',u.jv(:'j2'),array[:'budi']::uuid[],null) \g /dev/null
select case when u.mek(:'j2')='Budi' and u.mek(:'j')='Budi,Joko' then 'OK 5 mekanik satu pekerjaan tetap bisa diganti' else 'GAGAL 5' end;
reset role; update djm.mechanics set is_active=false where id=:'joko'; set role authenticated;
select u.rec(:'pkb','direct_request',array[]::uuid[])->'job_ids'->>0 as j4 \gset
select case when u.mek(:'j4')='Budi' then 'OK 6 mekanik nonaktif tidak ikut' else 'GAGAL 6' end;
reset role; update djm.mechanics set is_active=true where id=:'joko'; set role authenticated;

\echo '--- Barang non-stok, Admin'
select u.ns(:'j','{"proposed_cost":"10000","proposed_price":"12000"}') as pas \gset
select case when (i).state='authorized' and (i).selling_price=12000 and (i).authorized_by=:'admin' and u.notif(:'pas','non_stock')=0
  then 'OK 7 tepat modal x 1,2 langsung berlaku' else 'GAGAL 7' end from (select u.item(:'pas') i) x;
\echo '8 di bawah batas (harus ditolak)'
select u.ns(:'j','{"proposed_cost":"10000","proposed_price":"11999.99"}');
\echo '9 di bawah batas dengan alasan Admin (harus ditolak)'
select u.ns(:'j','{"proposed_cost":"10000","proposed_price":"11000","note":"kata Owner"}');
select u.ns(:'j','{"proposed_price":"12000"}') as tanpa \gset
select case when (u.item(:'tanpa')).state='proposed' and u.notif(:'tanpa','non_stock')=1 then 'OK 10 tanpa modal tetap menunggu Owner' else 'GAGAL 10' end;
select u.ns(:'j','{"proposed_cost":"10000"}') as tanpaharga \gset
select case when (u.item(:'tanpaharga')).state='proposed' then 'OK 11 tanpa harga jual tetap menunggu Owner' else 'GAGAL 11' end;
select u.ns(:'j','{"proposed_cost":"0","proposed_price":"0"}') as gratis \gset
select case when (u.item(:'gratis')).state='proposed' then 'OK 12 barang gratis tetap menunggu Owner' else 'GAGAL 12' end;
\echo '13 Admin mengubah harga jual (harus ditolak)'
select u.ns(:'j','{"selling_price":"15000","note":"x"}',:'pas','adjust_price');

\echo '--- Barang non-stok, Owner'
select u.act('owner') \g /dev/null
\echo '14 Owner di bawah batas tanpa alasan (harus ditolak)'
select u.ns(:'j','{"proposed_cost":"10000","proposed_price":"11000"}');
select case when (u.item(u.ns(:'j','{"proposed_cost":"10000","proposed_price":"11000","note":"garansi"}'))).state='authorized' then 'OK 15 Owner boleh dengan alasan' else 'GAGAL 15' end;
select case when (u.item(u.ns(:'j','{"proposed_price":"5000"}'))).state='authorized' then 'OK 16 Owner tanpa modal tetap langsung berlaku' else 'GAGAL 16' end;
\echo '17 ACC Owner di bawah batas tanpa alasan (harus ditolak)'
select u.ns(:'j','{"selling_price":"11000"}',:'tanpaharga','authorize');
select case when (u.item(u.ns(:'j','{"selling_price":"11000","note":"langganan"}',:'tanpaharga','authorize'))).selling_price=11000 then 'OK 18 ACC Owner di bawah batas dengan alasan' else 'GAGAL 18' end;

\echo '--- Modal aktual saat dibeli'
select u.act('admin') \g /dev/null
select u.selesai_setuju(:'j',:'pas',12000) \g /dev/null
select u.ns(:'j',jsonb_build_object('unit_cost','11000','seller','Toko','date',(now() at time zone 'Asia/Jakarta')::date),:'pas','buy') \g /dev/null
select case when (u.item(:'pas')).unit_cost=11000 and u.notif(:'pas','non_stock_cost')=1 then 'OK 19 modal naik tetap dicatat dan Owner diberi tahu' else 'GAGAL 19' end;
select case when public.djm_save_service_job(:'pkb',gen_random_uuid(),'start',:'j',u.jv(:'j'),null,null,null)->>'status'='in_progress'
  then 'OK 20 pekerjaan mulai tanpa memilih mekanik lagi' else 'GAGAL 20' end;
reset role;
