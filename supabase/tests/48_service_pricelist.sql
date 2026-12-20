\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_setting('djm_test.inv01', true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet, '::1'::inet), false) THEN
    RAISE EXCEPTION 'Service pricelist tests require a disposable loopback database';
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.sid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE
AS $$ SELECT ('03400000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid $$;

INSERT INTO djm.service_catalog(id, code, name, default_selling_price) VALUES
  (pg_temp.sid(10), 'JAS-000001', 'Kode lama', 50000), (pg_temp.sid(11), NULL, 'Jasa lama', 0);
\ir ../migrations/20261130003400_034_service_pricelist.sql

BEGIN;
CREATE FUNCTION pg_temp.expect_error(stmt text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'Expected SQLSTATE %, but statement succeeded', expected;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> expected THEN RAISE; END IF;
END;
$$;

CREATE FUNCTION pg_temp.tariff(n integer, amount numeric, free boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('model_id', pg_temp.sid(n), 'tariff', amount, 'confirmed_free', free)
$$;

CREATE FUNCTION pg_temp.save_service(key integer, service uuid DEFAULT NULL, version integer DEFAULT NULL,
  active boolean DEFAULT false, general numeric DEFAULT NULL, models jsonb DEFAULT '[]', confirmed_free boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_save_service_catalog(pg_temp.sid(key), service, version, 'Jasa fixture', 'Kategori fixture',
    'Catatan fixture', active, general, confirmed_free, models)
$$;

INSERT INTO auth.users(id) SELECT pg_temp.sid(i) FROM generate_series(1, 4) i;
INSERT INTO djm.staff_profiles(user_id, full_name, role, is_active) VALUES
  (pg_temp.sid(1), 'Owner fixture', 'owner', true), (pg_temp.sid(2), 'Admin fixture', 'admin', true),
  (pg_temp.sid(3), 'Owner nonaktif', 'owner', false);
INSERT INTO djm.vehicle_brands(id, name) VALUES (pg_temp.sid(19), 'Merek fixture 034');
INSERT INTO djm.vehicle_models(id, brand_id, name, is_active)
SELECT pg_temp.sid(n), pg_temp.sid(19), 'Model fixture ' || n, n < 24 FROM generate_series(20, 24) n;
INSERT INTO djm.customers(id, name) VALUES (pg_temp.sid(30), 'Pelanggan fixture');
INSERT INTO djm.vehicles(id, current_plate, brand_id, model_id) VALUES (pg_temp.sid(31), 'B 3400 ZZ', pg_temp.sid(19), pg_temp.sid(20));
INSERT INTO djm.service_orders(id, order_number, customer_id, vehicle_id)
VALUES (pg_temp.sid(32), 'PKB-034-FIXTURE', pg_temp.sid(30), pg_temp.sid(31));
INSERT INTO djm.estimate_versions(id, service_order_id, version_no, status, total_estimate, sent_at)
VALUES (pg_temp.sid(33), pg_temp.sid(32), 1, 'sent', 125000, now());

DO $$
BEGIN
  IF has_schema_privilege('authenticated', 'djm', 'USAGE')
    OR has_table_privilege('authenticated', 'djm.service_model_tariffs', 'SELECT, INSERT, UPDATE, DELETE')
    OR has_table_privilege('authenticated', 'djm.service_catalog', 'SELECT, INSERT, UPDATE, DELETE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'djm.service_model_tariffs'::regclass) THEN
    RAISE EXCEPTION 'Internal table grants or RLS are unsafe';
  END IF;
  IF EXISTS (SELECT FROM pg_proc p WHERE p.oid IN (
    'public.djm_list_service_catalog()'::regprocedure, 'public.djm_get_service_catalog(uuid)'::regprocedure,
    'public.djm_resolve_service_tariff(uuid,uuid)'::regprocedure,
    'public.djm_save_service_catalog(uuid,uuid,integer,text,text,text,boolean,numeric,boolean,jsonb)'::regprocedure
  ) AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    OR NOT p.prosecdef OR NOT ('search_path=""' = ANY(p.proconfig)))) THEN
    RAISE EXCEPTION 'RPC grants or search path are unsafe';
  END IF;
  IF NOT EXISTS (SELECT FROM djm.service_catalog WHERE id = pg_temp.sid(10) AND code = 'JAS-000001'
    AND NOT is_active AND general_tariff IS NULL AND default_selling_price = 50000)
    OR NOT EXISTS (SELECT FROM djm.service_catalog WHERE id = pg_temp.sid(11) AND code = 'JAS-000002' AND NOT is_active) THEN
    RAISE EXCEPTION 'Legacy codes, official status or prices mishandled';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', pg_temp.sid(3)::text, true);
SELECT pg_temp.expect_error('SELECT public.djm_list_service_catalog()', '42501');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(40)', '42501');
SELECT set_config('request.jwt.claim.sub', pg_temp.sid(4)::text, true);
SELECT pg_temp.expect_error('SELECT public.djm_resolve_service_tariff(pg_temp.sid(10), pg_temp.sid(20))', '42501');

SELECT set_config('request.jwt.claim.sub', pg_temp.sid(1)::text, true);
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(40, active => true)', '22023');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(41, active => true, general => 0)', '22023');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(42, models => jsonb_build_array(pg_temp.tariff(20, 0)))', '22023');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(43, models => jsonb_build_array(pg_temp.tariff(20, 1), pg_temp.tariff(20, 2)))', '23505');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(44, models => jsonb_build_array(pg_temp.tariff(20, 1), pg_temp.tariff(99, 2)))', '22023');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(45, models => jsonb_build_array(pg_temp.tariff(24, 1)))', '22023');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(46, general => 0.001)', '22023');
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(47, general => ''NaN''::numeric)', '22023');

SELECT (pg_temp.save_service(51)->>'id') AS draft_id \gset
SELECT set_config('djm_test.draft_id', :'draft_id', true);
DO $$
DECLARE v_created jsonb; v_draft jsonb; v_result jsonb; v_id uuid;
BEGIN
  v_draft := public.djm_get_service_catalog(current_setting('djm_test.draft_id')::uuid);
  IF v_draft->>'active' IS DISTINCT FROM 'false' OR (v_draft->>'general_tariff') IS NOT NULL THEN
    RAISE EXCEPTION 'Draft must have an absent tariff and stay inactive';
  END IF;
  v_created := pg_temp.save_service(50, active => true, models => jsonb_build_array(pg_temp.tariff(20, 125000), pg_temp.tariff(21, 175000)));
  v_id := (v_created->>'id')::uuid;
  PERFORM set_config('djm_test.service_id', v_id::text, true);
  IF (v_created->>'model_count') IS DISTINCT FROM '2' OR
    v_created IS DISTINCT FROM pg_temp.save_service(50, active => true,
      models => jsonb_build_array(pg_temp.tariff(21, 175000), pg_temp.tariff(20, 125000))) THEN
    RAISE EXCEPTION 'Create with multiple models or idempotent replay failed';
  END IF;
  v_result := public.djm_resolve_service_tariff(v_id, pg_temp.sid(20));
  IF v_result->>'tariff' IS DISTINCT FROM '125000.00' OR v_result->>'source' IS DISTINCT FROM 'MODEL_SPECIFIC'
    OR v_result #>> '{pricing_reference,service_id}' IS DISTINCT FROM v_id::text THEN
    RAISE EXCEPTION 'Exact model pricing failed';
  END IF;
  v_result := public.djm_resolve_service_tariff(v_id, pg_temp.sid(22));
  IF v_result IS DISTINCT FROM '{"tariff":null,"source":"UNAVAILABLE","pricing_reference":null,"message":"Harga Perlu Ditetapkan Owner"}'::jsonb THEN
    RAISE EXCEPTION 'Missing price must remain unavailable';
  END IF;
END;
$$;
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(50, general => 100)', '22023');

RESET ROLE;
INSERT INTO djm.estimate_lines(id, estimate_id, item_type, description, service_catalog_id, qty, unit_price)
VALUES (pg_temp.sid(34), pg_temp.sid(33), 'labor', 'Snapshot terbit', current_setting('djm_test.service_id')::uuid, 1, 125000);

CREATE FUNCTION pg_temp.reject_catalog_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.entity_type = 'service_catalog' AND current_setting('djm_test.reject_audit', true) = 'on' THEN
    RAISE EXCEPTION 'Forced audit failure' USING ERRCODE = 'DJ034';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reject_catalog_audit BEFORE INSERT ON djm.audit_logs FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_catalog_audit();
SET LOCAL ROLE authenticated;
SELECT set_config('djm_test.reject_audit', 'on', true);
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(60, active => true, models => jsonb_build_array(pg_temp.tariff(20, 555)))', 'DJ034');
SELECT pg_temp.expect_error($q$SELECT pg_temp.save_service(61, current_setting('djm_test.service_id')::uuid, 1, true, 321,
  jsonb_build_array(pg_temp.tariff(20, 666), pg_temp.tariff(21, 777)))$q$, 'DJ034');
SELECT set_config('djm_test.reject_audit', 'off', true);
RESET ROLE;

DO $$
DECLARE v_id uuid := current_setting('djm_test.service_id')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.service_catalog) <> 4 OR (SELECT count(*) FROM djm.service_model_tariffs) <> 2
    OR (SELECT count(*) FROM djm.command_requests WHERE command_name = 'save_service_catalog') <> 2
    OR (SELECT tariff FROM djm.service_model_tariffs WHERE service_id = v_id AND model_id = pg_temp.sid(20)) IS DISTINCT FROM 125000::numeric
    OR EXISTS (SELECT FROM djm.service_catalog WHERE id = v_id AND (general_tariff IS NOT NULL OR pricing_version <> 1)) THEN
    RAISE EXCEPTION 'A failed save left changes or a retry receipt behind';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE v_id uuid := current_setting('djm_test.service_id')::uuid; v_result jsonb;
BEGIN
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.save_service(52, %L, 1, false)', v_id), '22023');
  v_result := pg_temp.save_service(53, v_id, 1, true, 90000, jsonb_build_array(pg_temp.tariff(20, 132500.25), pg_temp.tariff(21, 175000)));
  IF v_result->>'id' IS DISTINCT FROM v_id::text OR v_result->>'edit_version' IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION 'Edit replaced the original service or failed to advance version';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.save_service(54, %L, 1, false)', v_id), '40001');
  IF public.djm_resolve_service_tariff(v_id, pg_temp.sid(20))->>'tariff' IS DISTINCT FROM '132500.25'
    OR public.djm_resolve_service_tariff(v_id, pg_temp.sid(21))->>'tariff' IS DISTINCT FROM '175000.00'
    OR public.djm_resolve_service_tariff(v_id, pg_temp.sid(22))->>'source' IS DISTINCT FROM 'GENERAL'
    OR public.djm_resolve_service_tariff(v_id, pg_temp.sid(22))->>'tariff' IS DISTINCT FROM '90000.00'
    OR public.djm_resolve_service_tariff(v_id, pg_temp.sid(99))->>'source' IS DISTINCT FROM 'UNAVAILABLE' THEN
    RAISE EXCEPTION 'Per-model edit, exact override, fallback or unknown model failed';
  END IF;
  v_result := pg_temp.save_service(55, active => true, general => 0, confirmed_free => true,
    models => jsonb_build_array(pg_temp.tariff(20, 0, true)));
  IF public.djm_resolve_service_tariff((v_result->>'id')::uuid, pg_temp.sid(20))->>'tariff' IS DISTINCT FROM '0.00'
    OR public.djm_resolve_service_tariff((v_result->>'id')::uuid, pg_temp.sid(22))->>'tariff' IS DISTINCT FROM '0.00' THEN
    RAISE EXCEPTION 'Explicit zero pricing was not preserved';
  END IF;
  PERFORM pg_temp.save_service(56, active => true, general => 90000);
END;
$$;

SELECT set_config('request.jwt.claim.sub', pg_temp.sid(2)::text, true);
SELECT pg_temp.expect_error('SELECT pg_temp.save_service(57)', '42501');
SELECT pg_temp.expect_error($q$SELECT pg_temp.save_service(58, current_setting('djm_test.service_id')::uuid, 2, false)$q$, '42501');
SELECT pg_temp.expect_error('SELECT tariff FROM djm.service_model_tariffs', '42501');
DO $$
DECLARE v_id uuid := current_setting('djm_test.service_id')::uuid; v_detail jsonb;
BEGIN
  v_detail := public.djm_get_service_catalog(v_id);
  IF v_detail->>'edit_version' IS NOT NULL OR v_detail->>'model_count' IS DISTINCT FROM '2'
    OR jsonb_array_length(public.djm_list_service_catalog()) <> 3
    OR public.djm_get_service_catalog(current_setting('djm_test.draft_id')::uuid) IS NOT NULL
    OR public.djm_resolve_service_tariff(v_id, pg_temp.sid(20))->>'source' IS DISTINCT FROM 'MODEL_SPECIFIC' THEN
    RAISE EXCEPTION 'Admin read access permits inactive or hides active service tariffs';
  END IF;
END;
$$;

SELECT set_config('request.jwt.claim.sub', pg_temp.sid(1)::text, true);
SELECT pg_temp.save_service(59, current_setting('djm_test.service_id')::uuid, 2, false, 90000,
  jsonb_build_array(pg_temp.tariff(20, 132500.25), pg_temp.tariff(21, 175000)))->>'active';
SELECT set_config('request.jwt.claim.sub', pg_temp.sid(2)::text, true);
DO $$
DECLARE v_id uuid := current_setting('djm_test.service_id')::uuid;
BEGIN
  IF public.djm_get_service_catalog(v_id) IS NOT NULL OR jsonb_array_length(public.djm_list_service_catalog()) <> 2
    OR public.djm_resolve_service_tariff(v_id, pg_temp.sid(20))->>'source' IS DISTINCT FROM 'UNAVAILABLE' THEN
    RAISE EXCEPTION 'Inactive services are visible or resolvable to Admin';
  END IF;
END;
$$;

RESET ROLE;
DO $$
DECLARE v_id uuid := current_setting('djm_test.service_id')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.audit_logs WHERE entity_id = v_id AND actor_user_id = pg_temp.sid(1)) <> 3
    OR NOT EXISTS (SELECT FROM djm.audit_logs WHERE entity_id = v_id AND before_data->>'edit_version' = '1'
      AND after_data->>'edit_version' = '2' AND before_data->'model_tariffs' @> '[{"tariff":"125000.00"}]'
      AND after_data->'model_tariffs' @> '[{"tariff":"132500.25"}]')
    OR NOT EXISTS (SELECT FROM djm.estimate_lines WHERE id = pg_temp.sid(34) AND service_catalog_id = v_id AND unit_price = 125000)
    OR (SELECT count(*) FROM djm.service_model_tariffs WHERE service_id = v_id) <> 2 THEN
    RAISE EXCEPTION 'Audit history, UUIDs or issued price snapshot changed';
  END IF;
END;
$$;
ROLLBACK;
\echo PASS 034 official tariffs, role isolation, retry, rollback, history and issued snapshot
