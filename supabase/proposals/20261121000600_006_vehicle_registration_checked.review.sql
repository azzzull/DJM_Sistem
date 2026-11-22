-- REVIEW ONLY. Depends on the reviewed 005 proposal. Do not apply directly.
-- Requires independent candidate 008 to revoke legacy registration before deploying this proposal.
BEGIN;

DO $$
BEGIN
  IF has_function_privilege('anon','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Terapkan mitigasi 008 sebelum meninjau deployment registrasi yang diperiksa.';
  END IF;
END;
$$;

CREATE FUNCTION public.djm_find_vehicle_candidates(
  p_customer_id uuid, p_plate text DEFAULT NULL,
  p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_matches jsonb;
  v_items jsonb;
  v_plate text := NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(p_plate, '[^[:alnum:]]', '', 'g')), '');
BEGIN
  PERFORM djm.require_staff();
  IF NOT EXISTS (SELECT 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active) THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE = '22023';
  END IF;

  -- 005 matches current and historic plate/engine, plus verified and unverified chassis.
  v_matches := public.djm_find_vehicle_candidates(p_plate, p_chassis, p_engine);
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'vehicle_id', v.id,
    'is_active', v.is_active,
    'matched_by', candidate.value->'matched_by',
    'ownership', CASE
      WHEN o.customer_id = p_customer_id THEN 'same_customer'
      WHEN o.customer_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM djm.vehicle_ownership_history history
        WHERE history.vehicle_id = v.id AND history.customer_id <> p_customer_id
      ) THEN 'other_customer'
      ELSE 'unknown'
    END,
    'plate', v.current_plate,
    'brand', COALESCE(b.name, v.make),
    'model', COALESCE(m.name, v.model),
    'chassis_suffix', NULLIF(pg_catalog.right(pg_catalog.regexp_replace(v.chassis_number, '[^[:alnum:]]', '', 'g'), 4), ''),
    'engine_suffix', NULLIF(pg_catalog.right(pg_catalog.regexp_replace(v.current_engine_number, '[^[:alnum:]]', '', 'g'), 4), ''),
    'verified_chassis', v.chassis_verified AND (candidate.value->'matched_by') ? 'chassis',
    'plate_differs', v_plate IS NOT NULL AND v.current_plate IS NOT NULL AND
      v_plate <> pg_catalog.upper(pg_catalog.regexp_replace(v.current_plate, '[^[:alnum:]]', '', 'g'))
  ) ORDER BY v.id), '[]'::jsonb) INTO v_items
  FROM pg_catalog.jsonb_array_elements(v_matches->'items') AS candidate(value)
  JOIN djm.vehicles v ON v.id = (candidate.value->>'vehicle_id')::uuid
  LEFT JOIN djm.vehicle_ownership_history o ON o.vehicle_id = v.id AND o.valid_to IS NULL
  LEFT JOIN djm.vehicle_brands b ON b.id = v.brand_id
  LEFT JOIN djm.vehicle_models m ON m.id = v.model_id;
  RETURN pg_catalog.jsonb_build_object('items', v_items, 'has_more', v_matches->'has_more');
END;
$$;

REVOKE ALL ON FUNCTION public.djm_find_vehicle_candidates(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_find_vehicle_candidates(uuid,text,text,text) TO authenticated;

CREATE FUNCTION public.djm_register_vehicle_checked(
  p_customer_id uuid, p_brand_id uuid, p_request_key uuid,
  p_model_id uuid DEFAULT NULL, p_plate text DEFAULT NULL,
  p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL,
  p_year integer DEFAULT NULL, p_color text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_command constant text := 'register_vehicle_checked';
  v_plate text := NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(pg_catalog.btrim(p_plate), ' +', ' ', 'g')), '');
  v_chassis text := NULLIF(pg_catalog.upper(pg_catalog.btrim(p_chassis)), '');
  v_engine text := NULLIF(pg_catalog.upper(pg_catalog.btrim(p_engine)), '');
  v_color text := NULLIF(pg_catalog.btrim(p_color), '');
  v_payload jsonb;
  v_previous jsonb;
  v_result jsonb;
  v_candidates jsonb;
  v_fingerprint text;
BEGIN
  PERFORM djm.require_staff();
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Registrasi kendaraan memerlukan READ COMMITTED' USING ERRCODE = '25001';
  END IF;

  IF p_request_key IS NULL OR p_customer_id IS NULL OR p_brand_id IS NULL OR
      (p_year IS NOT NULL AND p_year NOT BETWEEN 1900 AND 2200) OR
      (v_color IS NOT NULL AND (pg_catalog.length(v_color) > 60 OR v_color ~ '[[:cntrl:]]')) OR
      (v_plate IS NOT NULL AND (pg_catalog.length(v_plate) > 24 OR v_plate !~ '^[A-Z0-9 -]+$' OR v_plate !~ '[A-Z0-9]')) OR
      (v_chassis IS NOT NULL AND (pg_catalog.length(v_chassis) > 64 OR v_chassis !~ '^[A-Z0-9 -]+$' OR v_chassis !~ '[A-Z0-9]')) OR
      (v_engine IS NOT NULL AND (pg_catalog.length(v_engine) > 64 OR v_engine !~ '^[A-Z0-9 -]+$' OR v_engine !~ '[A-Z0-9]')) OR
      (v_plate IS NULL AND v_chassis IS NULL AND v_engine IS NULL) THEN
    RAISE EXCEPTION 'Data registrasi kendaraan tidak valid' USING ERRCODE = '22023';
  END IF;

  v_payload := pg_catalog.jsonb_build_array(
    p_customer_id, p_brand_id, p_model_id, v_plate, v_chassis, v_engine, p_year, v_color
  );
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_payload::text, 'UTF8')), 'hex');

  INSERT INTO djm.command_requests(actor_user_id, command_name, request_key)
    VALUES (v_actor, v_command, p_request_key)
    ON CONFLICT (actor_user_id, command_name, request_key) DO NOTHING;
  SELECT r.result_payload INTO v_previous FROM djm.command_requests r
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key
    FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request key sudah digunakan untuk data yang berbeda' USING ERRCODE = '22023';
    END IF;
    RETURN v_previous->'result';
  END IF;

  -- Coarse writer serialization is deliberate for this review draft. Audit lock order,
  -- contention, and deadlock retries against transfer/plate/engine commands before rollout.
  LOCK TABLE djm.vehicles, djm.vehicle_ownership_history, djm.vehicle_plate_history,
    djm.vehicle_engine_history IN SHARE ROW EXCLUSIVE MODE;

  PERFORM 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM djm.vehicle_brands b WHERE b.id = p_brand_id AND b.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Merek kendaraan tidak valid' USING ERRCODE = '22023';
  END IF;
  IF p_model_id IS NOT NULL THEN
    PERFORM 1 FROM djm.vehicle_models m
      WHERE m.id = p_model_id AND m.brand_id = p_brand_id AND m.is_active FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Model tidak sesuai dengan merek kendaraan' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_candidates := public.djm_find_vehicle_candidates(p_customer_id, v_plate, v_chassis, v_engine);
  IF pg_catalog.jsonb_array_length(v_candidates->'items') > 0 OR (v_candidates->>'has_more')::boolean THEN
    v_result := pg_catalog.jsonb_build_object('status', 'conflict', 'candidates', v_candidates);
  ELSE
    v_result := pg_catalog.jsonb_build_object('status', 'registered') ||
      public.djm_register_vehicle(p_customer_id, p_brand_id, p_model_id, v_plate, v_chassis, v_engine, p_year, v_color);
  END IF;

  UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object(
    'fingerprint', v_fingerprint, 'result', v_result
  ), completed_at = pg_catalog.now()
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

-- The checked command owner must still be able to invoke the legacy function internally.
REVOKE ALL ON FUNCTION public.djm_register_vehicle_checked(uuid,uuid,uuid,uuid,text,text,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_register_vehicle_checked(uuid,uuid,uuid,uuid,text,text,text,integer,text) TO authenticated;

COMMIT;
