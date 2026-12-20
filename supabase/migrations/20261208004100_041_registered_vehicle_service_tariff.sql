-- Kandidat 041, membutuhkan baseline produksi 040. Tinjau sebelum promosi/deployment.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.vehicles ADD COLUMN vehicle_configuration_id uuid
  REFERENCES djm.vehicle_configurations(id) ON DELETE RESTRICT;
CREATE INDEX vehicles_configuration_idx ON djm.vehicles(vehicle_configuration_id)
  WHERE vehicle_configuration_id IS NOT NULL;

CREATE TABLE djm.service_configuration_tariffs (
  service_id uuid NOT NULL REFERENCES djm.service_catalog(id) ON DELETE RESTRICT,
  configuration_id uuid NOT NULL REFERENCES djm.vehicle_configurations(id) ON DELETE RESTRICT,
  tariff numeric(18,2) NOT NULL CHECK (tariff >= 0 AND tariff < 'Infinity'::numeric),
  confirmed_free boolean NOT NULL CHECK (confirmed_free = (tariff = 0)),
  PRIMARY KEY (service_id, configuration_id)
);
CREATE INDEX service_configuration_tariffs_configuration_idx
  ON djm.service_configuration_tariffs(configuration_id);
ALTER TABLE djm.service_configuration_tariffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.service_configuration_tariffs FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION djm.configuration_matches_vehicle(
  p_configuration djm.vehicle_configurations, p_brand uuid, p_model uuid, p_year integer
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((p_configuration).model_id = p_model
    AND EXISTS (SELECT 1 FROM djm.vehicle_models WHERE id = p_model AND brand_id = p_brand)
    AND (p_year IS NULL OR p_year BETWEEN coalesce((p_configuration).year_from, 1900)
      AND coalesce((p_configuration).year_to, 2200)), false)
$$;

CREATE FUNCTION djm.validate_registered_vehicle_configuration() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_config djm.vehicle_configurations; v_assignment boolean;
BEGIN
  IF NEW.vehicle_configuration_id IS NULL THEN RETURN NEW; END IF;
  v_assignment := TG_OP = 'INSERT' OR NEW.vehicle_configuration_id IS DISTINCT FROM OLD.vehicle_configuration_id;
  SELECT * INTO v_config FROM djm.vehicle_configurations WHERE id = NEW.vehicle_configuration_id FOR SHARE;
  IF NOT djm.configuration_matches_vehicle(v_config, NEW.brand_id, NEW.model_id, NEW.production_year)
    OR (v_assignment AND (NOT v_config.active OR NOT EXISTS (
      SELECT 1 FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id = m.brand_id
      WHERE m.id = NEW.model_id AND m.is_active AND b.is_active FOR SHARE OF m, b
    ))) THEN
    RAISE EXCEPTION 'Konfigurasi harus sesuai merek, model dan tahun kendaraan.' USING ERRCODE = 'DJ076';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER vehicles_validate_configuration
  BEFORE INSERT OR UPDATE OF vehicle_configuration_id, brand_id, model_id, production_year ON djm.vehicles
  FOR EACH ROW EXECUTE FUNCTION djm.validate_registered_vehicle_configuration();

CREATE FUNCTION djm.preserve_used_vehicle_configuration() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (to_jsonb(OLD) - ARRAY['active','version']) IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['active','version'])
    AND (EXISTS (SELECT 1 FROM djm.vehicles WHERE vehicle_configuration_id = OLD.id)
      OR EXISTS (SELECT 1 FROM djm.service_configuration_tariffs WHERE configuration_id = OLD.id)
      OR EXISTS (SELECT 1 FROM djm.estimate_versions WHERE vehicle_configuration_id = OLD.id)
      OR EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_type = 'vehicle' AND (
        metadata->>'vehicle_configuration_id' = OLD.id::text
        OR before_data->>'vehicle_configuration_id' = OLD.id::text
        OR after_data->>'vehicle_configuration_id' = OLD.id::text))) THEN
    RAISE EXCEPTION 'Identitas konfigurasi sudah dipakai. Buat konfigurasi baru untuk definisi berbeda.' USING ERRCODE = 'DJ064';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER vehicle_configurations_preserve_registered_identity BEFORE UPDATE ON djm.vehicle_configurations
  FOR EACH ROW EXECUTE FUNCTION djm.preserve_used_vehicle_configuration();

CREATE FUNCTION djm.registered_vehicle_configuration(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT djm.vehicle_configuration_record(c) FROM djm.vehicle_configurations c WHERE c.id = p_id
$$;

REVOKE ALL ON FUNCTION djm.configuration_matches_vehicle(djm.vehicle_configurations, uuid, uuid, integer),
  djm.validate_registered_vehicle_configuration(), djm.preserve_used_vehicle_configuration(),
  djm.registered_vehicle_configuration(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Registrasi, edit dan pembacaan kendaraan.

CREATE FUNCTION public.djm_register_vehicle_checked(
  p_customer_id uuid, p_brand_id uuid, p_request_key uuid, p_model_id uuid,
  p_plate text, p_chassis text, p_engine text,
  p_year integer, p_color text, p_identity_confirmed boolean,
  p_configuration_id uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid; v_id uuid; v_owner_history_id uuid; v_brand text; v_model text;
  v_plate text; v_chassis text; v_engine text; v_color text;
  v_plate_key text; v_chassis_key text; v_engine_key text; v_lock bigint;
  v_day date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_fingerprint text; v_previous jsonb; v_result jsonb; v_candidates jsonb;
  v_command constant text := 'register_vehicle_checked';
BEGIN
  PERFORM djm.require_staff();
  v_actor := (SELECT auth.uid());
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Registrasi kendaraan memerlukan READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  v_plate := djm.validate_vehicle_identifier(p_plate, 24);
  v_chassis := djm.validate_vehicle_identifier(p_chassis, 64);
  v_engine := djm.validate_vehicle_identifier(p_engine, 64);
  v_color := NULLIF(pg_catalog.btrim(p_color), '');
  IF p_request_key IS NULL OR p_customer_id IS NULL OR p_brand_id IS NULL
     OR (p_year IS NOT NULL AND p_year NOT BETWEEN 1900 AND 2200)
     OR (v_color IS NOT NULL AND (pg_catalog.length(v_color) > 60 OR v_color ~ '[[:cntrl:]]'))
     OR (v_plate IS NULL AND v_chassis IS NULL AND v_engine IS NULL)
     OR ((v_chassis IS NOT NULL OR v_engine IS NOT NULL) AND p_identity_confirmed IS DISTINCT FROM true) THEN
    RAISE EXCEPTION 'Data atau konfirmasi nomor rangka/mesin belum valid' USING ERRCODE = '22023';
  END IF;
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    (pg_catalog.jsonb_build_array(p_customer_id, p_brand_id, p_model_id, v_plate, v_chassis, v_engine,
      p_year, v_color, v_chassis IS NOT NULL OR v_engine IS NOT NULL)
      || CASE WHEN p_configuration_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p_configuration_id) END)::text, 'UTF8')), 'hex');
  INSERT INTO djm.command_requests(actor_user_id, command_name, request_key) VALUES (v_actor, v_command, p_request_key)
  ON CONFLICT (actor_user_id, command_name, request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request key telah dipakai untuk data berbeda' USING ERRCODE = '22023';
    END IF;
    RETURN v_previous->'result';
  END IF;

  v_plate_key := djm.normalize_vehicle_identity(v_plate);
  v_chassis_key := djm.normalize_vehicle_identity(v_chassis);
  v_engine_key := djm.normalize_vehicle_identity(v_engine);
  -- Acquire only the submitted identities, ordered by lock key across all sessions.
  FOR v_lock IN
    SELECT DISTINCT pg_catalog.hashtextextended('djm.vehicle.identity.' || k.kind || ':' || k.value, 0) AS key
    FROM (VALUES ('plate', v_plate_key), ('chassis', v_chassis_key), ('engine', v_engine_key)) AS k(kind, value)
    WHERE k.value IS NOT NULL ORDER BY key
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock);
  END LOOP;

  -- 009 locks ownership history in SHARE mode before locking a customer.
  LOCK TABLE djm.vehicle_ownership_history IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE = '22023'; END IF;
  SELECT b.name INTO v_brand FROM djm.vehicle_brands b WHERE b.id = p_brand_id AND b.is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Merek kendaraan tidak valid' USING ERRCODE = '22023'; END IF;
  IF p_model_id IS NOT NULL THEN
    SELECT m.name INTO v_model FROM djm.vehicle_models m
      WHERE m.id = p_model_id AND m.brand_id = p_brand_id AND m.is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Model tidak sesuai merek atau nonaktif' USING ERRCODE = '22023'; END IF;
  END IF;

  IF p_configuration_id IS NOT NULL THEN
    PERFORM 1 FROM djm.vehicle_configurations c
    WHERE c.id = p_configuration_id AND c.active
      AND djm.configuration_matches_vehicle(c, p_brand_id, p_model_id, p_year) FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Konfigurasi harus sesuai merek, model dan tahun kendaraan.' USING ERRCODE = 'DJ076';
    END IF;
  END IF;

  v_candidates := djm.vehicle_candidate_page(p_customer_id, v_plate_key, v_chassis_key, v_engine_key);
  IF v_candidates->>'classification' = 'clear' AND (v_candidates->>'total_matches')::bigint = 0
     AND (v_candidates->>'has_more')::boolean = false THEN
    INSERT INTO djm.vehicles(current_plate, chassis_number, chassis_verified, current_engine_number,
      brand_id, model_id, make, model, production_year, color, vehicle_configuration_id)
    VALUES (v_plate, v_chassis, v_chassis IS NOT NULL, v_engine, p_brand_id, p_model_id, v_brand, v_model, p_year, v_color, p_configuration_id)
    RETURNING id INTO v_id;
    INSERT INTO djm.vehicle_ownership_history(vehicle_id, customer_id, valid_from, recorded_by)
      VALUES (v_id, p_customer_id, v_day, v_actor) RETURNING id INTO v_owner_history_id;
    IF v_plate IS NOT NULL THEN
      INSERT INTO djm.vehicle_plate_history(vehicle_id, plate_number, valid_from, recorded_by)
        VALUES (v_id, v_plate, v_day, v_actor);
    END IF;
    IF v_engine IS NOT NULL THEN
      INSERT INTO djm.vehicle_engine_history(vehicle_id, engine_number, valid_from, recorded_by)
        VALUES (v_id, v_engine, v_day, v_actor);
    END IF;
    INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (v_actor, 'vehicle_registered', 'vehicle', v_id, pg_catalog.jsonb_build_object(
        'customer_id', p_customer_id, 'ownership_id', v_owner_history_id, 'brand_id', p_brand_id,
        'model_id', p_model_id, 'vehicle_configuration_id', p_configuration_id, 'request_key', p_request_key, 'chassis_confirmed', v_chassis IS NOT NULL,
        'engine_confirmed', v_engine IS NOT NULL));
    v_result := pg_catalog.jsonb_build_object('status', 'registered', 'vehicle_id', v_id, 'customer_id', p_customer_id);
  ELSE
    v_result := pg_catalog.jsonb_build_object('status',
      CASE WHEN v_candidates->>'classification' IN ('exact', 'conflicting') THEN 'conflict' ELSE 'verification_required' END,
      'candidates', v_candidates);
  END IF;
  UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object(
    'fingerprint', v_fingerprint, 'result', v_result), completed_at = pg_catalog.now()
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_update_vehicle_details(
  p_vehicle_id uuid, p_expected_version integer, p_brand_id uuid, p_model_id uuid, p_year integer, p_color text, p_configuration_id uuid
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
  IF (v_before.brand_id, v_before.model_id, v_before.production_year, v_before.color, v_before.vehicle_configuration_id)
      IS NOT DISTINCT FROM (p_brand_id, p_model_id, p_year, v_color, p_configuration_id) THEN
    RETURN djm.vehicle_mutation_result(v_before);
  END IF;
  UPDATE djm.vehicles SET brand_id = p_brand_id, model_id = p_model_id, make = v_brand, model = v_model,
    production_year = p_year, color = v_color, vehicle_configuration_id = p_configuration_id
  WHERE id = p_vehicle_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ((SELECT auth.uid()), 'vehicle_details_updated', 'vehicle', p_vehicle_id,
    pg_catalog.to_jsonb(v_before), pg_catalog.to_jsonb(v_after));
  RETURN djm.vehicle_mutation_result(v_after);
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_vehicle_detail(p_vehicle_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.jsonb_build_object('vehicle_id', v.id, 'row_version', v.row_version, 'brand_id', v.brand_id, 'model_id', v.model_id, 'plate', v.current_plate,
    'brand', COALESCE(b.name, v.make), 'model', COALESCE(m.name, v.model), 'year', v.production_year,
    'configuration', djm.registered_vehicle_configuration(v.vehicle_configuration_id),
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

CREATE OR REPLACE FUNCTION public.djm_list_customer_vehicles(p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_customer_id IS NULL THEN RAISE EXCEPTION 'Customer harus dipilih'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.customers WHERE id=p_customer_id) THEN
    RAISE EXCEPTION 'Customer tidak ditemukan';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'vehicle_id',v.id,'plate',v.current_plate,
      'brand_id',v.brand_id,'brand',b.name,
      'model_id',v.model_id,'model',m.name,
      'configuration',djm.registered_vehicle_configuration(v.vehicle_configuration_id),
      'year',v.production_year,'chassis_number',v.chassis_number,
      'engine_number',v.current_engine_number
    ) ORDER BY b.name,m.name,v.current_plate
  ),'[]'::jsonb) INTO v_result
  FROM djm.vehicle_ownership_history o
  JOIN djm.vehicles v ON v.id=o.vehicle_id
  LEFT JOIN djm.vehicle_brands b ON b.id=v.brand_id
  LEFT JOIN djm.vehicle_models m ON m.id=v.model_id
  WHERE o.customer_id=p_customer_id AND o.valid_to IS NULL AND v.is_active;
  RETURN v_result;
END; $$;

-- Tarif resmi dan resolusi harga.

CREATE OR REPLACE FUNCTION djm.service_catalog_detail(p_service djm.service_catalog, p_owner boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT djm.service_catalog_summary(p_service) || jsonb_build_object('notes', p_service.notes,
    'edit_version', CASE WHEN p_owner THEN p_service.pricing_version END, 'model_tariffs', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('model_id', m.id, 'model_name', m.name,
        'brand_name', b.name, 'model_active', (m.is_active AND b.is_active), 'tariff', t.tariff::text)
        ORDER BY b.name, m.name, m.id), '[]'::jsonb)
      FROM djm.service_model_tariffs t JOIN djm.vehicle_models m ON m.id = t.model_id
      JOIN djm.vehicle_brands b ON b.id = m.brand_id WHERE t.service_id = p_service.id
    ), 'configuration_tariffs', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('configuration', djm.vehicle_configuration_record(c),
        'tariff', t.tariff::text) ORDER BY c.model_id, c.year_from, c.id), '[]'::jsonb)
      FROM djm.service_configuration_tariffs t JOIN djm.vehicle_configurations c ON c.id = t.configuration_id
      WHERE t.service_id = p_service.id
    ))
$$;

CREATE FUNCTION public.djm_save_service_catalog(
  p_request_key uuid, p_service_id uuid, p_expected_version integer,
  p_name text, p_category text, p_notes text, p_active boolean,
  p_general_tariff numeric, p_general_confirmed_free boolean, p_model_tariffs jsonb,
  p_configuration_tariffs jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'save_service_catalog';
  v_name text := nullif(btrim(p_name, E' \t\n\r'), '');
  v_category text := nullif(btrim(p_category, E' \t\n\r'), '');
  v_notes text := nullif(btrim(p_notes, E' \t\n\r'), '');
  v_configs jsonb; v_config_ids uuid[]; v_models jsonb; v_model_ids uuid[]; v_before jsonb; v_result jsonb; v_service djm.service_catalog;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_request_key IS NULL OR v_name IS NULL OR length(v_name) > 120 OR v_name ~ '[[:cntrl:]]'
    OR v_category IS NULL OR length(v_category) > 80 OR v_category ~ '[[:cntrl:]]'
    OR length(v_notes) > 1000 OR p_active IS NULL
    OR (p_service_id IS NULL AND p_expected_version IS NOT NULL)
    OR (p_service_id IS NOT NULL AND (p_expected_version IS NULL OR p_expected_version < 1))
    OR (p_general_tariff IS NULL AND p_general_confirmed_free IS DISTINCT FROM false)
    OR (p_general_tariff IS NOT NULL AND NOT djm.valid_service_tariff(p_general_tariff, p_general_confirmed_free))
    OR jsonb_typeof(p_model_tariffs) IS DISTINCT FROM 'array'
    OR (p_configuration_tariffs IS NOT NULL AND jsonb_typeof(p_configuration_tariffs) <> 'array') THEN
    RAISE EXCEPTION 'Periksa identitas jasa dan konfirmasi tarif gratis.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_model_tariffs) AS t(model_id uuid, tariff numeric, confirmed_free boolean)
    WHERE t.model_id IS NULL OR NOT djm.valid_service_tariff(t.tariff, t.confirmed_free)) THEN
    RAISE EXCEPTION 'Periksa model dan konfirmasi tarif gratis.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.model_id), '[]'::jsonb),
    coalesce(array_agg(DISTINCT t.model_id), ARRAY[]::uuid[]) INTO v_models, v_model_ids
  FROM jsonb_to_recordset(p_model_tariffs) AS t(model_id uuid, tariff numeric(18,2), confirmed_free boolean);
  IF cardinality(v_model_ids) <> jsonb_array_length(v_models) THEN
    RAISE EXCEPTION 'Satu model hanya boleh memiliki satu tarif untuk jasa ini.' USING ERRCODE = '23505';
  END IF;
  IF p_configuration_tariffs IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_configuration_tariffs)
      AS t(configuration_id uuid, tariff numeric, confirmed_free boolean)
      WHERE t.configuration_id IS NULL OR NOT djm.valid_service_tariff(t.tariff, t.confirmed_free)) THEN
      RAISE EXCEPTION 'Periksa konfigurasi dan konfirmasi tarif gratis.' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.configuration_id), '[]'::jsonb),
      coalesce(array_agg(DISTINCT t.configuration_id), ARRAY[]::uuid[]) INTO v_configs, v_config_ids
    FROM jsonb_to_recordset(p_configuration_tariffs) AS t(configuration_id uuid, tariff numeric(18,2), confirmed_free boolean);
    IF cardinality(v_config_ids) <> jsonb_array_length(v_configs) THEN
      RAISE EXCEPTION 'Satu konfigurasi hanya boleh memiliki satu tarif untuk jasa ini.' USING ERRCODE = '23505';
    END IF;
  END IF;

  v_result := djm.workshop_request(v_command, p_request_key, jsonb_build_array(p_service_id, p_expected_version,
    v_name, v_category, v_notes, p_active, p_general_tariff::numeric(18,2), p_general_confirmed_free, v_models)
    || CASE WHEN v_configs IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_configs) END);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF p_service_id IS NOT NULL THEN
    SELECT * INTO v_service FROM djm.service_catalog WHERE id = p_service_id FOR UPDATE;
    IF NOT FOUND OR v_service.pricing_version <> p_expected_version THEN
      RAISE EXCEPTION 'Jasa berubah sejak formulir dibuka.' USING ERRCODE = '40001';
    END IF;
    IF EXISTS (SELECT 1 FROM djm.service_model_tariffs t WHERE t.service_id = p_service_id AND NOT (t.model_id = ANY(v_model_ids))) THEN
      RAISE EXCEPTION 'Sertakan tarif model yang sudah tersimpan.' USING ERRCODE = '22023';
    END IF;
    v_before := djm.service_catalog_detail(v_service, true);
  END IF;

  IF p_active AND p_general_tariff IS NULL AND cardinality(v_model_ids) = 0
    AND coalesce(cardinality(v_config_ids), (SELECT count(*) FROM djm.service_configuration_tariffs WHERE service_id = p_service_id), 0) = 0 THEN
    RAISE EXCEPTION 'Tetapkan minimal satu tarif sebelum mengaktifkan jasa.' USING ERRCODE = '22023';
  END IF;

  -- Lock newly selected canonical models and brands while validating their availability.
  IF EXISTS (
    SELECT 1 FROM unnest(v_model_ids) selected(id)
    WHERE NOT EXISTS (SELECT 1 FROM djm.service_model_tariffs t WHERE t.service_id = p_service_id AND t.model_id = selected.id)
      AND NOT EXISTS (SELECT 1 FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id = m.brand_id
        WHERE m.id = selected.id AND m.is_active AND b.is_active FOR SHARE OF m, b)
  ) THEN
    RAISE EXCEPTION 'Pilih model kendaraan yang masih aktif.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(v_config_ids) selected(id)
    WHERE NOT EXISTS (SELECT 1 FROM djm.vehicle_configurations c
      JOIN djm.vehicle_models m ON m.id = c.model_id JOIN djm.vehicle_brands b ON b.id = m.brand_id
      WHERE c.id = selected.id AND ((c.active AND m.is_active AND b.is_active) OR EXISTS (
        SELECT 1 FROM djm.service_configuration_tariffs t WHERE t.service_id = p_service_id AND t.configuration_id = c.id
      )) FOR SHARE OF c, m, b)
  ) THEN
    RAISE EXCEPTION 'Pilih konfigurasi kendaraan yang masih aktif.' USING ERRCODE = '22023';
  END IF;

  IF p_service_id IS NULL THEN
    INSERT INTO djm.service_catalog(name, category, notes, is_active, general_tariff, general_confirmed_free)
    VALUES (v_name, v_category, v_notes, p_active, p_general_tariff, p_general_confirmed_free) RETURNING * INTO v_service;
  ELSE
    UPDATE djm.service_catalog SET name = v_name, category = v_category, notes = v_notes, is_active = p_active,
      general_tariff = p_general_tariff, general_confirmed_free = p_general_confirmed_free, pricing_version = pricing_version + 1
    WHERE id = p_service_id RETURNING * INTO v_service;
  END IF;

  INSERT INTO djm.service_model_tariffs AS existing(service_id, model_id, tariff, confirmed_free)
  SELECT v_service.id, t.model_id, t.tariff, t.confirmed_free
  FROM jsonb_to_recordset(v_models) AS t(model_id uuid, tariff numeric(18,2), confirmed_free boolean)
  ON CONFLICT (service_id, model_id) DO UPDATE SET tariff = excluded.tariff, confirmed_free = excluded.confirmed_free
  WHERE (existing.tariff, existing.confirmed_free) IS DISTINCT FROM (excluded.tariff, excluded.confirmed_free);

  IF v_configs IS NOT NULL THEN
    DELETE FROM djm.service_configuration_tariffs WHERE service_id = v_service.id AND NOT (configuration_id = ANY(v_config_ids));
    INSERT INTO djm.service_configuration_tariffs AS existing(service_id, configuration_id, tariff, confirmed_free)
    SELECT v_service.id, t.configuration_id, t.tariff, t.confirmed_free
    FROM jsonb_to_recordset(v_configs) AS t(configuration_id uuid, tariff numeric(18,2), confirmed_free boolean)
    ON CONFLICT (service_id, configuration_id) DO UPDATE SET tariff = excluded.tariff, confirmed_free = excluded.confirmed_free
    WHERE (existing.tariff, existing.confirmed_free) IS DISTINCT FROM (excluded.tariff, excluded.confirmed_free);
  END IF;

  v_result := djm.service_catalog_detail(v_service, true);
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (v_actor, CASE WHEN p_service_id IS NULL THEN 'service_catalog_created' ELSE 'service_catalog_updated' END,
    'service_catalog', v_service.id, v_before, v_result);
  UPDATE djm.command_requests SET result_payload = result_payload || jsonb_build_object('result', v_result), completed_at = clock_timestamp()
  WHERE actor_user_id = v_actor AND command_name = v_command AND request_key = p_request_key;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_register_vehicle_checked(
  p_customer_id uuid, p_brand_id uuid, p_request_key uuid, p_model_id uuid DEFAULT NULL,
  p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL,
  p_year integer DEFAULT NULL, p_color text DEFAULT NULL, p_identity_confirmed boolean DEFAULT false
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
  SELECT public.djm_register_vehicle_checked(p_customer_id, p_brand_id, p_request_key, p_model_id,
    p_plate, p_chassis, p_engine, p_year, p_color, p_identity_confirmed, NULL::uuid)
$$;

CREATE OR REPLACE FUNCTION public.djm_update_vehicle_details(
  p_vehicle_id uuid, p_expected_version integer, p_brand_id uuid, p_model_id uuid, p_year integer, p_color text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_vehicle djm.vehicles; v_config uuid;
BEGIN
  PERFORM djm.require_staff();
  v_vehicle := djm.lock_active_vehicle_version(p_vehicle_id, p_expected_version);
  SELECT c.id INTO v_config FROM djm.vehicle_configurations c WHERE c.id = v_vehicle.vehicle_configuration_id
    AND djm.configuration_matches_vehicle(c, p_brand_id, p_model_id, p_year);
  RETURN public.djm_update_vehicle_details(p_vehicle_id, p_expected_version, p_brand_id, p_model_id, p_year, p_color, v_config);
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_save_service_catalog(
  p_request_key uuid, p_service_id uuid, p_expected_version integer,
  p_name text, p_category text, p_notes text, p_active boolean,
  p_general_tariff numeric, p_general_confirmed_free boolean, p_model_tariffs jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
  SELECT public.djm_save_service_catalog(p_request_key, p_service_id, p_expected_version, p_name, p_category,
    p_notes, p_active, p_general_tariff, p_general_confirmed_free, p_model_tariffs, NULL::jsonb)
$$;

-- Resolver estimasi. Tarif umum 034 tetap tersimpan untuk kontrak lama.
CREATE FUNCTION public.djm_resolve_service_tariff(p_service_id uuid, p_model_id uuid, p_configuration_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_version integer; v_tariff numeric; v_source text;
BEGIN
  PERFORM djm.require_staff();
  IF p_configuration_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM djm.vehicle_configurations WHERE id = p_configuration_id AND model_id = p_model_id
  ) THEN
    RAISE EXCEPTION 'Konfigurasi tidak sesuai dengan model kendaraan.' USING ERRCODE = 'DJ076';
  END IF;
  SELECT pricing_version INTO v_version FROM djm.service_catalog WHERE id = p_service_id AND is_active;
  IF FOUND THEN
    SELECT t.tariff INTO v_tariff FROM djm.service_configuration_tariffs t
    WHERE t.service_id = p_service_id AND t.configuration_id = p_configuration_id;
    IF FOUND THEN
      v_source := 'CONFIGURATION_SPECIFIC';
    ELSE
      SELECT t.tariff INTO v_tariff FROM djm.service_model_tariffs t WHERE t.service_id = p_service_id AND t.model_id = p_model_id;
      IF FOUND THEN v_source := 'MODEL_SPECIFIC'; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('tariff', v_tariff::text, 'source', coalesce(v_source, 'UNAVAILABLE'),
    'pricing_reference', CASE WHEN v_source IS NOT NULL THEN jsonb_build_object('service_id', p_service_id,
      'model_id', p_model_id, 'configuration_id', p_configuration_id, 'version', v_version) END,
    'message', CASE WHEN v_source IS NULL THEN 'Harga Perlu Ditetapkan Owner' END);
END;
$$;

-- Estimasi 040 menggunakan kendaraan terdaftar. Keputusan per item dan stok memakai fungsi 040 yang ada.

CREATE OR REPLACE FUNCTION public.djm_issue_pkb_estimate(
  p_pkb_id uuid,p_job_id uuid,p_expected_job_version integer,p_previous_id uuid,p_request_key uuid,
  p_channel text,p_configuration_id uuid,p_lines jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='issue_pkb_estimate';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_expected_job_version,p_previous_id,p_channel,p_configuration_id,p_lines));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_previous uuid;
  v_vehicle djm.vehicles; v_quote uuid; v_version integer; v_line record; v_row uuid; v_anchor uuid;
  v_service djm.service_catalog; v_part djm.spareparts; v_price numeric; v_pricing jsonb;
  v_reference jsonb; v_unit text; v_label text; v_total numeric; v_at timestamptz;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF p_channel IS NULL OR p_channel NOT IN ('whatsapp','phone','in_person','other') OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Kanal dan baris penawaran wajib.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric)
    WHERE kind NOT IN ('labor','part') OR kind IS NULL OR ref IS NULL OR qty IS NULL OR qty<=0
      OR qty>=1e13 OR qty<>round(qty,3) OR (kind='labor' AND qty<>1)
      OR expected_price IS NULL OR expected_price<0 OR expected_price>=1e16 OR expected_price<>round(expected_price,2)
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid)
    GROUP BY kind,CASE WHEN kind='part' THEN ref END HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'Periksa item, kuantitas dan harga penawaran.' USING ERRCODE='22023'; END IF;

  v_order:=djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  SELECT id INTO v_previous FROM djm.estimate_versions WHERE workshop_job_id=v_job.id AND status<>'superseded';
  IF v_job.row_version IS DISTINCT FROM p_expected_job_version OR v_previous IS DISTINCT FROM p_previous_id THEN
    RAISE EXCEPTION 'Pekerjaan atau penawaran sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF v_previous IS NULL AND v_job.estimate_line_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pekerjaan sudah memiliki kaitan penawaran historis.' USING ERRCODE='DJ075';
  END IF;

  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id FOR SHARE;
  IF p_configuration_id IS DISTINCT FROM v_vehicle.vehicle_configuration_id THEN
    RAISE EXCEPTION 'Konfigurasi kendaraan berubah. Muat ulang PKB.' USING ERRCODE = 'DJ076';
  END IF;
  PERFORM 1 FROM djm.vehicle_configurations WHERE id = p_configuration_id FOR SHARE;

  IF EXISTS (
    SELECT 1 FROM djm.pkb_issued_quantities(v_job.id) issued
    LEFT JOIN jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric)
      ON x.kind='part' AND x.ref=issued.sparepart_id
    WHERE issued.net_qty>coalesce(x.qty,0)
  ) THEN
    RAISE EXCEPTION 'Retur fisik harus dicatat sebelum mengganti atau mengurangi part yang sudah keluar.' USING ERRCODE='DJ077';
  END IF;

  v_at:=clock_timestamp();
  SELECT coalesce(max(version_no),0)+1 INTO v_version FROM djm.estimate_versions WHERE service_order_id=p_pkb_id;
  IF v_previous IS NOT NULL THEN UPDATE djm.estimate_versions SET status='superseded' WHERE id=v_previous; END IF;
  INSERT INTO djm.estimate_versions(service_order_id,version_no,workshop_job_id,vehicle_configuration_id,status,sent_at,sent_channel,created_by)
    VALUES(p_pkb_id,v_version,v_job.id,p_configuration_id,'sent',v_at,p_channel,v_actor) RETURNING id INTO v_quote;

  -- Ordered catalog locks give a consistent price and avoid competing opposite-order reservations.
  FOR v_line IN SELECT * FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric)
    ORDER BY kind,ref
  LOOP
    IF v_line.kind='labor' THEN
      SELECT * INTO v_service FROM djm.service_catalog WHERE id=v_line.ref AND is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jasa aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_pricing:=public.djm_resolve_service_tariff(v_service.id,v_vehicle.model_id,v_vehicle.vehicle_configuration_id);
      v_price:=(v_pricing->>'tariff')::numeric;
      v_reference:=v_pricing->'pricing_reference'||jsonb_build_object('source',v_pricing->>'source');
      v_unit:='jasa'; v_label:=v_service.name;
    ELSE
      SELECT * INTO v_part FROM djm.spareparts WHERE id=v_line.ref AND active AND master_status='active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'SKU aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_price:=CASE WHEN v_part.price_set_at IS NOT NULL THEN v_part.selling_price END;
      v_reference:=jsonb_build_object('sku',v_part.sku,'part_number',v_part.part_number,
        'brand',(SELECT name FROM djm.part_brands WHERE id=v_part.brand_id),'pricing_version',v_part.price_version,
        'verified_fit',p_configuration_id IS NOT NULL AND djm.sparepart_fits_configuration(v_part.id,p_configuration_id));
      v_unit:=v_part.unit; v_label:=v_part.name;
    END IF;
    IF v_price IS NULL THEN RAISE EXCEPTION 'Harga perlu ditetapkan Owner.' USING ERRCODE='DJ070'; END IF;
    IF v_price IS DISTINCT FROM v_line.expected_price THEN RAISE EXCEPTION 'Harga resmi berubah.' USING ERRCODE='40001'; END IF;
    INSERT INTO djm.estimate_lines(estimate_id,item_type,description,sparepart_id,service_catalog_id,qty,unit_price,quoted_unit,quoted_reference)
    VALUES(v_quote,v_line.kind,v_label,CASE WHEN v_line.kind='part' THEN v_line.ref END,
      CASE WHEN v_line.kind='labor' THEN v_line.ref END,v_line.qty,v_price,v_unit,v_reference) RETURNING id INTO v_row;
    v_anchor:=coalesce(v_anchor,v_row);
  END LOOP;

  SELECT sum(line_total) INTO v_total FROM djm.estimate_lines WHERE estimate_id=v_quote;
  UPDATE djm.estimate_versions SET total_estimate=v_total WHERE id=v_quote;
  UPDATE djm.service_jobs SET estimate_line_id=v_anchor,row_version=row_version+1 WHERE id=v_job.id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_estimate_issued','estimate',v_quote,jsonb_build_object('pkb_id',p_pkb_id,'job_id',p_job_id,
    'previous_id',v_previous,'version',v_version,'channel',p_channel,'vehicle_configuration_id',p_configuration_id,'total',v_total));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_quote,'version',v_version));
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_pkb_estimation(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order djm.service_orders; v_vehicle djm.vehicles;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_order FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id;

  RETURN jsonb_build_object('pkb_id',p_pkb_id,'vehicle_id',v_order.vehicle_id,'brand_id',v_vehicle.brand_id,
    'model_id',v_vehicle.model_id,'year',v_vehicle.production_year,
    'configuration',djm.registered_vehicle_configuration(v_vehicle.vehicle_configuration_id),
    'can_write',v_order.current_status NOT IN ('completed','cancelled'),'jobs',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',j.id,'description',j.description,'status',j.status,'version',j.row_version,
      'legacy_quote',j.estimate_line_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id),
      'work_approved',djm.pkb_work_approval(p_pkb_id,j.id,j.estimate_line_id) IS NOT NULL,
      'mechanics',CASE WHEN j.task_mechanics_defined THEN djm.workshop_mechanic_snapshot(djm.workshop_job_mechanic_ids(j.id))
        ELSE coalesce((SELECT jsonb_build_array(jsonb_build_object('id',m.id,'name',m.name))
          FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id=a.mechanic_id WHERE a.id=j.mechanic_assignment_id),'[]') END,
      'quotes',coalesce(q.quotes,'[]'::jsonb),'issues',coalesce(i.issues,'[]'::jsonb)
    ) ORDER BY j.created_at,j.id)
    FROM djm.service_jobs j
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',e.id,'version',e.version_no,'status',e.status,
        'sent_at',e.sent_at,'channel',e.sent_channel,'total',e.total_estimate::text,
        'configuration_id',e.vehicle_configuration_id,'lines',(
          SELECT jsonb_agg(jsonb_build_object('id',l.id,'kind',l.item_type,'reference_id',coalesce(l.sparepart_id,l.service_catalog_id),
            'label',l.description,'qty',l.qty::text,'unit',l.quoted_unit,'price',l.unit_price::text,'amount',l.line_total::text,
            'sku',l.quoted_reference->>'sku','brand',l.quoted_reference->>'brand','part_number',l.quoted_reference->>'part_number',
            'verified_fit',coalesce((l.quoted_reference->>'verified_fit')::boolean,false)
              AND (e.status='superseded' OR djm.sparepart_fits_configuration(l.sparepart_id,e.vehicle_configuration_id)),
            'decision',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('outcome',d.outcome,'channel',d.channel,
              'confirmed_at',d.confirmed_at,'evidence_reference',d.evidence_reference,'actor',staff.full_name) END,
            'stock',CASE WHEN e.status<>'superseded' AND l.sparepart_id IS NOT NULL THEN
              jsonb_build_object('physical',coalesce(b.on_hand,0)::text,'available',coalesce(b.on_hand,0)::text,
                'revision',coalesce(b.revision,0)::text,'rack',concat_ws(' · ',r.code,nullif(btrim(r.description),'')),
                'issued',coalesce(net.net_qty,0)::text,'remaining',greatest(0,l.qty-coalesce(net.net_qty,0))::text)
            END
          ) ORDER BY l.item_type,l.description,l.id)
          FROM djm.estimate_lines l
          LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
          LEFT JOIN djm.staff_profiles staff ON staff.user_id=d.recorded_by
          LEFT JOIN djm.stock_balances b ON b.sparepart_id=l.sparepart_id
          LEFT JOIN djm.spareparts p ON p.id=l.sparepart_id
          LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
          LEFT JOIN djm.pkb_issued_quantities(j.id) net ON net.sparepart_id=l.sparepart_id
          WHERE l.estimate_id=e.id
        )) ORDER BY e.version_no DESC) quotes
      FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id
    ) q ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'sku',l.quoted_reference->>'sku',
        'label',l.description,'unit',l.quoted_unit,'qty',s.qty::text,'at',s.recorded_at,'actor',staff.full_name,
        'stock_revision',coalesce(b.revision,0)::text,'returnable',(s.qty-coalesce(ret.qty,0))::text,
        'returns',coalesce(ret.events,'[]'::jsonb)
      ) ORDER BY s.recorded_at DESC,s.id) issues
      FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
      JOIN djm.pkb_stock_events s ON s.line_id=l.id AND s.original_issue_id IS NULL
      LEFT JOIN djm.staff_profiles staff ON staff.user_id=s.recorded_by
      LEFT JOIN djm.stock_balances b ON b.sparepart_id=l.sparepart_id
      LEFT JOIN LATERAL (
        SELECT sum(z.qty) qty,jsonb_agg(jsonb_build_object('id',z.id,'qty',z.qty::text,'at',z.recorded_at,'note',z.note,
          'actor',person.full_name) ORDER BY z.recorded_at,z.id) events
        FROM djm.pkb_stock_events z LEFT JOIN djm.staff_profiles person ON person.user_id=z.recorded_by WHERE z.original_issue_id=s.id
      ) ret ON true
      WHERE e.workshop_job_id=j.id
    ) i ON true
    WHERE j.service_order_id=p_pkb_id
  ),'[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.djm_register_vehicle_checked(uuid, uuid, uuid, uuid, text, text, text, integer, text, boolean, uuid),
  public.djm_update_vehicle_details(uuid, integer, uuid, uuid, integer, text, uuid),
  public.djm_save_service_catalog(uuid, uuid, integer, text, text, text, boolean, numeric, boolean, jsonb, jsonb),
  public.djm_resolve_service_tariff(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.djm_register_vehicle_checked(uuid, uuid, uuid, uuid, text, text, text, integer, text, boolean, uuid),
  public.djm_update_vehicle_details(uuid, integer, uuid, uuid, integer, text, uuid),
  public.djm_save_service_catalog(uuid, uuid, integer, text, text, text, boolean, numeric, boolean, jsonb, jsonb),
  public.djm_resolve_service_tariff(uuid, uuid, uuid) TO authenticated;

COMMIT;
