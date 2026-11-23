BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF pg_catalog.to_regprocedure('public.djm_list_mechanics(text,text,integer,integer)') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid = 'djm.mechanic_assignments'::regclass
        AND t.tgname = 'djm_active_mechanic_assignment' AND t.tgenabled IN ('O','A')
    ) THEN
    RAISE EXCEPTION 'P3-01 memerlukan migration 015 dan penjagaan mekanik aktif.';
  END IF;
END $$;

ALTER TABLE djm.service_orders
  ADD COLUMN handover_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN entrusted_items text[] NOT NULL DEFAULT '{}';

-- Bind to pgcrypto where installed. Five bits select uniformly from 32 symbols.
DO $$
DECLARE v_crypto_schema name;
BEGIN
  SELECT n.nspname INTO STRICT v_crypto_schema
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pgcrypto';
  EXECUTE pg_catalog.format($definition$
    CREATE FUNCTION djm.generate_pkb_number() RETURNS text
    LANGUAGE sql VOLATILE SET search_path = ''
    RETURN (
      WITH entropy AS MATERIALIZED (SELECT %I.gen_random_bytes(8) AS bytes)
      SELECT 'PKB-' || pg_catalog.string_agg(
        pg_catalog.substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (pg_catalog.get_byte(e.bytes, i) & 31) + 1, 1),
        '' ORDER BY i)
      FROM entropy e CROSS JOIN pg_catalog.generate_series(0, 7) AS positions(i)
    )
  $definition$, v_crypto_schema);
END $$;
REVOKE ALL ON FUNCTION djm.generate_pkb_number() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER protect_service_order_number AFTER UPDATE ON djm.service_orders
  FOR EACH ROW WHEN (OLD.order_number IS DISTINCT FROM NEW.order_number)
  EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER retain_service_order_numbers BEFORE DELETE OR TRUNCATE ON djm.service_orders
  FOR EACH STATEMENT EXECUTE FUNCTION djm.reject_history_mutation();

CREATE FUNCTION public.djm_create_service_order(
  p_request_key uuid, p_customer_id uuid, p_vehicle_id uuid, p_checked_in_at timestamptz,
  p_odometer_km integer DEFAULT NULL, p_complaint text DEFAULT NULL, p_note text DEFAULT NULL,
  p_handover_requested boolean DEFAULT false, p_mechanic_ids uuid[] DEFAULT '{}',
  p_entrusted_items text[] DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid;
  v_command constant text := 'create_service_order';
  v_complaint text := coalesce(pg_catalog.btrim(p_complaint),'');
  v_note text := nullif(pg_catalog.btrim(p_note),'');
  v_mechanics uuid[];
  v_items text[];
  v_fingerprint text;
  v_previous jsonb;
  v_result jsonb;
  v_order_id uuid;
  v_number text;
BEGIN
  PERFORM djm.require_staff();
  v_actor := auth.uid();
  IF p_request_key IS NULL OR p_customer_id IS NULL OR p_vehicle_id IS NULL
    OR p_checked_in_at IS NULL OR NOT pg_catalog.isfinite(p_checked_in_at)
    OR extract(year FROM p_checked_in_at AT TIME ZONE 'Asia/Jakarta') NOT BETWEEN 1 AND 9999
    OR p_odometer_km < 0 OR p_handover_requested IS NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_mechanic_ids) id WHERE id IS NULL)
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_entrusted_items) item
      WHERE item IS NULL OR pg_catalog.btrim(item) = '') THEN
    RAISE EXCEPTION 'Data check-in PKB tidak valid.' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(pg_catalog.array_agg(DISTINCT id ORDER BY id), '{}') INTO v_mechanics
    FROM pg_catalog.unnest(p_mechanic_ids) id;
  SELECT coalesce(pg_catalog.array_agg(pg_catalog.btrim(item) ORDER BY ordinal), '{}') INTO v_items
    FROM pg_catalog.unnest(p_entrusted_items) WITH ORDINALITY AS items(item, ordinal);
  IF NOT p_handover_requested AND pg_catalog.cardinality(v_items) > 0 THEN
    RAISE EXCEPTION 'Barang titipan memerlukan indikator kendaraan dititipkan.' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(p_customer_id, p_vehicle_id, p_checked_in_at AT TIME ZONE 'UTC',
      p_odometer_km, v_complaint, v_note, p_handover_requested, v_mechanics, v_items)::text, 'UTF8')), 'hex');
  INSERT INTO djm.command_requests(actor_user_id, command_name, request_key)
    VALUES (v_actor, v_command, p_request_key) ON CONFLICT (actor_user_id, command_name, request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Kunci simpan sudah dipakai untuk data PKB berbeda.'
        USING ERRCODE = '22023', DETAIL = 'pkb_request_mismatch';
    END IF;
    RETURN v_previous->'result';
  END IF;

  PERFORM 1 FROM djm.vehicles v WHERE v.id = p_vehicle_id AND v.is_active FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE = '23514', DETAIL = 'pkb_vehicle_inactive';
  END IF;
  -- 013 locks the vehicle first. 009 takes a table lock before locking the customer.
  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM djm.customers c WHERE c.id = p_customer_id AND c.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif.' USING ERRCODE = '23514', DETAIL = 'pkb_customer_inactive';
  END IF;
  PERFORM 1 FROM djm.vehicle_ownership_history o
    WHERE o.vehicle_id = p_vehicle_id AND o.customer_id = p_customer_id AND o.valid_to IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kendaraan tidak lagi terhubung dengan pelanggan yang dipilih.'
      USING ERRCODE = '23514', DETAIL = 'pkb_ownership_changed';
  END IF;

  FOR v_attempt IN 1..8 LOOP
    v_number := djm.generate_pkb_number();
    INSERT INTO djm.service_orders(order_number, customer_id, vehicle_id, current_status, checked_in_at,
      odometer_km, complaint, note, handover_requested, entrusted_items, created_by)
    VALUES (v_number, p_customer_id, p_vehicle_id, 'received', p_checked_in_at,
      p_odometer_km, v_complaint, v_note, p_handover_requested, v_items, v_actor)
    ON CONFLICT (order_number) DO NOTHING RETURNING id INTO v_order_id;
    EXIT WHEN FOUND;
  END LOOP;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'Nomor PKB belum dapat diterbitkan. Ulangi simpan.'
      USING ERRCODE = '40001';
  END IF;

  -- Trigger 015 locks each active mechanic until commit, in the supplied UUID order.
  BEGIN
    INSERT INTO djm.mechanic_assignments(service_order_id, mechanic_id, assigned_by)
      SELECT v_order_id, id, v_actor FROM pg_catalog.unnest(v_mechanics) id ORDER BY id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'Salah satu mekanik yang dipilih sudah tidak aktif.'
      USING ERRCODE = '23514', DETAIL = 'pkb_mechanic_inactive';
  END;
  INSERT INTO djm.service_status_events(service_order_id, next_status, changed_by)
    VALUES (v_order_id, 'received', v_actor);
  v_result := pg_catalog.jsonb_build_object('pkb_id', v_order_id, 'order_number', v_number, 'status', 'received');
  INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (v_actor, 'service_order_created', 'service_order', v_order_id,
      v_result || pg_catalog.jsonb_build_object('customer_id', p_customer_id, 'vehicle_id', p_vehicle_id,
        'handover_requested', p_handover_requested, 'mechanic_ids', v_mechanics));
  UPDATE djm.command_requests r
    SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
      completed_at = pg_catalog.clock_timestamp()
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

-- Explicit read projection shared by the detail and staff list.
CREATE VIEW djm.pkb_summaries AS
SELECT s.id, s.order_number, s.current_status AS status, s.checked_in_at, s.handover_requested,
  c.name AS customer, v.current_plate AS plate,
  nullif(pg_catalog.concat_ws(' ', coalesce(b.name,v.make), coalesce(m.name,v.model)), '') AS vehicle
FROM djm.service_orders s
JOIN djm.customers c ON c.id = s.customer_id
JOIN djm.vehicles v ON v.id = s.vehicle_id
LEFT JOIN djm.vehicle_brands b ON b.id = v.brand_id
LEFT JOIN djm.vehicle_models m ON m.id = v.model_id;
REVOKE ALL ON djm.pkb_summaries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.djm_get_service_order(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.to_jsonb(p) || pg_catalog.jsonb_build_object(
    'odometer_km', s.odometer_km, 'complaint', s.complaint, 'note', s.note,
    'entrusted_items', s.entrusted_items, 'created_by_name', staff.full_name,
    'mechanics', (SELECT coalesce(pg_catalog.jsonb_agg(m.name ORDER BY m.name, m.id), '[]')
      FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
      WHERE a.service_order_id = s.id AND a.unassigned_at IS NULL)
  ) INTO v_result
  FROM djm.pkb_summaries p JOIN djm.service_orders s ON s.id = p.id
  LEFT JOIN djm.staff_profiles staff ON staff.user_id = s.created_by
  WHERE p.id = p_pkb_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_list_pkb(p_query text DEFAULT '', p_status text DEFAULT '',
  p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb; v_query text := pg_catalog.lower(pg_catalog.btrim(p_query));
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset < 0
    OR v_query IS NULL OR p_status IS NULL
    OR p_status NOT IN ('','received','diagnosing','awaiting_customer_approval','approved',
      'in_progress','waiting_parts','on_hold','quality_check','ready_for_pickup','completed','cancelled') THEN
    RAISE EXCEPTION 'Filter daftar PKB tidak valid.' USING ERRCODE = '22023';
  END IF;
  WITH matched AS (
    SELECT p.* FROM djm.pkb_summaries p
    WHERE (p_status = '' OR p.status = p_status) AND (v_query = '' OR pg_catalog.strpos(
      pg_catalog.lower(pg_catalog.concat_ws(' ',p.order_number,p.plate,p.customer)), v_query) > 0)
  ), page AS (
    SELECT m.* FROM matched m ORDER BY m.checked_in_at DESC, m.id DESC LIMIT p_limit OFFSET p_offset
  )
  SELECT pg_catalog.jsonb_build_object('total', (SELECT pg_catalog.count(*) FROM matched),
    'items', coalesce(pg_catalog.jsonb_agg(p ORDER BY p.checked_in_at DESC, p.id DESC), '[]'))
  INTO v_result FROM page p;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_create_service_order(uuid,uuid,uuid,timestamptz,integer,text,text,boolean,uuid[],text[]),
  public.djm_get_service_order(uuid), public.djm_list_pkb(text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_create_service_order(uuid,uuid,uuid,timestamptz,integer,text,text,boolean,uuid[],text[]),
  public.djm_get_service_order(uuid), public.djm_list_pkb(text,text,integer,integer) TO authenticated;

COMMIT;
