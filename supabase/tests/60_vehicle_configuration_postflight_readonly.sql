\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='20s';

DO $$
DECLARE
  v_rpc text;
  v_table text;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY[
    'djm_list_vehicle_configurations(uuid)','djm_save_vehicle_configuration(uuid,uuid,uuid,integer,jsonb)',
    'djm_register_sparepart_configurations(uuid,text,text,jsonb)','djm_save_sparepart_configuration_edit(uuid,uuid,text,jsonb,jsonb)',
    'djm_review_sparepart_legacy_fitment(uuid,uuid)','djm_save_sparepart_substitution(uuid,uuid,uuid,boolean)',
    'djm_list_sparepart_substitutions(uuid,uuid)'
  ] LOOP
    IF NOT has_function_privilege('authenticated','public.'||v_rpc,'EXECUTE')
      OR has_function_privilege('anon','public.'||v_rpc,'EXECUTE')
      OR has_function_privilege('service_role','public.'||v_rpc,'EXECUTE')
    THEN RAISE EXCEPTION 'Unexpected grant on %',v_rpc; END IF;
  END LOOP;

  FOREACH v_table IN ARRAY ARRAY['vehicle_configurations','sparepart_vehicle_configurations','sparepart_substitutions'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('djm.'||v_table)::regclass)
      OR has_table_privilege('authenticated','djm.'||v_table,'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('anon','djm.'||v_table,'SELECT, INSERT, UPDATE, DELETE')
      OR has_table_privilege('service_role','djm.'||v_table,'SELECT, INSERT, UPDATE, DELETE')
    THEN RAISE EXCEPTION 'RLS or internal grants unexpected on %',v_table; END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_index
      WHERE indexrelid='djm.vehicle_configurations_identity'::regclass
        AND indrelid='djm.vehicle_configurations'::regclass
        AND indisunique AND indisvalid AND indnullsnotdistinct AND indnkeyatts=9)
    OR NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid='djm.vehicle_configurations'::regclass AND confrelid='djm.vehicle_models'::regclass
        AND contype='f' AND convalidated)
  THEN RAISE EXCEPTION 'Configuration composite identity or parent FK unexpected'; END IF;

  IF EXISTS (SELECT 1 FROM djm.vehicle_configurations)
    OR EXISTS (SELECT 1 FROM djm.sparepart_vehicle_configurations)
    OR EXISTS (SELECT 1 FROM djm.sparepart_substitutions)
    OR EXISTS (
      SELECT 1 FROM djm.spareparts p
      JOIN djm.sparepart_vehicle_models m ON m.sparepart_id=p.id
      WHERE NOT (djm.inventory_catalog_fields(p)->'vehicle_models') @>
        jsonb_build_array(djm.sparepart_fitment_fields(m)||jsonb_build_object('id',m.vehicle_model_id,'legacy_review',true))
    )
  THEN RAISE EXCEPTION 'Unexpected configuration seed, mapping, or loss of legacy verification'; END IF;
END;
$$;

SELECT user_id AS owner_id FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1 \gset
SELECT user_id AS admin_id FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1 \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',:'owner_id',true) AS owner_context \gset
DO $$
BEGIN
  IF public.djm_list_vehicle_configurations() <> '[]'::jsonb THEN RAISE EXCEPTION 'Unexpected Owner catalog'; END IF;
  BEGIN
    PERFORM public.djm_save_vehicle_configuration(NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Owner malformed input should fail validation';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;
SELECT set_config('request.jwt.claim.sub',:'admin_id',true) AS admin_context \gset
DO $$
BEGIN
  IF public.djm_list_vehicle_configurations() <> '[]'::jsonb
    OR public.djm_list_sparepart_substitutions(NULL,NULL) <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Unexpected Admin configuration or alternatives result'; END IF;
  BEGIN
    PERFORM public.djm_save_vehicle_configuration(NULL,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Admin configuration edit should be denied';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_save_sparepart_substitution(NULL,NULL,NULL,true);
    RAISE EXCEPTION 'Admin substitution edit should be denied';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_review_sparepart_legacy_fitment(NULL,NULL);
    RAISE EXCEPTION 'Admin legacy review should be denied';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
ROLLBACK;
SELECT 'PASS 039 catalog identity, empty cutover, original legacy fitment, ACL/RLS and Owner/Admin';
