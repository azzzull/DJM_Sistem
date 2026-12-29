-- Data sebelum 064 untuk uji 89: satu barang berharga dengan stok awal 10.
\set owner '64000000-0000-4000-8000-0000000000a1'
\set admin '64000000-0000-4000-8000-0000000000a2'
\set part '64000000-0000-4000-8000-0000000000f1'
set session_replication_role = replica;
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
set session_replication_role = origin;
insert into djm.spareparts(id,sku,name,unit,active,master_status,unit_cost,selling_price,price_set_by,price_set_at,procurement_method)
values (:'part','SP-T64001','Kampas Rem','set',true,'active',50000,75000,:'owner',now(),'stock');
select djm.apply_stock_delta(:'part',10,'opening_stock','spareparts',:'part','t64-open',:'owner','awal');
