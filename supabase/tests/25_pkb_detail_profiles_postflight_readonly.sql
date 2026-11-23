BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT set_config('djm_probe.owner',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),''),true) <> '' AS owner_exists,
  set_config('djm_probe.admin',coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),''),true) <> '' AS admin_exists;
DO $$
DECLARE v_staff uuid; v_order record; v_detail jsonb;
BEGIN
  IF has_function_privilege('anon','public.djm_get_service_order(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.djm_get_service_order(uuid)','EXECUTE')
    OR has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE') THEN
    RAISE EXCEPTION 'Unexpected access to PKB details';
  END IF;
  -- Compare each projected customer ID directly with its service order FK.
  v_staff := current_setting('djm_probe.owner')::uuid;
  PERFORM set_config('request.jwt.claim.sub',v_staff::text,true);
  FOR v_order IN SELECT id,customer_id FROM djm.service_orders ORDER BY created_at DESC,id DESC LIMIT 5 LOOP
    v_detail := public.djm_get_service_order(v_order.id);
    IF v_detail->>'customer_id' IS DISTINCT FROM v_order.customer_id::text THEN
      RAISE EXCEPTION 'PKB customer projection differs from its foreign key';
    END IF;
  END LOOP;
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_role text; v_order jsonb; v_detail jsonb; v_profile jsonb; v_choices jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN
    PERFORM public.djm_get_service_order(NULL);
    RAISE EXCEPTION 'Nonstaff could access detail';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  FOREACH v_role IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||v_role),true);
    IF public.djm_get_dashboard_pkb_kpis()->>'role' IS DISTINCT FROM v_role THEN
      RAISE EXCEPTION 'Missing staff role context';
    END IF;
    v_choices := public.djm_list_mechanics('','active',50,0);
    IF jsonb_typeof(v_choices->'items') IS DISTINCT FROM 'array'
      OR jsonb_array_length(v_choices->'items') IS DISTINCT FROM least(50,(v_choices->>'total')::integer)
      OR EXISTS (SELECT FROM jsonb_array_elements(v_choices->'items') item
        WHERE item->'is_active' IS DISTINCT FROM 'true'::jsonb) THEN
      RAISE EXCEPTION 'Active mechanic pagination contract mismatch';
    END IF;
    FOR v_order IN SELECT value FROM jsonb_array_elements(public.djm_list_recent_pkb()) LOOP
      v_detail := public.djm_get_service_order((v_order->>'id')::uuid);
      v_profile := public.djm_get_customer_detail((v_detail->>'customer_id')::uuid);
      IF v_profile->>'id' IS DISTINCT FROM v_detail->>'customer_id' OR v_profile->>'name' IS DISTINCT FROM v_detail->>'customer'
        OR jsonb_typeof(v_detail->'mechanic_details') IS DISTINCT FROM 'object'
        OR ARRAY(SELECT jsonb_object_keys(v_detail->'mechanic_details') ORDER BY 1) IS DISTINCT FROM
          ARRAY(SELECT jsonb_array_elements_text(v_detail->'mechanic_ids') ORDER BY 1) THEN
        RAISE EXCEPTION 'PKB profile lookup or mechanic details mismatch';
      END IF;
    END LOOP;
  END LOOP;
END $$;
SELECT jsonb_array_length(public.djm_list_recent_pkb()) AS recent_samples;
ROLLBACK;
