-- Run inside a READ ONLY transaction against the deployed database.
DO $catalog$
DECLARE
  signature regprocedure;
  sample record;
BEGIN
  IF current_setting('transaction_read_only') <> 'on' THEN
    RAISE EXCEPTION 'PKB postflight requires a read-only transaction';
  END IF;
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_create_service_order(uuid,uuid,uuid,timestamptz,integer,text,text,boolean,uuid[],text[])'::regprocedure,
    'public.djm_get_service_order(uuid)'::regprocedure,
    'public.djm_list_pkb(text,text,integer,integer)'::regprocedure
  ] LOOP
    IF NOT has_function_privilege('authenticated', signature, 'EXECUTE')
      OR has_function_privilege('anon', signature, 'EXECUTE')
      OR NOT EXISTS (
        SELECT FROM pg_proc WHERE oid = signature AND prosecdef
          AND 'search_path=""' = ANY(proconfig)
      ) THEN
      RAISE EXCEPTION 'Unexpected RPC privileges or search path: %', signature;
    END IF;
  END LOOP;

  IF has_schema_privilege('anon', 'djm', 'USAGE')
    OR has_schema_privilege('authenticated', 'djm', 'USAGE')
    OR NOT EXISTS (
      SELECT FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
      WHERE c.conrelid = 'djm.service_orders'::regclass
        AND a.attname = 'order_number' AND c.contype = 'u' AND c.convalidated
    )
    OR (SELECT count(*) FROM pg_trigger
        WHERE tgenabled IN ('O','A') AND (
          (tgrelid = 'djm.service_orders'::regclass
            AND tgname IN ('protect_service_order_number','retain_service_order_numbers'))
          OR (tgrelid = 'djm.mechanic_assignments'::regclass AND tgname = 'djm_active_mechanic_assignment')
        )) <> 3 THEN
    RAISE EXCEPTION 'PKB schema, unique number or active triggers differ from contract';
  END IF;
  IF EXISTS (
    SELECT FROM generate_series(1,128)
    WHERE djm.generate_pkb_number() !~ '^PKB-[A-HJ-NP-Z2-9]{8}$'
  ) THEN
    RAISE EXCEPTION 'PKB generator returned a number outside the approved format';
  END IF;

  SELECT id, order_number INTO sample FROM djm.service_orders ORDER BY checked_in_at DESC, id DESC LIMIT 1;
  PERFORM set_config('djm.qa016.sample_id', coalesce(sample.id::text,''), true);
  PERFORM set_config('djm.qa016.sample_number', coalesce(sample.order_number,''), true);
  PERFORM set_config('djm.qa016.total', (SELECT count(*) FROM djm.service_orders)::text, true);
  PERFORM set_config('djm.qa016.owner_id', (
    SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role = 'owner' ORDER BY user_id LIMIT 1
  ), true);
  PERFORM set_config('djm.qa016.admin_id', (
    SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role = 'admin' ORDER BY user_id LIMIT 1
  ), true);
  PERFORM set_config('djm.qa016.outsider_id', coalesce((
    SELECT u.id::text FROM auth.users u
    WHERE NOT EXISTS (SELECT FROM djm.staff_profiles s WHERE s.user_id = u.id AND s.is_active)
    ORDER BY u.id LIMIT 1
  ), gen_random_uuid()::text), true);
END $catalog$;

SET LOCAL ROLE authenticated;
DO $roles$
DECLARE
  role_name text;
  list_result jsonb;
  detail jsonb;
  sample_id uuid := nullif(current_setting('djm.qa016.sample_id'),'')::uuid;
  sample_number text := current_setting('djm.qa016.sample_number');
  sentinel uuid := gen_random_uuid();
BEGIN
  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    IF nullif(current_setting('djm.qa016.' || role_name || '_id'),'') IS NULL THEN
      RAISE EXCEPTION 'No active % profile available for PKB postflight', role_name;
    END IF;
    PERFORM set_config('request.jwt.claim.sub', current_setting('djm.qa016.' || role_name || '_id'), true);
    list_result := public.djm_list_pkb();
    IF (list_result->>'total')::bigint IS DISTINCT FROM current_setting('djm.qa016.total')::bigint
      OR jsonb_array_length(list_result->'items') IS DISTINCT FROM least(20,current_setting('djm.qa016.total')::bigint) THEN
      RAISE EXCEPTION 'PKB list result differs from expected data for %', role_name;
    END IF;
    BEGIN
      PERFORM public.djm_create_service_order(NULL,NULL,NULL,NULL);
      RAISE EXCEPTION 'PKB creation validation was not enforced for %', role_name;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
      PERFORM public.djm_get_service_order(sentinel);
      RAISE EXCEPTION 'Missing PKB did not return an error for %', role_name;
    EXCEPTION WHEN no_data_found THEN NULL;
    END;
    IF sample_id IS NOT NULL THEN
      detail := public.djm_get_service_order(sample_id);
      list_result := public.djm_list_pkb(p_query => lower(sample_number));
      IF detail->>'id' IS DISTINCT FROM sample_id::text
        OR detail->>'order_number' IS DISTINCT FROM sample_number
        OR NOT (detail ?& ARRAY['mechanics','entrusted_items','created_by_name'])
        OR list_result->'items'->0->>'id' IS DISTINCT FROM sample_id::text THEN
        RAISE EXCEPTION 'Saved PKB detail or number search failed for %', role_name;
      END IF;
    END IF;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', current_setting('djm.qa016.outsider_id'), true);
  BEGIN
    PERFORM public.djm_create_service_order(NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Nonstaff passed the PKB create guard';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_get_service_order(sentinel);
    RAISE EXCEPTION 'Nonstaff passed the PKB detail guard';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.djm_list_pkb();
    RAISE EXCEPTION 'Nonstaff passed the PKB list guard';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $roles$;
RESET ROLE;

SELECT jsonb_build_object(
  'staff_probes', 'PASS',
  'nonstaff_probes', 'PASS',
  'generator_samples', 128,
  'existing_detail_and_search', nullif(current_setting('djm.qa016.sample_id'),'') IS NOT NULL
);
