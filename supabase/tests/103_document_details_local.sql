-- Uji lokal kandidat 079 (data dokumen). Urutan: 001–079, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '98000000-0000-4000-8000-0000000000a1'
\set admin '98000000-0000-4000-8000-0000000000a2'
\set pkb '98000000-0000-4000-8000-0000000000b1'
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name,phone,whatsapp_phone) values ('98000000-0000-4000-8000-0000000000c1','Budi','021-1',' ');
insert into djm.vehicles(id,current_plate,make,model) values ('98000000-0000-4000-8000-0000000000e1','B 98 UJI','Kia','Rio');
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) values
 ('98000000-0000-4000-8000-0000000000e1','98000000-0000-4000-8000-0000000000c1',now()-interval '1 day');
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,odometer_km) values
 (:'pkb','PKB-98-1','98000000-0000-4000-8000-0000000000c1','98000000-0000-4000-8000-0000000000e1',45200);
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false) \g /dev/null
select case when public.djm_get_workshop_settings()='{"skip_owner_approval":false,"phone":null,"payment_info":null}' then 'OK 1 awalnya kosong, mode ACC tetap' else 'GAGAL 1' end;
\echo '2 Admin mengubah rekening (harus 42501)'
select public.djm_set_workshop_document_details('08','BCA 1');
select set_config('request.jwt.claim.sub',:'owner',false) \g /dev/null
\echo '3 rekening terlalu panjang (harus 22023)'
select public.djm_set_workshop_document_details(null,repeat('x',501));
select case when public.djm_set_workshop_document_details(' 0812 ',E'BCA 123 a.n. DJM\nMandiri 456\n')='{"skip_owner_approval":false,"phone":"0812","payment_info":"BCA 123 a.n. DJM\nMandiri 456"}'
 then 'OK 4 Owner menyimpan, spasi dirapikan' else 'GAGAL 4' end;
select public.djm_set_workshop_document_details('0812',E'BCA 123 a.n. DJM\nMandiri 456') \g /dev/null
select set_config('request.jwt.claim.sub',:'admin',false) \g /dev/null
select case when public.djm_get_workshop_settings()->>'phone'='0812' then 'OK 5 Admin dapat membaca untuk dokumen' else 'GAGAL 5' end;
select case when r->>'customer_phone'='021-1' and r->>'odometer_km'='45200' and r->>'customer'='Budi' and r ? 'balance' then 'OK 6 kasir membawa KM dan telepon' else 'GAGAL 6 '||r::text end from public.djm_get_pkb_cashier(:'pkb') r;
select case when r->>'customer_phone'='021-1' and r->>'odometer_km'='45200' then 'OK 7 detail PKB membawa telepon' else 'GAGAL 7' end from public.djm_get_service_order(:'pkb') r;
\echo '8 PKB tidak dikenal (harus P0002)'
select public.djm_get_pkb_cashier(gen_random_uuid());
reset role;
select case when count(*)=1 and min(before_data->>'phone') is null then 'OK 9 audit hanya saat berubah' else 'GAGAL 9' end from djm.audit_logs where action='workshop_document_details';
select case when not has_function_privilege('anon','public.djm_set_workshop_document_details(text,text)','execute') then 'OK 10 anon tertutup' else 'GAGAL 10' end;
