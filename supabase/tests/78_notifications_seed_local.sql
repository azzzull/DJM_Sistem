-- Data awal uji kandidat 053: item yang SUDAH menunggu sebelum 053 dipasang (untuk menguji backfill notifikasi Owner).
-- Urutan: migration 001–051, tests/73, tests/76, migration 052, tests/77, FILE INI, migration 053, tests/78.
\set ON_ERROR_STOP 1
\set admin '00000000-0000-0000-0000-0000000000a2'
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_create_counter_sale('53000000-0000-4000-8000-000000000001','Pembeli Lama',null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id','00000000-0000-0000-0000-000000000f04','qty','1')));
reset role;
