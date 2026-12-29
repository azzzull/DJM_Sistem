-- Uji lokal kandidat 069 (model mobil dan pemasok dari daftar harga). Urutan: 001–068, seed 94, 069, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '69000000-0000-4000-8000-0000000000a1'
\set imp '69000000-0000-4000-8000-000000000101'
create function pg_temp.cocok(b text,f text) returns text language sql as $$
 select coalesce(string_agg(m.name,', ' order by m.name collate "C"),'-') from unnest(djm.price_list_vehicle_models(b,f)) x(id) join djm.vehicle_models m on m.id=x.id$$;
select case when (select count(*) from djm.vehicle_brands where lower(name)='hyundai')=1 and (select count(*) from djm.vehicle_models where lower(name)='creta')=1
  and (select name from djm.vehicle_models where id='69000000-0000-4000-8000-000000000005')='creta'
  and not exists (select 1 from public.models_before b left join djm.vehicle_models m on m.id=b.id where m is distinct from b::text::djm.vehicle_models) then 'OK 1 merek dan model lama tidak diubah atau digandakan' else 'GAGAL 1' end;
select case when count(*) filter (where hasil is distinct from harap)=0 then 'OK 2 '||count(*)||' contoh tulisan pemasok dikenali'
  else 'GAGAL 2 '||string_agg(f||' => '||hasil,' ; ') filter (where hasil is distinct from harap) end
from (select b,f,harap,pg_temp.cocok(b,f) hasil from (values
 ('HMID','LX','Palisade'),('HMID','CM,DM,TM','Santa Fe CM, Santa Fe DM, Santa Fe TM'),('HMID','4U;4V','Santa Fe Hybrid, Santa Fe Non Hybrid'),
 ('HMID','ALL','-'),('HMID','X3,X4','Accent'),('HMID','OS','Kona, Kona EV'),('HMID','PB.IB','Grand i20, i20'),('HMID','FO','Trajet, Trajet MT'),('HMID',null,'-'),
 ('MANDO','HYUNDAI, GRAND AVEGA (RB)-N RIO','Grand Avega, New Rio'),('MANDO','HYUNDAI, NEW SANTAFE (DM), N SORENTO','New Sorento, Santa Fe DM'),
 ('MANDO','HYUNDAI, NEW TUCSON','-'),('MANDO','HYUNDAI, NEW TUCSON (TL)','New Tucson TL'),('HMI-QP','HYUNDAI, CRETA, STARGAZER X','Stargazer, creta'),
 ('HMI-QP','HYUNDAI, NEW SANTAFE ™ dsl','Santa Fe TM'),('MANDO','CHEVROLET, SPARK 1.2L','Spark 1.2'),('MANDO','CHEVROLET, NEW AVEO, AVEO','Aveo, New Aveo'),
 ('MANDO','KIA, PRIDE OLD MT','Pride'),('MANDO','HYUNDAI, ATOZ 1.0','Atoz 1.0'),('MANDO','HYUNDAI, i20 IB, grand avega','Grand Avega, Grand i20'),
 ('MANDO','HYUNDAI, H-1 DSL A1','H-1')) v(b,f,harap)) x;
select case when count(*)=1 then 'OK 3 pemasok tercatat sekali' else 'GAGAL 3' end from djm.suppliers where name='PT Cakra Indonesia Autopart';

insert into auth.users(id,email) values (:'owner','o@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true);
select set_config('request.jwt.claim.sub',:'owner',false) \g /dev/null
set role authenticated;
select public.djm_start_price_list_import(:'imp','harga.xlsx','2026-03-04',2);
select public.djm_upload_price_list_rows(:'imp','MANDO','MANDO','[{"row":4,"part":"MPH26","name":"PAD KIT","price":"300000","fitment":"HYUNDAI, TRAJET"}]');
select public.djm_upload_price_list_rows(:'imp','R PRICE','HMID','[{"row":4,"part":"5170002000","name":"HUB","price":"300000","fitment":"LX,TM"}]');
select public.djm_apply_price_list_import(:'imp',true) \g /dev/null
select case when i->'models'='["Hyundai Trajet", "Hyundai Trajet MT"]' and i->>'supplier'='PT Cakra Indonesia Autopart' then 'OK 4 pencarian menampilkan nama mobil dan pemasok' else 'GAGAL 4 '||i::text end, i->>'id' as i1
 from (select public.djm_search_price_list('MPH26')->'items'->0 i) x \gset r_
select :'r_case' as hasil;
select public.djm_search_price_list('5170002000')->'items'->0->>'id' as i2 \gset
select public.djm_add_price_list_item_to_master(gen_random_uuid(),:'r_i1','pcs',null,350000)->>'id' as p1 \gset
select public.djm_add_price_list_item_to_master(gen_random_uuid(),:'i2','pcs',null,350000)->>'id' as p2 \gset
reset role;
select case when (select string_agg(m.name||f.verified,',' order by m.name) from djm.sparepart_vehicle_models f join djm.vehicle_models m on m.id=f.vehicle_model_id where f.sparepart_id=:'p1')='Trajetfalse,Trajet MTfalse'
  and (select s.name from djm.sparepart_suppliers x join djm.suppliers s on s.id=x.supplier_id where x.sparepart_id=:'p1')='PT Cakra Indonesia Autopart'
  then 'OK 5 barang master terhubung ke mobil dan pemasok' else 'GAGAL 5' end;
select case when (select count(*) from djm.sparepart_vehicle_models where sparepart_id=:'p2')=2 and not exists (select 1 from djm.sparepart_suppliers where sparepart_id=:'p2')
  then 'OK 6 HMID: dua mobil, tanpa pemasok karena filenya tidak menyebut' else 'GAGAL 6' end;
insert into djm.vehicles(id,current_plate,brand_id,model_id,production_year) select '69000000-0000-4000-8000-0000000000e1','B 1 UJI',brand_id,id,2020 from djm.vehicle_models where name='CRV Gen 4';
select case when djm.pkb_part_compatibility(:'p1',v)='unknown' then 'OK 7 mobil di luar daftar pemasok tidak ditolak' else 'GAGAL 7' end from djm.vehicles v;
set role anon;
\echo --- 8 tabel kamus tertutup (harus ditolak)
select count(*) from djm.price_list_vehicle_aliases;
reset role;
