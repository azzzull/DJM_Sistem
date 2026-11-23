-- Run only on a disposable database with all official migrations through 017 applied.
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('01700000-0000-4000-a000-000000000001'), ('01700000-0000-4000-a000-000000000002'),
  ('01700000-0000-4000-a000-000000000003'), ('01700000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id, full_name, role, is_active) VALUES
  ('01700000-0000-4000-a000-000000000001','QA Owner','owner',true),
  ('01700000-0000-4000-a000-000000000002','QA Admin','admin',true),
  ('01700000-0000-4000-a000-000000000003','QA Owner Nonaktif','owner',false);
INSERT INTO djm.customers(id, name) VALUES ('01700000-0000-4000-a000-000000000011','QA Pelanggan');
INSERT INTO djm.vehicles(id, current_plate) VALUES ('01700000-0000-4000-a000-000000000012','B 1700 QA');
INSERT INTO djm.vehicle_ownership_history(vehicle_id, customer_id, valid_from) VALUES
  ('01700000-0000-4000-a000-000000000012','01700000-0000-4000-a000-000000000011','2026-11-01');
INSERT INTO djm.mechanics(id, name, phone, specialization) VALUES
  ('01700000-0000-4000-a000-000000000021','QA Reaktivasi','+6281230000170','Kelistrikan');
INSERT INTO djm.service_orders(id, order_number, customer_id, vehicle_id) VALUES
  ('01700000-0000-4000-a000-000000000031','QA-017-HISTORY',
    '01700000-0000-4000-a000-000000000011','01700000-0000-4000-a000-000000000012');
INSERT INTO djm.mechanic_assignments(service_order_id, mechanic_id) VALUES
  ('01700000-0000-4000-a000-000000000031','01700000-0000-4000-a000-000000000021');
SELECT set_config('djm.qa017.history', (
  SELECT to_jsonb(a)::text FROM djm.mechanic_assignments a
  WHERE service_order_id = '01700000-0000-4000-a000-000000000031'
), true);

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'Expected SQLSTATE %, but the operation succeeded', p_state;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> p_state THEN RAISE; END IF;
END;
$$;

DO $$
DECLARE signature text := 'public.djm_reactivate_mechanic(uuid,integer)';
BEGIN
  IF has_function_privilege('anon', signature, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', signature, 'EXECUTE')
    OR has_table_privilege('authenticated','djm.mechanics','UPDATE') THEN
    RAISE EXCEPTION 'Incorrect mechanic reactivation privileges';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_error(
  'SELECT public.djm_reactivate_mechanic(''01700000-0000-4000-a000-000000000021'', 1)', '42501');
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['01700000-0000-4000-a000-000000000002',
    '01700000-0000-4000-a000-000000000003','01700000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub', actor, true);
    PERFORM pg_temp.expect_error(
      'SELECT public.djm_reactivate_mechanic(''01700000-0000-4000-a000-000000000021'', 1)', '42501');
  END LOOP;
END $$;

SET LOCAL request.jwt.claim.sub = '01700000-0000-4000-a000-000000000001';
DO $$
DECLARE
  mechanic_id constant uuid := '01700000-0000-4000-a000-000000000021';
  customer_id constant uuid := '01700000-0000-4000-a000-000000000011';
  vehicle_id constant uuid := '01700000-0000-4000-a000-000000000012';
  request_key uuid := gen_random_uuid();
  before_data jsonb;
  after_data jsonb;
  receipt jsonb;
BEGIN
  PERFORM pg_temp.expect_error(
    'SELECT public.djm_reactivate_mechanic(''01700000-0000-4000-a000-000000000099'', 1)', 'P0002');
  before_data := public.djm_deactivate_mechanic(mechanic_id, 1);
  PERFORM pg_temp.expect_error(format('SELECT public.djm_reactivate_mechanic(%L, 1)', mechanic_id), '40001');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L, %L, %L, now(), p_mechanic_ids => ARRAY[%L::uuid])',
    request_key, customer_id, vehicle_id, mechanic_id), '23514');
  after_data := public.djm_reactivate_mechanic(mechanic_id, 2);
  IF after_data IS DISTINCT FROM (before_data || '{"is_active":true,"row_version":3}'::jsonb)
    OR public.djm_reactivate_mechanic(mechanic_id, 2) IS DISTINCT FROM after_data
    OR public.djm_list_mechanics('QA Reaktivasi','active')->'items' IS DISTINCT FROM jsonb_build_array(after_data)
    OR public.djm_list_mechanics('QA Reaktivasi','inactive')->'items' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Reactivation, replay or list status failed';
  END IF;

  receipt := public.djm_create_service_order(request_key, customer_id, vehicle_id, now(), p_mechanic_ids => ARRAY[mechanic_id]);
  IF public.djm_get_service_order((receipt->>'pkb_id')::uuid)->'mechanics' IS DISTINCT FROM '["QA Reaktivasi"]'::jsonb THEN
    RAISE EXCEPTION 'Reactivated mechanic could not be assigned to a PKB on the same UUID';
  END IF;

  PERFORM public.djm_deactivate_mechanic(mechanic_id, 3);
  PERFORM pg_temp.expect_error(format('SELECT public.djm_reactivate_mechanic(%L, 2)', mechanic_id), '40001');
END $$;
RESET ROLE;

DO $$
DECLARE v_mechanic_id constant uuid := '01700000-0000-4000-a000-000000000021';
BEGIN
  IF (SELECT to_jsonb(a) FROM djm.mechanic_assignments a WHERE a.mechanic_id = v_mechanic_id
    AND a.service_order_id = '01700000-0000-4000-a000-000000000031') IS DISTINCT FROM
    current_setting('djm.qa017.history')::jsonb THEN
    RAISE EXCEPTION 'Reactivation modified assignment history';
  END IF;
  IF (SELECT count(*) FROM djm.audit_logs WHERE entity_id = v_mechanic_id AND action = 'mechanic_reactivated') <> 1
    OR NOT EXISTS (SELECT FROM djm.audit_logs WHERE entity_id = v_mechanic_id AND entity_type = 'mechanic'
      AND action = 'mechanic_reactivated' AND actor_user_id = '01700000-0000-4000-a000-000000000001'
      AND before_data->>'is_active' = 'false' AND before_data->>'row_version' = '2'
      AND after_data->>'is_active' = 'true' AND after_data->>'row_version' = '3') THEN
    RAISE EXCEPTION 'Reactivation audit was missing or duplicated';
  END IF;
END $$;

ROLLBACK;
SELECT 'PASS mechanic reactivation authorization, stale version, retry, audit, assignment history and PKB';
