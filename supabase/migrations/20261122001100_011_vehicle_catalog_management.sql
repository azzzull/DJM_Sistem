-- P2-02: tambah write katalog setelah baseline 004 dan 008-010.
BEGIN;

CREATE FUNCTION djm.vehicle_catalog_display_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT pg_catalog.btrim(pg_catalog.regexp_replace(p_name, U&'[[:space:]\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+', ' ', 'g'))
$$;

CREATE FUNCTION djm.vehicle_catalog_name_key(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT pg_catalog.lower(djm.vehicle_catalog_display_name(p_name) COLLATE pg_catalog."und-x-icu")
$$;

CREATE FUNCTION djm.validate_vehicle_catalog_name(p_name text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v_name text := djm.vehicle_catalog_display_name(p_name);
BEGIN
  IF v_name IS NULL OR pg_catalog.length(v_name) NOT BETWEEN 1 AND 100 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Nama katalog harus berisi 1–100 karakter yang valid.' USING ERRCODE = '22023';
  END IF;
  RETURN v_name;
END; $$;

REVOKE ALL ON FUNCTION djm.vehicle_catalog_display_name(text), djm.vehicle_catalog_name_key(text),
  djm.validate_vehicle_catalog_name(text) FROM PUBLIC, anon, authenticated;

-- Lock mencakup audit collision dan pembuatan indeks dalam transaksi yang sama.
LOCK TABLE djm.vehicle_brands, djm.vehicle_models IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE v_issues jsonb;
BEGIN
  WITH names AS (
    SELECT 'merek' AS kind, NULL::uuid AS brand_id, id, name, djm.vehicle_catalog_name_key(name) AS name_key
    FROM djm.vehicle_brands
    UNION ALL
    SELECT 'model', brand_id, id, name, djm.vehicle_catalog_name_key(name)
    FROM djm.vehicle_models
  ), issues AS (
    SELECT kind, brand_id, name_key,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',id,'name',name) ORDER BY id) AS records
    FROM names
    GROUP BY kind, brand_id, name_key
    HAVING COUNT(*) > 1 OR name_key = ''
  )
  SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(issues)) INTO v_issues FROM issues;
  IF v_issues IS NOT NULL THEN
    RAISE EXCEPTION 'Normalisasi katalog memerlukan resolusi data sebelum migration.'
      USING ERRCODE = '23505', DETAIL = v_issues::text;
  END IF;
END; $$;

CREATE UNIQUE INDEX vehicle_brands_normalized_name_uq
  ON djm.vehicle_brands (djm.vehicle_catalog_name_key(name));
CREATE UNIQUE INDEX vehicle_models_normalized_name_uq
  ON djm.vehicle_models (brand_id, djm.vehicle_catalog_name_key(name));

ALTER TABLE djm.vehicle_brands ADD COLUMN row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0);
ALTER TABLE djm.vehicle_models ADD COLUMN row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0);

-- RPC manajemen mencakup record nonaktif. RPC baca pilihan aktif dari 004 tetap kompatibel.
CREATE FUNCTION public.djm_list_vehicle_brands()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',b.id,'name',b.name,'is_active',b.is_active,'version',b.row_version,
      'model_count',(SELECT COUNT(*) FROM djm.vehicle_models m WHERE m.brand_id = b.id)
    ) ORDER BY b.name,b.id),'[]'::jsonb)
    FROM djm.vehicle_brands b
  );
END; $$;

CREATE FUNCTION public.djm_list_vehicle_models(p_brand_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF NOT EXISTS (SELECT 1 FROM djm.vehicle_brands b WHERE b.id = p_brand_id) THEN
    RAISE EXCEPTION 'Merek tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',m.id,'brand_id',m.brand_id,'name',m.name,'is_active',m.is_active,'version',m.row_version
    ) ORDER BY m.name,m.id),'[]'::jsonb)
    FROM djm.vehicle_models m WHERE m.brand_id = p_brand_id
  );
END; $$;

CREATE FUNCTION public.djm_create_vehicle_brand(p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_name text; v_row djm.vehicle_brands%ROWTYPE;
BEGIN
  PERFORM djm.require_staff();
  v_name := djm.validate_vehicle_catalog_name(p_name);
  INSERT INTO djm.vehicle_brands(name) VALUES(v_name)
    ON CONFLICT DO NOTHING RETURNING * INTO v_row;
  IF FOUND THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
      VALUES((SELECT auth.uid()),'vehicle_brand_created','vehicle_brand',v_row.id,pg_catalog.to_jsonb(v_row));
  ELSE
    SELECT * INTO v_row FROM djm.vehicle_brands r
      WHERE djm.vehicle_catalog_name_key(r.name) = djm.vehicle_catalog_name_key(v_name)
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Katalog berubah bersamaan. Coba lagi.' USING ERRCODE = '40001';
    END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('id',v_row.id,'name',v_row.name,'is_active',v_row.is_active);
END; $$;

CREATE FUNCTION public.djm_update_vehicle_brand(p_id uuid, p_expected_version integer, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_brands%ROWTYPE; v_after djm.vehicle_brands%ROWTYPE; v_name text;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO v_before FROM djm.vehicle_brands r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RAISE EXCEPTION 'Nama data nonaktif tidak dapat diubah.' USING ERRCODE = '22023';
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  v_name := djm.validate_vehicle_catalog_name(p_name);
  IF v_before.name = v_name THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active);
  END IF;
  UPDATE djm.vehicle_brands SET name = v_name, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_brand_updated','vehicle_brand',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active);
END; $$;

CREATE FUNCTION public.djm_deactivate_vehicle_brand(p_id uuid, p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_brands%ROWTYPE; v_after djm.vehicle_brands%ROWTYPE;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO v_before FROM djm.vehicle_brands r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active);
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  UPDATE djm.vehicle_brands SET is_active = false, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_brand_deactivated','vehicle_brand',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active);
END; $$;

CREATE FUNCTION public.djm_create_vehicle_model(p_brand_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_name text; v_row djm.vehicle_models%ROWTYPE;
BEGIN
  PERFORM djm.require_staff();
  v_name := djm.validate_vehicle_catalog_name(p_name);
  -- Share lock melindungi pemeriksaan merek aktif dari penonaktifan bersamaan.
  PERFORM 1 FROM djm.vehicle_brands b WHERE b.id = p_brand_id AND b.is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Merek tidak ditemukan atau nonaktif.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO djm.vehicle_models(brand_id,name) VALUES(p_brand_id,v_name)
    ON CONFLICT DO NOTHING RETURNING * INTO v_row;
  IF FOUND THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
      VALUES((SELECT auth.uid()),'vehicle_model_created','vehicle_model',v_row.id,pg_catalog.to_jsonb(v_row));
  ELSE
    SELECT * INTO v_row FROM djm.vehicle_models r
      WHERE r.brand_id = p_brand_id AND djm.vehicle_catalog_name_key(r.name) = djm.vehicle_catalog_name_key(v_name)
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Katalog berubah bersamaan. Coba lagi.' USING ERRCODE = '40001';
    END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('id',v_row.id,'name',v_row.name,'is_active',v_row.is_active,
    'brand_id',v_row.brand_id);
END; $$;

CREATE FUNCTION public.djm_update_vehicle_model(p_id uuid, p_expected_version integer, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_models%ROWTYPE; v_after djm.vehicle_models%ROWTYPE; v_name text;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO v_before FROM djm.vehicle_models r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RAISE EXCEPTION 'Nama data nonaktif tidak dapat diubah.' USING ERRCODE = '22023';
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  v_name := djm.validate_vehicle_catalog_name(p_name);
  IF v_before.name = v_name THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active,
      'brand_id',v_before.brand_id);
  END IF;
  UPDATE djm.vehicle_models SET name = v_name, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_model_updated','vehicle_model',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active,
    'brand_id',v_after.brand_id);
END; $$;

CREATE FUNCTION public.djm_deactivate_vehicle_model(p_id uuid, p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before djm.vehicle_models%ROWTYPE; v_after djm.vehicle_models%ROWTYPE;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO v_before FROM djm.vehicle_models r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data katalog tidak ditemukan.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_before.is_active THEN
    RETURN pg_catalog.jsonb_build_object('id',v_before.id,'name',v_before.name,'is_active',v_before.is_active,
      'brand_id',v_before.brand_id);
  END IF;
  IF v_before.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data katalog sudah berubah. Muat ulang daftar.' USING ERRCODE = '40001';
  END IF;
  UPDATE djm.vehicle_models SET is_active = false, row_version = row_version + 1
    WHERE id = p_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES((SELECT auth.uid()),'vehicle_model_deactivated','vehicle_model',p_id,
      pg_catalog.to_jsonb(v_before),pg_catalog.to_jsonb(v_after));
  RETURN pg_catalog.jsonb_build_object('id',v_after.id,'name',v_after.name,'is_active',v_after.is_active,
    'brand_id',v_after.brand_id);
END; $$;

REVOKE ALL ON FUNCTION
  public.djm_list_vehicle_brands(),
  public.djm_list_vehicle_models(uuid),
  public.djm_create_vehicle_brand(text),
  public.djm_update_vehicle_brand(uuid,integer,text),
  public.djm_deactivate_vehicle_brand(uuid,integer),
  public.djm_create_vehicle_model(uuid,text),
  public.djm_update_vehicle_model(uuid,integer,text),
  public.djm_deactivate_vehicle_model(uuid,integer)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.djm_list_vehicle_brands(),
  public.djm_list_vehicle_models(uuid),
  public.djm_create_vehicle_brand(text),
  public.djm_update_vehicle_brand(uuid,integer,text),
  public.djm_deactivate_vehicle_brand(uuid,integer),
  public.djm_create_vehicle_model(uuid,text),
  public.djm_update_vehicle_model(uuid,integer,text),
  public.djm_deactivate_vehicle_model(uuid,integer)
TO authenticated;

COMMIT;
