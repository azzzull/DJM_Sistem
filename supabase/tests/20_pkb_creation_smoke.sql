-- Local fixture. Run with 20_pkb_creation_local.ps1 and the candidate in supabase/proposals.
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('01600000-0000-4000-a000-000000000001'), ('01600000-0000-4000-a000-000000000002'),
  ('01600000-0000-4000-a000-000000000003'), ('01600000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  ('01600000-0000-4000-a000-000000000001','P3 Owner','owner',true),
  ('01600000-0000-4000-a000-000000000002','P3 Admin','admin',true),
  ('01600000-0000-4000-a000-000000000003','P3 Nonaktif','admin',false);
INSERT INTO djm.customers(id,name,is_active) VALUES
  ('01600000-0000-4000-a000-000000000011','P3 Pelanggan A',true),
  ('01600000-0000-4000-a000-000000000012','P3 Pelanggan B',true),
  ('01600000-0000-4000-a000-000000000013','P3 Pelanggan C',false);
INSERT INTO djm.vehicles(id,current_plate,is_active) VALUES
  ('01600000-0000-4000-a000-000000000021','B 1601 QA',true),
  ('01600000-0000-4000-a000-000000000022','B 1602 QA',false);
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES
  ('01600000-0000-4000-a000-000000000021','01600000-0000-4000-a000-000000000011','2026-11-01'),
  ('01600000-0000-4000-a000-000000000022','01600000-0000-4000-a000-000000000011','2026-11-01');
INSERT INTO djm.mechanics(id,name,is_active) VALUES
  ('01600000-0000-4000-a000-000000000031','P3 Mekanik A',true),
  ('01600000-0000-4000-a000-000000000032','P3 Mekanik B',true),
  ('01600000-0000-4000-a000-000000000033','P3 Mekanik C',false);
INSERT INTO djm.service_orders(order_number,customer_id,vehicle_id,checked_in_at)
  VALUES('PKB-000001','01600000-0000-4000-a000-000000000011','01600000-0000-4000-a000-000000000021','2026-01-01 00:00Z');

CREATE FUNCTION pg_temp.expect_error(p_sql text,p_state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'Expected SQLSTATE %, but operation succeeded',p_state;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> p_state THEN RAISE; END IF;
END;
$$;

DO $$
DECLARE signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_create_service_order(uuid,uuid,uuid,timestamptz,integer,text,text,boolean,uuid[],text[])',
    'public.djm_get_service_order(uuid)','public.djm_list_pkb(text,text,integer,integer)'] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE')
      OR NOT has_function_privilege('authenticated',signature,'EXECUTE') THEN
      RAISE EXCEPTION 'Invalid RPC grants for %',signature;
    END IF;
  END LOOP;
  IF has_schema_privilege('authenticated','djm','USAGE')
    OR has_table_privilege('authenticated','djm.service_orders','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','djm.pkb_summaries','SELECT')
    OR has_function_privilege('authenticated','djm.generate_pkb_number()','EXECUTE')
    OR has_function_privilege('anon','djm.generate_pkb_number()','EXECUTE') THEN
    RAISE EXCEPTION 'PKB storage exposed to the client';
  END IF;
  IF EXISTS (SELECT 1 FROM generate_series(1,64) WHERE djm.generate_pkb_number() !~ '^PKB-[A-HJ-NP-Z2-9]{8}$') THEN
    RAISE EXCEPTION 'Random generator uses an invalid PKB format';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_error('SELECT public.djm_create_service_order(NULL,NULL,NULL,NULL)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_get_service_order(NULL)','42501');
SELECT pg_temp.expect_error('SELECT public.djm_list_pkb()','42501');
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['','01600000-0000-4000-a000-000000000003','01600000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub', actor, true);
    PERFORM pg_temp.expect_error('SELECT public.djm_create_service_order(NULL,NULL,NULL,NULL)','42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_get_service_order(NULL)','42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_list_pkb()','42501');
  END LOOP;
END $$;

SET LOCAL request.jwt.claim.sub='01600000-0000-4000-a000-000000000002';
DO $$
DECLARE
  customer_id constant uuid := '01600000-0000-4000-a000-000000000011';
  vehicle_id constant uuid := '01600000-0000-4000-a000-000000000021';
  key constant uuid := '01600000-0000-4000-a000-000000000051';
  failed_key constant uuid := '01600000-0000-4000-a000-000000000052';
  m1 constant uuid := '01600000-0000-4000-a000-000000000031';
  m2 constant uuid := '01600000-0000-4000-a000-000000000032';
  m3 constant uuid := '01600000-0000-4000-a000-000000000033';
  checked_in constant timestamptz := '2026-11-23 09:30+07';
  created jsonb; detail jsonb;
BEGIN
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L)',
    gen_random_uuid(),'01600000-0000-4000-a000-000000000012',vehicle_id,checked_in),'23514');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L)',
    gen_random_uuid(),'01600000-0000-4000-a000-000000000013',vehicle_id,checked_in),'23514');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L)',
    gen_random_uuid(),customer_id,'01600000-0000-4000-a000-000000000022',checked_in),'23514');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L,-1)',
    gen_random_uuid(),customer_id,vehicle_id,checked_in),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L)',
    gen_random_uuid(),customer_id,vehicle_id,'infinity'),'22023');
  created := public.djm_create_service_order(key,customer_id,vehicle_id,checked_in,42000,
    ' Bunyi roda ', ' Catatan PKB ', true, ARRAY[m2,m1,m2], ARRAY[' Dongkrak ','Kunci roda']);
  IF coalesce(created->>'order_number', '') !~ '^PKB-[A-HJ-NP-Z2-9]{8}$'
    OR created->>'status' IS DISTINCT FROM 'received' THEN
    RAISE EXCEPTION 'Canonical create or random number format failed';
  END IF;
  IF public.djm_create_service_order(key,customer_id,vehicle_id,'2026-11-23 02:30Z',42000,
    'Bunyi roda','Catatan PKB',true,ARRAY[m1,m2],ARRAY['Dongkrak','Kunci roda']) IS DISTINCT FROM created THEN
    RAISE EXCEPTION 'Canonical replay failed';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L,123)',
    key,customer_id,vehicle_id,checked_in),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L,p_mechanic_ids=>%L::uuid[])',
    failed_key,customer_id,vehicle_id,checked_in,ARRAY[m1,m3]),'23514');
  PERFORM set_config('pkb.test.id', created->>'pkb_id', true);
  detail := public.djm_get_service_order((created->>'pkb_id')::uuid);
  IF NOT detail @> jsonb_build_object('order_number',created->>'order_number','odometer_km',42000,'complaint','Bunyi roda','note','Catatan PKB',
    'handover_requested',true,'mechanics',jsonb_build_array('P3 Mekanik A','P3 Mekanik B'),
    'entrusted_items',jsonb_build_array('Dongkrak','Kunci roda'),'created_by_name','P3 Admin',
    'checked_in_at',checked_in) THEN
    RAISE EXCEPTION 'Detail does not match check-in';
  END IF;
  IF public.djm_list_pkb(lower(created->>'order_number'),'received',1,0)->'items'->0->>'id' IS DISTINCT FROM created->>'pkb_id'
    OR public.djm_list_pkb('B 1601','completed')->>'total' IS DISTINCT FROM '0'
    OR public.djm_list_pkb('%')->>'total' IS DISTINCT FROM '0'
    OR public.djm_list_pkb('P3 Pelanggan A','received',1,1)->>'total' IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION 'List search, filtering or pagination failed';
  END IF;
END $$;
RESET ROLE;

DO $$
DECLARE order_id uuid := current_setting('pkb.test.id')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.service_orders) <> 2
    OR EXISTS (SELECT 1 FROM djm.command_requests WHERE request_key='01600000-0000-4000-a000-000000000052')
    OR (SELECT count(*) FROM djm.mechanic_assignments) <> 2
    OR (SELECT count(*) FROM djm.service_status_events WHERE service_order_id=order_id
      AND previous_status IS NULL AND next_status='received' AND changed_by='01600000-0000-4000-a000-000000000002') <> 1
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=order_id AND action='service_order_created'
      AND actor_user_id='01600000-0000-4000-a000-000000000002') <> 1
    OR (SELECT count(*) FROM djm.vehicle_ownership_history) <> 2
    OR (SELECT vehicle_id FROM djm.service_orders WHERE id=order_id) <> '01600000-0000-4000-a000-000000000021'
    OR EXISTS (SELECT 1 FROM djm.vehicle_handovers) OR EXISTS (SELECT 1 FROM djm.invoices)
    OR EXISTS (SELECT 1 FROM djm.stock_movements) OR EXISTS (SELECT 1 FROM djm.vehicle_maintenance_events)
    OR EXISTS (SELECT 1 FROM djm.maintenance_schedules) THEN
    RAISE EXCEPTION 'Audit, atomic rollback or side-effect boundary failed';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='01600000-0000-4000-a000-000000000001';
DO $$
DECLARE
  customer_id constant uuid := '01600000-0000-4000-a000-000000000011';
  vehicle_id constant uuid := '01600000-0000-4000-a000-000000000021';
  created jsonb; one_mechanic jsonb;
BEGIN
  created := public.djm_create_service_order(gen_random_uuid(),customer_id,vehicle_id,now());
  one_mechanic := public.djm_create_service_order(gen_random_uuid(),customer_id,vehicle_id,now(),
    p_mechanic_ids=>ARRAY['01600000-0000-4000-a000-000000000031'::uuid]);
  IF public.djm_get_service_order((created->>'pkb_id')::uuid)->'mechanics' IS DISTINCT FROM '[]'::jsonb
    OR jsonb_array_length(public.djm_get_service_order((one_mechanic->>'pkb_id')::uuid)->'mechanics') <> 1
    OR public.djm_get_service_order(current_setting('pkb.test.id')::uuid)->>'created_by_name' IS DISTINCT FROM 'P3 Admin' THEN
    RAISE EXCEPTION 'Optional assignments or Owner access failed';
  END IF;
  PERFORM pg_temp.expect_error('SELECT public.djm_get_service_order(gen_random_uuid())','P0002');
END $$;
RESET ROLE;

SELECT pg_temp.expect_error($sql$UPDATE djm.service_orders SET order_number='PKB-ABCD2345' WHERE order_number='PKB-000001'$sql$,'P0001');
SELECT pg_temp.expect_error($sql$DELETE FROM djm.service_orders WHERE order_number='PKB-000001'$sql$,'P0001');
UPDATE djm.service_orders SET current_status='diagnosing' WHERE order_number='PKB-000001';

-- Inject collisions only in this rollback-only SQL fixture. The test runner's later
-- connections use the actual pgcrypto generator.
INSERT INTO djm.service_orders(order_number,customer_id,vehicle_id)
  VALUES('PKB-QWER2345','01600000-0000-4000-a000-000000000011','01600000-0000-4000-a000-000000000021');
SELECT pg_temp.expect_error($sql$
  INSERT INTO djm.service_orders(order_number,customer_id,vehicle_id)
    VALUES('PKB-QWER2345','01600000-0000-4000-a000-000000000011','01600000-0000-4000-a000-000000000021')
$sql$,'23505');
CREATE TEMP SEQUENCE pkb_generator_calls;
CREATE OR REPLACE FUNCTION djm.generate_pkb_number() RETURNS text
LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT CASE pg_catalog.nextval('pg_temp.pkb_generator_calls'::regclass)
    WHEN 2 THEN 'PKB-ASDF6789' ELSE 'PKB-QWER2345' END
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='01600000-0000-4000-a000-000000000002';
DO $$
DECLARE
  key constant uuid := '01600000-0000-4000-a000-000000000061';
  fail_key constant uuid := '01600000-0000-4000-a000-000000000062';
  customer_id constant uuid := '01600000-0000-4000-a000-000000000011';
  vehicle_id constant uuid := '01600000-0000-4000-a000-000000000021';
  checked_in constant timestamptz := '2026-11-23 11:00+07';
  created jsonb;
BEGIN
  created := public.djm_create_service_order(key,customer_id,vehicle_id,checked_in);
  IF created->>'order_number' IS DISTINCT FROM 'PKB-ASDF6789'
    OR public.djm_create_service_order(key,customer_id,vehicle_id,checked_in) IS DISTINCT FROM created THEN
    RAISE EXCEPTION 'Failed collision retry or idempotent reuse of issued number';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_service_order(%L,%L,%L,%L)',
    fail_key,customer_id,vehicle_id,checked_in),'40001');
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT last_value FROM pg_temp.pkb_generator_calls) <> 10
    OR EXISTS (SELECT 1 FROM djm.command_requests WHERE request_key='01600000-0000-4000-a000-000000000062')
    OR (SELECT count(*) FROM djm.service_orders WHERE order_number IN ('PKB-QWER2345','PKB-ASDF6789')) <> 2 THEN
    RAISE EXCEPTION 'Collision retry was not bounded or did not roll back';
  END IF;
END $$;

ROLLBACK;
SELECT 'PASS PKB data, permissions, random format, number search/detail, immutability, bounded collisions and replay';
