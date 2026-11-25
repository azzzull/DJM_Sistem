BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE djm.service_inspections (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  service_order_id uuid NOT NULL UNIQUE REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0),
  created_at timestamptz NOT NULL
);
ALTER TABLE djm.diagnoses ADD COLUMN inspection_id uuid REFERENCES djm.service_inspections(id) ON DELETE RESTRICT;
CREATE INDEX diagnoses_inspection_idx ON djm.diagnoses(inspection_id) WHERE inspection_id IS NOT NULL;

CREATE TABLE djm.workshop_mechanic_links (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  inspection_id uuid REFERENCES djm.service_inspections(id) ON DELETE RESTRICT,
  job_id uuid REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  mechanic_id uuid NOT NULL REFERENCES djm.mechanics(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL,
  removed_at timestamptz CHECK (removed_at >= assigned_at),
  work_recorded_at timestamptz CHECK (work_recorded_at >= assigned_at),
  CHECK ((inspection_id IS NULL) <> (job_id IS NULL))
);
CREATE UNIQUE INDEX workshop_inspection_mechanic_active_idx ON djm.workshop_mechanic_links(inspection_id, mechanic_id)
  WHERE inspection_id IS NOT NULL AND removed_at IS NULL;
CREATE UNIQUE INDEX workshop_job_mechanic_active_idx ON djm.workshop_mechanic_links(job_id, mechanic_id)
  WHERE job_id IS NOT NULL AND removed_at IS NULL;
CREATE INDEX workshop_mechanic_links_inspection_idx ON djm.workshop_mechanic_links(inspection_id) WHERE inspection_id IS NOT NULL;
CREATE INDEX workshop_mechanic_links_job_idx ON djm.workshop_mechanic_links(job_id) WHERE job_id IS NOT NULL;
CREATE INDEX workshop_mechanic_links_mechanic_idx ON djm.workshop_mechanic_links(mechanic_id);

CREATE TABLE djm.vehicle_custody_events (
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('unknown','left','picked_up')),
  actual_at timestamptz,
  expected_at timestamptz,
  reason text CHECK (pg_catalog.char_length(reason) BETWEEN 1 AND 1000),
  actor_user_id uuid NOT NULL,
  actor_name text NOT NULL,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (service_order_id, version),
  CHECK (status = 'left' OR (reason IS NULL AND expected_at IS NULL)),
  CHECK (status <> 'unknown' OR actual_at IS NULL)
);
CREATE TRIGGER vehicle_custody_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.vehicle_custody_events
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();

ALTER TABLE djm.service_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.workshop_mechanic_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.vehicle_custody_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE djm.service_inspections, djm.workshop_mechanic_links, djm.vehicle_custody_events FROM PUBLIC, anon, authenticated;

-- Keep every legacy assignment FK and keep the equivalent execution/timestamp guard.
ALTER TABLE djm.service_jobs ADD COLUMN task_mechanics_defined boolean NOT NULL DEFAULT false;
ALTER TABLE djm.service_jobs ADD CONSTRAINT service_jobs_execution_shape_check
  CHECK ((status = 'planned' AND started_at IS NULL AND completed_at IS NULL)
    OR (status IN ('in_progress','completed') AND started_at IS NOT NULL AND estimate_line_id IS NOT NULL
      AND (mechanic_assignment_id IS NOT NULL OR task_mechanics_defined)
      AND ((status = 'completed') = (completed_at IS NOT NULL))));
ALTER TABLE djm.service_jobs DROP CONSTRAINT service_jobs_check2;
ALTER TABLE djm.service_jobs ALTER COLUMN task_mechanics_defined SET DEFAULT true;

CREATE FUNCTION djm.workshop_mechanic_snapshot(p_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.id,'name',m.name,
    'phone',m.phone,'specialization',m.specialization,'active',m.is_active) ORDER BY m.name,m.id),'[]')
  FROM djm.mechanics m WHERE m.id = ANY(p_ids)
$$;

CREATE FUNCTION djm.require_workshop_mechanics(p_ids uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  IF p_ids IS NULL OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_ids) id WHERE id IS NULL)
    OR (SELECT count(DISTINCT id) FROM pg_catalog.unnest(p_ids) id) <> pg_catalog.cardinality(p_ids) THEN
    RAISE EXCEPTION 'Daftar mekanik harus berisi UUID yang unik.' USING ERRCODE='22023', DETAIL='workshop_mechanics_invalid';
  END IF;
  SELECT count(*) INTO v_count FROM (
    SELECT m.id FROM djm.mechanics m WHERE m.id = ANY(p_ids) AND m.is_active ORDER BY m.id FOR SHARE
  ) active;
  IF v_count <> pg_catalog.cardinality(p_ids) THEN
    RAISE EXCEPTION 'Salah satu mekanik tidak aktif atau tidak ditemukan.' USING ERRCODE='23514', DETAIL='workshop_mechanic_ineligible';
  END IF;
END;
$$;

CREATE FUNCTION djm.workshop_job_mechanic_ids(p_job_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN j.task_mechanics_defined THEN
    ARRAY(SELECT l.mechanic_id FROM djm.workshop_mechanic_links l WHERE l.job_id=j.id AND l.removed_at IS NULL ORDER BY l.mechanic_id)
    ELSE ARRAY(SELECT a.mechanic_id FROM djm.mechanic_assignments a
      WHERE a.id=j.mechanic_assignment_id AND a.service_order_id=j.service_order_id) END
  FROM djm.service_jobs j WHERE j.id=p_job_id
$$;

CREATE FUNCTION djm.workshop_request(p_command text, p_key uuid, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_fingerprint text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_payload::text,'UTF8')),'hex');
  v_receipt jsonb;
BEGIN
  INSERT INTO djm.command_requests(actor_user_id,command_name,request_key,result_payload)
  VALUES(v_actor,p_command,p_key,pg_catalog.jsonb_build_object('fingerprint',v_fingerprint))
  ON CONFLICT (actor_user_id,command_name,request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_receipt FROM djm.command_requests r
    WHERE r.actor_user_id=v_actor AND r.command_name=p_command AND r.request_key=p_key FOR UPDATE;
  IF v_receipt->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
    RAISE EXCEPTION 'Kunci simpan sudah dipakai untuk perubahan lain.' USING ERRCODE='22023', DETAIL='workshop_request_mismatch';
  END IF;
  RETURN v_receipt->'result';
END;
$$;

REVOKE ALL ON FUNCTION djm.workshop_mechanic_snapshot(uuid[]), djm.require_workshop_mechanics(uuid[]),
  djm.workshop_job_mechanic_ids(uuid), djm.workshop_request(text,uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.djm_save_workshop_task(
  p_pkb_id uuid,p_request_key uuid,p_action text,p_task_id uuid,p_expected_version integer,
  p_mechanic_ids uuid[],p_text text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_command constant text := 'save_workshop_task';
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_status text;
  v_inspection djm.service_inspections;
  v_job djm.service_jobs;
  v_ids uuid[] := ARRAY(SELECT id FROM pg_catalog.unnest(p_mechanic_ids) id ORDER BY id);
  v_before_ids uuid[];
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
  v_version integer;
  v_diagnosis uuid;
  v_text text := nullif(pg_catalog.btrim(p_text,E' \t\n\r'),'');
  v_at timestamptz;
  v_result jsonb;
  v_is_job boolean := p_action IN ('assign_job','edit_job');
BEGIN
  PERFORM djm.require_staff();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_action IS NULL
    OR p_action NOT IN ('begin_inspection','edit_inspectors','record_inspection','assign_job','edit_job')
    OR (p_action='begin_inspection' AND (p_task_id IS NOT NULL OR p_expected_version IS NOT NULL))
    OR (p_action<>'begin_inspection' AND (p_task_id IS NULL OR coalesce(p_expected_version,0)<1))
    OR (p_action IN ('begin_inspection','edit_inspectors','assign_job') AND (p_mechanic_ids IS NULL
      OR pg_catalog.array_ndims(p_mechanic_ids)>1 OR p_text IS NOT NULL))
    OR (p_action IN ('begin_inspection','edit_inspectors') AND pg_catalog.cardinality(v_ids)=0)
    OR (p_action IN ('record_inspection','edit_job') AND (p_mechanic_ids IS NOT NULL OR v_text IS NULL))
    OR (p_action='record_inspection' AND pg_catalog.char_length(v_text)>3000)
    OR (p_action='edit_job' AND pg_catalog.char_length(v_text)>500) THEN
    RAISE EXCEPTION 'Data tugas servis tidak valid.' USING ERRCODE='22023', DETAIL='job_input_invalid';
  END IF;
  v_result := djm.workshop_request(v_command,p_request_key,
    pg_catalog.jsonb_build_array(p_pkb_id,p_action,p_task_id,p_expected_version,v_ids,v_text));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT current_status INTO v_status FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_status IN ('completed','cancelled')
    OR (NOT v_is_job AND v_status <> 'diagnosing' AND NOT (p_action='begin_inspection' AND v_status='received')) THEN
    RAISE EXCEPTION 'Tahap PKB sudah berubah.' USING ERRCODE='23514', DETAIL='workshop_state_invalid';
  END IF;

  IF v_is_job THEN
    SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_task_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
    IF v_job.row_version <> p_expected_version THEN
      RAISE EXCEPTION 'Pekerjaan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
    END IF;
    IF v_job.status='completed' OR (p_action='edit_job' AND (v_job.status<>'planned' OR v_job.estimate_line_id IS NOT NULL))
      OR (v_job.status='in_progress' AND pg_catalog.cardinality(v_ids)=0) THEN
      RAISE EXCEPTION 'Perubahan tidak sesuai dengan kondisi pekerjaan.' USING ERRCODE='23514', DETAIL='workshop_state_invalid';
    END IF;
    v_id := v_job.id;
    v_before_ids := djm.workshop_job_mechanic_ids(v_id);
    v_before := pg_catalog.jsonb_build_object('description',v_job.description,'status',v_job.status,
      'mechanic_ids',v_before_ids,'mechanics',djm.workshop_mechanic_snapshot(v_before_ids));
  ELSE
    SELECT * INTO v_inspection FROM djm.service_inspections WHERE service_order_id=p_pkb_id FOR NO KEY UPDATE;
    IF (p_action='begin_inspection' AND FOUND) OR (p_action<>'begin_inspection' AND (
      v_inspection.id IS DISTINCT FROM p_task_id OR v_inspection.row_version IS DISTINCT FROM p_expected_version)) THEN
      RAISE EXCEPTION 'Data pemeriksaan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
    END IF;
    v_id := v_inspection.id;
    v_before_ids := ARRAY(SELECT l.mechanic_id FROM djm.workshop_mechanic_links l
      WHERE l.inspection_id=v_id AND l.removed_at IS NULL ORDER BY l.mechanic_id);
    v_before := djm.workshop_mechanic_snapshot(v_before_ids);
  END IF;
  IF p_action='record_inspection' THEN v_ids := v_before_ids; END IF;
  IF p_action<>'edit_job' THEN PERFORM djm.require_workshop_mechanics(v_ids); END IF;
  v_at := pg_catalog.clock_timestamp();

  IF v_is_job THEN
    UPDATE djm.service_jobs SET row_version=row_version+1, description=coalesce(v_text,description),
      task_mechanics_defined=task_mechanics_defined OR p_action='assign_job'
      WHERE id=v_id RETURNING row_version INTO v_version;
  ELSIF p_action='begin_inspection' THEN
    IF v_status='received' THEN PERFORM public.djm_transition_pkb_status(p_pkb_id,'received','diagnosing'); END IF;
    INSERT INTO djm.service_inspections(service_order_id,created_at) VALUES(p_pkb_id,v_at)
      RETURNING id,row_version INTO v_id,v_version;
  ELSE
    UPDATE djm.service_inspections SET row_version=row_version+1 WHERE id=v_id RETURNING row_version INTO v_version;
  END IF;

  IF p_action IN ('begin_inspection','edit_inspectors','assign_job') THEN
    UPDATE djm.workshop_mechanic_links l SET removed_at=v_at
      WHERE (CASE WHEN v_is_job THEN l.job_id=v_id ELSE l.inspection_id=v_id END)
        AND l.removed_at IS NULL AND NOT (l.mechanic_id=ANY(v_ids));
    INSERT INTO djm.workshop_mechanic_links(inspection_id,job_id,mechanic_id,assigned_at)
      SELECT CASE WHEN NOT v_is_job THEN v_id END, CASE WHEN v_is_job THEN v_id END, desired.mechanic_id, v_at
      FROM pg_catalog.unnest(v_ids) AS desired(mechanic_id)
      WHERE NOT EXISTS (SELECT FROM djm.workshop_mechanic_links l WHERE l.mechanic_id=desired.mechanic_id
        AND (CASE WHEN v_is_job THEN l.job_id=v_id ELSE l.inspection_id=v_id END) AND l.removed_at IS NULL);
  ELSIF p_action='record_inspection' THEN
    INSERT INTO djm.diagnoses(service_order_id,findings,recorded_by,created_at,inspection_id)
      VALUES(p_pkb_id,v_text,v_actor,v_at,v_id) RETURNING id INTO v_diagnosis;
    UPDATE djm.workshop_mechanic_links SET work_recorded_at=v_at WHERE inspection_id=v_id AND removed_at IS NULL AND work_recorded_at IS NULL;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data,created_at)
      VALUES(v_actor,'pkb_inspection_recorded','diagnosis',v_diagnosis,pg_catalog.jsonb_build_object('pkb_id',p_pkb_id,
        'inspection_id',v_id,'actor_name',v_actor_name,'findings',v_text,'mechanics',v_before),v_at);
  END IF;

  IF v_is_job THEN
    IF p_action='edit_job' THEN v_ids := v_before_ids; END IF;
    v_after := pg_catalog.jsonb_build_object('description',coalesce(v_text,v_job.description),'status',v_job.status,
      'mechanic_ids',v_ids,'mechanics',djm.workshop_mechanic_snapshot(v_ids));
    INSERT INTO djm.service_job_events(job_id,job_version,kind,actor_user_id,actor_name,occurred_at,before_data,after_data)
      VALUES(v_id,v_version,'edit',v_actor,v_actor_name,v_at,v_before,v_after);
  ELSIF p_action<>'record_inspection' THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,created_at)
      VALUES(v_actor,p_action,'service_inspection',v_id,pg_catalog.jsonb_build_object('mechanics',v_before),
        pg_catalog.jsonb_build_object('pkb_id',p_pkb_id,'actor_name',v_actor_name,'mechanics',djm.workshop_mechanic_snapshot(v_ids)),v_at);
  END IF;
  v_result := pg_catalog.jsonb_build_object('pkb_id',p_pkb_id,'task_id',v_id,'version',v_version,'diagnosis_id',v_diagnosis);
  UPDATE djm.command_requests SET result_payload=result_payload || pg_catalog.jsonb_build_object('result',v_result),completed_at=v_at
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_record_vehicle_custody(
  p_pkb_id uuid,p_request_key uuid,p_expected_version integer,p_status text,p_actual_at timestamptz,p_reason text,p_expected_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_command constant text := 'record_vehicle_custody';
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_reason text := nullif(pg_catalog.btrim(p_reason,E' \t\n\r'),'');
  v_version integer;
  v_at timestamptz;
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_expected_version IS NULL OR p_expected_version<0
    OR p_status IS NULL OR p_status NOT IN ('unknown','left','picked_up')
    OR (p_status<>'left' AND (v_reason IS NOT NULL OR p_expected_at IS NOT NULL))
    OR (p_status='unknown' AND p_actual_at IS NOT NULL)
    OR pg_catalog.char_length(v_reason)>1000
    OR (p_actual_at IS NOT NULL AND (NOT pg_catalog.isfinite(p_actual_at) OR p_actual_at>pg_catalog.clock_timestamp()
      OR extract(year FROM p_actual_at AT TIME ZONE 'Asia/Jakarta') NOT BETWEEN 1 AND 9999))
    OR (p_expected_at IS NOT NULL AND (NOT pg_catalog.isfinite(p_expected_at)
      OR extract(year FROM p_expected_at AT TIME ZONE 'Asia/Jakarta') NOT BETWEEN 1 AND 9999
      OR p_expected_at<p_actual_at)) THEN
    RAISE EXCEPTION 'Data keberadaan kendaraan tidak valid.' USING ERRCODE='22023', DETAIL='custody_input_invalid';
  END IF;
  v_result := djm.workshop_request(v_command,p_request_key,pg_catalog.jsonb_build_array(p_pkb_id,p_expected_version,p_status,
    p_actual_at AT TIME ZONE 'UTC',v_reason,p_expected_at AT TIME ZONE 'UTC'));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT version INTO v_version FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  IF coalesce(v_version,0)<>p_expected_version THEN
    RAISE EXCEPTION 'Keberadaan kendaraan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
  END IF;
  v_at := pg_catalog.clock_timestamp();
  INSERT INTO djm.vehicle_custody_events(service_order_id,version,status,actual_at,expected_at,reason,actor_user_id,actor_name,recorded_at)
    VALUES(p_pkb_id,p_expected_version+1,p_status,p_actual_at,p_expected_at,v_reason,v_actor,v_actor_name,v_at);
  v_result := pg_catalog.jsonb_build_object('pkb_id',p_pkb_id,'status',p_status,'version',p_expected_version+1);
  UPDATE djm.command_requests SET result_payload=result_payload || pg_catalog.jsonb_build_object('result',v_result),completed_at=v_at
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_get_workshop_context(p_pkb_id uuid,p_custody_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_inspection jsonb;
  v_summary jsonb;
  v_custody jsonb;
  v_history jsonb;
  v_handover jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_custody_offset IS NULL OR p_custody_offset<0 THEN
    RAISE EXCEPTION 'Data konteks servis tidak valid.' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT pg_catalog.jsonb_build_object('id',i.id,'version',i.row_version,
    'mechanics',djm.workshop_mechanic_snapshot(ARRAY(SELECT l.mechanic_id FROM djm.workshop_mechanic_links l WHERE l.inspection_id=i.id AND l.removed_at IS NULL)),
    'events',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',e.id,'kind',e.action,
      'actor_name',e.after_data->>'actor_name','occurred_at',e.created_at,
      'before',e.before_data->'mechanics','after',e.after_data->'mechanics') ORDER BY e.created_at DESC,e.id DESC)
      FROM (SELECT id,action,after_data,before_data,created_at FROM djm.audit_logs WHERE entity_type='service_inspection'
        AND entity_id=i.id ORDER BY created_at DESC,id DESC LIMIT 20) e),'[]'))
  INTO v_inspection FROM djm.service_inspections i WHERE i.service_order_id=p_pkb_id;

  WITH duties AS (
    SELECT l.mechanic_id,i.id AS task_id,'inspection' AS kind,'Pemeriksaan' AS label,
      CASE WHEN bool_or(l.work_recorded_at IS NOT NULL) THEN 'recorded'
        WHEN bool_or(l.removed_at IS NULL) THEN 'assigned' ELSE 'removed' END AS state
    FROM djm.service_inspections i JOIN djm.workshop_mechanic_links l ON l.inspection_id=i.id
    WHERE i.service_order_id=p_pkb_id GROUP BY l.mechanic_id,i.id
    UNION ALL
    SELECT l.mechanic_id,j.id,'job',j.description,CASE WHEN bool_or(l.work_recorded_at IS NOT NULL) THEN 'recorded'
      WHEN bool_or(l.removed_at IS NULL) THEN 'assigned' ELSE 'removed' END
    FROM djm.service_jobs j JOIN djm.workshop_mechanic_links l ON l.job_id=j.id
    WHERE j.service_order_id=p_pkb_id GROUP BY l.mechanic_id,j.id
    UNION ALL
    SELECT a.mechanic_id,d.id,'inspection','Pemeriksaan terdahulu','recorded'
    FROM djm.diagnoses d JOIN djm.mechanic_assignments a ON a.id=d.mechanic_assignment_id AND a.service_order_id=d.service_order_id
    WHERE d.service_order_id=p_pkb_id
    UNION ALL
    SELECT a.mechanic_id,j.id,'job',j.description,'legacy'
    FROM djm.service_jobs j JOIN djm.mechanic_assignments a ON a.id=j.mechanic_assignment_id AND a.service_order_id=j.service_order_id
    WHERE j.service_order_id=p_pkb_id AND NOT EXISTS (
      SELECT FROM djm.workshop_mechanic_links l WHERE l.job_id=j.id AND l.mechanic_id=a.mechanic_id)
  ), participants AS (
    SELECT mechanic_id, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',task_id,'kind',kind,'label',label,'state',state)
      ORDER BY kind,label,task_id) tasks FROM duties GROUP BY mechanic_id
    UNION ALL
    SELECT DISTINCT a.mechanic_id, '[]'::jsonb FROM djm.mechanic_assignments a
      WHERE a.service_order_id=p_pkb_id AND NOT EXISTS (SELECT FROM duties d WHERE d.mechanic_id=a.mechanic_id)
  )
  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.id,'name',m.name,'phone',m.phone,
    'specialization',m.specialization,'active',m.is_active,'tasks',p.tasks) ORDER BY m.name,m.id),'[]')
  INTO v_summary FROM participants p JOIN djm.mechanics m ON m.id=p.mechanic_id;

  SELECT pg_catalog.to_jsonb(e) - 'actor_user_id' - 'service_order_id' INTO v_custody
  FROM djm.vehicle_custody_events e WHERE e.service_order_id=p_pkb_id ORDER BY e.version DESC LIMIT 1;
  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) - 'actor_user_id' - 'service_order_id' ORDER BY e.version DESC),'[]')
  INTO v_history FROM (SELECT * FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id
    ORDER BY version DESC LIMIT 21 OFFSET p_custody_offset) e;
  SELECT pg_catalog.jsonb_build_object('received_at',h.received_at,'released_at',h.released_at) INTO v_handover
    FROM djm.vehicle_handovers h WHERE h.service_order_id=p_pkb_id;
  RETURN pg_catalog.jsonb_build_object('pkb_id',p_pkb_id,'inspection',v_inspection,'mechanics',v_summary,
    'custody',v_custody,'custody_history',v_history-20,'custody_has_more',pg_catalog.jsonb_array_length(v_history)>20,
    'legacy_handover',v_handover);
END;
$$;

REVOKE ALL ON FUNCTION public.djm_save_workshop_task(uuid,uuid,text,uuid,integer,uuid[],text),
  public.djm_record_vehicle_custody(uuid,uuid,integer,text,timestamptz,text,timestamptz),
  public.djm_get_workshop_context(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_save_workshop_task(uuid,uuid,text,uuid,integer,uuid[],text),
  public.djm_record_vehicle_custody(uuid,uuid,integer,text,timestamptz,text,timestamptz),
  public.djm_get_workshop_context(uuid,integer) TO authenticated;

-- Keep the existing signature and boundary for cached clients. Duties replace this mutation.
CREATE OR REPLACE FUNCTION public.djm_set_pkb_mechanics(p_pkb_id uuid,p_expected_version integer,p_mechanic_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
BEGIN
  PERFORM djm.require_staff();
  RAISE EXCEPTION 'Atur mekanik pada pemeriksaan atau pekerjaan terkait.'
    USING ERRCODE='22023', DETAIL='pkb_team_retired';
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_create_service_order(
  p_request_key uuid, p_customer_id uuid, p_vehicle_id uuid, p_checked_in_at timestamptz,
  p_odometer_km integer DEFAULT NULL, p_complaint text DEFAULT NULL, p_note text DEFAULT NULL,
  p_handover_requested boolean DEFAULT false, p_mechanic_ids uuid[] DEFAULT '{}',
  p_entrusted_items text[] DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid;
  v_command constant text := 'create_service_order';
  v_complaint text := coalesce(pg_catalog.btrim(p_complaint),'');
  v_note text := nullif(pg_catalog.btrim(p_note),'');
  v_mechanics uuid[];
  v_items text[];
  v_fingerprint text;
  v_previous jsonb;
  v_result jsonb;
  v_order_id uuid;
  v_number text;
BEGIN
  PERFORM djm.require_staff();
  v_actor := auth.uid();
  IF p_request_key IS NULL OR p_customer_id IS NULL OR p_vehicle_id IS NULL
    OR p_checked_in_at IS NULL OR NOT pg_catalog.isfinite(p_checked_in_at)
    OR extract(year FROM p_checked_in_at AT TIME ZONE 'Asia/Jakarta') NOT BETWEEN 1 AND 9999
    OR p_odometer_km < 0 OR p_handover_requested IS NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_mechanic_ids) id WHERE id IS NULL)
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_entrusted_items) item
      WHERE item IS NULL OR pg_catalog.btrim(item) = '') THEN
    RAISE EXCEPTION 'Data check-in PKB tidak valid.' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(pg_catalog.array_agg(DISTINCT id ORDER BY id), '{}') INTO v_mechanics
    FROM pg_catalog.unnest(p_mechanic_ids) id;
  SELECT coalesce(pg_catalog.array_agg(pg_catalog.btrim(item) ORDER BY ordinal), '{}') INTO v_items
    FROM pg_catalog.unnest(p_entrusted_items) WITH ORDINALITY AS items(item, ordinal);
  IF NOT p_handover_requested AND pg_catalog.cardinality(v_items) > 0 THEN
    RAISE EXCEPTION 'Barang titipan memerlukan indikator kendaraan dititipkan.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(p_customer_id, p_vehicle_id, p_checked_in_at AT TIME ZONE 'UTC',
      p_odometer_km, v_complaint, v_note, p_handover_requested, v_mechanics, v_items)::text, 'UTF8')), 'hex');
  INSERT INTO djm.command_requests(actor_user_id, command_name, request_key)
    VALUES (v_actor, v_command, p_request_key) ON CONFLICT (actor_user_id, command_name, request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Kunci simpan sudah dipakai untuk data PKB berbeda.'
        USING ERRCODE = '22023', DETAIL = 'pkb_request_mismatch';
    END IF;
    RETURN v_previous->'result';
  END IF;

  IF pg_catalog.cardinality(v_mechanics)>0 THEN
    RAISE EXCEPTION 'Atur mekanik setelah PKB dibuat, pada tugas terkait.'
      USING ERRCODE='22023', DETAIL='pkb_team_retired';
  END IF;
  PERFORM 1 FROM djm.vehicles v WHERE v.id = p_vehicle_id AND v.is_active FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE = '23514', DETAIL = 'pkb_vehicle_inactive';
  END IF;
  -- 013 locks the vehicle first. 009 takes a table lock before locking the customer.
  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif.' USING ERRCODE = '23514', DETAIL = 'pkb_customer_inactive';
  END IF;
  PERFORM 1 FROM djm.vehicle_ownership_history o
    WHERE o.vehicle_id = p_vehicle_id AND o.customer_id = p_customer_id AND o.valid_to IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kendaraan tidak lagi terhubung dengan pelanggan yang dipilih.'
      USING ERRCODE = '23514', DETAIL = 'pkb_ownership_changed';
  END IF;

  FOR v_attempt IN 1..8 LOOP
    v_number := djm.generate_pkb_number();
    INSERT INTO djm.service_orders(order_number, customer_id, vehicle_id, current_status, checked_in_at,
      odometer_km, complaint, note, handover_requested, entrusted_items, created_by)
    VALUES (v_number, p_customer_id, p_vehicle_id, 'received', p_checked_in_at,
      p_odometer_km, v_complaint, v_note, p_handover_requested, v_items, v_actor)
    ON CONFLICT (order_number) DO NOTHING RETURNING id INTO v_order_id;
    EXIT WHEN FOUND;
  END LOOP;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'Nomor PKB belum dapat diterbitkan. Ulangi simpan.'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO djm.service_status_events(service_order_id, next_status, changed_by)
    VALUES (v_order_id, 'received', v_actor);
  v_result := pg_catalog.jsonb_build_object('pkb_id', v_order_id, 'order_number', v_number, 'status', 'received');
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (v_actor, 'service_order_created', 'service_order', v_order_id,
      v_result || pg_catalog.jsonb_build_object('customer_id', p_customer_id, 'vehicle_id', p_vehicle_id,
        'handover_requested', p_handover_requested, 'mechanic_ids', v_mechanics));
  UPDATE djm.command_requests r
    SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
      completed_at = pg_catalog.clock_timestamp()
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

-- Explicit read projection shared by the detail and staff list.
CREATE OR REPLACE FUNCTION public.djm_list_service_jobs(p_pkb_id uuid, p_offset integer, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_open boolean;
  v_rows jsonb;
  v_mechanics jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Halaman pekerjaan tidak valid.' USING ERRCODE = '22023';
  END IF;
  SELECT s.current_status NOT IN ('completed','cancelled') INTO v_open FROM djm.service_orders s WHERE s.id = p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002'; END IF;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'assignment_id', a.id, 'name', m.name, 'phone', m.phone, 'specialization', m.specialization
  ) ORDER BY m.name, a.id), '[]') INTO v_mechanics
  FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
  WHERE a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND m.is_active;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', j.id, 'description', j.description, 'status', j.status, 'version', j.row_version,
    'description_editable', j.status = 'planned' AND j.estimate_line_id IS NULL,
    'created_at', j.created_at, 'started_at', j.started_at, 'completed_at', j.completed_at,
    'mechanics', djm.workshop_mechanic_snapshot(duty.ids),
    'mechanics_ready', duty_status.ready,
    'mechanic', CASE WHEN a.id IS NOT NULL THEN pg_catalog.jsonb_build_object(
      'assignment_id', a.id, 'name', m.name, 'phone', m.phone, 'specialization', m.specialization,
      'eligible', a.unassigned_at IS NULL AND m.is_active
    ) END,
    'start_block', CASE WHEN j.status = 'planned' THEN
      CASE WHEN NOT EXISTS (
        SELECT 1 FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id = l.estimate_id
        JOIN djm.customer_approvals c ON c.estimate_id = e.id
        WHERE l.id = j.estimate_line_id AND e.service_order_id = j.service_order_id
          AND l.item_type IN ('labor','external_service') AND e.status = 'accepted' AND c.outcome = 'approved'
          AND pg_catalog.isfinite(c.customer_confirmed_at) AND c.customer_confirmed_at <= pg_catalog.statement_timestamp()
      ) THEN 'approval_required'
      WHEN NOT duty_status.ready THEN 'mechanic_required' END
    END
  ) ORDER BY j.created_at DESC, j.id DESC), '[]') INTO v_rows
  FROM (SELECT * FROM djm.service_jobs WHERE service_order_id = p_pkb_id
    ORDER BY created_at DESC, id DESC LIMIT (p_limit + 1) OFFSET p_offset) j
  LEFT JOIN djm.mechanic_assignments a ON a.id = j.mechanic_assignment_id AND a.service_order_id = j.service_order_id
  LEFT JOIN djm.mechanics m ON m.id = a.mechanic_id
  CROSS JOIN LATERAL (SELECT djm.workshop_job_mechanic_ids(j.id) ids) duty
  CROSS JOIN LATERAL (SELECT CASE WHEN j.task_mechanics_defined THEN
    pg_catalog.cardinality(duty.ids)>0 AND NOT EXISTS (SELECT FROM djm.mechanics inactive
      WHERE inactive.id=ANY(duty.ids) AND NOT inactive.is_active)
    ELSE a.id IS NOT NULL AND a.unassigned_at IS NULL AND m.is_active END AS ready) duty_status;

  RETURN pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'can_write', v_open, 'eligible_mechanics', v_mechanics,
    'has_more', pg_catalog.jsonb_array_length(v_rows) > p_limit, 'items', v_rows - p_limit);
END;
$$;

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
      'mechanic_name', a.after_data->>'mechanic_name', 'mechanics', coalesce(a.after_data->'mechanics','[]')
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
    'previous_description', e.before_data->>'description', 'previous_mechanic_name', e.before_data->>'mechanic_name',
    'mechanics',coalesce(e.after_data->'mechanics','[]'),'previous_mechanics',coalesce(e.before_data->'mechanics','[]')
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
  v_mechanic_ids uuid[] := '{}';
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
  IF (p_action='create' AND p_assignment_id IS NOT NULL) OR (p_action='inspection' AND EXISTS (
    SELECT FROM djm.service_inspections WHERE service_order_id=p_pkb_id)) THEN
    RAISE EXCEPTION 'Gunakan formulir tugas yang terbaru.' USING ERRCODE='22023', DETAIL='workshop_state_invalid';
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
    IF p_action='edit' AND v_job.task_mechanics_defined THEN
      RAISE EXCEPTION 'Gunakan formulir pekerjaan yang terbaru.' USING ERRCODE='22023', DETAIL='workshop_state_invalid';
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
  IF v_job.task_mechanics_defined AND p_action<>'create' THEN
    v_mechanic_ids := djm.workshop_job_mechanic_ids(v_job.id);
    IF p_action IN ('start','progress','complete') THEN
      IF pg_catalog.cardinality(v_mechanic_ids)=0 THEN
        RAISE EXCEPTION 'Pilih mekanik untuk pekerjaan ini.' USING ERRCODE='23514', DETAIL='workshop_mechanic_ineligible';
      END IF;
      PERFORM djm.require_workshop_mechanics(v_mechanic_ids);
    END IF;
  ELSIF (p_action IN ('create','edit') AND v_assignment IS NOT NULL) OR p_action IN ('start','progress','complete') THEN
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
  IF p_action IN ('progress','complete') AND v_job.task_mechanics_defined THEN
    UPDATE djm.workshop_mechanic_links SET work_recorded_at=v_at
      WHERE job_id=v_job.id AND removed_at IS NULL AND work_recorded_at IS NULL;
  END IF;
  INSERT INTO djm.service_job_events(job_id, job_version, kind, actor_user_id, actor_name, occurred_at, note, before_data, after_data)
    VALUES (v_job.id, v_job.row_version, p_action, v_actor, v_actor_name, v_at, v_note, v_before, pg_catalog.jsonb_build_object(
      'description', v_job.description, 'status', v_job.status, 'assignment_id', v_job.mechanic_assignment_id,
      'mechanic_name', v_mechanic_name, 'mechanic_ids', v_mechanic_ids, 'mechanics',djm.workshop_mechanic_snapshot(v_mechanic_ids),
      'estimate_line_id', v_job.estimate_line_id, 'approval_id', v_approval_id));
  v_result := pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'job_id', v_job.id, 'status', v_job.status, 'version', v_job.row_version);
  UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
    completed_at = v_at WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

COMMIT;

