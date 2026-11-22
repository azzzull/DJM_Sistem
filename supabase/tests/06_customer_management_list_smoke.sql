-- PostgreSQL local disposable. Requires baseline 001–004, candidates 008–010 and Auth shim.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('10000000-0000-4000-a000-000000000001'), ('10000000-0000-4000-a000-000000000002'),
  ('10000000-0000-4000-a000-000000000003'), ('10000000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id, full_name, role, is_active) VALUES
  ('10000000-0000-4000-a000-000000000001', 'Owner QA', 'owner', true),
  ('10000000-0000-4000-a000-000000000002', 'Admin QA', 'admin', true),
  ('10000000-0000-4000-a000-000000000003', 'Staf nonaktif QA', 'admin', false);

INSERT INTO djm.customers(id, name, phone, whatsapp_phone, is_active) VALUES
  ('10000000-0000-4000-a000-000000000011', 'Alfa QA', NULL, '+6281234567890', true),
  ('10000000-0000-4000-a000-000000000012', 'alfa qa', NULL, NULL, true),
  ('10000000-0000-4000-a000-000000000013', 'Zulu QA', '081234567890', NULL, false);
INSERT INTO djm.vehicles(id, is_active) VALUES
  ('10000000-0000-4000-a000-000000000021', true),
  ('10000000-0000-4000-a000-000000000022', true),
  ('10000000-0000-4000-a000-000000000023', false);
INSERT INTO djm.vehicle_ownership_history(vehicle_id, customer_id, valid_from, valid_to) VALUES
  ('10000000-0000-4000-a000-000000000021', '10000000-0000-4000-a000-000000000011', '2026-11-19', NULL),
  ('10000000-0000-4000-a000-000000000022', '10000000-0000-4000-a000-000000000011', '2026-11-19', '2026-11-20'),
  ('10000000-0000-4000-a000-000000000022', '10000000-0000-4000-a000-000000000012', '2026-11-20', NULL),
  ('10000000-0000-4000-a000-000000000023', '10000000-0000-4000-a000-000000000011', '2026-11-19', NULL);

SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.djm_list_customers();
    RAISE EXCEPTION 'Anon could list customers';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_user text;
  v_data jsonb;
  v_first constant text := '10000000-0000-4000-a000-000000000011';
  v_second constant text := '10000000-0000-4000-a000-000000000012';
  v_last constant text := '10000000-0000-4000-a000-000000000013';
BEGIN
  FOREACH v_user IN ARRAY ARRAY['', '10000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub', v_user, true);
    BEGIN
      PERFORM public.djm_list_customers();
      RAISE EXCEPTION 'Invalid staff could list customers';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;

  FOREACH v_user IN ARRAY ARRAY['10000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000002'] LOOP
    PERFORM set_config('request.jwt.claim.sub', v_user, true);
    v_data := public.djm_list_customers(p_limit => 1);
    IF v_data->>'total_count' IS DISTINCT FROM '3' OR v_data->>'active_count' IS DISTINCT FROM '2'
      OR v_data->>'inactive_count' IS DISTINCT FROM '1' OR jsonb_array_length(v_data->'items') <> 1
      OR v_data#>>'{items,0,id}' IS DISTINCT FROM v_first OR v_data#>>'{items,0,vehicle_count}' IS DISTINCT FROM '1'
      OR v_data#>>'{items,0,whatsapp_phone}' IS DISTINCT FROM '+6281234567890' THEN
      RAISE EXCEPTION 'Default list, totals or current vehicle count mismatch: %', v_data;
    END IF;
  END LOOP;

  IF public.djm_list_customers(p_limit => 1, p_offset => 1)#>>'{items,0,id}' IS DISTINCT FROM v_second
    OR public.djm_list_customers(p_sort => 'name_desc', p_limit => 1)#>>'{items,0,id}' IS DISTINCT FROM v_last
    OR public.djm_list_customers(p_sort => 'name_desc', p_limit => 1, p_offset => 1)#>>'{items,0,id}' IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'Sorting or tie-breaker mismatch';
  END IF;

  v_data := public.djm_list_customers('0812-345', 'inactive');
  IF v_data#>>'{items,0,id}' IS DISTINCT FROM v_last OR v_data#>>'{items,0,vehicle_count}' IS DISTINCT FROM '0'
    OR v_data->>'total_count' IS DISTINCT FROM '1' OR v_data->>'active_count' IS DISTINCT FROM '1'
    OR v_data->>'inactive_count' IS DISTINCT FROM '1'
    OR public.djm_list_customers('ALFA', 'active')->>'total_count' IS DISTINCT FROM '2'
    OR public.djm_list_customers('%')->>'total_count' IS DISTINCT FROM '0'
    OR public.djm_list_customers(p_offset => 3)->'items' IS DISTINCT FROM '[]'::jsonb
    OR public.djm_list_customers(p_offset => 3)->>'total_count' IS DISTINCT FROM '3'
    OR public.djm_list_customer_vehicles(v_second::uuid)#>>'{0,vehicle_id}' IS DISTINCT FROM '10000000-0000-4000-a000-000000000022' THEN
    RAISE EXCEPTION 'Status, contact search, ownership or empty page mismatch';
  END IF;

  BEGIN
    PERFORM public.djm_list_customers(p_limit => 51);
    RAISE EXCEPTION 'Invalid limit accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_list_customers(p_offset => 10001);
    RAISE EXCEPTION 'Invalid offset accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_list_customers(p_sort => 'unknown');
    RAISE EXCEPTION 'Unknown sort accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_list_customers(p_status => NULL);
    RAISE EXCEPTION 'Null status accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END;
$$;
ROLLBACK;
