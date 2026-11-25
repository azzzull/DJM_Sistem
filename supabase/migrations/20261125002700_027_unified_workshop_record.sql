-- Kandidat review. Foto JPEG terbatas disimpan privat dalam transaksi yang sama.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE djm.workshop_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('inspection','direct_request')),
  diagnosis_id uuid UNIQUE REFERENCES djm.diagnoses(id) ON DELETE RESTRICT,
  suspected_components text CHECK (length(suspected_components) BETWEEN 1 AND 1500),
  mechanics jsonb NOT NULL CHECK (jsonb_typeof(mechanics)='array'),
  actor_user_id uuid NOT NULL,
  actor_name text NOT NULL,
  recorded_at timestamptz NOT NULL,
  CHECK ((source='inspection' AND diagnosis_id IS NOT NULL AND jsonb_array_length(mechanics)>0)
    OR (source='direct_request' AND diagnosis_id IS NULL AND suspected_components IS NULL AND mechanics='[]'::jsonb))
);
CREATE INDEX workshop_records_order_idx ON djm.workshop_records(service_order_id,recorded_at DESC,id DESC);
CREATE TABLE djm.workshop_record_items (
  record_id uuid NOT NULL REFERENCES djm.workshop_records(id) ON DELETE RESTRICT,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 20),
  job_id uuid NOT NULL UNIQUE REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  original_description text NOT NULL CHECK (length(original_description) BETWEEN 1 AND 500),
  PRIMARY KEY (record_id,position)
);
CREATE TABLE djm.workshop_record_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES djm.workshop_records(id) ON DELETE RESTRICT,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 5),
  jpeg bytea NOT NULL CHECK (octet_length(jpeg) BETWEEN 64 AND 262144),
  UNIQUE (record_id,position)
);
CREATE TRIGGER workshop_records_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.workshop_records
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
CREATE TRIGGER workshop_record_items_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.workshop_record_items
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
CREATE TRIGGER workshop_record_photos_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.workshop_record_photos
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
ALTER TABLE djm.workshop_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.workshop_record_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.workshop_record_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.workshop_records,djm.workshop_record_items,djm.workshop_record_photos FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.djm_save_workshop_record(
  p_pkb_id uuid,p_request_key uuid,p_source text,p_inspection_id uuid,p_inspection_version integer,
  p_findings text,p_suspected_components text,p_mechanic_ids uuid[],p_items text[],p_photos text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_actor_name text; v_state text; v_inspection djm.service_inspections;
  v_findings text := nullif(btrim(p_findings,E' \t\n\r'),'');
  v_suspected text := nullif(btrim(p_suspected_components,E' \t\n\r'),'');
  v_ids uuid[]; v_items text[]; v_previous_ids uuid[]; v_mechanics jsonb := '[]'::jsonb;
  v_item text; v_photo text; v_bytes bytea; v_photos bytea[] := ARRAY[]::bytea[];
  v_hashes text[] := ARRAY[]::text[];
  v_job_ids uuid[] := ARRAY[]::uuid[];
  v_step jsonb; v_diagnosis_id uuid; v_record_id uuid; v_job_id uuid; v_result jsonb; v_position integer := 0;
  v_at timestamptz;
BEGIN
  PERFORM djm.require_staff();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_source IS NULL OR p_source NOT IN ('inspection','direct_request')
    OR p_items IS NULL OR p_photos IS NULL OR p_mechanic_ids IS NULL
    OR cardinality(p_items)>20 OR cardinality(p_photos)>5 OR cardinality(p_mechanic_ids)>20
    OR coalesce(array_ndims(p_items),1)<>1 OR coalesce(array_ndims(p_photos),1)<>1
    OR coalesce(array_ndims(p_mechanic_ids),1)<>1
    OR ((p_inspection_id IS NULL)<>(p_inspection_version IS NULL)) OR coalesce(p_inspection_version,1)<1
    OR length(v_findings)>3000 OR length(v_suspected)>1500
    OR (p_source='inspection' AND (v_findings IS NULL OR cardinality(p_mechanic_ids)=0))
    OR (p_source='direct_request' AND (p_inspection_id IS NOT NULL OR v_findings IS NOT NULL OR v_suspected IS NOT NULL
      OR cardinality(p_mechanic_ids)>0 OR cardinality(p_photos)>0 OR cardinality(p_items)=0)) THEN
    RAISE EXCEPTION 'Data catatan servis tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
  END IF;
  v_ids := ARRAY(SELECT DISTINCT id FROM unnest(p_mechanic_ids) id ORDER BY id);
  v_items := ARRAY(SELECT btrim(item,E' \t\n\r') FROM unnest(p_items) WITH ORDINALITY AS i(item,ord) ORDER BY i.ord);
  IF cardinality(v_ids)<>cardinality(p_mechanic_ids) OR array_position(v_ids,NULL) IS NOT NULL
    OR EXISTS(SELECT FROM unnest(v_items) item WHERE item IS NULL OR length(item) NOT BETWEEN 1 AND 500) THEN
    RAISE EXCEPTION 'Periksa mekanik dan setiap rekomendasi.' USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
  END IF;
  FOREACH v_photo IN ARRAY p_photos LOOP
    IF v_photo IS NULL OR length(v_photo)>349528 OR v_photo !~ '^[A-Za-z0-9+/]+={0,2}$' OR length(v_photo)%4<>0 THEN
      RAISE EXCEPTION 'Foto tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_photo_invalid';
    END IF;
    v_bytes := decode(v_photo,'base64');
    IF octet_length(v_bytes) NOT BETWEEN 64 AND 262144 OR substring(v_bytes FROM 1 FOR 3)<>decode('ffd8ff','hex')
      OR substring(v_bytes FROM octet_length(v_bytes)-1)<>decode('ffd9','hex') THEN
      RAISE EXCEPTION 'Foto JPEG tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_photo_invalid';
    END IF;
    v_photos := array_append(v_photos,v_bytes);
    v_hashes := array_append(v_hashes,encode(sha256(v_bytes),'hex'));
  END LOOP;
  v_result := djm.workshop_request('save_workshop_record',p_request_key,jsonb_build_array(
    p_pkb_id,p_source,p_inspection_id,p_inspection_version,v_findings,v_suspected,v_ids,v_items,v_hashes));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT current_status INTO v_state FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_state IN ('completed','cancelled') OR (p_source='inspection' AND v_state NOT IN ('received','diagnosing')) THEN
    RAISE EXCEPTION 'Tahap PKB sudah berubah.' USING ERRCODE='23514', DETAIL='workshop_state_invalid';
  END IF;
  IF p_source='inspection' THEN
    SELECT * INTO v_inspection FROM djm.service_inspections WHERE service_order_id=p_pkb_id FOR NO KEY UPDATE;
    IF v_inspection.id IS DISTINCT FROM p_inspection_id OR v_inspection.row_version IS DISTINCT FROM p_inspection_version THEN
      RAISE EXCEPTION 'Data pemeriksaan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
    END IF;
    IF v_inspection.id IS NULL THEN
      v_step := public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'begin_inspection',NULL,NULL,v_ids,NULL);
      v_inspection.id := (v_step->>'task_id')::uuid;
      v_inspection.row_version := (v_step->>'version')::integer;
    ELSE
      v_previous_ids := ARRAY(SELECT mechanic_id FROM djm.workshop_mechanic_links
        WHERE inspection_id=v_inspection.id AND removed_at IS NULL ORDER BY mechanic_id);
      IF v_ids IS DISTINCT FROM v_previous_ids THEN
        v_step := public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'edit_inspectors',
          v_inspection.id,v_inspection.row_version,v_ids,NULL);
        v_inspection.row_version := (v_step->>'version')::integer;
      END IF;
    END IF;
    v_step := public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'record_inspection',
      v_inspection.id,v_inspection.row_version,NULL,v_findings);
    v_diagnosis_id := (v_step->>'diagnosis_id')::uuid;
    v_mechanics := djm.workshop_mechanic_snapshot(v_ids);
  END IF;
  v_at := clock_timestamp();
  INSERT INTO djm.workshop_records(service_order_id,source,diagnosis_id,suspected_components,mechanics,actor_user_id,actor_name,recorded_at)
  VALUES(p_pkb_id,p_source,v_diagnosis_id,v_suspected,v_mechanics,v_actor,v_actor_name,v_at) RETURNING id INTO v_record_id;
  FOREACH v_item IN ARRAY v_items LOOP
    v_step := public.djm_save_service_job(p_pkb_id,gen_random_uuid(),'create',NULL,NULL,v_item,NULL,NULL);
    v_job_id := (v_step->>'job_id')::uuid;
    v_job_ids := array_append(v_job_ids,v_job_id);
    v_position := v_position+1;
    INSERT INTO djm.workshop_record_items(record_id,position,job_id,original_description) VALUES(v_record_id,v_position,v_job_id,v_item);
  END LOOP;
  v_position := 0;
  FOREACH v_bytes IN ARRAY v_photos LOOP
    v_position := v_position+1;
    INSERT INTO djm.workshop_record_photos(record_id,position,jpeg) VALUES(v_record_id,v_position,v_bytes);
  END LOOP;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data,created_at)
  VALUES(v_actor,'workshop_record_saved','workshop_record',v_record_id,jsonb_build_object(
    'pkb_id',p_pkb_id,'source',p_source,'diagnosis_id',v_diagnosis_id,'job_ids',v_job_ids,'photo_count',cardinality(v_photos)),v_at);
  v_result := jsonb_build_object('pkb_id',p_pkb_id,'record_id',v_record_id,'job_ids',v_job_ids);
  UPDATE djm.command_requests SET result_payload=result_payload || jsonb_build_object('result',v_result),completed_at=clock_timestamp()
    WHERE actor_user_id=v_actor AND command_name='save_workshop_record' AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_list_workshop_records(p_pkb_id uuid,p_offset integer,p_job_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_jobs jsonb; v_records jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_offset IS NULL OR p_offset<0 OR p_job_offset IS NULL OR p_job_offset<0 THEN
    RAISE EXCEPTION 'Halaman catatan servis tidak valid.' USING ERRCODE='22023';
  END IF;
  v_jobs := public.djm_list_service_jobs(p_pkb_id,p_job_offset,20);
  WITH page AS (
    SELECT id,source,diagnosis_id,actor_name,suspected_components,mechanics,recorded_at FROM djm.workshop_records
    WHERE service_order_id=p_pkb_id
    UNION ALL
    SELECT d.id,'legacy',d.id,NULL,NULL,NULL,d.created_at FROM djm.diagnoses d
    WHERE d.service_order_id=p_pkb_id AND NOT EXISTS (SELECT FROM djm.workshop_records WHERE diagnosis_id=d.id)
    ORDER BY recorded_at DESC,id DESC LIMIT 21 OFFSET p_offset
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'source',p.source,'occurred_at',p.recorded_at,'findings',d.findings,
    'suspected_components',p.suspected_components,'actor_name',coalesce(p.actor_name,a.after_data->>'actor_name',s.full_name),
    'mechanics',coalesce(p.mechanics,a.after_data->'mechanics','[]'::jsonb),'mechanic_name',a.after_data->>'mechanic_name',
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.job_id,'description',j.description,
      'needs_estimate',j.estimate_line_id IS NULL) ORDER BY i.position)
      FROM djm.workshop_record_items i JOIN djm.service_jobs j ON j.id=i.job_id WHERE i.record_id=p.id),'[]'::jsonb),
    'photos',coalesce((SELECT jsonb_agg(ph.id ORDER BY ph.position) FROM djm.workshop_record_photos ph WHERE ph.record_id=p.id),'[]'::jsonb)
  ) ORDER BY p.recorded_at DESC,p.id DESC),'[]'::jsonb) INTO v_records
  FROM page p LEFT JOIN djm.diagnoses d ON d.id=p.diagnosis_id
  LEFT JOIN djm.staff_profiles s ON s.user_id=d.recorded_by
  LEFT JOIN LATERAL (SELECT after_data FROM djm.audit_logs WHERE p.source='legacy' AND entity_type='diagnosis'
    AND entity_id=d.id AND action='pkb_inspection_recorded' ORDER BY created_at DESC LIMIT 1) a ON true;
  RETURN v_jobs || jsonb_build_object('records',v_records-20,'records_has_more',jsonb_array_length(v_records)>20,
    'linked_job_ids',coalesce((SELECT jsonb_agg(i.job_id) FROM jsonb_array_elements(v_jobs->'items') j
      JOIN djm.workshop_record_items i ON i.job_id=(j->>'id')::uuid),'[]'::jsonb));
END;
$$;

CREATE FUNCTION public.djm_get_workshop_photo(p_pkb_id uuid,p_photo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_jpeg bytea;
BEGIN
  PERFORM djm.require_staff();
  SELECT ph.jpeg INTO v_jpeg FROM djm.workshop_record_photos ph
  JOIN djm.workshop_records r ON r.id=ph.record_id
  WHERE r.service_order_id=p_pkb_id AND r.source='inspection' AND ph.id=p_photo_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Foto tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('pkb_id',p_pkb_id,'photo_id',p_photo_id,
    'jpeg',replace(encode(v_jpeg,'base64'),chr(10),''));
END;
$$;

REVOKE ALL ON FUNCTION public.djm_save_workshop_record(uuid,uuid,text,uuid,integer,text,text,uuid[],text[],text[]),
  public.djm_list_workshop_records(uuid,integer,integer),public.djm_get_workshop_photo(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_save_workshop_record(uuid,uuid,text,uuid,integer,text,text,uuid[],text[],text[]),
  public.djm_list_workshop_records(uuid,integer,integer),public.djm_get_workshop_photo(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
