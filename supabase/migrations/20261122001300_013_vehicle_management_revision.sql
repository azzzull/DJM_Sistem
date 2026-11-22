BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.vehicles ADD COLUMN row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0);

CREATE FUNCTION djm.bump_vehicle_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.row_version := OLD.row_version + 1;
    NEW.updated_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER vehicles_bump_version BEFORE UPDATE ON djm.vehicles
FOR EACH ROW EXECUTE FUNCTION djm.bump_vehicle_version();

CREATE FUNCTION djm.lock_active_vehicle_version(p_vehicle_id uuid, p_expected_version integer)
RETURNS djm.vehicles LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_vehicle djm.vehicles;
BEGIN
  SELECT * INTO v_vehicle FROM djm.vehicles v WHERE v.id = p_vehicle_id FOR UPDATE;
  IF NOT FOUND OR NOT v_vehicle.is_active THEN
    RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE = 'P0002';
  END IF;
  IF v_vehicle.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data kendaraan sudah berubah. Muat ulang detail.' USING ERRCODE = '40001';
  END IF;
  RETURN v_vehicle;
END;
$$;

CREATE FUNCTION djm.vehicle_mutation_result(p_vehicle djm.vehicles)
RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object('vehicle_id', p_vehicle.id, 'row_version', p_vehicle.row_version, 'is_active', p_vehicle.is_active);
$$;

CREATE FUNCTION public.djm_update_vehicle_details(
  p_vehicle_id uuid, p_expected_version integer, p_brand_id uuid, p_model_id uuid, p_year integer, p_color text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_before djm.vehicles; v_after djm.vehicles; v_brand text; v_model text;
  v_color text := NULLIF(pg_catalog.btrim(p_color), '');
BEGIN
  PERFORM djm.require_staff();
  IF p_brand_id IS NULL OR (p_year IS NOT NULL AND p_year NOT BETWEEN 1900 AND 2200)
     OR (v_color IS NOT NULL AND (pg_catalog.length(v_color) > 60 OR v_color ~ '[[:cntrl:]]')) THEN
    RAISE EXCEPTION 'Rincian kendaraan tidak valid.' USING ERRCODE = '22023';
  END IF;
  v_before := djm.lock_active_vehicle_version(p_vehicle_id, p_expected_version);
  IF (v_before.brand_id, v_before.model_id) IS DISTINCT FROM (p_brand_id, p_model_id) THEN
    SELECT b.name INTO v_brand FROM djm.vehicle_brands b WHERE b.id = p_brand_id AND b.is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pilih merek aktif.' USING ERRCODE = '22023'; END IF;
    IF p_model_id IS NOT NULL THEN
      SELECT m.name INTO v_model FROM djm.vehicle_models m
      WHERE m.id = p_model_id AND m.brand_id = p_brand_id AND m.is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Pilih model aktif dari merek yang sama.' USING ERRCODE = '22023'; END IF;
    END IF;
  ELSE
    v_brand := v_before.make;
    v_model := v_before.model;
  END IF;
  IF (v_before.brand_id, v_before.model_id, v_before.production_year, v_before.color)
      IS NOT DISTINCT FROM (p_brand_id, p_model_id, p_year, v_color) THEN
    RETURN djm.vehicle_mutation_result(v_before);
  END IF;
  UPDATE djm.vehicles SET brand_id = p_brand_id, model_id = p_model_id, make = v_brand, model = v_model,
    production_year = p_year, color = v_color WHERE id = p_vehicle_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ((SELECT auth.uid()), 'vehicle_details_updated', 'vehicle', p_vehicle_id,
    pg_catalog.to_jsonb(v_before), pg_catalog.to_jsonb(v_after));
  RETURN djm.vehicle_mutation_result(v_after);
END;
$$;

CREATE FUNCTION public.djm_update_vehicle_identity(
  p_vehicle_id uuid, p_expected_version integer, p_plate text, p_chassis text, p_engine text,
  p_reason text, p_identity_confirmed boolean, p_engine_change text DEFAULT NULL, p_effective_on date DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_before djm.vehicles; v_after djm.vehicles; v_actor uuid; v_lock bigint;
  v_plate text; v_chassis text; v_engine text; v_reason text := pg_catalog.btrim(p_reason);
  v_new_plate text; v_new_chassis text; v_new_engine text;
  v_old_plate text; v_old_chassis text; v_old_engine text;
  v_plate_changed boolean; v_chassis_changed boolean; v_engine_changed boolean;
  v_today date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_effective date := COALESCE(p_effective_on, v_today);
  v_initial date;
BEGIN
  PERFORM djm.require_staff();
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Koreksi identitas memerlukan READ COMMITTED.' USING ERRCODE = '25001';
  END IF;
  v_before := djm.lock_active_vehicle_version(p_vehicle_id, p_expected_version);
  v_actor := (SELECT auth.uid());
  v_initial := (v_before.created_at AT TIME ZONE 'Asia/Jakarta')::date;
  -- Legacy values may not match today's format. Validate edited values only.
  v_plate := CASE WHEN p_plate IS NOT DISTINCT FROM v_before.current_plate THEN p_plate ELSE djm.validate_vehicle_identifier(p_plate, 24) END;
  v_chassis := CASE WHEN p_chassis IS NOT DISTINCT FROM v_before.chassis_number THEN p_chassis ELSE djm.validate_vehicle_identifier(p_chassis, 64) END;
  v_engine := CASE WHEN p_engine IS NOT DISTINCT FROM v_before.current_engine_number THEN p_engine ELSE djm.validate_vehicle_identifier(p_engine, 64) END;
  v_new_plate := djm.normalize_vehicle_identity(v_plate);
  v_new_chassis := djm.normalize_vehicle_identity(v_chassis);
  v_new_engine := djm.normalize_vehicle_identity(v_engine);
  v_old_plate := djm.normalize_vehicle_identity(v_before.current_plate);
  v_old_chassis := djm.normalize_vehicle_identity(v_before.chassis_number);
  v_old_engine := djm.normalize_vehicle_identity(v_before.current_engine_number);
  v_plate_changed := v_new_plate IS DISTINCT FROM v_old_plate OR (v_plate IS NULL) <> (v_before.current_plate IS NULL);
  v_chassis_changed := v_new_chassis IS DISTINCT FROM v_old_chassis OR (v_chassis IS NULL) <> (v_before.chassis_number IS NULL);
  v_engine_changed := v_new_engine IS DISTINCT FROM v_old_engine OR (v_engine IS NULL) <> (v_before.current_engine_number IS NULL);
  IF v_chassis_changed AND v_before.chassis_number IS NOT NULL THEN
    PERFORM djm.require_staff(ARRAY['owner']);
  END IF;
  IF NOT (v_plate_changed OR v_chassis_changed OR v_engine_changed)
     OR v_reason IS NULL OR pg_catalog.length(v_reason) NOT BETWEEN 1 AND 250
     OR v_reason ~ '[[:cntrl:]]' OR p_identity_confirmed IS DISTINCT FROM true
     OR (v_new_plate IS NULL AND v_new_chassis IS NULL AND v_new_engine IS NULL)
     OR v_effective < v_initial OR v_effective > v_today
     OR (v_engine_changed AND v_before.current_engine_number IS NOT NULL
         AND (COALESCE(p_engine_change, '') NOT IN ('correction','replacement')
              OR (p_engine_change = 'replacement' AND v_new_engine IS NULL))) THEN
    RAISE EXCEPTION 'Lengkapi alasan, verifikasi, tanggal efektif, dan jenis perubahan identitas.' USING ERRCODE = '22023';
  END IF;
  -- Match the 012 registration lock namespace and total order for both old and new values.
  FOR v_lock IN
    SELECT DISTINCT pg_catalog.hashtextextended('djm.vehicle.identity.' || k.kind || ':' || k.value, 0) AS key
    FROM (VALUES ('plate', v_old_plate, v_plate_changed), ('plate', v_new_plate, v_plate_changed),
      ('chassis', v_old_chassis, v_chassis_changed), ('chassis', v_new_chassis, v_chassis_changed),
      ('engine', v_old_engine, v_engine_changed), ('engine', v_new_engine, v_engine_changed)) AS k(kind, value, changed)
    WHERE k.changed AND k.value IS NOT NULL ORDER BY key
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock);
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM djm.vehicles v WHERE v.id <> p_vehicle_id AND (
      (v_plate_changed AND djm.normalize_vehicle_identity(v.current_plate) = v_new_plate)
      OR (v_chassis_changed AND djm.normalize_vehicle_identity(v.chassis_number) = v_new_chassis)
      OR (v_engine_changed AND djm.normalize_vehicle_identity(v.current_engine_number) = v_new_engine))
  ) OR (v_plate_changed AND EXISTS (
    SELECT 1 FROM djm.vehicle_plate_history h WHERE h.vehicle_id <> p_vehicle_id
      AND djm.normalize_vehicle_identity(h.plate_number) = v_new_plate
  )) OR (v_engine_changed AND EXISTS (
    SELECT 1 FROM djm.vehicle_engine_history h WHERE h.vehicle_id <> p_vehicle_id
      AND djm.normalize_vehicle_identity(h.engine_number) = v_new_engine
  )) THEN
    RAISE EXCEPTION 'Identitas digunakan kendaraan lain atau tercatat dalam riwayatnya.' USING ERRCODE = '23505';
  END IF;

  IF (v_plate_changed AND EXISTS (SELECT 1 FROM djm.vehicle_plate_history h WHERE h.vehicle_id = p_vehicle_id
       AND (h.valid_from > v_effective OR h.valid_to > v_effective)))
     OR (v_engine_changed AND EXISTS (SELECT 1 FROM djm.vehicle_engine_history h WHERE h.vehicle_id = p_vehicle_id
       AND (h.valid_from > v_effective OR h.valid_to > v_effective))) THEN
    RAISE EXCEPTION 'Tanggal efektif mendahului histori identitas terbaru.' USING ERRCODE = '22023';
  END IF;

  IF v_plate_changed THEN
    UPDATE djm.vehicle_plate_history SET valid_to = v_effective WHERE vehicle_id = p_vehicle_id AND valid_to IS NULL;
    IF NOT FOUND AND v_before.current_plate IS NOT NULL THEN
      INSERT INTO djm.vehicle_plate_history(vehicle_id, plate_number, valid_from, valid_to, recorded_by)
      SELECT p_vehicle_id, v_before.current_plate, COALESCE(pg_catalog.max(valid_to), v_initial), v_effective, v_actor
      FROM djm.vehicle_plate_history WHERE vehicle_id = p_vehicle_id;
    END IF;
    IF v_plate IS NOT NULL THEN
      INSERT INTO djm.vehicle_plate_history(vehicle_id, plate_number, valid_from, recorded_by)
        VALUES (p_vehicle_id, v_plate, v_effective, v_actor);
    END IF;
  END IF;
  IF v_engine_changed THEN
    UPDATE djm.vehicle_engine_history SET valid_to = v_effective WHERE vehicle_id = p_vehicle_id AND valid_to IS NULL;
    IF NOT FOUND AND v_before.current_engine_number IS NOT NULL THEN
      INSERT INTO djm.vehicle_engine_history(vehicle_id, engine_number, valid_from, valid_to, reason, recorded_by)
      SELECT p_vehicle_id, v_before.current_engine_number, COALESCE(pg_catalog.max(valid_to), v_initial), v_effective,
        'Nilai sebelum pencatatan perubahan', v_actor FROM djm.vehicle_engine_history WHERE vehicle_id = p_vehicle_id;
    END IF;
    IF v_engine IS NOT NULL THEN
      INSERT INTO djm.vehicle_engine_history(vehicle_id, engine_number, valid_from, reason, recorded_by)
        VALUES (p_vehicle_id, v_engine, v_effective, v_reason, v_actor);
    END IF;
  END IF;
  UPDATE djm.vehicles SET current_plate = CASE WHEN v_plate_changed THEN v_plate ELSE v_before.current_plate END,
    chassis_number = CASE WHEN v_chassis_changed THEN v_chassis ELSE v_before.chassis_number END,
    chassis_verified = CASE WHEN v_chassis_changed THEN v_chassis IS NOT NULL ELSE v_before.chassis_verified END,
    current_engine_number = CASE WHEN v_engine_changed THEN v_engine ELSE v_before.current_engine_number END
    WHERE id = p_vehicle_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
  VALUES (v_actor, 'vehicle_identity_updated', 'vehicle', p_vehicle_id, pg_catalog.to_jsonb(v_before), pg_catalog.to_jsonb(v_after),
    pg_catalog.jsonb_build_object('reason', v_reason, 'effective_on', v_effective, 'verified', true,
      'engine_change', CASE WHEN v_engine_changed THEN CASE WHEN v_before.current_engine_number IS NULL THEN 'initial' ELSE p_engine_change END END));
  RETURN djm.vehicle_mutation_result(v_after);
END;
$$;

CREATE FUNCTION djm.require_active_reminder_vehicle()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.reminder_enabled THEN
    -- UPDATE can already hold the schedule row. This lock must be compatible
    -- with oil writers, while still conflicting with vehicle deactivation.
    PERFORM 1 FROM djm.vehicles v WHERE v.id = NEW.vehicle_id AND v.is_active FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pengingat aktif memerlukan kendaraan aktif.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER maintenance_schedules_require_active_vehicle
BEFORE INSERT OR UPDATE OF vehicle_id, reminder_enabled ON djm.maintenance_schedules
FOR EACH ROW EXECUTE FUNCTION djm.require_active_reminder_vehicle();

CREATE FUNCTION public.djm_deactivate_vehicle(p_vehicle_id uuid, p_expected_version integer, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_before djm.vehicles; v_after djm.vehicles; v_reason text := pg_catalog.btrim(p_reason);
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Penonaktifan memerlukan READ COMMITTED.' USING ERRCODE = '25001';
  END IF;
  IF v_reason IS NULL OR pg_catalog.length(v_reason) NOT BETWEEN 1 AND 250 OR v_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Alasan penonaktifan wajib diisi.' USING ERRCODE = '22023';
  END IF;
  v_before := djm.lock_active_vehicle_version(p_vehicle_id, p_expected_version);
  -- The vehicle's FOR UPDATE excludes reminder activation until the dependency
  -- check and deactivation commit. Read schedules without taking row locks.
  -- Fail fast if a service or billing writer is active.
  LOCK TABLE djm.service_orders, djm.vehicle_handovers, djm.invoices, djm.payments IN SHARE MODE NOWAIT;
  IF EXISTS (
    SELECT 1 FROM djm.service_orders s LEFT JOIN djm.vehicle_handovers h ON h.service_order_id = s.id
    WHERE s.vehicle_id = p_vehicle_id AND (s.current_status NOT IN ('completed', 'cancelled')
      OR s.vehicle_handover_status = 'received' OR (h.id IS NOT NULL AND h.released_at IS NULL))
  ) OR EXISTS (
    SELECT 1 FROM djm.maintenance_schedules m WHERE m.vehicle_id = p_vehicle_id AND m.reminder_enabled
  ) OR EXISTS (
    SELECT 1 FROM djm.invoices i JOIN djm.service_orders s ON s.id = i.service_order_id
    WHERE s.vehicle_id = p_vehicle_id AND i.status <> 'voided' AND (i.status <> 'issued'
      OR i.grand_total > COALESCE((SELECT pg_catalog.sum(p.amount) FROM djm.payments p
        WHERE p.invoice_id = i.id AND p.reversal_of IS NULL AND p.reversed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM djm.payments r WHERE r.reversal_of = p.id)), 0))
  ) THEN
    RAISE EXCEPTION 'Selesaikan PKB, titipan, tagihan, dan pengingat aktif sebelum menonaktifkan kendaraan.' USING ERRCODE = '23514';
  END IF;
  UPDATE djm.vehicles SET is_active = false WHERE id = p_vehicle_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
  VALUES ((SELECT auth.uid()), 'vehicle_deactivated', 'vehicle', p_vehicle_id,
    pg_catalog.to_jsonb(v_before), pg_catalog.to_jsonb(v_after), pg_catalog.jsonb_build_object('reason', v_reason));
  RETURN djm.vehicle_mutation_result(v_after);
END;
$$;

REVOKE ALL ON FUNCTION djm.bump_vehicle_version(), djm.lock_active_vehicle_version(uuid,integer),
  djm.vehicle_mutation_result(djm.vehicles), djm.require_active_reminder_vehicle() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.djm_update_vehicle_details(uuid,integer,uuid,uuid,integer,text),
  public.djm_update_vehicle_identity(uuid,integer,text,text,text,text,boolean,text,date),
  public.djm_deactivate_vehicle(uuid,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_update_vehicle_details(uuid,integer,uuid,uuid,integer,text),
  public.djm_update_vehicle_identity(uuid,integer,text,text,text,text,boolean,text,date),
  public.djm_deactivate_vehicle(uuid,integer,text) TO authenticated;

-- Extend read payloads while preserving existing 012 signatures and grants.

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

CREATE OR REPLACE FUNCTION djm.vehicle_candidate_page(p_customer_id uuid, p_plate text, p_chassis text, p_engine text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH evidence AS (
    SELECT v.id, 'plate' AS kind, false AS historical FROM djm.vehicles v
    WHERE pg_catalog.upper(pg_catalog.regexp_replace(v.current_plate, '[^[:alnum:]]', '', 'g')) = p_plate
    UNION ALL
    SELECT h.vehicle_id, 'plate', h.valid_to IS NOT NULL FROM djm.vehicle_plate_history h
    WHERE djm.normalize_vehicle_identity(h.plate_number) = p_plate
    UNION ALL
    SELECT v.id, 'chassis', false FROM djm.vehicles v
    WHERE djm.normalize_vehicle_identity(v.chassis_number) = p_chassis
    UNION ALL
    SELECT v.id, 'engine', false FROM djm.vehicles v
    WHERE pg_catalog.upper(pg_catalog.regexp_replace(v.current_engine_number, '[^[:alnum:]]', '', 'g')) = p_engine
    UNION ALL
    SELECT h.vehicle_id, 'engine', h.valid_to IS NOT NULL FROM djm.vehicle_engine_history h
    WHERE djm.normalize_vehicle_identity(h.engine_number) = p_engine
  ), signals AS (
    SELECT id, pg_catalog.array_agg(DISTINCT kind ORDER BY kind) AS matched_by,
      pg_catalog.count(DISTINCT kind) FILTER (WHERE NOT historical) AS current_matches,
      pg_catalog.bool_or(kind = 'plate' AND historical) AS historical_plate,
      pg_catalog.bool_or(kind = 'engine' AND historical) AS historical_engine
    FROM evidence GROUP BY id
  ), matches AS (
    SELECT s.*, v.is_active, v.production_year, v.color, v.current_plate, v.chassis_number, v.current_engine_number,
      COALESCE(b.name, v.make) AS brand, COALESCE(m.name, v.model) AS model,
      CASE WHEN o.customer_id = p_customer_id THEN 'same_customer'
           WHEN o.customer_id IS NOT NULL THEN 'other_customer' ELSE 'unknown' END AS ownership,
      v.chassis_verified AND 'chassis' = ANY(s.matched_by) AS verified_chassis,
      COALESCE(p_plate <> djm.normalize_vehicle_identity(v.current_plate), false) AS plate_differs,
      COALESCE(p_chassis <> djm.normalize_vehicle_identity(v.chassis_number), false) AS chassis_differs,
      COALESCE(p_engine <> djm.normalize_vehicle_identity(v.current_engine_number), false) AS engine_differs
    FROM signals s
    JOIN djm.vehicles v ON v.id = s.id
    LEFT JOIN djm.vehicle_ownership_history o ON o.vehicle_id = v.id AND o.valid_to IS NULL
    LEFT JOIN djm.vehicle_brands b ON b.id = v.brand_id
    LEFT JOIN djm.vehicle_models m ON m.id = v.model_id
  ), summary AS (
    SELECT pg_catalog.count(*) AS total,
      pg_catalog.max(pg_catalog.cardinality(matched_by)) AS largest_match,
      pg_catalog.bool_or(plate_differs OR chassis_differs OR engine_differs) AS differs,
      pg_catalog.bool_or(verified_chassis OR current_matches >= 2) AS strong
    FROM matches
  ), page AS (
    SELECT * FROM matches ORDER BY verified_chassis DESC, current_matches DESC, id LIMIT 20
  )
  SELECT pg_catalog.jsonb_build_object(
    'classification', CASE
      WHEN summary.total = 0 THEN 'clear'
      WHEN summary.total > 1 AND summary.largest_match < (SELECT pg_catalog.count(DISTINCT kind) FROM evidence) THEN 'conflicting'
      WHEN summary.total > 1 THEN 'multiple'
      WHEN summary.differs THEN 'conflicting'
      WHEN summary.strong THEN 'exact'
      ELSE 'potential' END,
    'total_matches', summary.total,
    'has_more', summary.total > 20,
    'items', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'vehicle_id', p.id, 'ownership', p.ownership, 'is_active', p.is_active,
        'matched_by', p.matched_by, 'plate', p.current_plate, 'brand', p.brand, 'model', p.model,
        'year', p.production_year, 'color', p.color,
        'chassis_suffix', NULLIF(pg_catalog.right(djm.normalize_vehicle_identity(p.chassis_number),
          GREATEST(0, LEAST(4, pg_catalog.length(djm.normalize_vehicle_identity(p.chassis_number)) - 1))), ''),
        'engine_suffix', NULLIF(pg_catalog.right(djm.normalize_vehicle_identity(p.current_engine_number),
          GREATEST(0, LEAST(4, pg_catalog.length(djm.normalize_vehicle_identity(p.current_engine_number)) - 1))), ''),
        'verified_chassis', p.verified_chassis, 'plate_differs', p.plate_differs,
        'chassis_differs', p.chassis_differs, 'engine_differs', p.engine_differs,
        'matched_historical_plate', p.historical_plate, 'matched_historical_engine', p.historical_engine
      ) ORDER BY p.verified_chassis DESC, p.current_matches DESC, p.id) FROM page p
    ), '[]'::jsonb)
  ) FROM summary;
$$;

-- Retain 011 canonical name, audit and optimistic concurrency behavior.

CREATE OR REPLACE FUNCTION public.djm_update_vehicle_brand(p_id uuid, p_expected_version integer, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_brands%ROWTYPE; v_after djm.vehicle_brands%ROWTYPE; v_name text;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_before FROM djm.vehicle_brands r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RAISE EXCEPTION 'Nama data nonaktif tidak dapat diubah.' USING ERRCODE = '22023';
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  v_name := djm.validate_vehicle_catalog_name(p_name);
  IF v_before.name = v_name THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active);
  END IF;
  UPDATE djm.vehicle_brands SET name = v_name, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_brand_updated','vehicle_brand',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active);
END; $$;

CREATE OR REPLACE FUNCTION public.djm_update_vehicle_model(p_id uuid, p_expected_version integer, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_models%ROWTYPE; v_after djm.vehicle_models%ROWTYPE; v_name text;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_before FROM djm.vehicle_models r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RAISE EXCEPTION 'Nama data nonaktif tidak dapat diubah.' USING ERRCODE = '22023';
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  v_name := djm.validate_vehicle_catalog_name(p_name);
  IF v_before.name = v_name THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active,
      'brand_id',v_before.brand_id);
  END IF;
  UPDATE djm.vehicle_models SET name = v_name, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_model_updated','vehicle_model',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active,
    'brand_id',v_after.brand_id);
END; $$;

CREATE OR REPLACE FUNCTION public.djm_deactivate_vehicle_brand(p_id uuid, p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_brands%ROWTYPE; v_after djm.vehicle_brands%ROWTYPE;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Penonaktifan katalog memerlukan READ COMMITTED.' USING ERRCODE = '25001';
  END IF;
  SELECT * INTO v_before FROM djm.vehicle_brands r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active);
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.vehicle_models m WHERE m.brand_id = p_id AND m.is_active)
     OR EXISTS (SELECT 1 FROM djm.vehicles v WHERE v.brand_id = p_id AND v.is_active) THEN
    RAISE EXCEPTION 'Data katalog masih digunakan oleh model atau kendaraan aktif.' USING ERRCODE = '23514';
  END IF;
  UPDATE djm.vehicle_brands SET is_active = false, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_brand_deactivated','vehicle_brand',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active);
END; $$;

CREATE OR REPLACE FUNCTION public.djm_deactivate_vehicle_model(p_id uuid, p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_models%ROWTYPE; v_after djm.vehicle_models%ROWTYPE;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Penonaktifan katalog memerlukan READ COMMITTED.' USING ERRCODE = '25001';
  END IF;
  SELECT * INTO v_before FROM djm.vehicle_models r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active,
      'brand_id',v_before.brand_id);
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.vehicles v WHERE v.model_id = p_id AND v.is_active) THEN
    RAISE EXCEPTION 'Data katalog masih digunakan oleh model atau kendaraan aktif.' USING ERRCODE = '23514';
  END IF;
  UPDATE djm.vehicle_models SET is_active = false, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_model_deactivated','vehicle_model',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active,
    'brand_id',v_after.brand_id);
END; $$;

-- Preserve existing Oil Reminder grants and business rules. Oil writers serialize
-- on the vehicle without blocking reminder validation or vehicle FK checks.
CREATE OR REPLACE FUNCTION djm.recalculate_engine_oil_schedule(p_vehicle_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_latest djm.vehicle_maintenance_events%ROWTYPE; v_due date; v_owner uuid;
BEGIN
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_latest FROM djm.vehicle_maintenance_events
    WHERE vehicle_id=p_vehicle_id AND maintenance_type='engine_oil'
      AND status='confirmed'
    ORDER BY actual_date DESC,created_at DESC,id DESC LIMIT 1;
  IF v_latest.id IS NOT NULL THEN
    v_due := (v_latest.actual_date + interval '6 months')::date;
  ELSE
    v_due := NULL;
  END IF;
  SELECT customer_id INTO v_owner FROM djm.vehicle_ownership_history
    WHERE vehicle_id=p_vehicle_id AND valid_to IS NULL LIMIT 1;
  INSERT INTO djm.maintenance_schedules(
    vehicle_id,maintenance_type,latest_event_id,last_actual_date,maintenance_due_at,
    next_followup_at,contact_customer_id
  ) VALUES(
    p_vehicle_id,'engine_oil',v_latest.id,v_latest.actual_date,v_due,v_due,v_owner
  ) ON CONFLICT(vehicle_id,maintenance_type) DO UPDATE SET
    latest_event_id=EXCLUDED.latest_event_id,
    last_actual_date=EXCLUDED.last_actual_date,
    maintenance_due_at=EXCLUDED.maintenance_due_at,
    contact_customer_id=EXCLUDED.contact_customer_id,
    next_followup_at=CASE
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN CASE WHEN djm.maintenance_schedules.reminder_enabled THEN EXCLUDED.maintenance_due_at ELSE NULL END
      ELSE djm.maintenance_schedules.next_followup_at END,
    snoozed_until=CASE
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN NULL ELSE djm.maintenance_schedules.snoozed_until END,
    followup_status=CASE
      WHEN NOT djm.maintenance_schedules.reminder_enabled THEN 'opted_out'
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id THEN 'scheduled'
      ELSE djm.maintenance_schedules.followup_status END,
    version=djm.maintenance_schedules.version+1;
END; $$;

CREATE OR REPLACE FUNCTION public.djm_record_oil_change(
  p_vehicle_id uuid, p_actual_date date, p_source text,
  p_service_order_id uuid, p_request_key uuid, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_existing djm.vehicle_maintenance_events%ROWTYPE; v_event_id uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR p_actual_date IS NULL OR p_actual_date > v_today THEN
    RAISE EXCEPTION 'Tanggal oli atau request key tidak valid';
  END IF;
  IF p_source NOT IN ('djm','external_self_reported') THEN
    RAISE EXCEPTION 'Sumber penggantian oli tidak valid';
  END IF;
  IF p_source='djm' AND NOT EXISTS(
    SELECT 1 FROM djm.service_orders WHERE id=p_service_order_id
      AND vehicle_id=p_vehicle_id AND current_status='completed'
  ) THEN RAISE EXCEPTION 'Servis ganti oli DJM harus selesai'; END IF;
  IF p_source='djm' AND NOT EXISTS(
    SELECT 1 FROM djm.service_lines
    WHERE service_order_id=p_service_order_id AND maintenance_type='engine_oil'
      AND line_status='performed'
  ) THEN
    RAISE EXCEPTION 'Pekerjaan ganti oli aktual belum tercatat sebagai selesai';
  END IF;
  IF p_source='external_self_reported' AND p_service_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Servis luar tidak terhubung dengan WO DJM';
  END IF;
  -- Serialize event writes and recalculation for the same vehicle.
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_existing FROM djm.vehicle_maintenance_events
    WHERE idempotency_key=p_request_key;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.vehicle_id IS DISTINCT FROM p_vehicle_id OR
       v_existing.actual_date IS DISTINCT FROM p_actual_date OR
       v_existing.source IS DISTINCT FROM p_source OR
       v_existing.service_order_id IS DISTINCT FROM p_service_order_id THEN
      RAISE EXCEPTION 'Idempotency key sudah digunakan untuk operasi lain';
    END IF;
    RETURN pg_catalog.jsonb_build_object('event_id',v_existing.id,'replayed',true);
  END IF;
  INSERT INTO djm.vehicle_maintenance_events(
    vehicle_id,actual_date,source,service_order_id,idempotency_key,notes,recorded_by
  ) VALUES(p_vehicle_id,p_actual_date,p_source,
    CASE WHEN p_source='djm' THEN p_service_order_id ELSE NULL END,
    p_request_key,p_notes,(SELECT auth.uid())) RETURNING id INTO v_event_id;
  PERFORM djm.recalculate_engine_oil_schedule(p_vehicle_id);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'oil_change_recorded','maintenance_event',v_event_id);
  RETURN pg_catalog.jsonb_build_object('event_id',v_event_id,'replayed',false);
END; $$;

CREATE OR REPLACE FUNCTION public.djm_record_oil_followup(
  p_schedule_id uuid, p_expected_version integer, p_outcome text,
  p_contact_method text DEFAULT 'whatsapp', p_next_followup date DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_vehicle_id uuid; v_schedule djm.maintenance_schedules%ROWTYPE; v_next date; v_active boolean;
 v_status text; v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  -- Take the vehicle lock before the schedule. It conflicts with deactivation,
  -- while allowing an oil change holding FOR NO KEY UPDATE to finish.
  SELECT v.id INTO STRICT v_vehicle_id
    FROM djm.maintenance_schedules s JOIN djm.vehicles v ON v.id=s.vehicle_id
    WHERE s.id=p_schedule_id FOR KEY SHARE OF v;
  -- Request UPDATE's table lock before any schedule row lock. A queued customer
  -- deactivation can otherwise block the lock upgrade behind an oil writer.
  LOCK TABLE djm.maintenance_schedules IN ROW EXCLUSIVE MODE;
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules
    WHERE id=p_schedule_id FOR UPDATE;
  IF v_schedule.vehicle_id IS DISTINCT FROM v_vehicle_id THEN
    RAISE EXCEPTION 'Kendaraan untuk pengingat sudah berubah, muat ulang data' USING ERRCODE='40001';
  END IF;
  IF v_schedule.version <> p_expected_version THEN
    RAISE EXCEPTION 'Reminder sudah diperbarui pengguna lain, muat ulang data';
  END IF;
  IF p_contact_method NOT IN ('whatsapp','phone','in_person','other') THEN
    RAISE EXCEPTION 'Metode komunikasi tidak valid';
  END IF;
  IF NOT v_schedule.reminder_enabled AND p_outcome <> 'reactivated' THEN
    RAISE EXCEPTION 'Reminder nonaktif. Aktifkan kembali dengan izin pelanggan.';
  END IF;
  IF p_outcome NOT IN ('no_response','not_ready','outside_date_unknown',
     'opt_out','reactivated','contacted_no_outcome') THEN
     RAISE EXCEPTION 'Gunakan pencatatan event oli untuk hasil sudah ganti oli';
  END IF;
  IF p_outcome='no_response' THEN
    v_next := (v_today + interval '6 months')::date;
    v_status := 'snoozed'; v_active := true;
  ELSIF p_outcome='not_ready' OR p_outcome='outside_date_unknown' THEN
    IF p_next_followup IS NULL OR p_next_followup <= v_today THEN
      RAISE EXCEPTION 'Pilih tanggal follow-up di masa depan'; END IF;
    v_next := p_next_followup; v_status := 'snoozed'; v_active := true;
  ELSIF p_outcome='opt_out' THEN
    v_next := NULL; v_status := 'opted_out'; v_active := false;
  ELSIF p_outcome='reactivated' THEN
    v_next := COALESCE(v_schedule.maintenance_due_at,v_today);
    v_status := 'scheduled'; v_active := true;
  ELSE
    v_next := COALESCE(p_next_followup,v_schedule.next_followup_at);
    v_status := v_schedule.followup_status; v_active := v_schedule.reminder_enabled;
  END IF;
  UPDATE djm.maintenance_schedules SET
    next_followup_at=v_next, reminder_enabled=v_active,
    followup_status=v_status,
    snoozed_until=CASE WHEN v_status='snoozed' THEN v_next ELSE NULL END,
    last_contacted_at=now(),version=version+1 WHERE id=p_schedule_id;
  INSERT INTO djm.maintenance_reminder_logs(
    schedule_id,vehicle_id,actor_user_id,contacted_customer_id,
    method,outcome,previous_followup_at,next_followup_at,note
  ) VALUES(p_schedule_id,v_schedule.vehicle_id,(SELECT auth.uid()),
    v_schedule.contact_customer_id,p_contact_method,p_outcome,
    v_schedule.next_followup_at,v_next,p_note);
  RETURN pg_catalog.jsonb_build_object('schedule_id',p_schedule_id,
      'next_followup_at',v_next,'last_actual_date',v_schedule.last_actual_date,
      'maintenance_due_at',v_schedule.maintenance_due_at,'new_version',v_schedule.version+1);
END; $$;

COMMIT;
