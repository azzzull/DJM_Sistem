-- KANDIDAT 082 · Pengingat untuk tune up, servis rem, timing belt, dan oli power steering.
-- STATUS: kandidat. Bergantung pada 013, 059, 071, dan 080. Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
-- Tiap jenis punya jadwal sendiri per kendaraan; jadwal dan riwayat ganti oli tidak berubah. Tidak ada data yang dihapus.
-- RPC lama tetap menerima panggilan aplikasi versi sebelumnya: tanpa p_type berarti ganti oli mesin.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. Jenis dan jaraknya, satu sumber ---------------------------------------------------------------------------------
CREATE FUNCTION djm.maintenance_months(p_type text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE p_type WHEN 'engine_oil' THEN 6 WHEN 'tune_up' THEN 6 WHEN 'brake' THEN 6 WHEN 'timing_belt' THEN 48 WHEN 'power_steering' THEN 24 END
$$;
ALTER TABLE djm.service_catalog DROP CONSTRAINT service_catalog_maintenance_type_check,
  ADD CONSTRAINT service_catalog_maintenance_type_check CHECK (maintenance_type IN ('engine_oil','tune_up','brake','timing_belt','power_steering'));
ALTER TABLE djm.vehicle_maintenance_events DROP CONSTRAINT vehicle_maintenance_events_maintenance_type_check,
  ADD CONSTRAINT vehicle_maintenance_events_maintenance_type_check CHECK (maintenance_type IN ('engine_oil','tune_up','brake','timing_belt','power_steering'));
ALTER TABLE djm.maintenance_schedules DROP CONSTRAINT maintenance_schedules_maintenance_type_check,
  ADD CONSTRAINT maintenance_schedules_maintenance_type_check CHECK (maintenance_type IN ('engine_oil','tune_up','brake','timing_belt','power_steering'));

-- 2. Hitung ulang jadwal satu jenis. Isi sama dengan 013, jenis dan jaraknya menjadi masukan. ------------------------------
CREATE FUNCTION djm.recalculate_maintenance_schedule(p_vehicle_id uuid,p_type text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_latest djm.vehicle_maintenance_events; v_due date; v_owner uuid;
BEGIN
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_latest FROM djm.vehicle_maintenance_events
    WHERE vehicle_id=p_vehicle_id AND maintenance_type=p_type AND status='confirmed'
    ORDER BY actual_date DESC,created_at DESC,id DESC LIMIT 1;
  v_due:=(v_latest.actual_date+make_interval(months=>djm.maintenance_months(p_type)))::date;
  SELECT customer_id INTO v_owner FROM djm.vehicle_ownership_history WHERE vehicle_id=p_vehicle_id AND valid_to IS NULL LIMIT 1;
  INSERT INTO djm.maintenance_schedules AS s(vehicle_id,maintenance_type,latest_event_id,last_actual_date,maintenance_due_at,next_followup_at,contact_customer_id)
  VALUES(p_vehicle_id,p_type,v_latest.id,v_latest.actual_date,v_due,v_due,v_owner)
  ON CONFLICT(vehicle_id,maintenance_type) DO UPDATE SET
    latest_event_id=EXCLUDED.latest_event_id,last_actual_date=EXCLUDED.last_actual_date,maintenance_due_at=EXCLUDED.maintenance_due_at,
    contact_customer_id=EXCLUDED.contact_customer_id,
    next_followup_at=CASE WHEN s.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN CASE WHEN s.reminder_enabled THEN EXCLUDED.maintenance_due_at END ELSE s.next_followup_at END,
    snoozed_until=CASE WHEN s.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id THEN NULL ELSE s.snoozed_until END,
    followup_status=CASE WHEN NOT s.reminder_enabled THEN 'opted_out'
      WHEN s.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id THEN 'scheduled' ELSE s.followup_status END,
    version=s.version+1;
END;
$$;
CREATE OR REPLACE FUNCTION djm.recalculate_engine_oil_schedule(p_vehicle_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT djm.recalculate_maintenance_schedule(p_vehicle_id,'engine_oil') $$;

-- 3. Pekerjaan selesai → satu event per jenis per PKB. Baris yang ditolak pelanggan tidak dihitung. ------------------------
CREATE OR REPLACE FUNCTION djm.record_job_oil_change(p_job uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job djm.service_jobs; v_vehicle uuid; v_event uuid; v_date date; v_type text;
BEGIN
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job AND status='completed';
  IF NOT FOUND THEN RETURN; END IF;
  SELECT vehicle_id INTO v_vehicle FROM djm.service_orders WHERE id=v_job.service_order_id;
  v_date:=(v_job.completed_at AT TIME ZONE 'Asia/Jakarta')::date;
  FOR v_type IN
    SELECT DISTINCT s.maintenance_type FROM djm.estimate_lines a
    JOIN djm.estimate_versions e ON e.id=a.estimate_id
    JOIN djm.estimate_lines l ON l.estimate_id=e.id AND (l.id=a.id OR e.workshop_job_id=v_job.id)
    JOIN djm.service_catalog s ON s.id=l.service_catalog_id AND s.maintenance_type IS NOT NULL
    WHERE a.id=v_job.estimate_line_id AND l.item_type='labor'
      AND (e.workshop_job_id IS NULL OR EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions d WHERE d.line_id=l.id AND d.outcome='approved'))
    ORDER BY 1
  LOOP
    PERFORM 1 FROM djm.vehicles WHERE id=v_vehicle FOR NO KEY UPDATE;
    v_event:=NULL;
    -- Kunci ganti oli tetap id pekerjaan supaya catatan 059 tidak tercatat dua kali.
    INSERT INTO djm.vehicle_maintenance_events(vehicle_id,maintenance_type,actual_date,source,service_order_id,idempotency_key,recorded_by)
      VALUES (v_vehicle,v_type,v_date,'djm',v_job.service_order_id,
        CASE v_type WHEN 'engine_oil' THEN v_job.id ELSE md5(v_job.id::text||':'||v_type)::uuid END,auth.uid())
      ON CONFLICT DO NOTHING RETURNING id INTO v_event;
    CONTINUE WHEN v_event IS NULL;
    PERFORM djm.recalculate_maintenance_schedule(v_vehicle,v_type);
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
      VALUES (auth.uid(),'oil_change_recorded','maintenance_event',v_event,
        jsonb_build_object('job_id',v_job.id,'pkb_id',v_job.service_order_id,'actual_date',v_date,'maintenance_type',v_type));
  END LOOP;
END;
$$;
DROP FUNCTION djm.job_is_oil_change(uuid,uuid);

-- 4. Penanda jasa ----------------------------------------------------------------------------------------------------
CREATE FUNCTION public.djm_list_service_maintenance_types() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_object_agg(id,maintenance_type),'{}') FROM djm.service_catalog WHERE maintenance_type IS NOT NULL);
END;
$$;

-- p_type NULL = tanpa pengingat. Pekerjaan yang sudah selesai dengan jasa ini ikut dicatat: jasa manual baru ditandai setelah dikerjakan.
CREATE FUNCTION public.djm_set_service_maintenance_type(p_service_id uuid,p_type text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_before text; v_job uuid;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_type IS NOT NULL AND djm.maintenance_months(p_type) IS NULL THEN
    RAISE EXCEPTION 'Jenis pengingat tidak valid.' USING ERRCODE='22023',DETAIL='oil_input';
  END IF;
  SELECT maintenance_type INTO v_before FROM djm.service_catalog WHERE id=p_service_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Jasa tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before IS DISTINCT FROM p_type THEN
    UPDATE djm.service_catalog SET maintenance_type=p_type WHERE id=p_service_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
      VALUES (auth.uid(),'oil_service_marked','service_catalog',p_service_id,
        jsonb_build_object('maintenance_type',v_before),jsonb_build_object('maintenance_type',p_type));
    IF p_type IS NOT NULL THEN
      FOR v_job IN SELECT j.id FROM djm.service_jobs j WHERE j.status='completed' AND EXISTS (
          SELECT 1 FROM djm.estimate_lines a JOIN djm.estimate_lines l ON l.estimate_id=a.estimate_id
          WHERE a.id=j.estimate_line_id AND l.service_catalog_id=p_service_id) ORDER BY j.completed_at DESC,j.id LOOP
        PERFORM djm.record_job_oil_change(v_job);
      END LOOP;
    END IF;
  END IF;
  RETURN jsonb_build_object('service_id',p_service_id,'maintenance_type',p_type);
END;
$$;

-- 5. Servis di luar DJM: sama dengan 059, ditambah p_type --------------------------------------------------------------
DROP FUNCTION public.djm_record_external_oil_change(uuid,date,text,text,uuid);
CREATE FUNCTION public.djm_record_external_oil_change(
  p_vehicle_id uuid,p_actual_date date,p_note text,p_contact_method text,p_request_key uuid,p_type text DEFAULT 'engine_oil'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_event djm.vehicle_maintenance_events; v_owner uuid; v_before date; v_schedule djm.maintenance_schedules; v_replayed boolean;
  v_note text:=nullif(btrim(p_note),''); v_today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR p_actual_date IS NULL OR p_actual_date>v_today OR p_actual_date<(v_today-interval '10 years')::date THEN
    RAISE EXCEPTION 'Tanggal servis harus hari ini atau sebelumnya, paling lama 10 tahun.' USING ERRCODE='22023',DETAIL='oil_date';
  END IF;
  IF length(v_note)>500 OR p_contact_method NOT IN ('whatsapp','phone','in_person','other') OR djm.maintenance_months(p_type) IS NULL THEN
    RAISE EXCEPTION 'Periksa jenis servis, catatan, dan metode kontak.' USING ERRCODE='22023',DETAIL='oil_input';
  END IF;
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id AND is_active FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_event FROM djm.vehicle_maintenance_events WHERE idempotency_key=p_request_key;
  v_replayed:=FOUND;
  IF v_replayed THEN
    IF (v_event.vehicle_id,v_event.maintenance_type,v_event.actual_date,v_event.source)
      IS DISTINCT FROM (p_vehicle_id,p_type,p_actual_date,'external_self_reported') THEN
      RAISE EXCEPTION 'Permintaan ini sudah dipakai untuk catatan lain. Muat ulang data.' USING ERRCODE='22023',DETAIL='oil_input';
    END IF;
  ELSE
    SELECT o.customer_id INTO v_owner FROM djm.vehicle_ownership_history o WHERE o.vehicle_id=p_vehicle_id AND o.valid_to IS NULL LIMIT 1;
    SELECT next_followup_at INTO v_before FROM djm.maintenance_schedules WHERE vehicle_id=p_vehicle_id AND maintenance_type=p_type;
    INSERT INTO djm.vehicle_maintenance_events(vehicle_id,maintenance_type,actual_date,source,reported_by_customer_id,idempotency_key,notes,recorded_by)
      VALUES (p_vehicle_id,p_type,p_actual_date,'external_self_reported',v_owner,p_request_key,v_note,auth.uid()) RETURNING * INTO v_event;
    PERFORM djm.recalculate_maintenance_schedule(p_vehicle_id,p_type);
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
      VALUES (auth.uid(),'oil_change_recorded','maintenance_event',v_event.id,jsonb_build_object('maintenance_type',p_type));
  END IF;
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules WHERE vehicle_id=p_vehicle_id AND maintenance_type=p_type;
  IF p_contact_method IS NOT NULL AND NOT v_replayed THEN
    UPDATE djm.maintenance_schedules SET last_contacted_at=now() WHERE id=v_schedule.id;
    INSERT INTO djm.maintenance_reminder_logs(schedule_id,vehicle_id,actor_user_id,contacted_customer_id,method,outcome,
      previous_followup_at,next_followup_at,note)
    VALUES (v_schedule.id,p_vehicle_id,auth.uid(),v_owner,p_contact_method,'changed_elsewhere',v_before,v_schedule.next_followup_at,v_note);
  END IF;
  RETURN jsonb_build_object('event_id',v_event.id,'is_latest',v_schedule.latest_event_id=v_event.id,
    'last_actual_date',v_schedule.last_actual_date,'maintenance_due_at',v_schedule.maintenance_due_at);
END;
$$;

-- 6. Daftar pengingat dan riwayat per jenis --------------------------------------------------------------------------
DO $patch$
DECLARE v_def text:=pg_get_functiondef('djm.oil_reminder_rows()'::regprocedure); v_old text; v_new text;
BEGIN
  DROP FUNCTION djm.oil_reminder_rows();
  FOR v_old,v_new IN VALUES ('view text, overdue boolean)','view text, overdue boolean, maintenance_type text)'),
    ('coalesce(s.maintenance_due_at<t.today,false)','coalesce(s.maintenance_due_at<t.today,false),s.maintenance_type'),
    ('s.maintenance_type=''engine_oil'' AND (s.next_followup_at IS NOT NULL OR NOT s.reminder_enabled)','(s.next_followup_at IS NOT NULL OR NOT s.reminder_enabled)') LOOP
    IF (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old)<>1 THEN RAISE EXCEPTION 'Isi oil_reminder_rows tidak sesuai: %',v_old; END IF;
    v_def:=replace(v_def,v_old,v_new);
  END LOOP;
  EXECUTE v_def;
END;
$patch$;

DROP FUNCTION public.djm_list_oil_reminders(text,text,integer,integer);
CREATE FUNCTION public.djm_list_oil_reminders(p_view text,p_query text,p_limit integer,p_offset integer,p_type text DEFAULT 'engine_oil') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_query text:=lower(btrim(coalesce(p_query,'')));
BEGIN
  PERFORM djm.require_staff();
  IF p_view IS NULL OR p_view NOT IN ('due','upcoming','snoozed','inactive') OR length(v_query)>80
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000
    OR (p_type IS DISTINCT FROM 'all' AND djm.maintenance_months(p_type) IS NULL) THEN
    RAISE EXCEPTION 'Filter pengingat tidak valid.' USING ERRCODE='22023', DETAIL='oil_input';
  END IF;
  RETURN (WITH found AS (
      SELECT r.* FROM djm.oil_reminder_rows() r
      WHERE (p_type='all' OR r.maintenance_type=p_type) AND (v_query='' OR strpos(lower(concat_ws(' ',r.plate,r.vehicle,r.customer_name)),v_query)>0
        OR (r.plate IS NOT NULL AND strpos(replace(lower(r.plate),' ',''),replace(v_query,' ',''))>0))
    )
    SELECT jsonb_build_object(
      'counts',(SELECT jsonb_build_object('due',count(*) FILTER (WHERE view='due'),'upcoming',count(*) FILTER (WHERE view='upcoming'),
        'snoozed',count(*) FILTER (WHERE view='snoozed'),'inactive',count(*) FILTER (WHERE view='inactive')) FROM found),
      'items',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.next_followup_at NULLS LAST,q.schedule_id) FROM (
        SELECT * FROM found WHERE view=p_view ORDER BY next_followup_at NULLS LAST,schedule_id LIMIT p_limit OFFSET p_offset) q),'[]'::jsonb)));
END;
$$;

DROP FUNCTION public.djm_get_oil_history(uuid);
CREATE FUNCTION public.djm_get_oil_history(p_vehicle_id uuid,p_type text DEFAULT 'engine_oil') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF djm.maintenance_months(p_type) IS NULL THEN RAISE EXCEPTION 'Jenis pengingat tidak valid.' USING ERRCODE='22023',DETAIL='oil_input'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.vehicles WHERE id=p_vehicle_id) THEN
    RAISE EXCEPTION 'Kendaraan tidak ditemukan.' USING ERRCODE='P0002';
  END IF;
  RETURN jsonb_build_object(
    'schedule',(SELECT to_jsonb(r) FROM djm.oil_reminder_rows() r WHERE r.vehicle_id=p_vehicle_id AND r.maintenance_type=p_type),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.actual_date DESC,q.created_at DESC) FROM (
      SELECT e.id,e.actual_date,e.source,e.status,e.notes,e.service_order_id AS pkb_id,o.order_number AS pkb_number,
        p.full_name AS recorded_by,e.created_at
      FROM djm.vehicle_maintenance_events e LEFT JOIN djm.service_orders o ON o.id=e.service_order_id
      LEFT JOIN djm.staff_profiles p ON p.user_id=e.recorded_by
      WHERE e.vehicle_id=p_vehicle_id AND e.maintenance_type=p_type
      ORDER BY e.actual_date DESC,e.created_at DESC LIMIT 50) q),'[]'::jsonb),
    'followups',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.contacted_at DESC,q.id) FROM (
      SELECT l.id,l.outcome,l.method,l.contacted_at,l.next_followup_at,l.note,c.name AS customer,p.full_name AS actor
      FROM djm.maintenance_reminder_logs l JOIN djm.maintenance_schedules s ON s.id=l.schedule_id AND s.maintenance_type=p_type
      LEFT JOIN djm.customers c ON c.id=l.contacted_customer_id
      LEFT JOIN djm.staff_profiles p ON p.user_id=l.actor_user_id
      WHERE l.vehicle_id=p_vehicle_id ORDER BY l.contacted_at DESC,l.id LIMIT 50) q),'[]'::jsonb));
END;
$$;

-- 7. Koreksi mengikuti jenis catatannya; Beranda menyebut jenisnya. Sisanya sama dengan versi aktif. -----------------------
DO $patch$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.djm_correct_oil_event(uuid,date,text,uuid)','INSERT INTO djm.vehicle_maintenance_events(vehicle_id,','INSERT INTO djm.vehicle_maintenance_events(maintenance_type,vehicle_id,'),
    ('public.djm_correct_oil_event(uuid,date,text,uuid)','VALUES (v_vehicle,p_actual_date,','VALUES (v_event.maintenance_type,v_vehicle,p_actual_date,'),
    ('public.djm_correct_oil_event(uuid,date,text,uuid)','djm.recalculate_engine_oil_schedule(v_vehicle)','djm.recalculate_maintenance_schedule(v_vehicle,v_event.maintenance_type)'),
    ('public.djm_correct_oil_event(uuid,date,text,uuid)','AND maintenance_type=''engine_oil''','AND maintenance_type=v_event.maintenance_type'),
    ('public.djm_correct_oil_event(uuid,date,text,uuid)','Tanggal ganti oli harus','Tanggal servis harus'),
    ('public.djm_correct_oil_event(uuid,date,text,uuid)','Catatan ganti oli tidak','Catatan servis tidak'),
    ('public.djm_get_dashboard_summary()','SELECT vehicle_id,plate,vehicle,customer_name,','SELECT vehicle_id,maintenance_type,plate,vehicle,customer_name,')
  ) x(fungsi,lama,baru) LOOP
    v_def:=pg_get_functiondef(v.fungsi::regprocedure);
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi % tidak sesuai: %',v.fungsi,v.lama; END IF;
    EXECUTE replace(v_def,v.lama,v.baru);
  END LOOP;
END;
$patch$;

-- 8. Jasa "Tune Up" di Master ditandai, dan pekerjaan yang sudah selesai dengan jasa itu ikut dicatat seperti ganti oli di 059.
UPDATE djm.service_catalog SET maintenance_type='tune_up' WHERE maintenance_type IS NULL AND master_status='active' AND lower(btrim(name))='tune up';
DO $$
DECLARE v_job uuid;
BEGIN
  FOR v_job IN SELECT id FROM djm.service_jobs WHERE status='completed' ORDER BY completed_at DESC,id LOOP
    PERFORM djm.record_job_oil_change(v_job);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION djm.maintenance_months(text),djm.recalculate_maintenance_schedule(uuid,text),djm.oil_reminder_rows()
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_list_service_maintenance_types(),public.djm_set_service_maintenance_type(uuid,text),
  public.djm_record_external_oil_change(uuid,date,text,text,uuid,text),public.djm_list_oil_reminders(text,text,integer,integer,text),
  public.djm_get_oil_history(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_list_service_maintenance_types(),public.djm_set_service_maintenance_type(uuid,text),
  public.djm_record_external_oil_change(uuid,date,text,text,uuid,text),public.djm_list_oil_reminders(text,text,integer,integer,text),
  public.djm_get_oil_history(uuid,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
