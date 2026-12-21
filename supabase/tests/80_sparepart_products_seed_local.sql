-- Data awal untuk uji lokal kandidat 055, dijalankan pada database 001–054 SEBELUM migration 055.
-- Meniru data produksi: dua SKU bernama sama dengan beda spasi dan huruf satuan. Bukan untuk produksi.
\set ON_ERROR_STOP 1
set session_replication_role = replica;
insert into auth.users(id,email) values ('55000000-0000-4000-8000-0000000000a1','o@x'),('55000000-0000-4000-8000-0000000000a2','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values
 ('55000000-0000-4000-8000-0000000000a1','Owner Uji','owner',true),('55000000-0000-4000-8000-0000000000a2','Admin Uji','admin',true);
insert into djm.part_brands(id,name) values ('55000000-0000-4000-8000-0000000000b1','Shell'),('55000000-0000-4000-8000-0000000000b2','Motul');
insert into djm.spareparts(id,sku,name,brand_id,specification,unit,category,active,master_status,selling_price,price_set_by,price_set_at,procurement_method,created_at) values
 ('55000000-0000-4000-8000-0000000000f1','SP-T1','Oli Mesin 1L','55000000-0000-4000-8000-0000000000b1','10W - 30','botol','Mesin',true,'active',110000,'55000000-0000-4000-8000-0000000000a1',now(),'stock','2026-12-01'),
 ('55000000-0000-4000-8000-0000000000f2','SP-T2',' oli  mesin 1L','55000000-0000-4000-8000-0000000000b1','5W - 30','Botol','Mesin',true,'active',125000,'55000000-0000-4000-8000-0000000000a1',now(),'stock','2026-12-02'),
 ('55000000-0000-4000-8000-0000000000f3','SP-T3','Fanbelt',null,null,'pcs',null,true,'active',90000,'55000000-0000-4000-8000-0000000000a1',now(),'stock','2026-12-03');
set session_replication_role = origin;
