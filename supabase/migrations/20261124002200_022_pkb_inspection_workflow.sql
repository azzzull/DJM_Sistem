BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.diagnoses ADD COLUMN mechanic_assignment_id uuid
  REFERENCES djm.mechanic_assignments(id) ON DELETE RESTRICT;
CREATE INDEX diagnoses_pkb_inspection_idx ON djm.diagnoses(service_order_id, created_at DESC, id DESC);
CREATE INDEX diagnoses_mechanic_assignment_idx ON djm.diagnoses(mechanic_assignment_id) WHERE mechanic_assignment_id IS NOT NULL;

-- Retain the existing RPC signatures and ACLs. A NULL job UUID requests PKB inspection history.
CREATE OR REPLACE FUNCTION public.djm_get_service_job(p_pkb_id uuid, p_job_id uuid, p_offset integer, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_job djm.service_jobs;
  v_events jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_offset IS NULL OR p_offset < 0
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Halaman riwayat tidak valid.' USING ERRCODE = '22023';
  END IF;
  IF p_job_id IS NULL THEN
    PERFORM 1 FROM djm.service_orders WHERE id = p_pkb_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002'; END IF;
    SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', d.id, 'findings', d.findings, 'occurred_at', d.created_at,
      'actor_name', coalesce(a.after_data->>'actor_name', staff.full_name),
      'mechanic_name', a.after_data->>'mechanic_name'
    ) ORDER BY d.created_at DESC, d.id DESC), '[]') INTO v_events
    FROM (SELECT id, findings, recorded_by, created_at FROM djm.diagnoses
      WHERE service_order_id = p_pkb_id ORDER BY created_at DESC, id DESC
      LIMIT (p_limit + 1) OFFSET p_offset) d
    LEFT JOIN djm.staff_profiles staff ON staff.user_id = d.recorded_by
    LEFT JOIN LATERAL (
      SELECT log.after_data FROM djm.audit_logs log
      WHERE log.entity_type = 'diagnosis' AND log.entity_id = d.id
        AND log.action = 'pkb_inspection_recorded'
      ORDER BY log.created_at DESC LIMIT 1
    ) a ON true;
    RETURN pg_catalog.jsonb_build_object('pkb_id', p_pkb_id,
      'has_more', pg_catalog.jsonb_array_length(v_events) > p_limit, 'inspections', v_events - p_limit);
  END IF;
  SELECT * INTO v_job FROM djm.service_jobs WHERE service_order_id = p_pkb_id AND id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'version', e.job_version, 'kind', e.kind, 'actor_name', e.actor_name, 'occurred_at', e.occurred_at,
    'note', e.note, 'description', e.after_data->>'description', 'mechanic_name', e.after_data->>'mechanic_name',
    'previous_description', e.before_data->>'description', 'previous_mechanic_name', e.before_data->>'mechanic_name'
  ) ORDER BY e.job_version DESC), '[]') INTO v_events
  FROM (SELECT * FROM djm.service_job_events WHERE job_id = p_job_id
    ORDER BY job_version DESC LIMIT (p_limit + 1) OFFSET p_offset) e;
  RETURN pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'job_id', p_job_id, 'description', v_job.description,
    'status', v_job.status, 'version', v_job.row_version,
    'has_more', pg_catalog.jsonb_array_length(v_events) > p_limit, 'events', v_events - p_limit);
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_save_service_job(
  p_pkb_id uuid, p_request_key uuid, p_action text, p_job_id uuid, p_expected_version integer,
  p_description text, p_assignment_id uuid, p_note text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid;
  v_actor_name text;
  v_command constant text := 'save_service_job';
  v_fingerprint text;
  v_previous jsonb;
  v_result jsonb;
  v_pkb_status text;
  v_job djm.service_jobs;
  v_before jsonb;
  v_before_mechanic text;
  v_assignment uuid;
  v_inspection_id uuid;
  v_approval_id uuid;
  v_mechanic_name text;
  v_description text := nullif(pg_catalog.btrim(p_description, E' \t\n\r'), '');
  v_note text := nullif(pg_catalog.btrim(p_note, E' \t\n\r'), '');
  v_at timestamptz;
BEGIN
  PERFORM djm.require_staff();
  v_actor := auth.uid();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles
    WHERE user_id = v_actor AND is_active AND role IN ('owner','admin') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE = '42501'; END IF;

  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_action IS NULL
    OR p_action NOT IN ('create','edit','diagnosis','start','progress','complete','inspection')
    OR (p_action = 'create' AND (p_job_id IS NOT NULL OR p_expected_version IS NOT NULL OR v_description IS NULL))
    OR (p_action NOT IN ('create','inspection') AND (p_job_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1))
    OR (p_action NOT IN ('create','edit','inspection') AND (p_description IS NOT NULL OR p_assignment_id IS NOT NULL))
    OR (p_action = 'inspection' AND (p_job_id IS NOT NULL OR p_expected_version IS NOT NULL OR p_description IS NOT NULL OR v_note IS NULL))
    OR (p_action IN ('diagnosis','progress','complete') AND v_note IS NULL)
    OR (p_action IN ('create','edit','start') AND p_note IS NOT NULL)
    OR pg_catalog.char_length(v_description) > 500 OR pg_catalog.char_length(v_note) > 3000 THEN
    RAISE EXCEPTION 'Data pekerjaan servis tidak valid.' USING ERRCODE = '22023', DETAIL = 'job_input_invalid';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
    p_pkb_id, p_action, p_job_id, p_expected_version, v_description, p_assignment_id, v_note
  )::text, 'UTF8')), 'hex');
  INSERT INTO djm.command_requests(actor_user_id, command_name, request_key)
    VALUES (v_actor, v_command, p_request_key) ON CONFLICT (actor_user_id, command_name, request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Kunci simpan sudah dipakai untuk perubahan lain.'
        USING ERRCODE = '22023', DETAIL = 'job_request_mismatch';
    END IF;
    RETURN v_previous->'result';
  END IF;

  -- Use the same table and parent row lock order as mutation 019.
  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT s.current_status INTO v_pkb_status FROM djm.service_orders s WHERE s.id = p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002'; END IF;
  IF v_pkb_status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'PKB sudah ditutup.' USING ERRCODE = '23514', DETAIL = 'job_pkb_closed';
  END IF;

  IF p_action = 'inspection' THEN
    IF v_pkb_status <> 'diagnosing' THEN
      RAISE EXCEPTION 'PKB belum berada pada tahap pemeriksaan.'
        USING ERRCODE = '23514', DETAIL = 'pkb_inspection_state_invalid';
    END IF;
    IF p_assignment_id IS NOT NULL THEN
      SELECT m.name INTO v_mechanic_name FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
        WHERE a.id = p_assignment_id AND a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND m.is_active
        FOR SHARE OF m;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Pilih mekanik aktif yang masih ditugaskan pada PKB ini.'
          USING ERRCODE = '23514', DETAIL = 'job_mechanic_ineligible';
      END IF;
    END IF;
    v_at := pg_catalog.clock_timestamp();
    INSERT INTO djm.diagnoses(service_order_id, findings, recorded_by, created_at, mechanic_assignment_id)
      VALUES (p_pkb_id, v_note, v_actor, v_at, p_assignment_id) RETURNING id INTO v_inspection_id;
    INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, after_data, created_at)
      VALUES (v_actor, 'pkb_inspection_recorded', 'diagnosis', v_inspection_id, pg_catalog.jsonb_build_object(
        'pkb_id', p_pkb_id, 'assignment_id', p_assignment_id, 'mechanic_name', v_mechanic_name,
        'actor_name', v_actor_name, 'findings', v_note), v_at);
    v_result := pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'inspection_id', v_inspection_id);
    UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
      completed_at = v_at WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
    RETURN v_result;
  END IF;

  IF p_action <> 'create' THEN
    SELECT * INTO v_job FROM djm.service_jobs WHERE id = p_job_id AND service_order_id = p_pkb_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE = 'P0002'; END IF;
    IF v_job.row_version <> p_expected_version THEN
      RAISE EXCEPTION 'Pekerjaan sudah berubah.' USING ERRCODE = '40001', DETAIL = 'job_version_stale';
    END IF;
    IF v_job.status = 'completed'
      OR (p_action = 'edit' AND ((v_job.status = 'planned' AND v_description IS NULL)
        OR (v_job.status = 'in_progress' AND (p_description IS NOT NULL OR p_assignment_id IS NULL))))
      OR (p_action IN ('start','diagnosis') AND v_job.status <> 'planned')
      OR (p_action IN ('progress','complete') AND v_job.status <> 'in_progress') THEN
      RAISE EXCEPTION 'Aksi tidak sesuai dengan status pekerjaan.' USING ERRCODE = '23514', DETAIL = 'job_state_invalid';
    END IF;
    IF p_action = 'edit' AND v_job.status = 'planned' AND v_job.estimate_line_id IS NOT NULL
      AND v_description IS DISTINCT FROM v_job.description THEN
      RAISE EXCEPTION 'Deskripsi sudah terkait item estimasi.'
        USING ERRCODE = '23514', DETAIL = 'job_description_locked';
    END IF;
    SELECT m.name INTO v_before_mechanic FROM djm.mechanic_assignments a
      JOIN djm.mechanics m ON m.id = a.mechanic_id WHERE a.id = v_job.mechanic_assignment_id;
    v_before := pg_catalog.jsonb_build_object('description', v_job.description, 'status', v_job.status,
      'assignment_id', v_job.mechanic_assignment_id, 'mechanic_name', v_before_mechanic);
  END IF;

  IF p_action = 'start' THEN
    SELECT c.id INTO v_approval_id FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id = l.estimate_id
      JOIN djm.customer_approvals c ON c.estimate_id = e.id
      WHERE l.id = v_job.estimate_line_id AND e.service_order_id = p_pkb_id
        AND l.item_type IN ('labor','external_service') AND e.status = 'accepted' AND c.outcome = 'approved'
        AND pg_catalog.isfinite(c.customer_confirmed_at) AND c.customer_confirmed_at <= pg_catalog.clock_timestamp()
      FOR SHARE OF l, e, c;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Persetujuan estimasi untuk pekerjaan ini belum tercatat.'
        USING ERRCODE = '23514', DETAIL = 'job_approval_required';
    END IF;
  END IF;

  v_assignment := CASE WHEN p_action IN ('create','edit') THEN p_assignment_id ELSE v_job.mechanic_assignment_id END;
  IF (p_action IN ('create','edit') AND v_assignment IS NOT NULL) OR p_action IN ('start','progress','complete') THEN
    SELECT m.name INTO v_mechanic_name FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
      WHERE a.id = v_assignment AND a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND m.is_active
      FOR SHARE OF m;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pilih mekanik aktif yang masih ditugaskan pada PKB ini.'
        USING ERRCODE = '23514', DETAIL = 'job_mechanic_ineligible';
    END IF;
  ELSE
    v_mechanic_name := CASE WHEN p_action = 'diagnosis' THEN v_before_mechanic END;
  END IF;

  v_at := pg_catalog.clock_timestamp();
  IF p_action = 'create' THEN
    INSERT INTO djm.service_jobs(service_order_id, description, mechanic_assignment_id, created_at)
      VALUES (p_pkb_id, v_description, v_assignment, v_at) RETURNING * INTO v_job;
  ELSE
    UPDATE djm.service_jobs j SET
      description = coalesce(v_description, j.description),
      mechanic_assignment_id = v_assignment,
      row_version = j.row_version + 1,
      status = CASE p_action WHEN 'start' THEN 'in_progress' WHEN 'complete' THEN 'completed' ELSE j.status END,
      started_at = CASE WHEN p_action = 'start' THEN v_at ELSE j.started_at END,
      completed_at = CASE WHEN p_action = 'complete' THEN v_at ELSE j.completed_at END
      WHERE j.id = v_job.id RETURNING * INTO v_job;
  END IF;
  INSERT INTO djm.service_job_events(job_id, job_version, kind, actor_user_id, actor_name, occurred_at, note, before_data, after_data)
    VALUES (v_job.id, v_job.row_version, p_action, v_actor, v_actor_name, v_at, v_note, v_before, pg_catalog.jsonb_build_object(
      'description', v_job.description, 'status', v_job.status, 'assignment_id', v_job.mechanic_assignment_id,
      'mechanic_name', v_mechanic_name, 'estimate_line_id', v_job.estimate_line_id, 'approval_id', v_approval_id));
  v_result := pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'job_id', v_job.id, 'status', v_job.status, 'version', v_job.row_version);
  UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
    completed_at = v_at WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

COMMIT;

