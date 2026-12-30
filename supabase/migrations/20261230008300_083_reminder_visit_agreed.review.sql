-- KANDIDAT 083 · Respons "Setuju datang" dengan tanggal janji pada pengingat servis.
-- STATUS: kandidat. Bergantung pada 059 dan 082. Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
-- Pengingat muncul lagi di "Perlu dihubungi" pada tanggal janji. Tidak ada data yang diubah atau dihapus.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.maintenance_schedules DROP CONSTRAINT maintenance_schedules_followup_status_check,
  ADD CONSTRAINT maintenance_schedules_followup_status_check CHECK (followup_status IN ('scheduled','due','snoozed','visit_agreed','opted_out'));
ALTER TABLE djm.maintenance_reminder_logs DROP CONSTRAINT maintenance_reminder_logs_outcome_check,
  ADD CONSTRAINT maintenance_reminder_logs_outcome_check CHECK (outcome IN ('no_response','not_ready','changed_at_djm','changed_elsewhere',
    'outside_date_unknown','opt_out','reactivated','contacted_no_outcome','visit_agreed'));

DO $patch$
DECLARE v record; v_def text; v_fn text; v_rows text:=pg_get_functiondef('djm.oil_reminder_rows()'::regprocedure);
BEGIN
  DROP FUNCTION djm.oil_reminder_rows();
  FOR v IN SELECT * FROM (VALUES
    (1,'maintenance_type text)','maintenance_type text, visit_date date)'),
    (2,'s.followup_status=''snoozed''','s.followup_status IN (''snoozed'',''visit_agreed'')'),
    (3,'coalesce(s.maintenance_due_at<t.today,false),s.maintenance_type','coalesce(s.maintenance_due_at<t.today,false),s.maintenance_type,
    CASE WHEN s.followup_status=''visit_agreed'' THEN s.next_followup_at END')
  ) x(n,lama,baru) ORDER BY n LOOP
    IF (length(v_rows)-length(replace(v_rows,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi oil_reminder_rows tidak sesuai: %',v.lama; END IF;
    v_rows:=replace(v_rows,v.lama,v.baru);
  END LOOP;
  EXECUTE v_rows;

  v_fn:='public.djm_record_oil_followup(uuid,integer,text,text,date,text)';
  v_def:=pg_get_functiondef(v_fn::regprocedure);
  FOR v IN SELECT * FROM (VALUES
    (1,'''reactivated'',''contacted_no_outcome'')','''reactivated'',''contacted_no_outcome'',''visit_agreed'')'),
    (2,'v_status:=''scheduled'';
  ELSE','v_status:=''scheduled'';
  ELSIF p_outcome=''visit_agreed'' THEN
    v_next:=p_next_followup; v_status:=''visit_agreed'';
    IF v_next IS NULL OR v_next<v_today OR v_next>(v_today+interval ''3 years'')::date THEN
      RAISE EXCEPTION ''Pilih tanggal datang mulai hari ini, paling lama 3 tahun.'' USING ERRCODE=''22023'', DETAIL=''oil_date'';
    END IF;
  ELSE')
  ) x(n,lama,baru) ORDER BY n LOOP
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi % tidak sesuai: %',v_fn,v.lama; END IF;
    v_def:=replace(v_def,v.lama,v.baru);
  END LOOP;
  EXECUTE v_def;
END;
$patch$;

REVOKE ALL ON FUNCTION djm.oil_reminder_rows() FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
