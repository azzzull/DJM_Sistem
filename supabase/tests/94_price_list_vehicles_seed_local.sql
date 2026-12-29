-- Data sebelum 069: model lama buatan pengguna harus tetap utuh dan ikut dikenali.
insert into djm.vehicle_brands(name) select x from unnest(array['Hyundai','Honda']) x where not exists (select 1 from djm.vehicle_brands where lower(name)=lower(x));
delete from djm.vehicle_models where lower(name) in ('creta','trajet mt','crv gen 4');
insert into djm.vehicle_models(id,brand_id,name) select v.id::uuid,b.id,v.name from (values ('69000000-0000-4000-8000-000000000003','hyundai','Trajet MT'),
 ('69000000-0000-4000-8000-000000000004','honda','CRV Gen 4'),('69000000-0000-4000-8000-000000000005','hyundai','creta')) v(id,brand,name) join djm.vehicle_brands b on lower(b.name)=v.brand;
create table public.models_before as select * from djm.vehicle_models;
