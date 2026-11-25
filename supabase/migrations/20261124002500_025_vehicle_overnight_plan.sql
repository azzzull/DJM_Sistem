-- Kandidat review. Persetujuan penyiapan saja. Kejadian aktual tetap di migration 023.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE djm.vehicle_overnight_events (
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version>0),
  status text NOT NULL CHECK (status IN ('undecided','overnight','take_home')),
  custody_version integer NOT NULL CHECK (custody_version>=0),
  actor_user_id uuid NOT NULL REFERENCES djm.staff_profiles(user_id) ON DELETE RESTRICT,
  actor_name text NOT NULL CHECK (length(btrim(actor_name))>0),
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (service_order_id,version)
);
CREATE TRIGGER vehicle_overnight_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.vehicle_overnight_events
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
ALTER TABLE djm.vehicle_overnight_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.vehicle_overnight_events FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.djm_get_vehicle_overnight(p_pkb_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_plan djm.vehicle_overnight_events; v_custody djm.vehicle_custody_events;
  v_letter jsonb; v_reconfirm boolean;
BEGIN
  PERFORM djm.require_staff();
  IF NOT EXISTS(SELECT FROM djm.service_orders WHERE id=p_pkb_id) THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO v_plan FROM djm.vehicle_overnight_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  SELECT * INTO v_custody FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  v_reconfirm := coalesce(v_plan.status='overnight' AND EXISTS(
    SELECT FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id
      AND version>v_plan.custody_version AND status='picked_up'
  ),false);
  IF v_plan.status='overnight' AND NOT v_reconfirm AND v_custody.status='left' AND v_custody.actual_at IS NOT NULL THEN
    v_letter := jsonb_build_object(
      'actual_at',v_custody.actual_at,'staff',v_custody.actor_name,
      'condition_note',(SELECT h.condition_notes FROM djm.vehicle_handovers h
        WHERE h.service_order_id=p_pkb_id AND h.received_at=v_custody.actual_at AND h.released_at IS NULL)
    );
  END IF;
  RETURN jsonb_build_object(
    'pkb_id',p_pkb_id,'status',coalesce(v_plan.status,'undecided'),'version',coalesce(v_plan.version,0),
    'custody_version',coalesce(v_custody.version,0),'reconfirm',v_reconfirm,'letter',v_letter
  );
END;
$$;

CREATE FUNCTION public.djm_save_vehicle_overnight(
  p_pkb_id uuid,p_request_key uuid,p_expected_version integer,p_expected_custody_version integer,p_status text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_command constant text := 'save_vehicle_overnight';
  v_actor uuid := auth.uid(); v_actor_name text;
  v_version integer; v_custody_version integer; v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_request_key IS NULL OR p_expected_version IS NULL OR p_expected_version<0
    OR p_expected_custody_version IS NULL OR p_expected_custody_version<0
    OR p_status IS NULL OR p_status NOT IN ('undecided','overnight','take_home') THEN
    RAISE EXCEPTION 'Rencana menginap tidak valid.' USING ERRCODE='22023';
  END IF;
  v_result := djm.workshop_request(v_command,p_request_key,
    jsonb_build_array(p_pkb_id,p_expected_version,p_expected_custody_version,p_status));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT version INTO v_version FROM djm.vehicle_overnight_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  SELECT version INTO v_custody_version FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  IF p_expected_version<>coalesce(v_version,0) OR p_expected_custody_version<>coalesce(v_custody_version,0) THEN
    RAISE EXCEPTION 'Data penitipan kendaraan sudah berubah.' USING ERRCODE='40001';
  END IF;
  INSERT INTO djm.vehicle_overnight_events(service_order_id,version,status,custody_version,actor_user_id,actor_name,recorded_at)
    VALUES(p_pkb_id,p_expected_version+1,p_status,p_expected_custody_version,v_actor,v_actor_name,clock_timestamp());
  v_result := jsonb_build_object('pkb_id',p_pkb_id,'status',p_status,'version',p_expected_version+1);
  UPDATE djm.command_requests SET result_payload=result_payload || jsonb_build_object('result',v_result),completed_at=clock_timestamp()
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_get_vehicle_overnight(uuid),
  public.djm_save_vehicle_overnight(uuid,uuid,integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_get_vehicle_overnight(uuid),
  public.djm_save_vehicle_overnight(uuid,uuid,integer,integer,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
