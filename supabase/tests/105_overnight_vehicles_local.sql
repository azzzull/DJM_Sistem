-- Uji lokal kandidat 081 (kendaraan menginap). Urutan: 001–081, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set owner '10500000-0000-4000-8000-0000000000a1'
\set admin '10500000-0000-4000-8000-0000000000a2'
insert into auth.users(id,email) values (:'owner','o@x'),(:'admin','a@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true),(:'admin','Admin Uji','admin',true);
insert into djm.customers(id,name) values ('10500000-0000-4000-8000-0000000000c1','Pelanggan uji');
insert into djm.vehicles(id,current_plate) select ('10500000-0000-4000-8000-0000000000e'||n)::uuid,'B '||n||' UJI' from generate_series(1,7) n;
insert into djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) select id,'10500000-0000-4000-8000-0000000000c1','2026-01-01' from djm.vehicles;
-- Waktu WIB. 1 masuk pagi, 2 masuk setelah tutup, 3 sudah dibawa pulang, 4 diantar kembali setelah tutup, 5 selesai, 6 dua malam, 7 tepat jam tutup.
insert into djm.service_orders(id,order_number,customer_id,vehicle_id,checked_in_at,current_status)
select ('10500000-0000-4000-8000-0000000000b'||n)::uuid,'M'||n,'10500000-0000-4000-8000-0000000000c1',('10500000-0000-4000-8000-0000000000e'||n)::uuid,t::timestamptz,s
from (values (1,'2026-06-10 09:00+07','in_progress'),(2,'2026-06-10 17:30+07','received'),(3,'2026-06-10 09:00+07','diagnosing'),(4,'2026-06-09 09:00+07','approved'),
 (5,'2026-06-09 09:00+07','completed'),(6,'2026-06-08 18:00+07','ready_for_pickup'),(7,'2026-06-10 17:00+07','received')) v(n,t,s);
insert into djm.vehicle_custody_events(service_order_id,version,status,actual_at,actor_user_id,actor_name,recorded_at)
select ('10500000-0000-4000-8000-0000000000b'||n)::uuid,v,s,t::timestamptz,:'owner','Owner Uji',t::timestamptz
from (values (1,1,'left','2026-06-10 19:00+07'),(3,1,'left','2026-06-10 09:00+07'),(3,2,'picked_up','2026-06-10 16:00+07'),
 (4,1,'picked_up','2026-06-09 16:00+07'),(4,2,'left','2026-06-10 17:10+07')) x(n,v,s,t);
create function pg_temp.daftar(t timestamptz) returns text language sql as $$
 select coalesce(string_agg((i->>'order_number')||'='||(i->>'nights'),',' order by i->>'order_number'),'-')||' /'||(j->>'total') from (select djm.overnight_vehicles(t) j) x left join lateral jsonb_array_elements(j->'items') i on true group by j$$;
select case when pg_temp.daftar('2026-06-10 16:59+07')='M6=1 /1' then 'OK 1 sebelum tutup hanya mobil dari malam kemarin' else 'GAGAL 1 '||pg_temp.daftar('2026-06-10 16:59+07') end;
select case when pg_temp.daftar('2026-06-10 17:00+07')='M1=1,M6=2 /2' then 'OK 2 tepat jam tutup: yang selesai, dibawa pulang, dan baru datang tidak ikut' else 'GAGAL 2 '||pg_temp.daftar('2026-06-10 17:00+07') end;
select case when pg_temp.daftar('2026-06-11 08:00+07')='M1=1,M6=2 /2' then 'OK 3 besok pagi daftar sama' else 'GAGAL 3 '||pg_temp.daftar('2026-06-11 08:00+07') end;
select case when pg_temp.daftar('2026-06-11 17:00+07')='M1=2,M2=1,M4=1,M6=3,M7=1 /5' then 'OK 4 malam berikutnya, mobil yang diantar kembali dihitung sejak kembali' else 'GAGAL 4 '||pg_temp.daftar('2026-06-11 17:00+07') end;
select case when (djm.overnight_vehicles('2026-06-11 08:00+07')->>'last_close')::timestamptz='2026-06-10 17:00+07' then 'OK 5 waktu tutup terakhir' else 'GAGAL 5' end;
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false) \g /dev/null
select case when (public.djm_list_overnight_vehicles()->>'total')::int=5 then 'OK 6 Admin dapat membuka daftar' else 'GAGAL 6' end;
\echo Admin mengubah jam tutup harus ditolak:
select public.djm_set_closing_time('18:00');
\echo Memanggil fungsi internal harus ditolak:
select djm.overnight_vehicles(now());
select set_config('request.jwt.claim.sub',:'owner',false) \g /dev/null
\echo Jam di luar pilihan harus ditolak:
select public.djm_set_closing_time('17:15');
select case when public.djm_get_workshop_settings()->>'closing_time'='17:00' then 'OK 7 jam awal 17.00 tidak berubah' else 'GAGAL 7' end;
select case when public.djm_set_closing_time('18:00')->>'closing_time'='18:00' then 'OK 8 Owner mengubah jam' else 'GAGAL 8' end;
reset role;
select case when pg_temp.daftar('2026-06-10 17:59+07')='M6=1 /1' and pg_temp.daftar('2026-06-10 18:00+07')='M1=1,M2=1,M4=1,M6=2,M7=1 /5' then 'OK 9 jam baru langsung dipakai' else 'GAGAL 9 '||pg_temp.daftar('2026-06-10 17:59+07')||' | '||pg_temp.daftar('2026-06-10 18:00+07') end;
select case when count(*)=1 then 'OK 10 perubahan jam tercatat di audit' else 'GAGAL 10' end from djm.audit_logs where action='workshop_closing_time' and actor_user_id=:'owner';
set role anon;
\echo Tanpa login harus ditolak:
select public.djm_list_overnight_vehicles();
reset role;
