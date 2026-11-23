-- Run as the production operator. This probe emits only booleans and counts.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT set_config('djm_probe.owner', coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1), ''), true) <> '' AS owner_exists,
  set_config('djm_probe.admin', coalesce((SELECT user_id::text FROM djm.staff_profiles
  WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1), ''), true) <> '' AS admin_exists;

DO $$
DECLARE v_rpc text;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY['public.djm_set_pkb_mechanics(uuid,integer,uuid[])',
    'public.djm_transition_pkb_status(uuid,text,text)','public.djm_get_service_order(uuid)'] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected PKB RPC privilege: %', v_rpc;
    END IF;
  END LOOP;
  IF has_schema_privilege('authenticated','djm','USAGE') OR has_schema_privilege('anon','djm','USAGE')
    OR has_table_privilege('authenticated','djm.mechanic_assignments','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','djm.service_orders','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Unexpected internal schema or table privilege';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE v_role text; v_row jsonb; v_detail jsonb; v_query text; v_list jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN
    PERFORM public.djm_set_pkb_mechanics(NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff reached assignment validation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_transition_pkb_status(NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff reached status validation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  FOREACH v_role IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||v_role),true);
    IF public.djm_get_dashboard_pkb_kpis()->>'role' IS DISTINCT FROM v_role THEN
      RAISE EXCEPTION 'Missing role context or dashboard access';
    END IF;
    BEGIN
      PERFORM public.djm_set_pkb_mechanics(NULL,NULL,NULL);
      RAISE EXCEPTION 'Invalid assignment parameters accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
      PERFORM public.djm_transition_pkb_status(NULL,NULL,NULL);
      RAISE EXCEPTION 'Invalid status parameters accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    FOR v_row IN SELECT value FROM jsonb_array_elements(public.djm_list_recent_pkb()) LOOP
      v_detail := public.djm_get_service_order((v_row->>'id')::uuid);
      IF v_detail->>'id' IS DISTINCT FROM v_row->>'id' OR v_detail->>'status' IS DISTINCT FROM v_row->>'status'
        OR coalesce((v_detail->>'assignment_version')::integer,0) < 1
        OR jsonb_typeof(v_detail->'mechanics') IS DISTINCT FROM 'array'
        OR jsonb_typeof(v_detail->'mechanic_ids') IS DISTINCT FROM 'array'
        OR jsonb_array_length(v_detail->'mechanic_ids') <> jsonb_array_length(v_detail->'mechanics') THEN
        RAISE EXCEPTION 'Canonical detail and recent work are inconsistent';
      END IF;
      FOREACH v_query IN ARRAY ARRAY[v_detail->>'order_number',v_detail->>'plate',v_detail->>'customer'] LOOP
        CONTINUE WHEN nullif(btrim(v_query),'') IS NULL;
        v_list := public.djm_list_pkb(v_query,v_detail->>'status',100,0);
        IF (v_list->>'total')::integer < 1 OR ((v_list->>'total')::integer <= 100 AND NOT EXISTS (
          SELECT FROM jsonb_array_elements(v_list->'items') item WHERE item->>'id'=v_detail->>'id'
        )) THEN
          RAISE EXCEPTION 'Canonical PKB not found by search and status filter';
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
SELECT jsonb_array_length(public.djm_list_recent_pkb()) AS recent_samples;
ROLLBACK;
