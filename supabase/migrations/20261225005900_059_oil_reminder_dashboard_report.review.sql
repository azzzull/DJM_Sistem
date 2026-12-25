-- KANDIDAT 059 · Pengingat Ganti Oli dari pekerjaan PKB, ringkasan Beranda, dan laporan Owner.
-- STATUS: kandidat. Bergantung pada 003/013 (jadwal oli), 021/040/043 (pekerjaan PKB), 045/053 (kotak masuk Owner),
-- 048/051/052 (tagihan, kasir), dan 058 (belanja, stok menipis). Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
-- Rancangan disetujui pengguna 25 Desember 2026: docs/database/P5_01_OIL_REMINDER_DASHBOARD_ANALYTICS.md
--
--  * Owner menandai jasa sebagai "ganti oli mesin". Pekerjaan PKB dengan jasa itu yang selesai mencatat satu event per PKB
--    dan jadwal berikutnya = tanggal selesai (WIB) + 6 bulan kalender, dalam transaksi yang sama.
--  * Pekerjaan lama yang sudah selesai ikut dibuatkan event dari tanggal selesainya.
--  * Omzet tidak didefinisikan sepihak: "penjualan" dan "uang masuk" selalu dua angka terpisah.
-- Aditif: tidak ada tabel, kolom, atau data yang dihapus.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. Penanda jasa ganti oli -----------------------------------------------------------------------------------------
ALTER TABLE djm.service_catalog
  ADD COLUMN maintenance_type text CHECK (maintenance_type IN ('engine_oil'));

UPDATE djm.service_catalog SET maintenance_type='engine_oil' WHERE code='JAS-000001' AND lower(btrim(name))='ganti oli';

CREATE FUNCTION public.djm_list_oil_service_ids() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN coalesce((SELECT jsonb_agg(id ORDER BY code) FROM djm.service_catalog WHERE maintenance_type='engine_oil'),'[]'::jsonb);
END;
$$;

CREATE FUNCTION public.djm_set_oil_service(p_service_id uuid, p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_next text:=CASE WHEN p_enabled THEN 'engine_oil' END; v_before text;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Pilihan penanda tidak valid.' USING ERRCODE='22023'; END IF;
  SELECT maintenance_type INTO v_before FROM djm.service_catalog WHERE id=p_service_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Jasa tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before IS DISTINCT FROM v_next THEN
    UPDATE djm.service_catalog SET maintenance_type=v_next WHERE id=p_service_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
      VALUES (auth.uid(),'oil_service_marked','service_catalog',p_service_id,
        jsonb_build_object('maintenance_type',v_before),jsonb_build_object('maintenance_type',v_next));
  END IF;
  RETURN jsonb_build_object('service_id',p_service_id,'enabled',p_enabled);
END;
$$;

-- 2. Pekerjaan selesai → event ganti oli ----------------------------------------------------------------------------
-- Baris jasa bertanda pada penawaran pekerjaan. Baris yang ditolak pelanggan tidak dihitung.
CREATE FUNCTION djm.job_is_oil_change(p_job uuid, p_anchor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM djm.estimate_lines a
    JOIN djm.estimate_versions e ON e.id=a.estimate_id
    JOIN djm.estimate_lines l ON l.estimate_id=e.id AND (l.id=a.id OR e.workshop_job_id=p_job)
    JOIN djm.service_catalog s ON s.id=l.service_catalog_id AND s.maintenance_type='engine_oil'
    WHERE a.id=p_anchor AND l.item_type='labor'
      AND (e.workshop_job_id IS NULL
        OR EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions d WHERE d.line_id=l.id AND d.outcome='approved'))
  )
$$;

-- Satu event per PKB (indeks maintenance_djm_once_per_wo). Kunci idempotensi = id pekerjaan.
CREATE FUNCTION djm.record_job_oil_change(p_job uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job djm.service_jobs; v_vehicle uuid; v_customer uuid; v_event uuid; v_date date;
BEGIN
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job AND status='completed';
  IF NOT FOUND OR NOT djm.job_is_oil_change(v_job.id,v_job.estimate_line_id) THEN RETURN; END IF;
  SELECT vehicle_id,customer_id INTO v_vehicle,v_customer FROM djm.service_orders WHERE id=v_job.service_order_id;
  v_date:=(v_job.completed_at AT TIME ZONE 'Asia/Jakarta')::date;
  PERFORM 1 FROM djm.vehicles WHERE id=v_vehicle FOR NO KEY UPDATE;
  INSERT INTO djm.vehicle_maintenance_events(vehicle_id,actual_date,source,service_order_id,idempotency_key,recorded_by)
    VALUES (v_vehicle,v_date,'djm',v_job.service_order_id,v_job.id,auth.uid())
    ON CONFLICT DO NOTHING RETURNING id INTO v_event;
  IF v_event IS NULL THEN RETURN; END IF;
  PERFORM djm.recalculate_engine_oil_schedule(v_vehicle);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'oil_change_recorded','maintenance_event',v_event,
      jsonb_build_object('job_id',v_job.id,'pkb_id',v_job.service_order_id,'actual_date',v_date));
END;
$$;

CREATE FUNCTION djm.service_job_oil_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.record_job_oil_change(NEW.id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER service_job_oil_change AFTER UPDATE OF status ON djm.service_jobs
  FOR EACH ROW WHEN (NEW.status='completed' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION djm.service_job_oil_change();

-- 3. Follow-up: tanggal tunda "tidak menjawab" dapat dipilih (bawaan 6 bulan), "menunggu jawaban" punya tanggal kontak
--    berikutnya, dan kontak disegarkan ke pemilik saat ini. Signature sama dengan 013.
CREATE OR REPLACE FUNCTION public.djm_record_oil_followup(
  p_schedule_id uuid, p_expected_version integer, p_outcome text,
  p_contact_method text DEFAULT 'whatsapp', p_next_followup date DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_vehicle_id uuid; v_schedule djm.maintenance_schedules%ROWTYPE; v_next date; v_active boolean:=true;
  v_status text:='snoozed'; v_today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_note text:=nullif(btrim(p_note),''); v_owner uuid;
BEGIN
  PERFORM djm.require_staff();
  -- Take the vehicle lock before the schedule. It conflicts with deactivation,
  -- while allowing an oil change holding FOR NO KEY UPDATE to finish.
  SELECT v.id INTO v_vehicle_id
    FROM djm.maintenance_schedules s JOIN djm.vehicles v ON v.id=s.vehicle_id
    WHERE s.id=p_schedule_id FOR KEY SHARE OF v;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengingat tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  -- Request UPDATE's table lock before any schedule row lock. A queued customer
  -- deactivation can otherwise block the lock upgrade behind an oil writer.
  LOCK TABLE djm.maintenance_schedules IN ROW EXCLUSIVE MODE;
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules WHERE id=p_schedule_id FOR UPDATE;
  IF v_schedule.vehicle_id IS DISTINCT FROM v_vehicle_id OR p_expected_version IS DISTINCT FROM v_schedule.version THEN
    RAISE EXCEPTION 'Pengingat sudah diperbarui pengguna lain. Muat ulang data.' USING ERRCODE='40001', DETAIL='oil_stale';
  END IF;
  IF p_contact_method IS NULL OR p_contact_method NOT IN ('whatsapp','phone','in_person','other') THEN
    RAISE EXCEPTION 'Metode komunikasi tidak valid.' USING ERRCODE='22023', DETAIL='oil_input';
  END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('no_response','not_ready','outside_date_unknown',
     'opt_out','reactivated','contacted_no_outcome') THEN
    RAISE EXCEPTION 'Gunakan pencatatan ganti oli untuk pelanggan yang sudah ganti oli.' USING ERRCODE='22023', DETAIL='oil_input';
  END IF;
  IF v_schedule.reminder_enabled = (p_outcome='reactivated') THEN
    RAISE EXCEPTION '%', CASE WHEN v_schedule.reminder_enabled THEN 'Pengingat masih aktif.'
      ELSE 'Pengingat nonaktif. Aktifkan kembali dengan izin pelanggan.' END USING ERRCODE='23514', DETAIL='oil_state';
  END IF;
  IF length(v_note)>500 THEN RAISE EXCEPTION 'Catatan maksimal 500 karakter.' USING ERRCODE='22023', DETAIL='oil_input'; END IF;

  IF p_outcome='opt_out' THEN
    v_next:=NULL; v_status:='opted_out'; v_active:=false;
  ELSIF p_outcome='reactivated' THEN
    v_next:=coalesce(v_schedule.maintenance_due_at,v_today); v_status:='scheduled';
  ELSE
    v_next:=coalesce(p_next_followup,CASE WHEN p_outcome='no_response' THEN (v_today+interval '6 months')::date END);
    IF v_next IS NULL OR v_next<=v_today OR v_next>(v_today+interval '3 years')::date THEN
      RAISE EXCEPTION 'Pilih tanggal kontak berikutnya setelah hari ini, paling lama 3 tahun.' USING ERRCODE='22023', DETAIL='oil_date';
    END IF;
  END IF;
  SELECT o.customer_id INTO v_owner FROM djm.vehicle_ownership_history o
    WHERE o.vehicle_id=v_vehicle_id AND o.valid_to IS NULL LIMIT 1;
  UPDATE djm.maintenance_schedules SET
    next_followup_at=v_next, reminder_enabled=v_active, followup_status=v_status,
    contact_customer_id=v_owner,
    snoozed_until=CASE WHEN v_status='snoozed' THEN v_next END,
    last_contacted_at=now(), version=version+1 WHERE id=p_schedule_id;
  INSERT INTO djm.maintenance_reminder_logs(
    schedule_id,vehicle_id,actor_user_id,contacted_customer_id,method,outcome,previous_followup_at,next_followup_at,note
  ) VALUES (p_schedule_id,v_vehicle_id,auth.uid(),v_owner,p_contact_method,p_outcome,
    v_schedule.next_followup_at,v_next,v_note);
  RETURN jsonb_build_object('schedule_id',p_schedule_id,'next_followup_at',v_next,'last_actual_date',v_schedule.last_actual_date,
    'maintenance_due_at',v_schedule.maintenance_due_at,'new_version',v_schedule.version+1);
END;
$$;

-- 4. Ganti oli di luar DJM -------------------------------------------------------------------------------------------
-- p_contact_method NULL = dicatat dari Detail Kendaraan, bukan hasil follow-up. Kunci yang sama tidak mencatat dua kali.
CREATE FUNCTION public.djm_record_external_oil_change(
  p_vehicle_id uuid, p_actual_date date, p_note text, p_contact_method text, p_request_key uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_result jsonb; v_event uuid; v_owner uuid; v_before date; v_schedule djm.maintenance_schedules;
  v_note text:=nullif(btrim(p_note),''); v_today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR p_actual_date IS NULL OR p_actual_date>v_today OR p_actual_date<(v_today-interval '10 years')::date THEN
    RAISE EXCEPTION 'Tanggal ganti oli harus hari ini atau sebelumnya, paling lama 10 tahun.' USING ERRCODE='22023', DETAIL='oil_date';
  END IF;
  IF length(v_note)>500 OR p_contact_method NOT IN ('whatsapp','phone','in_person','other') THEN
    RAISE EXCEPTION 'Periksa catatan dan metode kontak.' USING ERRCODE='22023', DETAIL='oil_input';
  END IF;
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id AND is_active FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE='P0002'; END IF;
  SELECT next_followup_at INTO v_before FROM djm.maintenance_schedules WHERE vehicle_id=p_vehicle_id AND maintenance_type='engine_oil';
  v_result:=public.djm_record_oil_change(p_vehicle_id,p_actual_date,'external_self_reported',NULL,p_request_key,v_note);
  v_event:=(v_result->>'event_id')::uuid;
  IF NOT (v_result->>'replayed')::boolean THEN
    SELECT o.customer_id INTO v_owner FROM djm.vehicle_ownership_history o
      WHERE o.vehicle_id=p_vehicle_id AND o.valid_to IS NULL LIMIT 1;
    UPDATE djm.vehicle_maintenance_events SET reported_by_customer_id=v_owner WHERE id=v_event;
  END IF;
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules WHERE vehicle_id=p_vehicle_id AND maintenance_type='engine_oil';
  IF p_contact_method IS NOT NULL AND NOT (v_result->>'replayed')::boolean THEN
    UPDATE djm.maintenance_schedules SET last_contacted_at=now() WHERE id=v_schedule.id;
    INSERT INTO djm.maintenance_reminder_logs(schedule_id,vehicle_id,actor_user_id,contacted_customer_id,method,outcome,
      previous_followup_at,next_followup_at,note)
    VALUES (v_schedule.id,p_vehicle_id,auth.uid(),v_owner,p_contact_method,'changed_elsewhere',v_before,v_schedule.next_followup_at,v_note);
  END IF;
  RETURN jsonb_build_object('event_id',v_event,'is_latest',v_schedule.latest_event_id=v_event,
    'last_actual_date',v_schedule.last_actual_date,'maintenance_due_at',v_schedule.maintenance_due_at);
END;
$$;

-- 5. Koreksi: event lama dibatalkan (tetap tersimpan), event pengganti opsional, jadwal dihitung ulang -------------------
CREATE FUNCTION public.djm_correct_oil_event(p_event_id uuid, p_actual_date date, p_reason text, p_request_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_event djm.vehicle_maintenance_events; v_vehicle uuid; v_new uuid; v_replay djm.vehicle_maintenance_events;
  v_reason text:=nullif(btrim(p_reason),''); v_schedule djm.maintenance_schedules;
  v_today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR v_reason IS NULL OR length(v_reason)>250 THEN
    RAISE EXCEPTION 'Alasan koreksi wajib diisi, maksimal 250 karakter.' USING ERRCODE='22023', DETAIL='oil_input';
  END IF;
  IF p_actual_date>v_today OR p_actual_date<(v_today-interval '10 years')::date THEN
    RAISE EXCEPTION 'Tanggal ganti oli harus hari ini atau sebelumnya, paling lama 10 tahun.' USING ERRCODE='22023', DETAIL='oil_date';
  END IF;
  SELECT vehicle_id INTO v_vehicle FROM djm.vehicle_maintenance_events WHERE id=p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan ganti oli tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  PERFORM 1 FROM djm.vehicles WHERE id=v_vehicle FOR NO KEY UPDATE;
  SELECT * INTO STRICT v_event FROM djm.vehicle_maintenance_events WHERE id=p_event_id FOR UPDATE;
  IF v_event.status='voided' THEN
    -- Kiriman ulang yang sama: pembatalan tersimpan di audit bersama kuncinya.
    IF NOT EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_type='maintenance_event' AND entity_id=p_event_id
      AND action='oil_change_corrected' AND metadata->>'request_key'=p_request_key::text
      AND after_data->>'actual_date' IS NOT DISTINCT FROM p_actual_date::text) THEN
      RAISE EXCEPTION 'Catatan ini sudah dikoreksi. Muat ulang data.' USING ERRCODE='40001', DETAIL='oil_stale';
    END IF;
  ELSE
    IF p_actual_date=v_event.actual_date THEN
      RAISE EXCEPTION 'Tanggal baru sama dengan tanggal tercatat.' USING ERRCODE='22023', DETAIL='oil_date';
    END IF;
    UPDATE djm.vehicle_maintenance_events SET status='voided' WHERE id=p_event_id;
    IF p_actual_date IS NOT NULL THEN
      INSERT INTO djm.vehicle_maintenance_events(vehicle_id,actual_date,source,service_order_id,reported_by_customer_id,
        idempotency_key,notes,recorded_by)
      VALUES (v_vehicle,p_actual_date,v_event.source,v_event.service_order_id,v_event.reported_by_customer_id,
        p_request_key,v_event.notes,auth.uid()) RETURNING id INTO v_new;
    END IF;
    PERFORM djm.recalculate_engine_oil_schedule(v_vehicle);
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
      VALUES (auth.uid(),'oil_change_corrected','maintenance_event',p_event_id,
        jsonb_build_object('actual_date',v_event.actual_date,'status','confirmed'),
        jsonb_build_object('actual_date',p_actual_date,'status','voided','replacement_id',v_new),
        jsonb_build_object('reason',v_reason,'request_key',p_request_key));
  END IF;
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules WHERE vehicle_id=v_vehicle AND maintenance_type='engine_oil';
  RETURN jsonb_build_object('vehicle_id',v_vehicle,'last_actual_date',v_schedule.last_actual_date,
    'maintenance_due_at',v_schedule.maintenance_due_at);
END;
$$;

-- 6. Daftar pengingat ------------------------------------------------------------------------------------------------
-- Kontak selalu pemilik kendaraan saat ini. wa_number hanya diisi bila nomornya dapat dipakai di wa.me.
CREATE FUNCTION djm.oil_reminder_rows() RETURNS TABLE(
  schedule_id uuid, version integer, vehicle_id uuid, plate text, vehicle text, customer_id uuid, customer_name text,
  phone text, wa_number text, last_actual_date date, source text, maintenance_due_at date, next_followup_at date,
  last_contacted_at timestamptz, view text, overdue boolean
) LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT s.id,s.version,s.vehicle_id,v.current_plate,concat_ws(' ',coalesce(b.name,v.make),coalesce(m.name,v.model)),
    c.id,c.name,coalesce(c.whatsapp_phone,c.phone),
    CASE WHEN k.phone_key ~ '^62[1-9][0-9]{7,12}$' THEN k.phone_key END,
    s.last_actual_date,e.source,s.maintenance_due_at,s.next_followup_at,s.last_contacted_at,
    CASE WHEN NOT s.reminder_enabled THEN 'inactive' WHEN s.next_followup_at<=t.today THEN 'due'
      WHEN s.followup_status='snoozed' THEN 'snoozed' ELSE 'upcoming' END,
    coalesce(s.maintenance_due_at<t.today,false)
  FROM djm.maintenance_schedules s
  CROSS JOIN (SELECT (statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date AS today) t
  JOIN djm.vehicles v ON v.id=s.vehicle_id AND v.is_active
  LEFT JOIN djm.vehicle_brands b ON b.id=v.brand_id
  LEFT JOIN djm.vehicle_models m ON m.id=v.model_id
  LEFT JOIN djm.vehicle_ownership_history o ON o.vehicle_id=v.id AND o.valid_to IS NULL
  LEFT JOIN djm.customers c ON c.id=o.customer_id
  LEFT JOIN LATERAL (SELECT djm.customer_phone_key(coalesce(c.whatsapp_phone,c.phone)) AS phone_key) k ON true
  LEFT JOIN djm.vehicle_maintenance_events e ON e.id=s.latest_event_id
  WHERE s.maintenance_type='engine_oil' AND (s.next_followup_at IS NOT NULL OR NOT s.reminder_enabled)
$$;

CREATE FUNCTION public.djm_list_oil_reminders(p_view text, p_query text, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_query text:=lower(btrim(coalesce(p_query,'')));
BEGIN
  PERFORM djm.require_staff();
  IF p_view IS NULL OR p_view NOT IN ('due','upcoming','snoozed','inactive') OR length(v_query)>80
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Filter pengingat tidak valid.' USING ERRCODE='22023', DETAIL='oil_input';
  END IF;
  RETURN (WITH found AS (
      SELECT r.* FROM djm.oil_reminder_rows() r
      WHERE v_query='' OR strpos(lower(concat_ws(' ',r.plate,r.vehicle,r.customer_name)),v_query)>0
        OR (r.plate IS NOT NULL AND strpos(replace(lower(r.plate),' ',''),replace(v_query,' ',''))>0)
    )
    SELECT jsonb_build_object(
      'counts',(SELECT jsonb_build_object('due',count(*) FILTER (WHERE view='due'),'upcoming',count(*) FILTER (WHERE view='upcoming'),
        'snoozed',count(*) FILTER (WHERE view='snoozed'),'inactive',count(*) FILTER (WHERE view='inactive')) FROM found),
      'items',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.next_followup_at NULLS LAST,q.schedule_id) FROM (
        SELECT * FROM found WHERE view=p_view ORDER BY next_followup_at NULLS LAST,schedule_id LIMIT p_limit OFFSET p_offset) q),'[]'::jsonb)));
END;
$$;

CREATE FUNCTION public.djm_get_oil_history(p_vehicle_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF NOT EXISTS (SELECT 1 FROM djm.vehicles WHERE id=p_vehicle_id) THEN
    RAISE EXCEPTION 'Kendaraan tidak ditemukan.' USING ERRCODE='P0002';
  END IF;
  RETURN jsonb_build_object(
    'schedule',(SELECT to_jsonb(r) FROM djm.oil_reminder_rows() r WHERE r.vehicle_id=p_vehicle_id),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.actual_date DESC,q.created_at DESC) FROM (
      SELECT e.id,e.actual_date,e.source,e.status,e.notes,e.service_order_id AS pkb_id,o.order_number AS pkb_number,
        p.full_name AS recorded_by,e.created_at
      FROM djm.vehicle_maintenance_events e LEFT JOIN djm.service_orders o ON o.id=e.service_order_id
      LEFT JOIN djm.staff_profiles p ON p.user_id=e.recorded_by
      WHERE e.vehicle_id=p_vehicle_id AND e.maintenance_type='engine_oil'
      ORDER BY e.actual_date DESC,e.created_at DESC LIMIT 50) q),'[]'::jsonb),
    'followups',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.contacted_at DESC,q.id) FROM (
      SELECT l.id,l.outcome,l.method,l.contacted_at,l.next_followup_at,l.note,c.name AS customer,p.full_name AS actor
      FROM djm.maintenance_reminder_logs l LEFT JOIN djm.customers c ON c.id=l.contacted_customer_id
      LEFT JOIN djm.staff_profiles p ON p.user_id=l.actor_user_id
      WHERE l.vehicle_id=p_vehicle_id ORDER BY l.contacted_at DESC,l.id LIMIT 50) q),'[]'::jsonb));
END;
$$;

-- 7. Uang: satu sumber untuk kartu Beranda dan laporan ---------------------------------------------------------------
-- sales = kwitansi servis terbit dan nota langsung lunas. cash = pembayaran PKB - pengembalian, dan nota langsung lunas.
CREATE FUNCTION djm.revenue_rows(p_from date, p_to date) RETURNS TABLE(day date, channel text, sales numeric, cash numeric, documents integer)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH bounds AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Jakarta' AS lo,(p_to+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AS hi)
  SELECT (r.issued_at AT TIME ZONE 'Asia/Jakarta')::date,'service',r.grand_total,0::numeric,1
    FROM djm.pkb_receipts r, bounds b WHERE r.issued_at>=b.lo AND r.issued_at<b.hi
  UNION ALL
  SELECT (p.received_at AT TIME ZONE 'Asia/Jakarta')::date,'service',0,CASE p.kind WHEN 'refund' THEN -p.amount ELSE p.amount END,0
    FROM djm.pkb_payments p, bounds b WHERE p.received_at>=b.lo AND p.received_at<b.hi
  UNION ALL
  SELECT (s.paid_at AT TIME ZONE 'Asia/Jakarta')::date,'counter',s.grand_total,s.grand_total,1
    FROM djm.counter_sales s, bounds b WHERE s.status='paid' AND s.paid_at>=b.lo AND s.paid_at<b.hi
$$;

-- 8. Ringkasan Beranda -----------------------------------------------------------------------------------------------
CREATE FUNCTION public.djm_get_dashboard_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_today date:=(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date; v_result jsonb;
BEGIN
  SELECT jsonb_build_object('role',v_role,'date',v_today,'oil_due',count(*) FILTER (WHERE r.view='due'),
    'oil_items',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.next_followup_at,q.vehicle_id) FROM (
      SELECT vehicle_id,plate,vehicle,customer_name,maintenance_due_at,next_followup_at,view
      FROM djm.oil_reminder_rows() WHERE view<>'inactive' ORDER BY next_followup_at,vehicle_id LIMIT 5) q),'[]'::jsonb))
  INTO v_result FROM djm.oil_reminder_rows() r;

  IF v_role='owner' THEN
    RETURN v_result || jsonb_build_object(
      'cash_today',(SELECT coalesce(sum(cash),0)::text FROM djm.revenue_rows(v_today,v_today)),
      'sales_today',(SELECT coalesce(sum(sales),0)::text FROM djm.revenue_rows(v_today,v_today)),
      'approvals',public.djm_owner_inbox_count(),
      'activities',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.at DESC,q.id),'[]'::jsonb) FROM (
        SELECT * FROM (
          SELECT (x->>'id')::uuid AS id,x->>'title' AS title,x->>'subject' AS subject,x->>'link' AS link,(x->>'created_at')::timestamptz AS at
          FROM jsonb_array_elements(public.djm_owner_inbox_links()) x
          UNION ALL
          SELECT i.id,'Pengadaan menunggu ACC',i.number,'/persetujuan',i.created_at FROM djm.owner_inbox_procurements() i
          UNION ALL
          SELECT pr.id,'Permintaan harga jasa',s.name||' · '||o.order_number,'/persetujuan',pr.requested_at
          FROM djm.pkb_service_price_requests pr JOIN djm.service_jobs j ON j.id=pr.job_id
          JOIN djm.service_orders o ON o.id=j.service_order_id JOIN djm.service_catalog s ON s.id=pr.service_id
          WHERE pr.status='pending' AND j.status<>'completed'
          UNION ALL
          SELECT n.id,'Barang non-stok menunggu ACC',n.label||' · '||o.order_number,'/persetujuan',n.created_at
          FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id JOIN djm.service_orders o ON o.id=j.service_order_id
          WHERE n.state='proposed' AND j.status<>'completed' AND o.current_status NOT IN ('completed','cancelled')
        ) every ORDER BY at DESC,id LIMIT 5) q));
  END IF;

  RETURN v_result || jsonb_build_object(
    -- Aturan stok menipis sama dengan notifikasi 058.
    'low_stock',(SELECT count(*) FROM djm.spareparts s LEFT JOIN djm.stock_balances b ON b.sparepart_id=s.id
      WHERE s.active AND s.minimum_stock>0 AND coalesce(b.on_hand,0)<=s.minimum_stock),
    'activities',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.at DESC,q.id),'[]'::jsonb) FROM (
      SELECT * FROM (
        SELECT b.id,'Tagihan menunggu ACC Owner' AS title,djm.notify_pkb_label(b.service_order_id) AS subject,
          '/servis/'||b.service_order_id AS link,b.submitted_at AS at FROM djm.pkb_final_bills b WHERE b.status='pending'
        UNION ALL
        SELECT s.id,'Nota menunggu ACC Owner',coalesce(s.buyer_name,'Pembeli umum'),'/kasir?tab=nota&id='||s.id,s.created_at
        FROM djm.counter_sales s WHERE s.status='pending'
        UNION ALL
        SELECT s.id,'Nota siap dibayar',coalesce(s.buyer_name,'Pembeli umum'),'/kasir?tab=nota&id='||s.id,s.decided_at
        FROM djm.counter_sales s WHERE s.status='approved'
        UNION ALL
        SELECT o.id,'Kendaraan siap diambil',djm.notify_pkb_label(o.id),'/servis/'||o.id,o.updated_at
        FROM djm.service_orders o WHERE o.current_status='ready_for_pickup'
      ) every ORDER BY at DESC,id LIMIT 5) q));
END;
$$;

-- 9. Laporan Owner ---------------------------------------------------------------------------------------------------
-- Definisi pengeluaran sama dengan Laporan Pembelian 058 (barang diterima).
CREATE FUNCTION djm.report_purchase_rows(p_from date, p_to date) RETURNS TABLE(day date, amount numeric)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p.purchase_date,p.total FROM djm.material_purchases p WHERE p.status='received' AND p.purchase_date BETWEEN p_from AND p_to
  UNION ALL
  SELECT p.purchased_on,l.amount FROM djm.purchases p JOIN djm.purchase_lines l ON l.purchase_id=p.id
    WHERE p.status='posted' AND p.purchased_on BETWEEN p_from AND p_to
$$;

CREATE FUNCTION djm.owner_report_totals(p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH bounds AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Jakarta' AS lo,(p_to+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AS hi)
  SELECT jsonb_build_object('sales',coalesce(sum(r.sales),0)::text,'cash',coalesce(sum(r.cash),0)::text,
    'service_sales',coalesce(sum(r.sales) FILTER (WHERE r.channel='service'),0)::text,
    'counter_sales',coalesce(sum(r.sales) FILTER (WHERE r.channel='counter'),0)::text,
    'service_documents',coalesce(sum(r.documents) FILTER (WHERE r.channel='service'),0),
    'counter_documents',coalesce(sum(r.documents) FILTER (WHERE r.channel='counter'),0),
    'purchases',(SELECT coalesce(sum(amount),0)::text FROM djm.report_purchase_rows(p_from,p_to)),
    'pkb_in',(SELECT count(*) FROM djm.service_orders o,bounds b
      WHERE o.current_status<>'cancelled' AND o.checked_in_at>=b.lo AND o.checked_in_at<b.hi),
    'pkb_done',(SELECT count(*) FROM djm.service_orders o,bounds b
      WHERE o.current_status='completed' AND o.completed_at>=b.lo AND o.completed_at<b.hi))
  FROM djm.revenue_rows(p_from,p_to) r
$$;

-- p_unit 'day' (maksimal 92 hari, pembanding: periode sama panjang tepat sebelumnya) atau
-- 'month' (maksimal satu tahun, pembanding: tanggal yang sama tahun sebelumnya).
CREATE FUNCTION public.djm_get_owner_report(p_from date, p_to date, p_unit text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_length integer:=p_to-p_from+1; v_lo timestamptz; v_hi timestamptz; v_before_from date; v_before_to date;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_from IS NULL OR p_to IS NULL OR p_unit IS NULL OR p_unit NOT IN ('day','month') OR p_from<'2000-01-01' OR p_from>p_to
    OR v_length>(CASE p_unit WHEN 'day' THEN 92 ELSE 366 END) THEN
    RAISE EXCEPTION 'Periode laporan tidak valid.' USING ERRCODE='22023';
  END IF;
  v_lo:=p_from::timestamp AT TIME ZONE 'Asia/Jakarta'; v_hi:=(p_to+1)::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_before_from:=CASE p_unit WHEN 'day' THEN p_from-v_length ELSE (p_from-interval '1 year')::date END;
  v_before_to:=CASE p_unit WHEN 'day' THEN p_from-1 ELSE (p_to-interval '1 year')::date END;
  RETURN jsonb_build_object('from',p_from,'to',p_to,'unit',p_unit,'previous_from',v_before_from,'previous_to',v_before_to,
    'current',djm.owner_report_totals(p_from,p_to),'previous',djm.owner_report_totals(v_before_from,v_before_to),
    'series',(SELECT jsonb_agg(jsonb_build_object('date',g::date,'sales',coalesce(r.sales,0)::text,'cash',coalesce(r.cash,0)::text,
        'purchases',coalesce(b.amount,0)::text) ORDER BY g)
      FROM generate_series(date_trunc(p_unit,p_from::timestamp),p_to::timestamp,('1 '||p_unit)::interval) g
      LEFT JOIN (SELECT date_trunc(p_unit,day::timestamp) AS slot,sum(sales) AS sales,sum(cash) AS cash
        FROM djm.revenue_rows(p_from,p_to) GROUP BY 1) r ON r.slot=g
      LEFT JOIN (SELECT date_trunc(p_unit,day::timestamp) AS slot,sum(amount) AS amount
        FROM djm.report_purchase_rows(p_from,p_to) GROUP BY 1) b ON b.slot=g),
    -- Jasa pada pekerjaan yang selesai di periode ini.
    'services',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',q.name,'count',q.n) ORDER BY q.n DESC,q.name),'[]'::jsonb) FROM (
      SELECT s.name,count(DISTINCT j.id) AS n FROM djm.service_jobs j
      JOIN djm.estimate_lines a ON a.id=j.estimate_line_id JOIN djm.estimate_versions e ON e.id=a.estimate_id
      JOIN djm.estimate_lines l ON l.estimate_id=e.id AND l.item_type='labor' AND (l.id=a.id OR e.workshop_job_id=j.id)
      JOIN djm.service_catalog s ON s.id=l.service_catalog_id
      WHERE j.status='completed' AND j.completed_at>=v_lo AND j.completed_at<v_hi AND (e.workshop_job_id IS NULL
        OR EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions d WHERE d.line_id=l.id AND d.outcome='approved'))
      GROUP BY s.id,s.name ORDER BY n DESC,s.name LIMIT 500) q),
    -- Barang keluar untuk servis dan nota, dikurangi retur.
    'parts',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',q.name,'unit',q.unit,'qty',trim_scale(q.qty)::text)
        ORDER BY q.qty DESC,q.name),'[]'::jsonb) FROM (
      SELECT coalesce(p.display_name,p.name) AS name,p.unit,-sum(m.qty_delta) AS qty
      FROM djm.stock_movements m JOIN djm.spareparts p ON p.id=m.sparepart_id
      WHERE m.movement_type IN ('service_out','cash_sale_out','return_in') AND m.created_at>=v_lo AND m.created_at<v_hi
      GROUP BY p.id HAVING -sum(m.qty_delta)>0 ORDER BY qty DESC,name LIMIT 500) q));
END;
$$;

-- 10. Pekerjaan ganti oli yang sudah selesai sebelum 059. Yang terbaru didahulukan bila satu PKB punya lebih dari satu.
DO $$
DECLARE v_job uuid;
BEGIN
  FOR v_job IN SELECT id FROM djm.service_jobs WHERE status='completed' ORDER BY completed_at DESC,id LOOP
    PERFORM djm.record_job_oil_change(v_job);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION djm.job_is_oil_change(uuid,uuid), djm.record_job_oil_change(uuid), djm.service_job_oil_change(),
  djm.oil_reminder_rows(), djm.revenue_rows(date,date), djm.owner_report_totals(date,date),
  djm.report_purchase_rows(date,date)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.djm_list_oil_service_ids(), public.djm_set_oil_service(uuid,boolean),
  public.djm_record_external_oil_change(uuid,date,text,text,uuid), public.djm_correct_oil_event(uuid,date,text,uuid),
  public.djm_list_oil_reminders(text,text,integer,integer), public.djm_get_oil_history(uuid),
  public.djm_get_dashboard_summary(), public.djm_get_owner_report(date,date,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.djm_list_oil_service_ids(), public.djm_set_oil_service(uuid,boolean),
  public.djm_record_external_oil_change(uuid,date,text,text,uuid), public.djm_correct_oil_event(uuid,date,text,uuid),
  public.djm_list_oil_reminders(text,text,integer,integer), public.djm_get_oil_history(uuid),
  public.djm_get_dashboard_summary(), public.djm_get_owner_report(date,date,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
