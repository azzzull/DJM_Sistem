BEGIN;

DO $$
BEGIN
  IF pg_catalog.has_function_privilege('anon','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Akses registrasi kendaraan lama belum dicabut';
  END IF;
END;
$$;

-- Keep the same normalization as the expressions indexed in 001.
CREATE FUNCTION djm.normalize_vehicle_identity(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(p_value, '[^[:alnum:]]', '', 'g')), '');
$$;

CREATE FUNCTION djm.validate_vehicle_identifier(p_value text, p_max_length integer)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v_value text := NULLIF(pg_catalog.btrim(p_value), '');
BEGIN
  IF v_value IS NULL THEN RETURN NULL; END IF;
  IF pg_catalog.length(v_value) > p_max_length OR (v_value COLLATE pg_catalog."C") !~ '^[A-Za-z0-9 -]+$'
     OR djm.normalize_vehicle_identity(v_value) IS NULL THEN
    RAISE EXCEPTION 'Format identitas kendaraan tidak valid' USING ERRCODE = '22023';
  END IF;
  RETURN pg_catalog.upper(pg_catalog.regexp_replace(v_value, ' +', ' ', 'g'));
END;
$$;

CREATE INDEX vehicles_chassis_lookup_idx ON djm.vehicles(djm.normalize_vehicle_identity(chassis_number));
CREATE INDEX vehicle_plate_history_lookup_idx ON djm.vehicle_plate_history(djm.normalize_vehicle_identity(plate_number));
CREATE INDEX vehicle_engine_history_lookup_idx ON djm.vehicle_engine_history(djm.normalize_vehicle_identity(engine_number));

CREATE FUNCTION djm.prevent_vehicle_id_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'ID kendaraan bersifat permanen' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER vehicles_preserve_id AFTER UPDATE ON djm.vehicles
FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id) EXECUTE FUNCTION djm.prevent_vehicle_id_change();

-- Internal candidate lookup. Classification covers the full match set before projection.
CREATE FUNCTION djm.vehicle_candidate_page(p_customer_id uuid, p_plate text, p_chassis text, p_engine text)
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
    SELECT s.*, v.is_active, v.current_plate, v.chassis_number, v.current_engine_number,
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

CREATE FUNCTION public.djm_find_vehicle_candidates(
  p_customer_id uuid, p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_plate text; v_chassis text; v_engine text;
BEGIN
  PERFORM djm.require_staff();
  IF NOT EXISTS (SELECT 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active) THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE = '22023';
  END IF;
  v_plate := djm.normalize_vehicle_identity(djm.validate_vehicle_identifier(p_plate, 24));
  v_chassis := djm.normalize_vehicle_identity(djm.validate_vehicle_identifier(p_chassis, 64));
  v_engine := djm.normalize_vehicle_identity(djm.validate_vehicle_identifier(p_engine, 64));
  IF v_plate IS NULL AND v_chassis IS NULL AND v_engine IS NULL THEN
    RAISE EXCEPTION 'Isi minimal satu identitas kendaraan' USING ERRCODE = '22023';
  END IF;
  RETURN djm.vehicle_candidate_page(p_customer_id, v_plate, v_chassis, v_engine);
END;
$$;

CREATE FUNCTION public.djm_register_vehicle_checked(
  p_customer_id uuid, p_brand_id uuid, p_request_key uuid, p_model_id uuid DEFAULT NULL,
  p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL,
  p_year integer DEFAULT NULL, p_color text DEFAULT NULL, p_identity_confirmed boolean DEFAULT false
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
    pg_catalog.jsonb_build_array(p_customer_id, p_brand_id, p_model_id, v_plate, v_chassis, v_engine,
      p_year, v_color, v_chassis IS NOT NULL OR v_engine IS NOT NULL)::text, 'UTF8')), 'hex');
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

  v_candidates := djm.vehicle_candidate_page(p_customer_id, v_plate_key, v_chassis_key, v_engine_key);
  IF v_candidates->>'classification' = 'clear' AND (v_candidates->>'total_matches')::bigint = 0
     AND (v_candidates->>'has_more')::boolean = false THEN
    INSERT INTO djm.vehicles(current_plate, chassis_number, chassis_verified, current_engine_number,
      brand_id, model_id, make, model, production_year, color)
    VALUES (v_plate, v_chassis, v_chassis IS NOT NULL, v_engine, p_brand_id, p_model_id, v_brand, v_model, p_year, v_color)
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
        'model_id', p_model_id, 'request_key', p_request_key, 'chassis_confirmed', v_chassis IS NOT NULL,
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

CREATE FUNCTION public.djm_list_vehicles(
  p_query text DEFAULT '', p_status text DEFAULT 'all', p_sort text DEFAULT 'plate_asc',
  p_limit integer DEFAULT 20, p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_query text := pg_catalog.btrim(COALESCE(p_query, '')); v_key text; v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF pg_catalog.length(v_query) > 120 OR COALESCE(p_status, '') NOT IN ('all', 'active', 'inactive')
     OR COALESCE(p_sort, '') NOT IN ('plate_asc', 'plate_desc', 'year_desc')
     OR COALESCE(p_limit, 0) NOT BETWEEN 1 AND 50 OR COALESCE(p_offset, -1) < 0 THEN
    RAISE EXCEPTION 'Filter daftar kendaraan tidak valid' USING ERRCODE = '22023';
  END IF;
  v_key := djm.normalize_vehicle_identity(v_query);
  WITH matches AS (
    SELECT v.id AS vehicle_id, v.current_plate AS plate, COALESCE(b.name, v.make) AS brand,
      COALESCE(m.name, v.model) AS model, v.production_year AS year, v.is_active, c.name AS owner_name
    FROM djm.vehicles v
    LEFT JOIN djm.vehicle_brands b ON b.id = v.brand_id
    LEFT JOIN djm.vehicle_models m ON m.id = v.model_id
    LEFT JOIN djm.vehicle_ownership_history o ON o.vehicle_id = v.id AND o.valid_to IS NULL
    LEFT JOIN djm.customers c ON c.id = o.customer_id
    WHERE (p_status = 'all' OR v.is_active = (p_status = 'active'))
      AND (v_query = '' OR pg_catalog.strpos(pg_catalog.lower(pg_catalog.concat_ws(' ',
        COALESCE(b.name, v.make), COALESCE(m.name, v.model))), pg_catalog.lower(v_query)) > 0
        OR (v_key IS NOT NULL AND (
          pg_catalog.strpos(djm.normalize_vehicle_identity(v.current_plate), v_key) > 0
          OR pg_catalog.strpos(djm.normalize_vehicle_identity(v.chassis_number), v_key) > 0)))
  ), page AS (
    SELECT matches.*, pg_catalog.row_number() OVER (
      ORDER BY CASE WHEN p_sort = 'plate_asc' THEN plate END ASC NULLS LAST,
        CASE WHEN p_sort = 'plate_desc' THEN plate END DESC NULLS LAST,
        CASE WHEN p_sort = 'year_desc' THEN year END DESC NULLS LAST, vehicle_id
    ) AS position FROM matches ORDER BY position LIMIT p_limit OFFSET p_offset
  )
  SELECT pg_catalog.jsonb_build_object('total', (SELECT pg_catalog.count(*) FROM matches),
    'items', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page) - 'position' ORDER BY position) FROM page), '[]'::jsonb))
    INTO v_result;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_get_vehicle_detail(p_vehicle_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.jsonb_build_object('vehicle_id', v.id, 'plate', v.current_plate,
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

REVOKE ALL ON FUNCTION djm.normalize_vehicle_identity(text), djm.validate_vehicle_identifier(text,integer),
  djm.prevent_vehicle_id_change(), djm.vehicle_candidate_page(uuid,text,text,text)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.djm_find_vehicle_candidates(uuid,text,text,text),
  public.djm_register_vehicle_checked(uuid,uuid,uuid,uuid,text,text,text,integer,text,boolean),
  public.djm_list_vehicles(text,text,text,integer,integer), public.djm_get_vehicle_detail(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.djm_find_vehicle_candidates(uuid,text,text,text),
  public.djm_register_vehicle_checked(uuid,uuid,uuid,uuid,text,text,text,integer,text,boolean),
  public.djm_list_vehicles(text,text,text,integer,integer), public.djm_get_vehicle_detail(uuid) TO authenticated;

COMMIT;
