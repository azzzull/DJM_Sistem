-- PostgreSQL fixture lokal disposable dengan 001-004 dan 008-011. Seluruh data uji di-rollback.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('11000000-0000-4000-a000-000000000001'), ('11000000-0000-4000-a000-000000000002'),
  ('11000000-0000-4000-a000-000000000003'), ('11000000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  ('11000000-0000-4000-a000-000000000001','QA Owner','owner',true),
  ('11000000-0000-4000-a000-000000000002','QA Admin','admin',true),
  ('11000000-0000-4000-a000-000000000003','QA Nonaktif','admin',false);

DO $$
DECLARE v_rpc record;
BEGIN
  FOR v_rpc IN
    SELECT p.oid, p.proname, p.prosecdef, p.proconfig
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'djm_list_vehicle_brands','djm_list_vehicle_models','djm_create_vehicle_brand','djm_create_vehicle_model',
      'djm_update_vehicle_brand','djm_update_vehicle_model','djm_deactivate_vehicle_brand','djm_deactivate_vehicle_model')
  LOOP
    IF NOT v_rpc.prosecdef OR NOT ('search_path=""' = ANY(v_rpc.proconfig))
      OR has_function_privilege('anon',v_rpc.oid,'EXECUTE')
      OR NOT has_function_privilege('authenticated',v_rpc.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'ACL or search_path incorrect for %',v_rpc.proname;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated','djm.vehicle_brands','INSERT')
    OR has_table_privilege('authenticated','djm.vehicle_models','UPDATE')
    OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_function_privilege('authenticated','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Internal write or legacy registration exposed';
  END IF;
END $$;

SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.djm_create_vehicle_brand('QA Denied');
    RAISE EXCEPTION 'Anonymous could create';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE v_user text;
BEGIN
  FOREACH v_user IN ARRAY ARRAY['','11000000-0000-4000-a000-000000000003','11000000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub',v_user,true);
    BEGIN
      PERFORM public.djm_list_vehicle_brands();
      RAISE EXCEPTION 'Invalid staff listed brands';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM public.djm_create_vehicle_model(NULL,'QA Denied');
      RAISE EXCEPTION 'Invalid staff created model';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM public.djm_create_vehicle_brand('QA Denied');
      RAISE EXCEPTION 'Invalid staff created brand';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;

SET LOCAL request.jwt.claim.sub='11000000-0000-4000-a000-000000000002';
DO $$
DECLARE v_hyundai uuid; v_brand uuid; v_other uuid; v_model uuid; v_other_model uuid; v_data jsonb;
BEGIN
  SELECT (b->>'id')::uuid INTO STRICT v_hyundai
    FROM jsonb_array_elements(public.djm_list_vehicle_catalog()) b WHERE b->>'name' = 'Hyundai';
  IF (public.djm_create_vehicle_brand(E'\t HYUNDAI \n')->>'id')::uuid IS DISTINCT FROM v_hyundai THEN
    RAISE EXCEPTION 'Existing brand canonical ID mismatch';
  END IF;
  v_brand := (public.djm_create_vehicle_brand(E'  QA \t Brand  ')->>'id')::uuid;
  v_other := (public.djm_create_vehicle_brand('QA Škoda')->>'id')::uuid;
  v_model := (public.djm_create_vehicle_model(v_brand,'QA  Model')->>'id')::uuid;
  v_other_model := (public.djm_create_vehicle_model(v_other,'QA Model')->>'id')::uuid;
  IF (public.djm_create_vehicle_brand(U&'qa\00A0brand')->>'id')::uuid IS DISTINCT FROM v_brand
    OR (public.djm_create_vehicle_brand('qa škoda')->>'id')::uuid IS DISTINCT FROM v_other
    OR (public.djm_create_vehicle_model(v_brand,E'  qa \t MODEL')->>'id')::uuid IS DISTINCT FROM v_model
    OR v_model = v_other_model THEN
    RAISE EXCEPTION 'Normalisasi atau scope keunikan gagal';
  END IF;
  SELECT b INTO STRICT v_data FROM jsonb_array_elements(public.djm_list_vehicle_brands()) b WHERE b->>'id' = v_brand::text;
  IF v_data->>'name' <> 'QA Brand' OR (v_data->>'model_count')::integer <> 1
    OR (public.djm_list_vehicle_models(v_brand)->0->>'id')::uuid IS DISTINCT FROM v_model
    OR jsonb_array_length(public.djm_list_vehicle_models(v_brand)) <> 1 THEN
    RAISE EXCEPTION 'Daftar merek/model atau jumlah model salah';
  END IF;
  BEGIN
    PERFORM public.djm_create_vehicle_model('11000000-0000-4000-a000-000000000099','QA Model');
    RAISE EXCEPTION 'Nonexistent brand accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_create_vehicle_brand(E'\n \t');
    RAISE EXCEPTION 'Empty name accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_update_vehicle_brand(v_brand,1,'QA Admin edit');
    RAISE EXCEPTION 'Admin could rename brand';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_deactivate_vehicle_brand(v_brand,1);
    RAISE EXCEPTION 'Admin could deactivate brand';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_update_vehicle_model(v_model,1,'QA Admin edit');
    RAISE EXCEPTION 'Admin could rename model';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_deactivate_vehicle_model(v_model,1);
    RAISE EXCEPTION 'Admin could deactivate model';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('djm_qa.brand',v_brand::text,true), set_config('djm_qa.model',v_model::text,true),
    set_config('djm_qa.other_brand',v_other::text,true), set_config('djm_qa.other_model',v_other_model::text,true);
END $$;
RESET ROLE;

INSERT INTO djm.customers(id,name) VALUES ('11000000-0000-4000-a000-000000000011','QA Pelanggan');
INSERT INTO djm.vehicles(id,brand_id,model_id,make,model) VALUES ('11000000-0000-4000-a000-000000000012',
  current_setting('djm_qa.brand')::uuid,current_setting('djm_qa.model')::uuid,'QA Brand','QA Model');
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES
  ('11000000-0000-4000-a000-000000000012','11000000-0000-4000-a000-000000000011',CURRENT_DATE);
DO $$
BEGIN
  BEGIN
    INSERT INTO djm.vehicles(brand_id,model_id) VALUES (current_setting('djm_qa.brand')::uuid,current_setting('djm_qa.other_model')::uuid);
    RAISE EXCEPTION 'Cross-brand FK accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='11000000-0000-4000-a000-000000000001';
DO $$
DECLARE v_brand uuid := current_setting('djm_qa.brand')::uuid;
  v_model uuid := current_setting('djm_qa.model')::uuid;
  v_other uuid := current_setting('djm_qa.other_brand')::uuid;
  v_row jsonb;
BEGIN
  IF (public.djm_create_vehicle_brand('QA Owner Brand')->>'is_active')::boolean IS DISTINCT FROM true
    OR (public.djm_create_vehicle_model(v_other,'QA Owner Model')->>'brand_id')::uuid IS DISTINCT FROM v_other THEN
    RAISE EXCEPTION 'Owner could not create active entries';
  END IF;
  BEGIN
    PERFORM public.djm_update_vehicle_brand(v_brand,1,'qa škoda');
    RAISE EXCEPTION 'Duplicate rename accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM public.djm_update_vehicle_brand(v_brand,1,'QA Brand Rename');
  PERFORM public.djm_update_vehicle_model(v_model,1,'QA Model Rename');
  BEGIN
    PERFORM public.djm_deactivate_vehicle_brand(v_brand,1);
    RAISE EXCEPTION 'Stale write accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;

  PERFORM public.djm_deactivate_vehicle_model(v_model,2);
  PERFORM public.djm_deactivate_vehicle_model(v_model,2);
  v_row := public.djm_create_vehicle_model(v_brand,' qa model rename ');
  IF (v_row->>'id')::uuid IS DISTINCT FROM v_model OR (v_row->>'is_active')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Inactive canonical model not preserved';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(public.djm_list_vehicle_catalog()) b
    CROSS JOIN LATERAL jsonb_array_elements(b->'models') m WHERE m->>'id' = v_model::text
  ) THEN RAISE EXCEPTION 'Inactive model leak in picker'; END IF;
  PERFORM public.djm_deactivate_vehicle_brand(v_brand,2);
  PERFORM public.djm_deactivate_vehicle_brand(v_brand,2);
  v_row := public.djm_create_vehicle_brand('qa brand rename');
  IF (v_row->>'id')::uuid IS DISTINCT FROM v_brand OR (v_row->>'is_active')::boolean IS DISTINCT FROM false
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.djm_list_vehicle_catalog()) b WHERE b->>'id'=v_brand::text) THEN
    RAISE EXCEPTION 'Inactive brand leaked or recreated';
  END IF;
  BEGIN
    PERFORM public.djm_create_vehicle_model(v_brand,'QA Denied');
    RAISE EXCEPTION 'Created model on inactive brand';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  v_row := public.djm_list_customer_vehicles('11000000-0000-4000-a000-000000000011')->0;
  IF v_row->>'vehicle_id' IS DISTINCT FROM '11000000-0000-4000-a000-000000000012'
    OR v_row->>'brand' IS DISTINCT FROM 'QA Brand Rename' OR v_row->>'model' IS DISTINCT FROM 'QA Model Rename' THEN
    RAISE EXCEPTION 'Relasi kendaraan tidak bertahan';
  END IF;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT COUNT(*) FROM djm.audit_logs WHERE entity_id IN
    (current_setting('djm_qa.brand')::uuid,current_setting('djm_qa.model')::uuid)
    AND action LIKE '%_created' AND actor_user_id='11000000-0000-4000-a000-000000000002'
    AND before_data IS NULL AND after_data->>'is_active' = 'true') <> 2
  OR (SELECT COUNT(*) FROM djm.audit_logs WHERE entity_id IN
    (current_setting('djm_qa.brand')::uuid,current_setting('djm_qa.model')::uuid)
    AND action LIKE '%_updated' AND actor_user_id='11000000-0000-4000-a000-000000000001'
    AND before_data->>'name' <> after_data->>'name') <> 2
  OR (SELECT COUNT(*) FROM djm.audit_logs WHERE entity_id IN
    (current_setting('djm_qa.brand')::uuid,current_setting('djm_qa.model')::uuid)
    AND action LIKE '%_deactivated' AND actor_user_id='11000000-0000-4000-a000-000000000001'
    AND before_data->>'is_active' = 'true' AND after_data->>'is_active' = 'false') <> 2
  OR NOT EXISTS (SELECT 1 FROM djm.vehicles v WHERE v.id='11000000-0000-4000-a000-000000000012'
    AND v.brand_id=current_setting('djm_qa.brand')::uuid AND v.model_id=current_setting('djm_qa.model')::uuid
    AND v.make='QA Brand' AND v.model='QA Model') THEN
    RAISE EXCEPTION 'Audit actor, perubahan atau snapshot kendaraan salah';
  END IF;
END $$;
ROLLBACK;
\echo PASS katalog 011: permission, canonical IDs, rename/deactivate, audit dan referensi kendaraan
