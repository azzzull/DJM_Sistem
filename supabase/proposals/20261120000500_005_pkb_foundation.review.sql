-- REVIEW ONLY. Keep outside supabase/migrations until approval.
-- Additive reads and an internal locking helper after the v1.1 schema.
-- Write commands remain gated by docs/contracts/PKB_API_PROPOSAL.md.
BEGIN;

-- Pencarian pelanggan difinalisasi di kandidat 009 Customer Management.

CREATE FUNCTION public.djm_find_vehicle_candidates(
  p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL, p_engine text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_plate text;
  v_chassis text;
  v_engine text;
  v_payload jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF greatest(pg_catalog.length(p_plate), pg_catalog.length(p_chassis), pg_catalog.length(p_engine)) > 64 THEN
    RAISE EXCEPTION 'Identitas kendaraan terlalu panjang' USING ERRCODE = '22023';
  END IF;
  v_plate := NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(p_plate, '[^[:alnum:]]', '', 'g')), '');
  v_chassis := NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(p_chassis, '[^[:alnum:]]', '', 'g')), '');
  v_engine := NULLIF(pg_catalog.upper(pg_catalog.regexp_replace(p_engine, '[^[:alnum:]]', '', 'g')), '');
  IF v_plate IS NULL AND v_chassis IS NULL AND v_engine IS NULL THEN
    RAISE EXCEPTION 'Isi minimal satu identitas kendaraan' USING ERRCODE = '22023';
  END IF;

  WITH matches AS (
    SELECT v.id, v.is_active,
      ARRAY[
        CASE WHEN v_plate IS NOT NULL AND (
          pg_catalog.upper(pg_catalog.regexp_replace(v.current_plate, '[^[:alnum:]]', '', 'g')) = v_plate
          OR EXISTS (
            SELECT 1 FROM djm.vehicle_plate_history p WHERE p.vehicle_id = v.id AND
            pg_catalog.upper(pg_catalog.regexp_replace(p.plate_number, '[^[:alnum:]]', '', 'g')) = v_plate
          )
        ) THEN 'plate' END,
        CASE WHEN v_chassis IS NOT NULL AND
          pg_catalog.upper(pg_catalog.regexp_replace(v.chassis_number, '[^[:alnum:]]', '', 'g')) = v_chassis
          THEN 'chassis' END,
        CASE WHEN v_engine IS NOT NULL AND (
          pg_catalog.upper(pg_catalog.regexp_replace(v.current_engine_number, '[^[:alnum:]]', '', 'g')) = v_engine
          OR EXISTS (
            SELECT 1 FROM djm.vehicle_engine_history e WHERE e.vehicle_id = v.id AND
            pg_catalog.upper(pg_catalog.regexp_replace(e.engine_number, '[^[:alnum:]]', '', 'g')) = v_engine
          )
        ) THEN 'engine' END
      ] AS signals
    FROM djm.vehicles v
  ), candidates AS (
    SELECT id, is_active, pg_catalog.array_remove(signals, NULL::text) AS matched_by
    FROM matches WHERE pg_catalog.cardinality(pg_catalog.array_remove(signals, NULL::text)) > 0
    ORDER BY id LIMIT 26
  ), page AS (
    SELECT * FROM candidates ORDER BY id LIMIT 25
  )
  SELECT pg_catalog.jsonb_build_object(
    'items', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'vehicle_id', id, 'is_active', is_active, 'matched_by', matched_by
    ) ORDER BY id), '[]'::jsonb),
    'has_more', (SELECT pg_catalog.count(*) FROM candidates) > 25
  ) INTO v_payload FROM page;

  RETURN v_payload;
END;
$$;
REVOKE ALL ON FUNCTION public.djm_find_vehicle_candidates(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_find_vehicle_candidates(text,text,text) TO authenticated;

-- Integrate inside a future vetted write RPC. Locks last until the outer transaction ends.
CREATE FUNCTION djm.lock_active_pkb_assignment(p_customer_id uuid, p_vehicle_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  PERFORM 1 FROM djm.vehicles v WHERE v.id = p_vehicle_id AND v.is_active FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM djm.vehicle_ownership_history o
    WHERE o.vehicle_id = p_vehicle_id AND o.customer_id = p_customer_id AND o.valid_to IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kendaraan tidak terhubung dengan pelanggan aktif yang dipilih' USING ERRCODE = '23514';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION djm.lock_active_pkb_assignment(uuid,uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
