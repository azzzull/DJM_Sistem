-- Uji lokal kandidat 083. Urutan: 001–058, 84_..._seed_local.sql, 059–083, lalu file ini. Bukan untuk produksi.
\set ON_ERROR_STOP 0
\set admin '59000000-0000-4000-8000-0000000000a2'
\set v3 '59000000-0000-4000-8000-0000000000e3'
select (now() at time zone 'Asia/Jakarta')::date as today \gset
select :'today'::date+5 as visit \gset
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false) \g /dev/null
select public.djm_record_external_oil_change(:'v3',:'today'::date-300,null,null,'59000000-0000-4000-8000-000000000301','brake') \g /dev/null
select public.djm_get_oil_history(:'v3','brake')->'schedule'->>'schedule_id' as sid,public.djm_get_oil_history(:'v3','brake')->'schedule'->>'version' as ver \gset
\echo --- tanpa tanggal datang (harus ditolak)
select public.djm_record_oil_followup(:'sid',:ver,'visit_agreed');
\echo --- tanggal datang sudah lewat (harus ditolak)
select public.djm_record_oil_followup(:'sid',:ver,'visit_agreed','whatsapp',:'today'::date-1);
select public.djm_record_oil_followup(:'sid',:ver,'visit_agreed','whatsapp',:'visit') \g /dev/null
select case when s->>'view'='snoozed' and s->>'visit_date'=:'visit' and s->>'next_followup_at'=:'visit' and h->'followups'->0->>'outcome'='visit_agreed'
  then 'OK 1 janji datang tersimpan dan belum perlu dihubungi' else 'GAGAL 1 '||s::text end
  from (select h,h->'schedule' s from public.djm_get_oil_history(:'v3','brake') h) x;
select public.djm_record_oil_followup(:'sid',:ver+1,'visit_agreed','phone',:'today') \g /dev/null
select case when s->>'view'='due' and s->>'visit_date'=:'today' then 'OK 2 pada tanggal janji masuk Perlu dihubungi' else 'GAGAL 2 '||s::text end
  from (select public.djm_get_oil_history(:'v3','brake')->'schedule' s) x;
select public.djm_record_oil_followup(:'sid',:ver+2,'not_ready','whatsapp',:'visit') \g /dev/null
select case when s->>'view'='snoozed' and s->>'visit_date' is null then 'OK 3 respons lain menghapus janji' else 'GAGAL 3 '||s::text end
  from (select public.djm_get_oil_history(:'v3','brake')->'schedule' s) x;
\echo --- respons lain hari ini tetap tidak boleh (harus ditolak)
select public.djm_record_oil_followup(:'sid',:ver+3,'not_ready','whatsapp',:'today');
select public.djm_record_oil_followup(:'sid',:ver+3,'visit_agreed','whatsapp',:'visit') \g /dev/null
select public.djm_record_external_oil_change(:'v3',:'today',null,null,'59000000-0000-4000-8000-000000000302','brake') \g /dev/null
select case when s->>'view'='upcoming' and s->>'visit_date' is null then 'OK 4 servis selesai mengakhiri janji dan mengulang jadwal' else 'GAGAL 4 '||s::text end
  from (select public.djm_get_oil_history(:'v3','brake')->'schedule' s) x;
reset role;
select case when not has_function_privilege('authenticated','djm.oil_reminder_rows()','execute') and has_function_privilege('authenticated','public.djm_record_oil_followup(uuid,integer,text,text,date,text)','execute')
  and not has_function_privilege('anon','public.djm_record_oil_followup(uuid,integer,text,text,date,text)','execute') then 'OK 5 hak akses tetap' else 'GAGAL 5' end;
