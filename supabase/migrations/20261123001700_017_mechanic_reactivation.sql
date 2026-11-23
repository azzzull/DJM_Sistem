BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.djm_reactivate_mechanic(p_mechanic_id uuid, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_before djm.mechanics;
  v_after djm.mechanics;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);

  SELECT * INTO v_before FROM djm.mechanics WHERE id = p_mechanic_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mekanik tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_before.is_active THEN
    RETURN djm.mechanic_record(v_before);
  END IF;
  IF p_expected_version IS DISTINCT FROM v_before.row_version THEN
    RAISE EXCEPTION 'Data mekanik sudah berubah.' USING ERRCODE = '40001';
  END IF;

  UPDATE djm.mechanics
  SET is_active = true, row_version = row_version + 1
  WHERE id = p_mechanic_id RETURNING * INTO v_after;

  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ((SELECT auth.uid()), 'mechanic_reactivated', 'mechanic', p_mechanic_id,
    djm.mechanic_record(v_before), djm.mechanic_record(v_after));

  RETURN djm.mechanic_record(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.djm_reactivate_mechanic(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_reactivate_mechanic(uuid, integer) TO authenticated;

COMMIT;
