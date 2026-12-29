-- Uji lokal kandidat 070 (barang "ALL" di daftar harga). Urutan: 001–070, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '70000000-0000-4000-8000-0000000000a1'
\set imp '70000000-0000-4000-8000-000000000101'
insert into auth.users(id,email) values (:'owner','o@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true);
select set_config('request.jwt.claim.sub',:'owner',false) \g /dev/null
set role authenticated;
select public.djm_start_price_list_import(:'imp','harga.xlsx','2026-03-04',6) \g /dev/null
select public.djm_upload_price_list_rows(:'imp','R PRICE','HMID','[{"row":4,"part":"A1","name":"OLI","price":"1000","fitment":"ALL"},{"row":5,"part":"A2","name":"HUB","price":"1000","fitment":"TQ,IB,ALL"},{"row":6,"part":"A3","name":"HUB","price":"1000","fitment":"LX"},{"row":7,"part":"A6","name":"BELUM DI MASTER","price":"1000","fitment":"ALL"}]') \g /dev/null
select public.djm_upload_price_list_rows(:'imp','HMI QP','HMI-QP','[{"row":4,"part":"A4","name":"SEAL","price":"1000","fitment":"KIA, ALL"},{"row":5,"part":"A5","name":"SEAL","price":"1000","fitment":"KIA, ALL NEW RIO"}]') \g /dev/null
select public.djm_apply_price_list_import(:'imp',true) \g /dev/null
reset role;
create table public.daftar as select part_number,id from djm.price_list_items where part_number<>'A6';
grant select on public.daftar to authenticated;
set role authenticated;
select count(public.djm_add_price_list_item_to_master(gen_random_uuid(),id,'pcs',null,2000)) as n from public.daftar \gset
reset role;
create function pg_temp.hasil() returns text language sql as $$
 select string_agg(s.part_number||'='||(r->>'brand'),' ' order by s.part_number collate "C") from jsonb_array_elements(public.djm_list_brand_wide_spareparts()) r join djm.spareparts s on s.id=(r->>'id')::uuid$$;
select case when pg_temp.hasil()='A1=Hyundai A2=Hyundai A4=Kia' then 'OK 1 ALL dibaca per merek; ALL NEW RIO, LX, dan barang di luar master tidak ikut'
  else 'GAGAL 1 '||coalesce(pg_temp.hasil(),'-') end;
select case when not exists (select 1 from djm.spareparts where fits_all_vehicles) then 'OK 2 tidak ditandai universal' else 'GAGAL 2' end;
-- Merek lain dengan nomor part yang sama bukan barang pemasok ini.
insert into djm.part_brands(name) values ('Merek Lain');
update djm.spareparts set brand_id=(select id from djm.part_brands where name='Merek Lain') where part_number='A1';
select case when pg_temp.hasil()='A2=Hyundai A4=Kia' then 'OK 3 merek sparepart harus sama' else 'GAGAL 3 '||coalesce(pg_temp.hasil(),'-') end;
set role anon;
\echo --- 4 tanpa login (harus ditolak)
select public.djm_list_brand_wide_spareparts();
reset role;
