-- KANDIDAT 056 · Status pengerjaan per pekerjaan PKB.
-- STATUS: kandidat. Bergantung pada 021/023/040 (service_jobs, riwayat, persetujuan) dan 054 (derive_pkb_status).
-- Jangan dijalankan ke produksi tanpa izin eksplisit.
--
-- Disetujui pengguna 21 Desember 2026 (pola gabungan):
--  * Pekerjaan yang sedang dikerjakan dapat diberi status manual: Sedang dikerjakan (NULL),
--    Menunggu sparepart, Menunggu konfirmasi pelanggan, Ditunda (wajib catatan).
--  * Status otomatis (barang inden belum datang, penawaran tambahan belum diputuskan) dihitung di aplikasi
--    dari data yang sudah ada; migration ini hanya menyimpan status manual.
--  * Status manual Menunggu sparepart ikut membuat PKB berstatus Menunggu sparepart.
--  * Perubahan status dicatat sebagai riwayat pekerjaan jenis 'progress' (kompatibel dengan aplikasi lama)
--    dengan after_data.work_state.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $pre$
BEGIN
  IF to_regprocedure('djm.derive_pkb_status(uuid)') IS NULL OR to_regprocedure('djm.sync_pkb_status(uuid)') IS NULL
    OR NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='djm' AND table_name='pkb_non_stock_items' AND column_name='ordered_at') THEN
    RAISE EXCEPTION '056 memerlukan 049 dan 054.';
  END IF;
END
$pre$;

-- 1. Skema additive.
ALTER TABLE djm.service_jobs
  ADD COLUMN work_state text CHECK (work_state IN ('waiting_parts','waiting_customer','on_hold')),
  ADD COLUMN work_state_note text CHECK (work_state_note IS NULL OR char_length(work_state_note) BETWEEN 1 AND 500),
  ADD COLUMN work_state_at timestamptz,
  ADD COLUMN work_state_by uuid REFERENCES auth.users(id),
  ADD CONSTRAINT service_jobs_work_state_shape CHECK (
    (work_state IS NULL AND work_state_note IS NULL)
    OR (work_state IS NOT NULL AND status='in_progress' AND work_state_at IS NOT NULL AND work_state_by IS NOT NULL
      AND (work_state<>'on_hold' OR work_state_note IS NOT NULL)));

-- Status tunda dilepas otomatis saat pekerjaan selesai.
CREATE FUNCTION djm.clear_service_job_work_state() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.status<>'in_progress' THEN
    NEW.work_state:=NULL; NEW.work_state_note:=NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER service_job_work_state_clear BEFORE UPDATE OF status ON djm.service_jobs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION djm.clear_service_job_work_state();

-- 2. Status PKB: tambahan Menunggu sparepart manual (selebihnya sama dengan 054).
CREATE OR REPLACE FUNCTION djm.derive_pkb_status(p_order uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_cur text; v_waiting boolean; v_jobs int; v_done int; v_started int; v_lines int; v_decided int; v_approved int;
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
  -- 054: Menunggu sparepart otomatis selama ada barang non-stok yang dipesan/inden atau pengadaan PKB
  -- yang sudah di-ACC tetapi belum diterima lengkap. 056: juga bila pekerjaan ditandai menunggu sparepart.
  v_waiting:=EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id
      WHERE j.service_order_id=p_order AND j.status<>'completed' AND n.state='authorized' AND n.ordered_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.procurement_requests r JOIN djm.procurement_versions v ON (v.request_id,v.version)=(r.id,r.current_version)
      LEFT JOIN djm.purchases p ON p.procurement_request_id=r.id
      WHERE v.service_order_id=p_order AND v.status='approved'
        AND djm.procurement_status(v.status,p.id) IN ('approved','purchased','partial'))
    OR EXISTS (SELECT 1 FROM djm.service_jobs j WHERE j.service_order_id=p_order AND j.status='in_progress'
      AND j.work_state='waiting_parts');
  IF v_started>0 OR (v_lines>0 AND v_decided=v_lines AND v_approved>0) THEN
    IF v_waiting THEN RETURN 'waiting_parts'; END IF;
    IF v_cur='waiting_parts' THEN RETURN CASE WHEN v_started>0 THEN 'in_progress' ELSE 'approved' END; END IF;
  END IF;
  IF v_started>0 THEN
    RETURN CASE WHEN v_cur IN ('in_progress','on_hold','quality_check') THEN v_cur ELSE 'in_progress' END;
  END IF;
  IF v_lines>0 AND v_decided=v_lines AND v_approved>0 THEN RETURN 'approved'; END IF;
  IF v_lines>0 THEN RETURN 'awaiting_customer_approval'; END IF;
  IF v_cur IN ('awaiting_customer_approval','approved','in_progress','waiting_parts','on_hold','quality_check','ready_for_pickup') THEN
    RETURN 'diagnosing';
  END IF;
  RETURN v_cur;
END;
$$;
REVOKE ALL ON FUNCTION djm.derive_pkb_status(uuid), djm.clear_service_job_work_state() FROM PUBLIC,anon,authenticated,service_role;

-- 3. RPC.
CREATE FUNCTION public.djm_set_service_job_state(
  p_pkb_id uuid, p_request_key uuid, p_job_id uuid, p_expected_version integer, p_state text, p_note text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid; v_actor_name text; v_command constant text:='set_service_job_state';
  v_fingerprint text; v_previous jsonb; v_result jsonb; v_pkb_status text; v_job djm.service_jobs;
  v_state text:=nullif(p_state,'working'); v_note text:=nullif(btrim(p_note,E' \t\n\r'),''); v_at timestamptz; v_label text;
BEGIN
  PERFORM djm.require_staff();
  v_actor:=auth.uid();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles
    WHERE user_id=v_actor AND is_active AND role IN ('owner','admin') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_job_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1
    OR p_state IS NULL OR p_state NOT IN ('working','waiting_parts','waiting_customer','on_hold')
    OR (p_state='on_hold' AND v_note IS NULL) OR char_length(v_note)>500 THEN
    RAISE EXCEPTION 'Status pengerjaan tidak valid.' USING ERRCODE='22023', DETAIL='job_state_input_invalid';
  END IF;

  v_fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_pkb_id,p_job_id,p_expected_version,p_state,v_note)::text,'UTF8')),'hex');
  INSERT INTO djm.command_requests(actor_user_id,command_name,request_key)
    VALUES (v_actor,v_command,p_request_key) ON CONFLICT (actor_user_id,command_name,request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id=v_actor AND r.command_name=v_command AND r.request_key=p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Kunci simpan sudah dipakai untuk perubahan lain.' USING ERRCODE='22023', DETAIL='job_request_mismatch';
    END IF;
    RETURN v_previous->'result';
  END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT s.current_status INTO v_pkb_status FROM djm.service_orders s WHERE s.id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_pkb_status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'PKB sudah ditutup.' USING ERRCODE='23514', DETAIL='job_pkb_closed';
  END IF;
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.row_version<>p_expected_version THEN
    RAISE EXCEPTION 'Pekerjaan sudah berubah.' USING ERRCODE='40001', DETAIL='job_version_stale';
  END IF;
  IF v_job.status<>'in_progress' THEN
    RAISE EXCEPTION 'Status hanya dapat diubah saat pekerjaan sedang dikerjakan.' USING ERRCODE='23514', DETAIL='job_state_invalid';
  END IF;
  IF v_job.work_state IS NOT DISTINCT FROM v_state AND v_job.work_state_note IS NOT DISTINCT FROM v_note THEN
    RAISE EXCEPTION 'Status pengerjaan tidak berubah.' USING ERRCODE='22023', DETAIL='job_state_unchanged';
  END IF;

  v_at:=clock_timestamp();
  UPDATE djm.service_jobs SET row_version=row_version+1, work_state=v_state,
    work_state_note=CASE WHEN v_state IS NULL THEN NULL ELSE v_note END,
    work_state_at=v_at, work_state_by=v_actor
    WHERE id=v_job.id RETURNING * INTO v_job;
  v_label:=CASE coalesce(v_state,'working') WHEN 'working' THEN 'Sedang dikerjakan' WHEN 'waiting_parts' THEN 'Menunggu sparepart'
    WHEN 'waiting_customer' THEN 'Menunggu konfirmasi pelanggan' ELSE 'Ditunda' END;
  INSERT INTO djm.service_job_events(job_id,job_version,kind,actor_user_id,actor_name,occurred_at,note,before_data,after_data)
    VALUES (v_job.id,v_job.row_version,'progress',v_actor,v_actor_name,v_at,
      'Status: '||v_label||coalesce(' — '||v_note,''),
      NULL, jsonb_build_object('description',v_job.description,'status',v_job.status,'work_state',coalesce(v_state,'working'),
        'work_state_note',v_note));
  PERFORM djm.sync_pkb_status(p_pkb_id);
  v_result:=jsonb_build_object('pkb_id',p_pkb_id,'job_id',v_job.id,'version',v_job.row_version,
    'work_state',coalesce(v_state,'working'));
  UPDATE djm.command_requests r SET result_payload=jsonb_build_object('fingerprint',v_fingerprint,'result',v_result),
    completed_at=v_at WHERE r.actor_user_id=v_actor AND r.command_name=v_command AND r.request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_list_service_job_states(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL THEN RAISE EXCEPTION 'PKB tidak valid.' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT FROM djm.service_orders WHERE id=p_pkb_id) THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('job_id',j.id,'version',j.row_version,
      'work_state',coalesce(j.work_state,'working'),'note',j.work_state_note,'updated_at',j.work_state_at,
      'updated_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=j.work_state_by)) ORDER BY j.created_at,j.id)
    FROM djm.service_jobs j WHERE j.service_order_id=p_pkb_id AND j.status='in_progress'),'[]');
END;
$$;

REVOKE ALL ON FUNCTION public.djm_set_service_job_state(uuid,uuid,uuid,integer,text,text),
  public.djm_list_service_job_states(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_set_service_job_state(uuid,uuid,uuid,integer,text,text),
  public.djm_list_service_job_states(uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
