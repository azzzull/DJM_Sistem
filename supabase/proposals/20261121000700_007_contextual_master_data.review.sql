-- REVIEW ONLY. Requires 001–004 and reviewed 005/006 for the candidate extension.
BEGIN;

CREATE FUNCTION djm.vehicle_catalog_name_key(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(p_name, '[[:space:]]+', ' ', 'g')))
$$;
REVOKE ALL ON FUNCTION djm.vehicle_catalog_name_key(text) FROM PUBLIC, anon, authenticated;

-- A normalization collision in existing rows aborts this draft. Resolve master records
-- explicitly while preserving the canonical IDs and model/vehicle references.
CREATE UNIQUE INDEX vehicle_brands_normalized_name_uq
  ON djm.vehicle_brands (djm.vehicle_catalog_name_key(name));
CREATE UNIQUE INDEX vehicle_models_normalized_name_uq
  ON djm.vehicle_models (brand_id, djm.vehicle_catalog_name_key(name));

-- Detail pelanggan difinalisasi di kandidat 009 Customer Management.

CREATE FUNCTION public.djm_create_vehicle_brand(p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_name text := pg_catalog.btrim(pg_catalog.regexp_replace(p_name, '[[:space:]]+', ' ', 'g'));
  v_brand djm.vehicle_brands%ROWTYPE;
BEGIN
  PERFORM djm.require_staff();
  IF v_name IS NULL OR pg_catalog.length(v_name) NOT BETWEEN 1 AND 100 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Nama merek tidak valid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO djm.vehicle_brands(name) VALUES(v_name)
    ON CONFLICT (djm.vehicle_catalog_name_key(name)) DO NOTHING RETURNING * INTO v_brand;
  IF FOUND THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
      VALUES((SELECT auth.uid()),'vehicle_brand_created','vehicle_brand',v_brand.id);
  ELSE
    SELECT * INTO v_brand FROM djm.vehicle_brands b
      WHERE djm.vehicle_catalog_name_key(b.name) = djm.vehicle_catalog_name_key(v_name) AND b.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Merek nonaktif atau konflik katalog' USING ERRCODE = '23505'; END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('id',v_brand.id,'name',v_brand.name);
END; $$;

CREATE FUNCTION public.djm_create_vehicle_model(p_brand_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_name text := pg_catalog.btrim(pg_catalog.regexp_replace(p_name, '[[:space:]]+', ' ', 'g'));
  v_model djm.vehicle_models%ROWTYPE;
BEGIN
  PERFORM djm.require_staff();
  IF v_name IS NULL OR pg_catalog.length(v_name) NOT BETWEEN 1 AND 100 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Nama model tidak valid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM djm.vehicle_brands b WHERE b.id = p_brand_id AND b.is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Merek tidak ditemukan atau nonaktif' USING ERRCODE = '22023'; END IF;
  INSERT INTO djm.vehicle_models(brand_id,name) VALUES(p_brand_id,v_name)
    ON CONFLICT (brand_id, djm.vehicle_catalog_name_key(name)) DO NOTHING RETURNING * INTO v_model;
  IF FOUND THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
      VALUES((SELECT auth.uid()),'vehicle_model_created','vehicle_model',v_model.id,pg_catalog.jsonb_build_object('brand_id',p_brand_id));
  ELSE
    SELECT * INTO v_model FROM djm.vehicle_models m WHERE m.brand_id = p_brand_id
      AND djm.vehicle_catalog_name_key(m.name) = djm.vehicle_catalog_name_key(v_name) AND m.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Model nonaktif atau konflik katalog' USING ERRCODE = '23505'; END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('id',v_model.id,'name',v_model.name);
END; $$;

-- Enrich the candidate result without allowing access to prior owners.
CREATE FUNCTION public.djm_review_vehicle_candidates(
  p_customer_id uuid, p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_result jsonb;
  v_items jsonb;
  v_plate text := NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(p_plate,'[^[:alnum:]]','','g')), '');
BEGIN
  PERFORM djm.require_staff();
  v_result := public.djm_find_vehicle_candidates(p_customer_id, p_plate, p_chassis, p_engine);
  SELECT COALESCE(pg_catalog.jsonb_agg(item.value || pg_catalog.jsonb_build_object('matched_historical_plate',
    v_plate IS NOT NULL AND EXISTS (
      SELECT 1 FROM djm.vehicle_plate_history h
      WHERE h.vehicle_id = (item.value->>'vehicle_id')::uuid AND h.valid_to IS NOT NULL
        AND pg_catalog.upper(pg_catalog.regexp_replace(h.plate_number,'[^[:alnum:]]','','g')) = v_plate
    )
  ) ORDER BY item.ordinality), '[]'::jsonb) INTO v_items
  FROM pg_catalog.jsonb_array_elements(v_result->'items') WITH ORDINALITY AS item(value, ordinality);
  RETURN pg_catalog.jsonb_build_object('items',v_items,'has_more',v_result->'has_more');
END; $$;

REVOKE ALL ON FUNCTION public.djm_create_vehicle_brand(text), public.djm_create_vehicle_model(uuid,text),
  public.djm_review_vehicle_candidates(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
-- Grants are intentionally deferred until role/privacy review and database tests pass.
COMMIT;
