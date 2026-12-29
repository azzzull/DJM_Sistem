-- 081 — Daftar kendaraan menginap dan jam tutup bengkel. Bergantung pada 023/016/080.
-- Daftar dihitung saat dibuka: PKB aktif, kendaraan belum dicatat diambil, dan sudah ada di bengkel sebelum jam tutup terakhir (WIB).
-- Tidak mengubah data yang ada; jam tutup awal 17.00.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.workshop_settings ADD COLUMN closing_time time NOT NULL DEFAULT '17:00'
  CHECK (closing_time BETWEEN '12:00' AND '23:30' AND extract(minute FROM closing_time) IN (0,30) AND extract(second FROM closing_time)=0);

CREATE OR REPLACE FUNCTION public.djm_get_workshop_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT jsonb_build_object('skip_owner_approval',skip_owner_approval,'phone',phone,'payment_info',payment_info,
    'closing_time',to_char(closing_time,'HH24:MI')) FROM djm.workshop_settings);
END;
$$;

CREATE FUNCTION public.djm_set_closing_time(p_time time) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_before time;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_time IS NULL OR p_time NOT BETWEEN '12:00' AND '23:30' OR extract(minute FROM p_time) NOT IN (0,30) OR extract(second FROM p_time)<>0 THEN
    RAISE EXCEPTION 'Jam tutup harus antara 12.00 dan 23.30, per 30 menit.' USING ERRCODE='22023';
  END IF;
  SELECT closing_time INTO v_before FROM djm.workshop_settings FOR UPDATE;
  IF v_before<>p_time THEN
    UPDATE djm.workshop_settings SET closing_time=p_time,updated_by=auth.uid(),updated_at=clock_timestamp() WHERE singleton;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,before_data,after_data)
    VALUES(auth.uid(),'workshop_closing_time','workshop_settings',jsonb_build_object('closing_time',v_before),jsonb_build_object('closing_time',p_time));
  END IF;
  RETURN public.djm_get_workshop_settings();
END;
$$;

-- p_now terpisah supaya batas jam tutup dapat diuji; hanya dipanggil oleh RPC di bawah.
CREATE FUNCTION djm.overnight_vehicles(p_now timestamptz) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH closing AS (
    SELECT (CASE WHEN n.t::time>=w.closing_time THEN n.t::date ELSE n.t::date-1 END)+w.closing_time AS last_close, w.closing_time
    FROM djm.workshop_settings w, (SELECT p_now AT TIME ZONE 'Asia/Jakarta' AS t) n
  ), here AS (
    -- Kendaraan yang sempat dibawa pulang dihitung sejak diantar kembali.
    SELECT p.*, coalesce((SELECT l.actual_at FROM djm.vehicle_custody_events l
        WHERE l.service_order_id=p.id AND l.status='left' AND l.version>(SELECT max(u.version) FROM djm.vehicle_custody_events u
          WHERE u.service_order_id=p.id AND u.status='picked_up') ORDER BY l.version LIMIT 1),p.checked_in_at) AT TIME ZONE 'Asia/Jakarta' AS since
    FROM djm.pkb_summaries p
    WHERE p.status NOT IN ('completed','cancelled')
      AND (SELECT c.status FROM djm.vehicle_custody_events c WHERE c.service_order_id=p.id ORDER BY c.version DESC LIMIT 1) IS DISTINCT FROM 'picked_up'
  ), staying AS (
    SELECT h.*, c.last_close::date-h.since::date+CASE WHEN h.since::time<c.closing_time THEN 1 ELSE 0 END AS nights
    FROM here h, closing c WHERE h.since<c.last_close
  )
  SELECT jsonb_build_object('last_close',(SELECT last_close AT TIME ZONE 'Asia/Jakarta' FROM closing),'total',(SELECT count(*) FROM staying),
    -- shortcut: 200 kendaraan terlama, tambah halaman bila bengkel pernah menampung lebih.
    'items',(SELECT coalesce(jsonb_agg(to_jsonb(s)-'since' ORDER BY s.since,s.id),'[]') FROM (SELECT * FROM staying ORDER BY since,id LIMIT 200) s))
$$;

CREATE FUNCTION public.djm_list_overnight_vehicles() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN djm.overnight_vehicles(now());
END;
$$;

REVOKE ALL ON FUNCTION djm.overnight_vehicles(timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_set_closing_time(time),public.djm_list_overnight_vehicles() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_set_closing_time(time),public.djm_list_overnight_vehicles() TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
