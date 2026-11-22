-- Jalankan pada target development yang disetujui setelah 011. Memerlukan Owner dan Admin aktif.
-- Subtransaksi selalu dibatalkan. ID sequence audit bisa maju meski baris uji dibatalkan.
DO $probe$
DECLARE
  v_owner uuid;
  v_admin uuid;
  v_tag text := 'QA P2-02 ' || pg_catalog.gen_random_uuid()::text;
  v_brand uuid;
  v_model uuid;
  v_owner_model uuid;
  v_catalog jsonb;
  v_rolled_back boolean := false;
BEGIN
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE role = 'owner' AND is_active ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE role = 'admin' AND is_active ORDER BY user_id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL THEN
    RAISE EXCEPTION 'Probe katalog memerlukan profil Owner dan Admin aktif.';
  END IF;

  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_admin::text, true);
    v_brand := (public.djm_create_vehicle_brand(v_tag)->>'id')::uuid;
    v_model := (public.djm_create_vehicle_model(v_brand,'Model QA')->>'id')::uuid;
    IF (public.djm_create_vehicle_brand(' ' || pg_catalog.upper(v_tag) || ' ')->>'id')::uuid IS DISTINCT FROM v_brand
      OR (public.djm_create_vehicle_model(v_brand,'MODEL  QA')->>'id')::uuid IS DISTINCT FROM v_model THEN
      RAISE EXCEPTION 'Retry tidak mengembalikan ID kanonik.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(public.djm_list_vehicle_brands()) b
      WHERE b->>'id' = v_brand::text AND b->>'model_count' = '1'
    ) OR (public.djm_list_vehicle_models(v_brand)->0->>'id')::uuid IS DISTINCT FROM v_model THEN
      RAISE EXCEPTION 'Daftar manajemen tidak melihat record yang dibuat.';
    END IF;
    v_catalog := public.djm_list_vehicle_catalog();
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(v_catalog) b
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(b->'models') m
      WHERE b->>'id' = v_brand::text AND m->>'id' = v_model::text
    ) THEN RAISE EXCEPTION 'Katalog aktif tidak melihat record yang dibuat.'; END IF;
    BEGIN
      PERFORM public.djm_update_vehicle_model(v_model,1,'Model QA Admin');
      RAISE EXCEPTION 'Admin berhasil rename model.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM public.djm_deactivate_vehicle_brand(v_brand,1);
      RAISE EXCEPTION 'Admin berhasil menonaktifkan merek.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_owner::text, true);
    v_owner_model := (public.djm_create_vehicle_model(v_brand,'Model QA Owner')->>'id')::uuid;
    PERFORM public.djm_update_vehicle_model(v_model,1,'Model QA Baru');
    PERFORM public.djm_deactivate_vehicle_brand(v_brand,1);
    IF EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(public.djm_list_vehicle_catalog()) b
      WHERE b->>'id' = v_brand::text
    ) THEN RAISE EXCEPTION 'Merek nonaktif tampil di katalog aktif.'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(public.djm_list_vehicle_models(v_brand)) m
      WHERE m->>'id' = v_model::text AND m->>'name' = 'Model QA Baru' AND m->>'is_active' = 'true'
    ) THEN RAISE EXCEPTION 'Model atau statusnya berubah saat merek dinonaktifkan.'; END IF;
    RESET ROLE;

    IF (SELECT COUNT(*) FROM djm.audit_logs WHERE entity_id IN (v_brand,v_model) AND actor_user_id = v_admin
      AND action IN ('vehicle_brand_created','vehicle_model_created')) <> 2
    OR (SELECT COUNT(*) FROM djm.audit_logs WHERE entity_id IN (v_brand,v_model,v_owner_model) AND actor_user_id = v_owner
      AND action IN ('vehicle_model_created','vehicle_model_updated','vehicle_brand_deactivated')) <> 3 THEN
      RAISE EXCEPTION 'Audit katalog atau actor tidak sesuai.';
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P2D02', MESSAGE = 'Rollback fixture katalog P2-02.';
  EXCEPTION WHEN SQLSTATE 'P2D02' THEN
    v_rolled_back := true;
  END;

  IF NOT v_rolled_back
    OR EXISTS (SELECT 1 FROM djm.vehicle_brands WHERE id = v_brand)
    OR EXISTS (SELECT 1 FROM djm.vehicle_models WHERE id IN (v_model,v_owner_model))
    OR EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id IN (v_brand,v_model,v_owner_model)) THEN
    RAISE EXCEPTION 'Rollback fixture katalog P2-02 gagal.';
  END IF;
  RAISE NOTICE 'PASS katalog 011: role Owner/Admin, canonical ID, daftar, audit, dan rollback.';
END;
$probe$;
