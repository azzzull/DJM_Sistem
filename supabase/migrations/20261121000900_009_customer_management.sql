-- Candidate P2-01. Apply to the verified 001–004 baseline after the separate vehicle hardening.
BEGIN;

DO $$
BEGIN
  IF has_function_privilege('anon','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Terapkan mitigasi registrasi kendaraan sebelum Customer Management';
  END IF;
  IF to_regprocedure('public.djm_search_customers(text,integer,integer)') IS NOT NULL
    OR to_regprocedure('public.djm_get_customer_detail(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Ditemukan RPC draft pelanggan. Rekonsiliasi deployment sebelum melanjutkan.';
  END IF;
END;
$$;

ALTER TABLE djm.customers ADD COLUMN row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0);

CREATE FUNCTION djm.bump_customer_version() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  NEW.updated_at := pg_catalog.clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER djm_customer_version BEFORE UPDATE ON djm.customers
  FOR EACH ROW EXECUTE FUNCTION djm.bump_customer_version();

-- The existing oil follow-up RPC can reactivate an opted-out schedule.
CREATE FUNCTION djm.require_active_reminder_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.reminder_enabled AND NEW.contact_customer_id IS NOT NULL THEN
    PERFORM 1 FROM djm.customers WHERE id=NEW.contact_customer_id AND is_active FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kontak pengingat harus pelanggan aktif.' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER djm_active_reminder_contact BEFORE INSERT OR UPDATE OF reminder_enabled,contact_customer_id
  ON djm.maintenance_schedules FOR EACH ROW EXECUTE FUNCTION djm.require_active_reminder_contact();

-- NULL represents empty or an unrecognized legacy format. We never rewrite historical rows.
CREATE FUNCTION djm.customer_phone_key(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT CASE
    WHEN digits ~ '^0[1-9][0-9]*$' THEN '62' || pg_catalog.substr(digits,2)
    WHEN digits ~ '^62[1-9][0-9]*$' THEN digits
  END
  FROM (SELECT pg_catalog.regexp_replace(p_value,'[^0-9]','','g') AS digits) d
  WHERE p_value ~ '^[[:space:]]*\+?[0-9() .-]+[[:space:]]*$'
    AND (pg_catalog.left(pg_catalog.btrim(p_value),1) <> '+' OR digits LIKE '62%')
$$;

CREATE FUNCTION djm.customer_name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(p_name,'[[:space:]]+',' ','g')))
$$;

CREATE INDEX customers_duplicate_name_idx ON djm.customers (djm.customer_name_key(name));
CREATE INDEX customers_phone_key_idx ON djm.customers (djm.customer_phone_key(phone));
CREATE INDEX customers_whatsapp_key_idx ON djm.customers (djm.customer_phone_key(whatsapp_phone));

CREATE FUNCTION djm.clean_customer(p_name text, p_phone text, p_whatsapp_phone text, p_address text, p_note text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_name text := pg_catalog.btrim(pg_catalog.regexp_replace(p_name,'[[:space:]]+',' ','g'));
  v_phone text := djm.customer_phone_key(p_phone);
  v_whatsapp text := djm.customer_phone_key(p_whatsapp_phone);
  v_address text := NULLIF(pg_catalog.btrim(p_address),'');
  v_note text := NULLIF(pg_catalog.btrim(p_note),'');
BEGIN
  IF v_name IS NULL OR pg_catalog.length(v_name) NOT BETWEEN 1 AND 120 OR v_name ~ '[[:cntrl:]]'
    OR pg_catalog.length(v_address) > 250 OR pg_catalog.length(v_note) > 500 THEN
    RAISE EXCEPTION 'Periksa nama, alamat, dan catatan pelanggan' USING ERRCODE = '22023';
  END IF;
  IF (NULLIF(pg_catalog.btrim(p_phone),'') IS NOT NULL AND
      (pg_catalog.length(p_phone) > 32 OR v_phone IS NULL OR v_phone !~ '^62[1-9][0-9]{6,12}$'))
    OR (NULLIF(pg_catalog.btrim(p_whatsapp_phone),'') IS NOT NULL AND
      (pg_catalog.length(p_whatsapp_phone) > 32 OR v_whatsapp IS NULL OR v_whatsapp !~ '^62[1-9][0-9]{6,12}$')) THEN
    RAISE EXCEPTION 'Nomor telepon atau WhatsApp Indonesia tidak valid' USING ERRCODE = '22023';
  END IF;
  RETURN pg_catalog.jsonb_build_object('name',v_name,'phone','+'||v_phone,'whatsapp_phone','+'||v_whatsapp,'address',v_address,'note',v_note);
END;
$$;

CREATE FUNCTION djm.customer_detail(p_customer djm.customers) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object('id',p_customer.id,'name',p_customer.name,'phone',p_customer.phone,
    'whatsapp_phone',p_customer.whatsapp_phone,'address',p_customer.address,'note',p_customer.note,
    'is_active',p_customer.is_active,'row_version',p_customer.row_version,'updated_at',p_customer.updated_at)
$$;

REVOKE ALL ON FUNCTION djm.bump_customer_version(), djm.customer_phone_key(text), djm.customer_name_key(text),
  djm.clean_customer(text,text,text,text,text), djm.customer_detail(djm.customers),
  djm.require_active_reminder_contact() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.djm_search_customers(p_query text,p_limit integer DEFAULT 20,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_query text := djm.customer_name_key(p_query);
  v_phone text := djm.customer_phone_key(p_query);
  v_digits text := pg_catalog.regexp_replace(p_query,'[^0-9]','','g');
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF v_query IS NULL OR pg_catalog.length(v_query) NOT BETWEEN 2 AND 100 OR
    p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Kueri atau halaman pelanggan tidak valid' USING ERRCODE = '22023';
  END IF;
  IF v_query !~ '^\+?[0-9() .-]+$' OR pg_catalog.length(v_digits) < 3 THEN v_digits := NULL; END IF;
  WITH matches AS (
    SELECT c.id,c.name,COALESCE(NULLIF(pg_catalog.btrim(c.whatsapp_phone),''),c.phone) AS phone,
      djm.customer_name_key(c.name) AS sort_name
    FROM djm.customers c
    WHERE c.is_active AND (
      pg_catalog.strpos(djm.customer_name_key(c.name),v_query) > 0 OR
      (v_digits IS NOT NULL AND
        (pg_catalog.strpos(COALESCE(djm.customer_phone_key(c.phone),pg_catalog.regexp_replace(c.phone,'[^0-9]','','g')),
             CASE WHEN djm.customer_phone_key(c.phone) IS NULL THEN v_digits ELSE COALESCE(v_phone,v_digits) END) > 0 OR
         pg_catalog.strpos(COALESCE(djm.customer_phone_key(c.whatsapp_phone),pg_catalog.regexp_replace(c.whatsapp_phone,'[^0-9]','','g')),
             CASE WHEN djm.customer_phone_key(c.whatsapp_phone) IS NULL THEN v_digits ELSE COALESCE(v_phone,v_digits) END) > 0))
    )
    ORDER BY sort_name,c.id LIMIT p_limit + 1 OFFSET p_offset
  ), page AS (SELECT * FROM matches ORDER BY sort_name,id LIMIT p_limit)
  SELECT pg_catalog.jsonb_build_object('items',COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('id',id,'name',name,'phone',phone) ORDER BY sort_name,id),'[]'::jsonb),
    'next_offset',CASE WHEN (SELECT count(*) FROM matches)>p_limit AND p_offset+p_limit<=10000 THEN p_offset+p_limit END)
  INTO v_result FROM page;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_get_customer_detail(p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT djm.customer_detail(c) INTO v_result FROM djm.customers c WHERE c.id=p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pelanggan tidak ditemukan' USING ERRCODE='P0002'; END IF;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_find_customer_candidates(
  p_name text,p_phone text DEFAULT NULL,p_whatsapp_phone text DEFAULT NULL,p_exclude_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_data jsonb; v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  v_data := djm.clean_customer(p_name,p_phone,p_whatsapp_phone,NULL,NULL);
  WITH candidates AS (
    SELECT c.id,c.name,COALESCE(c.whatsapp_phone,c.phone) AS phone,c.is_active
    FROM djm.customers c WHERE c.id IS DISTINCT FROM p_exclude_id AND (
      djm.customer_name_key(c.name)=djm.customer_name_key(v_data->>'name') OR
      djm.customer_phone_key(c.phone) IN (djm.customer_phone_key(v_data->>'phone'),djm.customer_phone_key(v_data->>'whatsapp_phone')) OR
      djm.customer_phone_key(c.whatsapp_phone) IN (djm.customer_phone_key(v_data->>'phone'),djm.customer_phone_key(v_data->>'whatsapp_phone'))
    )
    ORDER BY c.is_active DESC,c.name,c.id LIMIT 21
  ), page AS (SELECT * FROM candidates ORDER BY is_active DESC,name,id LIMIT 20)
  SELECT pg_catalog.jsonb_build_object(
    'items',COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page) ORDER BY is_active DESC,name,id),'[]'::jsonb),
    'has_more',(SELECT count(*) FROM candidates)>20)
  INTO v_result FROM page;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_create_customer(
  p_request_key uuid,p_name text,p_phone text DEFAULT NULL,p_whatsapp_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid; v_data jsonb; v_fingerprint text; v_previous jsonb; v_customer djm.customers;
  v_command constant text := 'create_customer_v1';
BEGIN
  PERFORM djm.require_staff();
  v_actor := (SELECT auth.uid());
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'Request key diperlukan' USING ERRCODE='22023'; END IF;
  v_data := djm.clean_customer(p_name,p_phone,p_whatsapp_phone,p_address,p_note);
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_data::text,'UTF8')),'hex');
  INSERT INTO djm.command_requests(actor_user_id,command_name,request_key)
    VALUES(v_actor,v_command,p_request_key)
    ON CONFLICT(actor_user_id,command_name,request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id=v_actor AND r.command_name=v_command AND r.request_key=p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request key sudah digunakan dengan data berbeda' USING ERRCODE='22023';
    END IF;
    RETURN public.djm_get_customer_detail((v_previous->>'id')::uuid);
  END IF;
  INSERT INTO djm.customers(name,phone,whatsapp_phone,address,note,created_by)
    VALUES(v_data->>'name',v_data->>'phone',v_data->>'whatsapp_phone',v_data->>'address',v_data->>'note',v_actor)
    RETURNING * INTO v_customer;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'customer_created','customer',v_customer.id,djm.customer_detail(v_customer));
  UPDATE djm.command_requests r SET result_payload=pg_catalog.jsonb_build_object('fingerprint',v_fingerprint,'id',v_customer.id),
    completed_at=pg_catalog.clock_timestamp()
    WHERE r.actor_user_id=v_actor AND r.command_name=v_command AND r.request_key=p_request_key;
  RETURN djm.customer_detail(v_customer);
END;
$$;

CREATE FUNCTION public.djm_update_customer(
  p_customer_id uuid,p_expected_version integer,p_name text,p_phone text DEFAULT NULL,
  p_whatsapp_phone text DEFAULT NULL,p_address text DEFAULT NULL,p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_data jsonb; v_before djm.customers; v_after djm.customers;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_before FROM djm.customers c WHERE c.id=p_customer_id FOR UPDATE;
  IF NOT FOUND OR NOT v_before.is_active THEN RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS DISTINCT FROM v_before.row_version THEN
    RAISE EXCEPTION 'Data pelanggan telah berubah. Muat ulang sebelum mengedit.' USING ERRCODE='40001';
  END IF;
  -- Preserve unchanged legacy contacts, even when they cannot be normalized by current policy.
  v_data := djm.clean_customer(p_name,
    CASE WHEN p_phone IS DISTINCT FROM v_before.phone THEN p_phone END,
    CASE WHEN p_whatsapp_phone IS DISTINCT FROM v_before.whatsapp_phone THEN p_whatsapp_phone END,p_address,p_note);
  UPDATE djm.customers SET name=v_data->>'name',
    phone=CASE WHEN p_phone IS NOT DISTINCT FROM v_before.phone THEN v_before.phone ELSE v_data->>'phone' END,
    whatsapp_phone=CASE WHEN p_whatsapp_phone IS NOT DISTINCT FROM v_before.whatsapp_phone THEN v_before.whatsapp_phone ELSE v_data->>'whatsapp_phone' END,
    address=v_data->>'address',note=v_data->>'note'
    WHERE id=p_customer_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'customer_updated','customer',p_customer_id,djm.customer_detail(v_before),djm.customer_detail(v_after));
  RETURN djm.customer_detail(v_after);
END;
$$;

CREATE FUNCTION public.djm_deactivate_customer(p_customer_id uuid,p_expected_version integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_before djm.customers; v_after djm.customers; v_reason text := pg_catalog.btrim(p_reason);
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Nonaktifkan pelanggan memerlukan READ COMMITTED' USING ERRCODE='25001';
  END IF;
  IF v_reason IS NULL OR pg_catalog.length(v_reason) NOT BETWEEN 1 AND 250 THEN
    RAISE EXCEPTION 'Alasan wajib, maksimal 250 karakter' USING ERRCODE='22023';
  END IF;
  -- Serialize dependency writers while checking. Lock before the customer row to avoid FK lock inversion.
  LOCK TABLE djm.vehicle_ownership_history,djm.service_orders,djm.vehicle_handovers,
    djm.invoices,djm.payments,djm.maintenance_schedules IN SHARE MODE;
  SELECT * INTO v_before FROM djm.customers WHERE id=p_customer_id FOR UPDATE;
  IF NOT FOUND OR NOT v_before.is_active THEN RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS DISTINCT FROM v_before.row_version THEN
    RAISE EXCEPTION 'Data pelanggan telah berubah. Muat ulang sebelum menonaktifkan.' USING ERRCODE='40001';
  END IF;
  IF EXISTS(SELECT 1 FROM djm.vehicle_ownership_history o WHERE o.customer_id=p_customer_id AND o.valid_to IS NULL)
    OR EXISTS(
      SELECT 1 FROM djm.service_orders s LEFT JOIN djm.vehicle_handovers h ON h.service_order_id=s.id
      WHERE s.customer_id=p_customer_id AND (
        s.current_status NOT IN ('completed','cancelled') OR s.vehicle_handover_status='received'
        OR (h.id IS NOT NULL AND h.released_at IS NULL))
    )
    OR EXISTS(SELECT 1 FROM djm.maintenance_schedules m WHERE m.contact_customer_id=p_customer_id AND m.reminder_enabled)
    OR EXISTS(
      SELECT 1 FROM djm.invoices i LEFT JOIN djm.service_orders s ON s.id=i.service_order_id
      WHERE (i.customer_id=p_customer_id OR s.customer_id=p_customer_id) AND i.status <> 'voided' AND (
        i.status <> 'issued' OR i.grand_total > COALESCE((
          SELECT sum(p.amount) FROM djm.payments p WHERE p.invoice_id=i.id AND p.reversal_of IS NULL
            AND p.reversed_at IS NULL AND NOT EXISTS(SELECT 1 FROM djm.payments r WHERE r.reversal_of=p.id)
        ),0))
    ) THEN RAISE EXCEPTION 'Selesaikan kepemilikan, PKB/titipan, tagihan atau pengingat yang masih aktif.' USING ERRCODE='23514'; END IF;
  UPDATE djm.customers SET is_active=false WHERE id=p_customer_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
    VALUES((SELECT auth.uid()),'customer_deactivated','customer',p_customer_id,
      djm.customer_detail(v_before),djm.customer_detail(v_after),pg_catalog.jsonb_build_object('reason',v_reason));
  RETURN djm.customer_detail(v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.djm_search_customers(text,integer,integer),public.djm_get_customer_detail(uuid),
  public.djm_find_customer_candidates(text,text,text,uuid),public.djm_create_customer(uuid,text,text,text,text,text),
  public.djm_update_customer(uuid,integer,text,text,text,text,text),public.djm_deactivate_customer(uuid,integer,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_search_customers(text,integer,integer),public.djm_get_customer_detail(uuid),
  public.djm_find_customer_candidates(text,text,text,uuid),public.djm_create_customer(uuid,text,text,text,text,text),
  public.djm_update_customer(uuid,integer,text,text,text,text,text),public.djm_deactivate_customer(uuid,integer,text)
  TO authenticated;

COMMIT;
