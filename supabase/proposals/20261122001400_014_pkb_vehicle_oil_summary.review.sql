-- Review candidate for the applied 013 baseline. Retains the existing staff-only RPC and grants.
BEGIN;

CREATE OR REPLACE FUNCTION public.djm_get_vehicle_detail(p_vehicle_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.jsonb_build_object('vehicle_id', v.id, 'row_version', v.row_version, 'brand_id', v.brand_id, 'model_id', v.model_id, 'plate', v.current_plate,
    'brand', COALESCE(b.name, v.make), 'model', COALESCE(m.name, v.model), 'year', v.production_year,
    'color', v.color, 'chassis_number', v.chassis_number, 'chassis_verified', v.chassis_verified,
    'engine_number', v.current_engine_number, 'is_active', v.is_active,
    'owner_name', c.name, 'owner_since', o.valid_from, 'last_odometer_km', v.last_odometer_km,
    'latest_oil_change', (
      SELECT pg_catalog.jsonb_build_object('actual_date', e.actual_date, 'source', e.source)
      FROM djm.vehicle_maintenance_events e
      WHERE e.vehicle_id = v.id AND e.maintenance_type = 'engine_oil' AND e.status = 'confirmed'
      ORDER BY e.actual_date DESC, e.created_at DESC, e.id DESC
      LIMIT 1
    ),
    'next_oil_reminder', (
      SELECT s.next_followup_at
      FROM djm.maintenance_schedules s
      WHERE s.vehicle_id = v.id AND s.maintenance_type = 'engine_oil' AND s.reminder_enabled
    ),
    'plate_history', (
      SELECT pg_catalog.jsonb_build_object('total', (SELECT pg_catalog.count(*) FROM djm.vehicle_plate_history h WHERE h.vehicle_id = v.id),
        'items', COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(h) ORDER BY h.valid_to DESC NULLS FIRST, h.valid_from DESC, h.id), '[]'::jsonb))
      FROM (SELECT h.id, h.plate_number AS identifier, h.valid_from, h.valid_to FROM djm.vehicle_plate_history h
        WHERE h.vehicle_id = v.id ORDER BY h.valid_to DESC NULLS FIRST, h.valid_from DESC, h.id LIMIT 50) h
    ),
    'engine_history', (
      SELECT pg_catalog.jsonb_build_object('total', (SELECT pg_catalog.count(*) FROM djm.vehicle_engine_history h WHERE h.vehicle_id = v.id),
        'items', COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(h) ORDER BY h.valid_to DESC NULLS FIRST, h.valid_from DESC, h.id), '[]'::jsonb))
      FROM (SELECT h.id, h.engine_number AS identifier, h.valid_from, h.valid_to FROM djm.vehicle_engine_history h
        WHERE h.vehicle_id = v.id ORDER BY h.valid_to DESC NULLS FIRST, h.valid_from DESC, h.id LIMIT 50) h
    )
  ) INTO v_result
  FROM djm.vehicles v
  LEFT JOIN djm.vehicle_brands b ON b.id = v.brand_id
  LEFT JOIN djm.vehicle_models m ON m.id = v.model_id
  LEFT JOIN djm.vehicle_ownership_history o ON o.vehicle_id = v.id AND o.valid_to IS NULL
  LEFT JOIN djm.customers c ON c.id = o.customer_id
  WHERE v.id = p_vehicle_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan' USING ERRCODE = 'P0002'; END IF;
  RETURN v_result;
END;
$$;

COMMIT;
