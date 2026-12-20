-- Kandidat 034. Tarif resmi harus ditetapkan oleh Owner melalui RPC.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SEQUENCE djm.service_catalog_code_seq;

CREATE FUNCTION djm.next_service_catalog_code() RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_number text; v_code text;
BEGIN
  LOOP
    v_number := nextval('djm.service_catalog_code_seq'::regclass)::text;
    v_code := 'JAS-' || lpad(v_number, greatest(6, length(v_number)), '0');
    IF NOT EXISTS (SELECT 1 FROM djm.service_catalog WHERE upper(btrim(code)) = v_code) THEN RETURN v_code; END IF;
  END LOOP;
END;
$$;

ALTER TABLE djm.service_catalog
  ADD COLUMN category text,
  ADD COLUMN notes text,
  ADD COLUMN general_tariff numeric(18,2),
  ADD COLUMN general_confirmed_free boolean NOT NULL DEFAULT false,
  ADD COLUMN pricing_version integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT service_catalog_general_tariff_check CHECK (
    (general_tariff IS NULL AND NOT general_confirmed_free) OR
    (general_tariff IS NOT NULL AND general_tariff >= 0 AND general_tariff < 'Infinity'::numeric
      AND general_confirmed_free = (general_tariff = 0))
  );

-- Preserve legacy values and references. They have no evidence of Owner pricing approval.
INSERT INTO djm.audit_logs(action, entity_type, entity_id, before_data, after_data)
SELECT 'service_catalog_legacy_deactivated', 'service_catalog', id, to_jsonb(s), jsonb_build_object('is_active', false)
FROM djm.service_catalog s WHERE is_active;
UPDATE djm.service_catalog SET is_active = false WHERE is_active;
UPDATE djm.service_catalog SET code = djm.next_service_catalog_code() WHERE nullif(btrim(code), '') IS NULL;
ALTER TABLE djm.service_catalog ALTER COLUMN code SET NOT NULL,
  ALTER COLUMN code SET DEFAULT djm.next_service_catalog_code(), ALTER COLUMN is_active SET DEFAULT false;

CREATE TABLE djm.service_model_tariffs (
  service_id uuid NOT NULL REFERENCES djm.service_catalog(id) ON DELETE RESTRICT,
  model_id uuid NOT NULL REFERENCES djm.vehicle_models(id) ON DELETE RESTRICT,
  tariff numeric(18,2) NOT NULL CHECK (tariff >= 0 AND tariff < 'Infinity'::numeric),
  confirmed_free boolean NOT NULL CHECK (confirmed_free = (tariff = 0)),
  PRIMARY KEY (service_id, model_id)
);
ALTER TABLE djm.service_model_tariffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE djm.service_model_tariffs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE djm.service_catalog_code_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION djm.next_service_catalog_code() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION djm.service_catalog_summary(p_service djm.service_catalog) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', p_service.id, 'code', p_service.code, 'name', p_service.name,
    'category', p_service.category, 'active', p_service.is_active, 'general_tariff', p_service.general_tariff::text,
    'model_count', (SELECT count(*) FROM djm.service_model_tariffs WHERE service_id = p_service.id))
$$;

CREATE FUNCTION djm.service_catalog_detail(p_service djm.service_catalog, p_owner boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT djm.service_catalog_summary(p_service) || jsonb_build_object('notes', p_service.notes,
    'edit_version', CASE WHEN p_owner THEN p_service.pricing_version END, 'model_tariffs', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('model_id', m.id, 'model_name', m.name,
        'brand_name', b.name, 'model_active', (m.is_active AND b.is_active), 'tariff', t.tariff::text)
        ORDER BY b.name, m.name, m.id), '[]'::jsonb)
      FROM djm.service_model_tariffs t JOIN djm.vehicle_models m ON m.id = t.model_id
      JOIN djm.vehicle_brands b ON b.id = m.brand_id WHERE t.service_id = p_service.id
    ))
$$;

CREATE FUNCTION public.djm_list_service_catalog() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff() = 'owner';
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(djm.service_catalog_summary(s) ORDER BY lower(s.name), s.code), '[]'::jsonb)
    FROM djm.service_catalog s WHERE v_owner OR s.is_active);
END;
$$;

CREATE FUNCTION public.djm_get_service_catalog(p_service_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff() = 'owner';
BEGIN
  RETURN (SELECT djm.service_catalog_detail(s, v_owner) FROM djm.service_catalog s
    WHERE s.id = p_service_id AND (v_owner OR s.is_active));
END;
$$;

CREATE FUNCTION public.djm_resolve_service_tariff(p_service_id uuid, p_model_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_service djm.service_catalog; v_tariff numeric; v_source text;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_service FROM djm.service_catalog WHERE id = p_service_id AND is_active;
  IF FOUND AND EXISTS (SELECT 1 FROM djm.vehicle_models WHERE id = p_model_id) THEN
    SELECT tariff INTO v_tariff FROM djm.service_model_tariffs WHERE service_id = p_service_id AND model_id = p_model_id;
    IF FOUND THEN v_source := 'MODEL_SPECIFIC';
    ELSIF v_service.general_tariff IS NOT NULL THEN v_source := 'GENERAL'; v_tariff := v_service.general_tariff;
    END IF;
  END IF;
  RETURN jsonb_build_object('tariff', v_tariff::text, 'source', coalesce(v_source, 'UNAVAILABLE'),
    'pricing_reference', CASE WHEN v_source IS NOT NULL THEN jsonb_build_object('service_id', p_service_id,
      'model_id', CASE WHEN v_source = 'MODEL_SPECIFIC' THEN p_model_id END, 'version', v_service.pricing_version) END,
    'message', CASE WHEN v_source IS NULL THEN 'Harga Perlu Ditetapkan Owner' END);
END;
$$;

CREATE FUNCTION djm.valid_service_tariff(p_tariff numeric, p_confirmed_free boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(p_tariff >= 0 AND p_tariff < 10000000000000000 AND p_tariff = round(p_tariff, 2)
    AND p_confirmed_free = (p_tariff = 0), false)
$$;

CREATE FUNCTION public.djm_save_service_catalog(
  p_request_key uuid, p_service_id uuid, p_expected_version integer,
  p_name text, p_category text, p_notes text, p_active boolean,
  p_general_tariff numeric, p_general_confirmed_free boolean, p_model_tariffs jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'save_service_catalog';
  v_name text := nullif(btrim(p_name, E' \t\n\r'), '');
  v_category text := nullif(btrim(p_category, E' \t\n\r'), '');
  v_notes text := nullif(btrim(p_notes, E' \t\n\r'), '');
  v_models jsonb; v_model_ids uuid[]; v_before jsonb; v_result jsonb; v_service djm.service_catalog;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_request_key IS NULL OR v_name IS NULL OR length(v_name) > 120 OR v_name ~ '[[:cntrl:]]'
    OR v_category IS NULL OR length(v_category) > 80 OR v_category ~ '[[:cntrl:]]'
    OR length(v_notes) > 1000 OR p_active IS NULL
    OR (p_service_id IS NULL AND p_expected_version IS NOT NULL)
    OR (p_service_id IS NOT NULL AND (p_expected_version IS NULL OR p_expected_version < 1))
    OR (p_general_tariff IS NULL AND p_general_confirmed_free IS DISTINCT FROM false)
    OR (p_general_tariff IS NOT NULL AND NOT djm.valid_service_tariff(p_general_tariff, p_general_confirmed_free))
    OR jsonb_typeof(p_model_tariffs) IS DISTINCT FROM 'array' THEN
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
  IF p_active AND p_general_tariff IS NULL AND cardinality(v_model_ids) = 0 THEN
    RAISE EXCEPTION 'Tetapkan minimal satu tarif sebelum mengaktifkan jasa.' USING ERRCODE = '22023';
  END IF;

  v_result := djm.workshop_request(v_command, p_request_key, jsonb_build_array(p_service_id, p_expected_version,
    v_name, v_category, v_notes, p_active, p_general_tariff::numeric(18,2), p_general_confirmed_free, v_models));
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

  -- Lock newly selected canonical models and brands while validating their availability.
  IF EXISTS (
    SELECT 1 FROM unnest(v_model_ids) selected(id)
    WHERE NOT EXISTS (SELECT 1 FROM djm.service_model_tariffs t WHERE t.service_id = p_service_id AND t.model_id = selected.id)
      AND NOT EXISTS (SELECT 1 FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id = m.brand_id
        WHERE m.id = selected.id AND m.is_active AND b.is_active FOR SHARE OF m, b)
  ) THEN
    RAISE EXCEPTION 'Pilih model kendaraan yang masih aktif.' USING ERRCODE = '22023';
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

  v_result := djm.service_catalog_detail(v_service, true);
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (v_actor, CASE WHEN p_service_id IS NULL THEN 'service_catalog_created' ELSE 'service_catalog_updated' END,
    'service_catalog', v_service.id, v_before, v_result);
  UPDATE djm.command_requests SET result_payload = result_payload || jsonb_build_object('result', v_result), completed_at = clock_timestamp()
  WHERE actor_user_id = v_actor AND command_name = v_command AND request_key = p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION djm.service_catalog_summary(djm.service_catalog),
  djm.service_catalog_detail(djm.service_catalog, boolean), djm.valid_service_tariff(numeric, boolean)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_list_service_catalog(), public.djm_get_service_catalog(uuid),
  public.djm_resolve_service_tariff(uuid, uuid),
  public.djm_save_service_catalog(uuid, uuid, integer, text, text, text, boolean, numeric, boolean, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_service_catalog(), public.djm_get_service_catalog(uuid),
  public.djm_resolve_service_tariff(uuid, uuid),
  public.djm_save_service_catalog(uuid, uuid, integer, text, text, text, boolean, numeric, boolean, jsonb)
TO authenticated;

COMMIT;
