-- KANDIDAT 050 · Koreksi status PKB otomatis (049) untuk persetujuan sebagian.
-- STATUS: kandidat. Bergantung pada 049. Jangan dijalankan ke Supabase produksi tanpa rencana dan izin eksplisit.
--
-- Masalah 049: PKB dengan sebagian item disetujui dan sisanya ditolak tetap 'awaiting_customer_approval'
-- sampai pekerjaan dimulai. Alur yang disetujui (20 Desember 2026) menyatakan item ditolak tidak memerlukan v2:
-- pekerjaan berjalan dengan item yang disetujui. Jadi:
--   * semua item penawaran aktif sudah diputuskan dan minimal satu disetujui -> 'approved';
--   * semua item ditolak -> tetap 'awaiting_customer_approval' (perlu revisi atau penutupan);
--   * ada item yang belum diputuskan -> 'awaiting_customer_approval'.
-- Hanya fungsi turunan yang diganti (signature sama). Trigger, RPC, dan data 049 tidak berubah.
-- Data lama disamakan lewat public.djm_resync_pkb_statuses() oleh Owner.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION djm.derive_pkb_status(p_order uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_cur text; v_jobs int; v_done int; v_started int; v_lines int; v_decided int; v_approved int;
BEGIN
  SELECT current_status INTO v_cur FROM djm.service_orders WHERE id=p_order;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_cur IN ('completed','cancelled') THEN RETURN v_cur; END IF;
  SELECT count(*),count(*) FILTER (WHERE status='completed'),count(*) FILTER (WHERE status IN ('in_progress','completed'))
    INTO v_jobs,v_done,v_started FROM djm.service_jobs WHERE service_order_id=p_order;
  SELECT count(l.id),count(d.id),count(d.id) FILTER (WHERE d.outcome='approved')
    INTO v_lines,v_decided,v_approved
  FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
  LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
  WHERE e.service_order_id=p_order AND e.status NOT IN ('draft','superseded');
  IF v_jobs>0 AND v_done=v_jobs THEN RETURN 'ready_for_pickup'; END IF;
  IF v_started>0 THEN
    RETURN CASE WHEN v_cur IN ('in_progress','waiting_parts','on_hold','quality_check') THEN v_cur ELSE 'in_progress' END;
  END IF;
  IF v_lines>0 AND v_decided=v_lines AND v_approved>0 THEN RETURN 'approved'; END IF;
  IF v_lines>0 THEN RETURN 'awaiting_customer_approval'; END IF;
  IF v_cur IN ('awaiting_customer_approval','approved','in_progress','waiting_parts','on_hold','quality_check','ready_for_pickup') THEN
    RETURN 'diagnosing';
  END IF;
  RETURN v_cur;
END;
$$;

REVOKE ALL ON FUNCTION djm.derive_pkb_status(uuid) FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
