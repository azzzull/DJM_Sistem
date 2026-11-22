-- P2-03M candidate. Apply to a reviewed baseline through 014.
BEGIN;

ALTER TABLE djm.mechanics
  ADD COLUMN specialization text CHECK (char_length(specialization) BETWEEN 1 AND 120),
  ADD COLUMN row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0),
  ADD CONSTRAINT mechanic_name_required CHECK (djm.customer_name_key(name) <> '');

-- No identity inference from name alone. Preserve inactive identities as well.
CREATE UNIQUE INDEX mechanic_name_phone_uq ON djm.mechanics
  (djm.customer_name_key(name), djm.customer_phone_key(phone))
  WHERE djm.customer_phone_key(phone) IS NOT NULL;

CREATE FUNCTION djm.mechanic_record(p_mechanic djm.mechanics) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path = '' AS $$
  SELECT jsonb_build_object('mechanic_id',p_mechanic.id,'name',p_mechanic.name,
    'phone',p_mechanic.phone,'specialization',p_mechanic.specialization,
    'is_active',p_mechanic.is_active,'row_version',p_mechanic.row_version)
$$;

CREATE FUNCTION djm.clean_mechanic(p_name text,p_phone text,p_specialization text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_name text := btrim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
  v_phone text := djm.customer_phone_key(p_phone);
  v_specialization text := NULLIF(btrim(regexp_replace(p_specialization,'[[:space:]]+',' ','g')),'');
BEGIN
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 120 OR v_name ~ '[[:cntrl:]]'
     OR length(v_specialization) > 120 OR v_specialization ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Periksa nama dan spesialisasi mekanik.' USING ERRCODE='22023';
  END IF;
  IF NULLIF(btrim(p_phone),'') IS NOT NULL AND
     (length(p_phone) > 32 OR v_phone IS NULL OR v_phone !~ '^62[1-9][0-9]{6,12}$') THEN
    RAISE EXCEPTION 'Nomor telepon Indonesia tidak valid.' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('name',v_name,'phone','+'||v_phone,'specialization',v_specialization);
END;
$$;

CREATE FUNCTION djm.require_active_mechanic_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.mechanic_id = OLD.mechanic_id
     AND NEW.service_order_id = OLD.service_order_id
     AND (OLD.unassigned_at IS NULL OR NEW.unassigned_at IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  -- Serialize with mechanics.is_active writes until the assignment transaction commits.
  PERFORM 1 FROM djm.mechanics WHERE id=NEW.mechanic_id AND is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Penugasan baru memerlukan mekanik aktif.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER djm_active_mechanic_assignment
  BEFORE INSERT OR UPDATE OF mechanic_id,service_order_id,unassigned_at ON djm.mechanic_assignments
  FOR EACH ROW EXECUTE FUNCTION djm.require_active_mechanic_assignment();

CREATE FUNCTION public.djm_list_mechanics(p_query text DEFAULT '',p_status text DEFAULT 'all',
  p_limit integer DEFAULT 20,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_query text := djm.customer_name_key(COALESCE(p_query,''));
  v_phone text := djm.customer_phone_key(p_query);
  v_digits text := regexp_replace(p_query,'[^0-9]','','g');
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF length(COALESCE(p_query,'')) > 120 OR p_status IS NULL OR p_status NOT IN ('all','active','inactive')
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Filter atau halaman mekanik tidak valid.' USING ERRCODE='22023';
  END IF;
  WITH matches AS (
    SELECT m AS mechanic,djm.customer_name_key(m.name) AS name_key,m.id
    FROM djm.mechanics m
    WHERE (p_status='all' OR m.is_active=(p_status='active'))
      AND (v_query='' OR strpos(djm.customer_name_key(m.name),v_query)>0
        OR strpos(djm.customer_name_key(m.specialization),v_query)>0
        OR (p_query ~ '^[[:space:]+0-9().-]+$' AND length(v_digits)>0
          AND (strpos(regexp_replace(m.phone,'[^0-9]','','g'),v_digits)>0
            OR strpos(djm.customer_phone_key(m.phone),COALESCE(v_phone,v_digits))>0)))
  ), page AS (
    SELECT * FROM matches ORDER BY name_key,id LIMIT p_limit OFFSET p_offset
  )
  SELECT jsonb_build_object('items',COALESCE(jsonb_agg(djm.mechanic_record(mechanic) ORDER BY name_key,id),'[]'::jsonb),
    'total',(SELECT count(*) FROM matches)) INTO v_result FROM page;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_create_mechanic(p_request_key uuid,p_name text,p_phone text DEFAULT NULL,
  p_specialization text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid; v_data jsonb; v_fingerprint text; v_previous jsonb; v_mechanic djm.mechanics;
  v_command constant text := 'create_mechanic_v1';
BEGIN
  PERFORM djm.require_staff();
  v_actor := (SELECT auth.uid());
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'Request key diperlukan.' USING ERRCODE='22023'; END IF;
  v_data := djm.clean_mechanic(p_name,p_phone,p_specialization);
  v_fingerprint := encode(sha256(convert_to(v_data::text,'UTF8')),'hex');

  INSERT INTO djm.command_requests(actor_user_id,command_name,request_key)
    VALUES(v_actor,v_command,p_request_key)
    ON CONFLICT(actor_user_id,command_name,request_key) DO NOTHING;
  SELECT result_payload INTO STRICT v_previous FROM djm.command_requests
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request key sudah digunakan dengan data berbeda.' USING ERRCODE='22023';
    END IF;
    SELECT * INTO STRICT v_mechanic FROM djm.mechanics WHERE id=(v_previous->>'mechanic_id')::uuid;
    RETURN djm.mechanic_record(v_mechanic);
  END IF;

  INSERT INTO djm.mechanics(name,phone,specialization)
    VALUES(v_data->>'name',v_data->>'phone',v_data->>'specialization') RETURNING * INTO v_mechanic;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'mechanic_created','mechanic',v_mechanic.id,djm.mechanic_record(v_mechanic));
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_fingerprint,'mechanic_id',v_mechanic.id),
    completed_at=clock_timestamp()
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN djm.mechanic_record(v_mechanic);
END;
$$;

CREATE FUNCTION public.djm_update_mechanic(p_mechanic_id uuid,p_expected_version integer,p_name text,
  p_phone text DEFAULT NULL,p_specialization text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.mechanics; v_after djm.mechanics; v_data jsonb; v_phone text;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_before FROM djm.mechanics WHERE id=p_mechanic_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mekanik tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS DISTINCT FROM v_before.row_version THEN
    RAISE EXCEPTION 'Data mekanik sudah berubah.' USING ERRCODE='40001';
  END IF;
  -- An unchanged legacy number remains valid for editing unrelated fields.
  v_data := djm.clean_mechanic(p_name,CASE WHEN p_phone IS DISTINCT FROM v_before.phone THEN p_phone END,p_specialization);
  v_phone := CASE WHEN p_phone IS NOT DISTINCT FROM v_before.phone THEN v_before.phone ELSE v_data->>'phone' END;
  IF (v_data->>'name',v_phone,v_data->>'specialization') IS NOT DISTINCT FROM
     (v_before.name,v_before.phone,v_before.specialization) THEN
    RETURN djm.mechanic_record(v_before);
  END IF;
  UPDATE djm.mechanics SET name=v_data->>'name',phone=v_phone,specialization=v_data->>'specialization',
    row_version=row_version+1 WHERE id=p_mechanic_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'mechanic_updated','mechanic',p_mechanic_id,djm.mechanic_record(v_before),djm.mechanic_record(v_after));
  RETURN djm.mechanic_record(v_after);
END;
$$;

CREATE FUNCTION public.djm_deactivate_mechanic(p_mechanic_id uuid,p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.mechanics; v_after djm.mechanics;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO v_before FROM djm.mechanics WHERE id=p_mechanic_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mekanik tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF NOT v_before.is_active THEN RETURN djm.mechanic_record(v_before); END IF;
  IF p_expected_version IS DISTINCT FROM v_before.row_version THEN
    RAISE EXCEPTION 'Data mekanik sudah berubah.' USING ERRCODE='40001';
  END IF;
  UPDATE djm.mechanics SET is_active=false,row_version=row_version+1
    WHERE id=p_mechanic_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'mechanic_deactivated','mechanic',p_mechanic_id,djm.mechanic_record(v_before),djm.mechanic_record(v_after));
  RETURN djm.mechanic_record(v_after);
END;
$$;

REVOKE ALL ON FUNCTION djm.mechanic_record(djm.mechanics),djm.clean_mechanic(text,text,text),
  djm.require_active_mechanic_assignment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_list_mechanics(text,text,integer,integer),
  public.djm_create_mechanic(uuid,text,text,text),public.djm_update_mechanic(uuid,integer,text,text,text),
  public.djm_deactivate_mechanic(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_mechanics(text,text,integer,integer),
  public.djm_create_mechanic(uuid,text,text,text),public.djm_update_mechanic(uuid,integer,text,text,text),
  public.djm_deactivate_mechanic(uuid,integer) TO authenticated;

COMMIT;
