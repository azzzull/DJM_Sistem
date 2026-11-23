BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.service_orders
  ADD COLUMN assignment_version integer NOT NULL DEFAULT 1 CHECK (assignment_version > 0);

-- Keep the existing detail response and grants. Clients can opt into the assignment token and IDs.
CREATE OR REPLACE FUNCTION public.djm_get_service_order(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.to_jsonb(p) || pg_catalog.jsonb_build_object(
    'odometer_km', s.odometer_km, 'complaint', s.complaint, 'note', s.note,
    'entrusted_items', s.entrusted_items, 'created_by_name', staff.full_name,
    'mechanics', assigned.names, 'mechanic_ids', assigned.ids, 'assignment_version', s.assignment_version
  ) INTO v_result
  FROM djm.pkb_summaries p JOIN djm.service_orders s ON s.id = p.id
  LEFT JOIN djm.staff_profiles staff ON staff.user_id = s.created_by
  CROSS JOIN LATERAL (
    SELECT coalesce(pg_catalog.jsonb_agg(m.name ORDER BY m.name, m.id), '[]') AS names,
      coalesce(pg_catalog.jsonb_agg(m.id ORDER BY m.name, m.id), '[]') AS ids
    FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
    WHERE a.service_order_id = s.id AND a.unassigned_at IS NULL
  ) assigned
  WHERE p.id = p_pkb_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_set_pkb_mechanics(p_pkb_id uuid, p_expected_version integer, p_mechanic_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid;
  v_at timestamptz;
  v_version integer;
  v_desired uuid[];
  v_active uuid[];
  v_before uuid[];
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 OR p_mechanic_ids IS NULL
    OR pg_catalog.array_ndims(p_mechanic_ids) > 1
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_mechanic_ids) AS ids(id) WHERE id IS NULL) THEN
    RAISE EXCEPTION 'Data penugasan PKB tidak valid.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(pg_catalog.array_agg(DISTINCT id ORDER BY id), '{}') INTO v_desired
  FROM pg_catalog.unnest(p_mechanic_ids) AS ids(id);
  IF pg_catalog.cardinality(v_desired) <> pg_catalog.cardinality(p_mechanic_ids) THEN
    RAISE EXCEPTION 'Mekanik dalam penugasan harus unik.' USING ERRCODE = '22023';
  END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT s.assignment_version INTO v_version FROM djm.service_orders s WHERE s.id = p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_version <> p_expected_version THEN
    RAISE EXCEPTION 'Penugasan PKB sudah berubah.' USING ERRCODE = '40001', DETAIL = 'pkb_assignment_stale';
  END IF;

  -- Lock the requested mechanics in UUID order, including retained members. Deactivation takes a conflicting row lock.
  SELECT coalesce(pg_catalog.array_agg(active.id ORDER BY active.id), '{}') INTO v_active
  FROM (SELECT m.id FROM djm.mechanics m WHERE m.id = ANY(v_desired) AND m.is_active ORDER BY m.id FOR SHARE) active;
  IF v_active <> v_desired THEN
    RAISE EXCEPTION 'Salah satu mekanik tidak ditemukan atau sudah tidak aktif.'
      USING ERRCODE = '23514', DETAIL = 'pkb_mechanic_inactive';
  END IF;

  SELECT coalesce(pg_catalog.array_agg(a.mechanic_id ORDER BY a.mechanic_id), '{}') INTO v_before
  FROM djm.mechanic_assignments a WHERE a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL;
  IF v_before IS DISTINCT FROM v_desired THEN
    v_actor := auth.uid();
    v_at := pg_catalog.clock_timestamp();
    UPDATE djm.mechanic_assignments a SET unassigned_at = v_at
      WHERE a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND NOT (a.mechanic_id = ANY(v_desired));
    INSERT INTO djm.mechanic_assignments(service_order_id, mechanic_id, assigned_by, assigned_at)
      SELECT p_pkb_id, id, v_actor, v_at FROM pg_catalog.unnest(v_desired) AS ids(id)
      WHERE NOT (id = ANY(v_before)) ORDER BY id;
    UPDATE djm.service_orders s SET assignment_version = s.assignment_version + 1
      WHERE s.id = p_pkb_id RETURNING s.assignment_version INTO v_version;
    INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at)
      VALUES (v_actor, 'service_order_mechanics_changed', 'service_order', p_pkb_id,
        pg_catalog.jsonb_build_object('mechanic_ids', v_before, 'assignment_version', p_expected_version),
        pg_catalog.jsonb_build_object('mechanic_ids', v_desired, 'assignment_version', v_version), v_at);
  END IF;
  v_result := pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'mechanic_ids', v_desired, 'assignment_version', v_version);
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_transition_pkb_status(p_pkb_id uuid, p_expected_status text, p_next_status text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid;
  v_at timestamptz;
  v_status text;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_expected_status IS NULL OR p_next_status IS NULL THEN
    RAISE EXCEPTION 'Data perubahan status PKB tidak valid.' USING ERRCODE = '22023';
  END IF;
  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT s.current_status INTO v_status FROM djm.service_orders s WHERE s.id = p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF v_status <> p_expected_status THEN
    RAISE EXCEPTION 'Status PKB sudah berubah.' USING ERRCODE = '40001', DETAIL = 'pkb_status_stale';
  END IF;
  -- Starting diagnosis needs no estimate or approval. Later edges require their own workflow contracts.
  IF v_status <> 'received' OR p_next_status <> 'diagnosing' THEN
    RAISE EXCEPTION 'Perubahan status PKB belum didukung.' USING ERRCODE = '22023', DETAIL = 'pkb_transition_unsupported';
  END IF;

  v_actor := auth.uid();
  v_at := pg_catalog.clock_timestamp();
  UPDATE djm.service_orders SET current_status = p_next_status WHERE id = p_pkb_id;
  INSERT INTO djm.service_status_events(service_order_id, previous_status, next_status, changed_by, occurred_at)
    VALUES (p_pkb_id, v_status, p_next_status, v_actor, v_at);
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data, created_at)
    VALUES (v_actor, 'service_order_status_changed', 'service_order', p_pkb_id,
      pg_catalog.jsonb_build_object('status', v_status), pg_catalog.jsonb_build_object('status', p_next_status), v_at);
  RETURN pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'status', p_next_status);
END;
$$;

REVOKE ALL ON FUNCTION public.djm_set_pkb_mechanics(uuid,integer,uuid[]),
  public.djm_transition_pkb_status(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_set_pkb_mechanics(uuid,integer,uuid[]),
  public.djm_transition_pkb_status(uuid,text,text) TO authenticated;

COMMIT;
