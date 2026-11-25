-- Kandidat review. Tidak mengubah grant, fungsi, atau data 023/025.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE djm.vehicle_overnight_custody_details (
  service_order_id uuid NOT NULL,
  custody_version integer NOT NULL,
  items text[] NOT NULL CHECK (cardinality(items)<=8 AND items <@
    ARRAY['stnk','jack','spare_tire','toolkit','audio','dashcam','mats','accessories']::text[]),
  other_items text CHECK (length(other_items) BETWEEN 1 AND 500),
  condition_note text CHECK (length(condition_note) BETWEEN 1 AND 1000),
  PRIMARY KEY (service_order_id,custody_version),
  FOREIGN KEY (service_order_id,custody_version)
    REFERENCES djm.vehicle_custody_events(service_order_id,version) ON DELETE RESTRICT
);
CREATE TRIGGER vehicle_overnight_custody_details_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.vehicle_overnight_custody_details
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
ALTER TABLE djm.vehicle_overnight_custody_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.vehicle_overnight_custody_details FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.djm_get_vehicle_overnight_custody(p_pkb_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_plan jsonb := public.djm_get_vehicle_overnight(p_pkb_id);
  v_event djm.vehicle_custody_events;
  v_details djm.vehicle_overnight_custody_details;
  v_letter jsonb := v_plan->'letter';
  v_vehicle jsonb;
BEGIN
  SELECT * INTO v_event FROM djm.vehicle_custody_events
  WHERE service_order_id=p_pkb_id AND version=(v_plan->>'custody_version')::integer;
  SELECT * INTO v_details FROM djm.vehicle_overnight_custody_details
  WHERE service_order_id=p_pkb_id AND custody_version=v_event.version;
  IF v_letter <> 'null'::jsonb THEN
    SELECT jsonb_build_object('vin',v.chassis_number,'engine_number',v.current_engine_number)
      INTO STRICT v_vehicle FROM djm.service_orders o JOIN djm.vehicles v ON v.id=o.vehicle_id
      WHERE o.id=p_pkb_id;
    v_letter := v_letter || v_vehicle || jsonb_build_object(
      'condition_note',coalesce(v_details.condition_note,v_letter->>'condition_note'),
      'notes',v_event.reason,'expected_at',v_event.expected_at,
      'items',v_details.items,'other_items',v_details.other_items
    );
  END IF;
  RETURN v_plan || jsonb_build_object(
    'letter',v_letter,
    'custody',CASE WHEN v_event.version IS NOT NULL THEN jsonb_build_object(
      'version',v_event.version,'status',v_event.status,'actual_at',v_event.actual_at,
      'expected_at',v_event.expected_at,'reason',v_event.reason,
      'actor_name',v_event.actor_name,'recorded_at',v_event.recorded_at) END,
    'details',CASE WHEN v_details.custody_version IS NOT NULL THEN jsonb_build_object(
      'items',v_details.items,'other_items',v_details.other_items,'condition_note',v_details.condition_note) END
  );
END;
$$;

CREATE FUNCTION public.djm_save_vehicle_overnight_custody(
  p_pkb_id uuid,p_request_key uuid,p_expected_version integer,p_expected_custody_version integer,
  p_status text,p_actual_at timestamptz,p_expected_at timestamptz,p_notes text,p_condition_note text,
  p_items text[],p_other_items text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_command constant text := 'save_vehicle_overnight_custody';
  v_actor uuid := auth.uid();
  v_event djm.vehicle_custody_events;
  v_plan_version integer;
  v_custody_version integer;
  v_items text[];
  v_notes text := nullif(btrim(p_notes,E' \t\n\r'),'');
  v_condition text := nullif(btrim(p_condition_note,E' \t\n\r'),'');
  v_other text := nullif(btrim(p_other_items,E' \t\n\r'),'');
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  PERFORM 1 FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_expected_version IS NULL OR p_expected_version<0
    OR p_expected_custody_version IS NULL OR p_expected_custody_version<0
    OR p_status IS NULL OR p_status NOT IN ('undecided','overnight','take_home')
    OR p_items IS NULL OR cardinality(p_items)>8 OR coalesce(array_ndims(p_items),1)<>1
    OR NOT (p_items <@ ARRAY['stnk','jack','spare_tire','toolkit','audio','dashcam','mats','accessories']::text[])
    OR length(v_notes)>1000 OR length(v_condition)>1000 OR length(v_other)>500
    OR (p_status='overnight' AND p_actual_at IS NULL)
    OR (p_status<>'overnight' AND (p_expected_at IS NOT NULL OR v_notes IS NOT NULL OR v_condition IS NOT NULL
      OR v_other IS NOT NULL OR cardinality(p_items)>0))
    OR (p_status='undecided' AND p_actual_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Data penitipan kendaraan tidak valid.' USING ERRCODE='22023', DETAIL='overnight_custody_input_invalid';
  END IF;
  v_items := ARRAY(SELECT DISTINCT item FROM unnest(p_items) item ORDER BY item);
  v_result := djm.workshop_request(v_command,p_request_key,jsonb_build_array(
    p_pkb_id,p_expected_version,p_expected_custody_version,p_status,p_actual_at AT TIME ZONE 'UTC',
    p_expected_at AT TIME ZONE 'UTC',v_notes,v_condition,v_items,v_other));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT version INTO v_plan_version FROM djm.vehicle_overnight_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  SELECT * INTO v_event FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  v_custody_version := coalesce(v_event.version,0);
  IF p_expected_version<>coalesce(v_plan_version,0) OR p_expected_custody_version<>v_custody_version THEN
    RAISE EXCEPTION 'Data penitipan kendaraan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
  END IF;
  IF (p_status='take_home' AND (p_actual_at IS NOT NULL) <> coalesce(v_event.status='left',false))
    OR (p_actual_at IS NOT NULL AND p_actual_at<v_event.actual_at
      AND (p_status='take_home' OR v_event.status='picked_up')) THEN
    RAISE EXCEPTION 'Waktu aktual tidak sesuai dengan keberadaan kendaraan.' USING ERRCODE='22023', DETAIL='overnight_custody_input_invalid';
  END IF;

  IF p_actual_at IS NOT NULL THEN
    v_result := public.djm_record_vehicle_custody(p_pkb_id,gen_random_uuid(),v_custody_version,
      CASE WHEN p_status='overnight' THEN 'left' ELSE 'picked_up' END,p_actual_at,v_notes,p_expected_at);
    v_custody_version := (v_result->>'version')::integer;
    IF p_status='overnight' THEN
      INSERT INTO djm.vehicle_overnight_custody_details(service_order_id,custody_version,items,other_items,condition_note)
      VALUES(p_pkb_id,v_custody_version,v_items,v_other,v_condition);
    END IF;
  END IF;
  v_result := public.djm_save_vehicle_overnight(p_pkb_id,gen_random_uuid(),p_expected_version,v_custody_version,p_status)
    || jsonb_build_object('custody_version',v_custody_version);
  UPDATE djm.command_requests SET result_payload=result_payload || jsonb_build_object('result',v_result),completed_at=clock_timestamp()
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_get_vehicle_overnight_custody(uuid),
  public.djm_save_vehicle_overnight_custody(uuid,uuid,integer,integer,text,timestamptz,timestamptz,text,text,text[],text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_get_vehicle_overnight_custody(uuid),
  public.djm_save_vehicle_overnight_custody(uuid,uuid,integer,integer,text,timestamptz,timestamptz,text,text,text[],text)
  TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
