BEGIN;
SET LOCAL lock_timeout = '5s';

-- Extend the staff-only UUID lookup while preserving the existing response and grants.
CREATE OR REPLACE FUNCTION public.djm_get_service_order(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.to_jsonb(p) || pg_catalog.jsonb_build_object(
    'customer_id', s.customer_id, 'odometer_km', s.odometer_km, 'complaint', s.complaint, 'note', s.note,
    'entrusted_items', s.entrusted_items, 'created_by_name', staff.full_name,
    'mechanics', assigned.names, 'mechanic_ids', assigned.ids, 'assignment_version', s.assignment_version,
    'mechanic_details', assigned.details
  ) INTO v_result
  FROM djm.pkb_summaries p JOIN djm.service_orders s ON s.id = p.id
  LEFT JOIN djm.staff_profiles staff ON staff.user_id = s.created_by
  CROSS JOIN LATERAL (
    SELECT coalesce(pg_catalog.jsonb_agg(m.name ORDER BY m.name, m.id), '[]') AS names,
      coalesce(pg_catalog.jsonb_agg(m.id ORDER BY m.name, m.id), '[]') AS ids,
      coalesce(pg_catalog.jsonb_object_agg(m.id, pg_catalog.jsonb_build_object(
        'phone', m.phone, 'specialization', m.specialization, 'is_active', m.is_active)), '{}') AS details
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

COMMIT;
