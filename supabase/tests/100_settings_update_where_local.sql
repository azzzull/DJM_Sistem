-- Uji lokal kandidat 076. Urutan: 001–076, lalu file ini. Bukan untuk produksi.
-- Produksi memuat `safeupdate` pada koneksi API; ekstensi itu tidak ada di sini, jadi langkah 4 memeriksa isi fungsinya.
\set ON_ERROR_STOP 0
\set owner '10000000-0000-4000-8000-0000000000a1'
insert into auth.users(id,email) values (:'owner','o@x');
insert into djm.staff_profiles(user_id,full_name,role,is_active) values (:'owner','Owner Uji','owner',true);
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false) \g /dev/null
select public.djm_set_owner_approval_skip(true) \g /dev/null
select case when public.djm_get_workshop_settings()='{"skip_owner_approval":true}' then 'OK 1 tanpa ACC tersimpan' else 'GAGAL 1' end;
select case when public.djm_set_owner_approval_skip(false)='{"skip_owner_approval":false}' then 'OK 2 dimatikan' else 'GAGAL 2' end;
reset role; -- fungsi ini belum dibuka untuk aplikasi
select case when public.djm_set_pkb_quote_owner_review(true)='{"required":true}' then 'OK 3 ACC penawaran tersimpan' else 'GAGAL 3' end;
-- Penjaga untuk semua fungsi: UPDATE atau DELETE tanpa WHERE akan ditolak di produksi walau lolos di database uji.
select case when count(*)=0 then 'OK 4 tidak ada fungsi yang mengubah tabel tanpa WHERE' else 'GAGAL 4 '||string_agg(proname,', ') end
from pg_proc p where pronamespace in ('public'::regnamespace,'djm'::regnamespace) and exists (
  select 1 from regexp_matches(p.prosrc,'(update\s+djm\.\w+(?:\s+\w+)?\s+set[^;]*;|delete\s+from\s+djm\.[^;]*;)','gi') m where m[1] !~* '\mwhere\M');
