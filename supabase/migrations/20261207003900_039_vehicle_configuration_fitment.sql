-- Kandidat 039 setelah 038. Jangan terapkan ke produksi sebelum persetujuan.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE djm.vehicle_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id uuid NOT NULL REFERENCES djm.vehicle_models(id) ON DELETE RESTRICT,
  year_from integer CHECK (year_from BETWEEN 1900 AND 2200),
  year_to integer CHECK (year_to BETWEEN 1900 AND 2200),
  engine_type text CHECK (length(engine_type)<=100),
  engine_code text CHECK (length(engine_code)<=100),
  displacement_cc integer CHECK (displacement_cc BETWEEN 1 AND 50000),
  transmission text NOT NULL CHECK (transmission IN ('manual','automatic','cvt','dct','amt','other','unknown')),
  trim text CHECK (length(trim)<=100),
  generation text CHECK (length(generation)<=100),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  CHECK (year_from<=year_to),
  CHECK (coalesce(year_from,year_to,displacement_cc) IS NOT NULL
    OR coalesce(engine_type,engine_code,trim,generation) IS NOT NULL OR transmission<>'unknown')
);
CREATE UNIQUE INDEX vehicle_configurations_identity ON djm.vehicle_configurations
  (model_id,year_from,year_to,lower(engine_type),lower(engine_code),displacement_cc,transmission,lower(trim),lower(generation))
  NULLS NOT DISTINCT;

CREATE TABLE djm.sparepart_vehicle_configurations (
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  configuration_id uuid NOT NULL REFERENCES djm.vehicle_configurations(id) ON DELETE RESTRICT,
  verified boolean NOT NULL,
  legacy_source jsonb,
  PRIMARY KEY (sparepart_id,configuration_id)
);
CREATE INDEX sparepart_vehicle_configurations_configuration_idx
  ON djm.sparepart_vehicle_configurations(configuration_id);

CREATE TABLE djm.sparepart_substitutions (
  part_a uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  part_b uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  configuration_id uuid NOT NULL REFERENCES djm.vehicle_configurations(id) ON DELETE RESTRICT,
  active boolean NOT NULL DEFAULT true,
  verified_by uuid NOT NULL REFERENCES auth.users(id),
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (part_a<part_b),
  PRIMARY KEY (part_a,part_b,configuration_id)
);
CREATE INDEX sparepart_substitutions_part_b_idx ON djm.sparepart_substitutions(part_b,configuration_id);
CREATE INDEX sparepart_substitutions_configuration_idx ON djm.sparepart_substitutions(configuration_id);

ALTER TABLE djm.vehicle_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.sparepart_vehicle_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.sparepart_substitutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.vehicle_configurations,djm.sparepart_vehicle_configurations,djm.sparepart_substitutions
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION djm.vehicle_configuration_record(p djm.vehicle_configurations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT to_jsonb(p)||jsonb_build_object('brand_id',b.id,'brand',b.name,'model',m.name,
    'catalog_active',p.active AND m.is_active AND b.is_active)
  FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id=m.brand_id WHERE m.id=p.model_id
$$;

CREATE FUNCTION public.djm_list_vehicle_configurations(p_model_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(djm.vehicle_configuration_record(c) ORDER BY c.model_id,c.year_from,c.id),'[]'::jsonb)
    FROM djm.vehicle_configurations c WHERE p_model_id IS NULL OR c.model_id=p_model_id);
END;
$$;

CREATE FUNCTION public.djm_save_vehicle_configuration(
  p_request_key uuid,p_id uuid,p_model_id uuid,p_version integer,p_values jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_command constant text:='save_vehicle_configuration';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_id,p_model_id,p_version,p_values)::text,'UTF8')),'hex');
  v_result jsonb; v_old djm.vehicle_configurations; v_new djm.vehicle_configurations;
  v_model_active boolean;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR (p_id IS NULL)<>(p_version IS NULL) THEN
    RAISE EXCEPTION 'Data konfigurasi tidak valid.' USING ERRCODE='22023';
  END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  -- Keep config creation and legacy review for this model in the same order.
  PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_configurations:'||p_model_id::text,0));
  SELECT m.is_active AND b.is_active INTO v_model_active
    FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE m.id=p_model_id FOR SHARE OF m,b;
  IF NOT FOUND THEN RAISE EXCEPTION 'Model tidak ditemukan.' USING ERRCODE='23503'; END IF;

  SELECT p_model_id AS model_id,x.year_from,x.year_to,
    nullif(btrim(regexp_replace(x.engine_type,'[[:space:]]+',' ','g')),''),
    nullif(btrim(regexp_replace(x.engine_code,'[[:space:]]+',' ','g')),''),
    x.displacement_cc,x.transmission,
    nullif(btrim(regexp_replace(x.trim,'[[:space:]]+',' ','g')),''),
    nullif(btrim(regexp_replace(x.generation,'[[:space:]]+',' ','g')),''),x.active
  INTO v_new.model_id,v_new.year_from,v_new.year_to,v_new.engine_type,v_new.engine_code,
    v_new.displacement_cc,v_new.transmission,v_new.trim,v_new.generation,v_new.active
  FROM jsonb_to_record(p_values) AS x(year_from integer,year_to integer,engine_type text,engine_code text,
    displacement_cc integer,transmission text,trim text,generation text,active boolean);
  IF v_new.active IS NULL OR (v_new.active AND NOT v_model_active) THEN
    RAISE EXCEPTION 'Model dan merek harus aktif untuk konfigurasi aktif.' USING ERRCODE='22023';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO djm.vehicle_configurations(model_id,year_from,year_to,engine_type,engine_code,displacement_cc,transmission,trim,generation,active)
    VALUES(p_model_id,v_new.year_from,v_new.year_to,v_new.engine_type,v_new.engine_code,v_new.displacement_cc,
      v_new.transmission,v_new.trim,v_new.generation,v_new.active) RETURNING * INTO v_new;
  ELSE
    SELECT * INTO v_old FROM djm.vehicle_configurations WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR v_old.version IS DISTINCT FROM p_version OR v_old.model_id IS DISTINCT FROM p_model_id THEN
      RAISE EXCEPTION 'Konfigurasi sudah berubah.' USING ERRCODE='40001';
    END IF;
    IF (to_jsonb(v_old)-ARRAY['id','version','active']) IS DISTINCT FROM (to_jsonb(v_new)-ARRAY['id','version','active'])
      AND (EXISTS (SELECT 1 FROM djm.sparepart_vehicle_configurations WHERE configuration_id=p_id)
        OR EXISTS (SELECT 1 FROM djm.sparepart_substitutions WHERE configuration_id=p_id)
        OR EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_type='sparepart' AND
          action='sparepart_configuration_fitments_saved' AND (before_data ? p_id::text OR after_data ? p_id::text))) THEN
      RAISE EXCEPTION 'Identitas konfigurasi sudah dipakai. Buat konfigurasi baru untuk definisi berbeda.' USING ERRCODE='DJ064';
    END IF;
    UPDATE djm.vehicle_configurations SET year_from=v_new.year_from,year_to=v_new.year_to,
      engine_type=v_new.engine_type,engine_code=v_new.engine_code,displacement_cc=v_new.displacement_cc,
      transmission=v_new.transmission,trim=v_new.trim,generation=v_new.generation,active=v_new.active,version=v_old.version+1
    WHERE id=p_id RETURNING * INTO v_new;
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,'vehicle_configuration_saved','vehicle_configuration',v_new.id,to_jsonb(v_old),to_jsonb(v_new));
  v_result:=djm.vehicle_configuration_record(v_new);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION djm.sparepart_configuration_refs(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_object_agg(f.configuration_id,jsonb_build_object('verified',f.verified,'legacy_source',f.legacy_source)),'{}'::jsonb)
  FROM djm.sparepart_vehicle_configurations f WHERE f.sparepart_id=p_id
$$;

CREATE OR REPLACE FUNCTION djm.sparepart_edit_references(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'suppliers',ARRAY(SELECT supplier_id FROM djm.sparepart_suppliers WHERE sparepart_id=p_id ORDER BY supplier_id),
    'models',ARRAY(SELECT vehicle_model_id FROM djm.sparepart_vehicle_models WHERE sparepart_id=p_id ORDER BY vehicle_model_id),
    'fitments',coalesce((SELECT jsonb_object_agg(m.vehicle_model_id,djm.sparepart_fitment_fields(m))
      FROM djm.sparepart_vehicle_models m WHERE m.sparepart_id=p_id),'{}'::jsonb),
    'configuration_fitments',djm.sparepart_configuration_refs(p_id))
$$;

CREATE FUNCTION djm.apply_sparepart_configurations(p_id uuid,p_fitments jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_before jsonb; v_after jsonb; v_locked integer;
BEGIN
  IF jsonb_typeof(p_fitments) IS DISTINCT FROM 'array' OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_fitments) AS x(configuration_id uuid,verified boolean)
    GROUP BY x.configuration_id HAVING count(*)>1 OR x.configuration_id IS NULL OR NOT bool_and(x.verified IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Daftar konfigurasi suku cadang tidak valid.' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM djm.spareparts WHERE id=p_id FOR UPDATE;
  PERFORM 1 FROM jsonb_to_recordset(p_fitments) AS x(configuration_id uuid,verified boolean)
    JOIN djm.vehicle_configurations c ON c.id=x.configuration_id
    JOIN djm.vehicle_models m ON m.id=c.model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE (c.active AND m.is_active AND b.is_active) OR EXISTS (
      SELECT 1 FROM djm.sparepart_vehicle_configurations f WHERE f.sparepart_id=p_id
        AND f.configuration_id=c.id AND f.verified=x.verified)
    ORDER BY c.id FOR SHARE OF c,m,b;
  GET DIAGNOSTICS v_locked=ROW_COUNT;
  IF v_locked<>jsonb_array_length(p_fitments) THEN
    RAISE EXCEPTION 'Konfigurasi kendaraan tidak tersedia.' USING ERRCODE='23514';
  END IF;
  v_before:=djm.sparepart_configuration_refs(p_id);
  DELETE FROM djm.sparepart_vehicle_configurations f WHERE f.sparepart_id=p_id AND NOT EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_fitments) AS x(configuration_id uuid) WHERE x.configuration_id=f.configuration_id);
  INSERT INTO djm.sparepart_vehicle_configurations(sparepart_id,configuration_id,verified)
    SELECT p_id,x.configuration_id,x.verified FROM jsonb_to_recordset(p_fitments) AS x(configuration_id uuid,verified boolean)
    ON CONFLICT (sparepart_id,configuration_id) DO UPDATE SET verified=excluded.verified
    WHERE djm.sparepart_vehicle_configurations.verified IS DISTINCT FROM excluded.verified;
  v_after:=djm.sparepart_configuration_refs(p_id);
  IF v_before IS DISTINCT FROM v_after THEN
    -- Refresh the pre-existing Owner review token as well as the 039 edit token.
    UPDATE djm.spareparts SET updated_at=clock_timestamp() WHERE id=p_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES(auth.uid(),'sparepart_configuration_fitments_saved','sparepart',p_id,v_before,v_after);
  END IF;
END;
$$;

CREATE FUNCTION public.djm_register_sparepart_configurations(
  p_request_key uuid,p_name text,p_category text,p_variants jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_command constant text:='register_sparepart_configurations';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_name,p_category,p_variants)::text,'UTF8')),'hex');
  v_result jsonb; v_item record; v_transport jsonb;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF jsonb_typeof(p_variants) IS DISTINCT FROM 'array' OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_variants) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
      OR jsonb_typeof(x->'configuration_fitments') IS DISTINCT FROM 'array'
  ) THEN RAISE EXCEPTION 'Daftar varian atau konfigurasi tidak valid.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(x.item||jsonb_build_object('model_ids','[]'::jsonb,'fitments','[]'::jsonb)
    ORDER BY x.n),'[]'::jsonb) INTO v_transport FROM jsonb_array_elements(p_variants) WITH ORDINALITY x(item,n);
  v_result:=public.djm_register_sparepart_variants(gen_random_uuid(),p_name,p_category,v_transport);
  FOR v_item IN SELECT (r.item->>'id')::uuid AS id,x.item->'configuration_fitments' AS fitments
    FROM jsonb_array_elements(v_result->'items') WITH ORDINALITY r(item,n)
    JOIN jsonb_array_elements(p_variants) WITH ORDINALITY x(item,n) USING (n)
  LOOP
    PERFORM djm.apply_sparepart_configurations(v_item.id,v_item.fitments);
  END LOOP;
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_save_sparepart_configuration_edit(
  p_request_key uuid,p_sparepart_id uuid,p_edit_token text,p_values jsonb,p_fitments jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_command constant text:='save_sparepart_configuration_edit';
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_sparepart_id,p_edit_token,p_values,p_fitments)::text,'UTF8')),'hex');
  v_result jsonb; v record; v_models uuid[]; v_legacy jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  SELECT * INTO STRICT v FROM jsonb_to_record(p_values) x(
    p_name text,p_unit text,p_procurement_method text,p_part_number text,p_category text,p_brand_id uuid,p_rack_id uuid,
    p_minimum_stock numeric,p_supplier_ids uuid[],p_unit_cost numeric,p_selling_price numeric,p_confirm_free boolean,
    p_change_reason text,p_counted_stock numeric,p_stock_revision bigint,p_stock_reason text,p_opening_verified boolean,
    p_reactivate_rejected boolean,p_specification text);
  PERFORM 1 FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  SELECT coalesce(array_agg(m.vehicle_model_id ORDER BY m.vehicle_model_id),'{}'::uuid[]),
    coalesce(jsonb_agg(djm.sparepart_fitment_fields(m)||jsonb_build_object('model_id',m.vehicle_model_id)
      ORDER BY m.vehicle_model_id),'[]'::jsonb)
  INTO v_models,v_legacy FROM djm.sparepart_vehicle_models m WHERE m.sparepart_id=p_sparepart_id;
  v_result:=public.djm_save_sparepart_variant(gen_random_uuid(),p_sparepart_id,p_edit_token,v.p_name,v.p_unit,v.p_procurement_method,
    v.p_part_number,v.p_category,v.p_brand_id,v.p_rack_id,v.p_minimum_stock,v.p_supplier_ids,v_models,v.p_unit_cost,
    v.p_selling_price,v.p_confirm_free,v.p_change_reason,v.p_counted_stock,v.p_stock_revision,v.p_stock_reason,
    v.p_opening_verified,v.p_reactivate_rejected,v.p_specification,v_legacy);
  PERFORM djm.apply_sparepart_configurations(p_sparepart_id,p_fitments);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_review_sparepart_legacy_fitment(p_sparepart_id uuid,p_model_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_legacy djm.sparepart_vehicle_models; v_config djm.vehicle_configurations; v_matches uuid[];
  v_snapshot jsonb; v_before jsonb; v_after jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  PERFORM 1 FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  -- Serializes even an insertion of a second matching configuration during review.
  PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_configurations:'||p_model_id::text,0));
  SELECT * INTO v_legacy FROM djm.sparepart_vehicle_models
    WHERE sparepart_id=p_sparepart_id AND vehicle_model_id=p_model_id;
  IF NOT FOUND OR v_legacy.year_from IS NULL OR v_legacy.year_to IS NULL
    OR nullif(btrim(v_legacy.engine_type),'') IS NULL THEN
    RAISE EXCEPTION 'Fitment lama belum lengkap dan perlu ditinjau.' USING ERRCODE='DJ065';
  END IF;
  SELECT array_agg(c.id) INTO v_matches FROM djm.vehicle_configurations c
  WHERE c.model_id=p_model_id AND c.year_from=v_legacy.year_from AND c.year_to=v_legacy.year_to
    AND lower(btrim(v_legacy.engine_type)) IN (lower(c.engine_type),lower(c.engine_code))
    AND lower(nullif(btrim(v_legacy.vehicle_variant),'')) IS NOT DISTINCT FROM lower(c.trim);
  IF cardinality(v_matches) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Pemetaan fitment lama tidak tunggal.' USING ERRCODE='DJ065';
  END IF;
  SELECT c.* INTO v_config FROM djm.vehicle_configurations c
    JOIN djm.vehicle_models m ON m.id=c.model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE c.id=v_matches[1] AND c.active AND m.is_active AND b.is_active FOR SHARE OF m,b;
  IF NOT FOUND THEN RAISE EXCEPTION 'Konfigurasi hasil tinjauan tidak aktif.' USING ERRCODE='DJ065'; END IF;
  v_snapshot:=djm.sparepart_fitment_fields(v_legacy)||jsonb_build_object('model_id',v_legacy.vehicle_model_id);
  v_before:=djm.sparepart_configuration_refs(p_sparepart_id);
  INSERT INTO djm.sparepart_vehicle_configurations(sparepart_id,configuration_id,verified,legacy_source)
  VALUES(p_sparepart_id,v_config.id,v_legacy.verified,v_snapshot)
  ON CONFLICT (sparepart_id,configuration_id) DO UPDATE SET legacy_source=excluded.legacy_source
  WHERE djm.sparepart_vehicle_configurations.legacy_source IS DISTINCT FROM excluded.legacy_source;
  v_after:=djm.sparepart_configuration_refs(p_sparepart_id);
  IF v_before IS DISTINCT FROM v_after THEN
    UPDATE djm.spareparts SET updated_at=clock_timestamp() WHERE id=p_sparepart_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
    VALUES(auth.uid(),'sparepart_configuration_fitments_saved','sparepart',p_sparepart_id,v_before,v_after,
      jsonb_build_object('source','legacy_review','original',v_snapshot));
  END IF;
  RETURN jsonb_build_object('configuration_id',v_config.id);
END;
$$;

CREATE OR REPLACE FUNCTION djm.inventory_catalog_fields(p djm.spareparts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'specification',p.specification,'brand',(SELECT b.name FROM djm.part_brands b WHERE b.id=p.brand_id),
    'part_number',p.part_number,'available_stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=p.id),0),
    'rack_code',r.code,'rack_name',nullif(btrim(r.description),''),
    'vehicle_models',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'brand_id',b.id,'brand',b.name,
        'active',m.is_active AND b.is_active,'legacy_review',NOT EXISTS (
          SELECT 1 FROM djm.sparepart_vehicle_configurations f WHERE f.sparepart_id=p.id AND
            f.legacy_source=(djm.sparepart_fitment_fields(pm)||jsonb_build_object('model_id',pm.vehicle_model_id))
        ))||djm.sparepart_fitment_fields(pm) ORDER BY b.name,m.name,m.id)
      FROM djm.sparepart_vehicle_models pm JOIN djm.vehicle_models m ON m.id=pm.vehicle_model_id
      JOIN djm.vehicle_brands b ON b.id=m.brand_id WHERE pm.sparepart_id=p.id
    ),'[]'::jsonb),
    'vehicle_configurations',coalesce((
      SELECT jsonb_agg(djm.vehicle_configuration_record(c)||jsonb_build_object('verified',f.verified)
        ORDER BY c.model_id,c.year_from,c.id)
      FROM djm.sparepart_vehicle_configurations f JOIN djm.vehicle_configurations c ON c.id=f.configuration_id
      WHERE f.sparepart_id=p.id
    ),'[]'::jsonb))
  FROM (SELECT 1) anchor LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
$$;

CREATE FUNCTION djm.sparepart_fits_configuration(p_id uuid,p_configuration_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM djm.sparepart_vehicle_configurations f
    JOIN djm.spareparts p ON p.id=f.sparepart_id
    JOIN djm.vehicle_configurations c ON c.id=f.configuration_id
    JOIN djm.vehicle_models m ON m.id=c.model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE f.sparepart_id=p_id AND f.configuration_id=p_configuration_id AND f.verified
      AND coalesce(p.master_status,CASE WHEN p.active THEN 'active' ELSE 'inactive' END)='active'
      AND c.active AND m.is_active AND b.is_active)
$$;

CREATE FUNCTION public.djm_save_sparepart_substitution(
  p_part_id uuid,p_alternative_id uuid,p_configuration_id uuid,p_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_a uuid:=least(p_part_id,p_alternative_id); v_b uuid:=greatest(p_part_id,p_alternative_id);
  v_actor uuid:=auth.uid(); v_before djm.sparepart_substitutions; v_after djm.sparepart_substitutions;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_part_id IS NULL OR p_alternative_id IS NULL OR v_a=v_b OR p_configuration_id IS NULL OR p_active IS NULL THEN
    RAISE EXCEPTION 'Pilih dua SKU berbeda dan satu konfigurasi.' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM djm.spareparts WHERE id IN (v_a,v_b) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM djm.vehicle_configurations c JOIN djm.vehicle_models m ON m.id=c.model_id
    JOIN djm.vehicle_brands b ON b.id=m.brand_id WHERE c.id=p_configuration_id FOR SHARE OF c,m,b;
  IF p_active AND (NOT djm.sparepart_fits_configuration(v_a,p_configuration_id)
    OR NOT djm.sparepart_fits_configuration(v_b,p_configuration_id)) THEN
    RAISE EXCEPTION 'Kedua SKU harus aktif dan terverifikasi untuk konfigurasi yang sama.' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_before FROM djm.sparepart_substitutions
    WHERE part_a=v_a AND part_b=v_b AND configuration_id=p_configuration_id;
  IF NOT FOUND AND NOT p_active THEN RETURN jsonb_build_object('active',false); END IF;
  IF v_before.active IS NOT DISTINCT FROM p_active THEN RETURN jsonb_build_object('active',p_active); END IF;
  INSERT INTO djm.sparepart_substitutions(part_a,part_b,configuration_id,active,verified_by)
    VALUES(v_a,v_b,p_configuration_id,p_active,v_actor)
    ON CONFLICT (part_a,part_b,configuration_id) DO UPDATE
    SET active=excluded.active,verified_by=CASE WHEN excluded.active THEN excluded.verified_by ELSE sparepart_substitutions.verified_by END,
      verified_at=CASE WHEN excluded.active THEN clock_timestamp() ELSE sparepart_substitutions.verified_at END
    RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,'sparepart_substitution_saved','sparepart',p_part_id,to_jsonb(v_before),to_jsonb(v_after));
  RETURN jsonb_build_object('active',v_after.active);
END;
$$;

CREATE FUNCTION public.djm_list_sparepart_substitutions(p_part_id uuid,p_configuration_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF NOT djm.sparepart_fits_configuration(p_part_id,p_configuration_id) THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'sku',p.sku,'name',p.name,'brand',b.name,
      'part_number',p.part_number,'specification',p.specification) ORDER BY p.name,p.sku),'[]'::jsonb)
    FROM djm.sparepart_substitutions s
    JOIN djm.spareparts p ON p.id=CASE WHEN s.part_a=p_part_id THEN s.part_b ELSE s.part_a END
    LEFT JOIN djm.part_brands b ON b.id=p.brand_id
    WHERE s.active AND s.configuration_id=p_configuration_id AND p_part_id IN (s.part_a,s.part_b)
      AND djm.sparepart_fits_configuration(p.id,p_configuration_id));
END;
$$;

REVOKE ALL ON FUNCTION djm.vehicle_configuration_record(djm.vehicle_configurations),djm.sparepart_configuration_refs(uuid),
  djm.apply_sparepart_configurations(uuid,jsonb),djm.sparepart_fits_configuration(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_list_vehicle_configurations(uuid), public.djm_save_vehicle_configuration(uuid,uuid,uuid,integer,jsonb),
  public.djm_register_sparepart_configurations(uuid,text,text,jsonb),public.djm_save_sparepart_configuration_edit(uuid,uuid,text,jsonb,jsonb),
  public.djm_review_sparepart_legacy_fitment(uuid,uuid),public.djm_save_sparepart_substitution(uuid,uuid,uuid,boolean),
  public.djm_list_sparepart_substitutions(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_list_vehicle_configurations(uuid), public.djm_save_vehicle_configuration(uuid,uuid,uuid,integer,jsonb),
  public.djm_register_sparepart_configurations(uuid,text,text,jsonb),public.djm_save_sparepart_configuration_edit(uuid,uuid,text,jsonb,jsonb),
  public.djm_review_sparepart_legacy_fitment(uuid,uuid),public.djm_save_sparepart_substitution(uuid,uuid,uuid,boolean),
  public.djm_list_sparepart_substitutions(uuid,uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
