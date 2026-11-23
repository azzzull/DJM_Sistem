-- Run on a fresh disposable database with official migrations through 018.
BEGIN;
SET LOCAL TIME ZONE 'America/Los_Angeles';

INSERT INTO auth.users(id) VALUES
  ('01800000-0000-4000-a000-000000000001'), ('01800000-0000-4000-a000-000000000002'),
  ('01800000-0000-4000-a000-000000000003'), ('01800000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id, full_name, role, is_active) VALUES
  ('01800000-0000-4000-a000-000000000001','QA Owner','owner',true),
  ('01800000-0000-4000-a000-000000000002','QA Admin','admin',true),
  ('01800000-0000-4000-a000-000000000003','QA Owner Nonaktif','owner',false);

CREATE FUNCTION pg_temp.expect_kpis(p_claim text, p_expected jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_claim, true);
  IF public.djm_get_dashboard_pkb_kpis() IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Unexpected KPI result for fixture role %', p_claim;
  END IF;
END;
$$;

DO $$
DECLARE rpc text := 'public.djm_get_dashboard_pkb_kpis()';
BEGIN
  IF has_function_privilege('anon', rpc, 'EXECUTE') OR NOT has_function_privilege('authenticated', rpc, 'EXECUTE')
    OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_table_privilege('authenticated','djm.service_orders','SELECT') THEN
    RAISE EXCEPTION 'Unexpected dashboard privileges';
  END IF;
END $$;

SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.djm_get_dashboard_pkb_kpis();
  RAISE EXCEPTION 'Anonymous KPI access succeeded';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['','01800000-0000-4000-a000-000000000003','01800000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub', actor, true);
    BEGIN
      PERFORM public.djm_get_dashboard_pkb_kpis();
      RAISE EXCEPTION 'Nonstaff or inactive staff KPI access succeeded';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;
SELECT pg_temp.expect_kpis('01800000-0000-4000-a000-000000000001','{"role":"owner","active":0}');
SELECT pg_temp.expect_kpis('01800000-0000-4000-a000-000000000002',
  '{"role":"admin","checked_in_today":0,"in_progress":0,"awaiting_customer_approval":0}');
RESET ROLE;

INSERT INTO djm.customers(id,name) VALUES ('01800000-0000-4000-a000-000000000011','QA Pelanggan');
INSERT INTO djm.vehicles(id,current_plate) VALUES ('01800000-0000-4000-a000-000000000012','B 1800 QA');
WITH jakarta AS (
  SELECT date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta' AS start_today
)
INSERT INTO djm.service_orders(order_number, customer_id, vehicle_id, current_status, checked_in_at)
SELECT 'QA-018-' || status, '01800000-0000-4000-a000-000000000011',
  '01800000-0000-4000-a000-000000000012', status, start_today + day_offset::interval
FROM jakarta CROSS JOIN (VALUES
  ('received','0 seconds'), ('diagnosing','-1 microsecond'), ('awaiting_customer_approval','-1 day'),
  ('approved','1 hour'), ('in_progress','2 hours'), ('waiting_parts','24 hours'),
  ('on_hold','23 hours 59 minutes 59.999999 seconds'), ('quality_check','25 hours'),
  ('ready_for_pickup','-1 day'), ('completed','3 hours'), ('cancelled','4 hours')
) AS fixture(status,day_offset);

SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_kpis('01800000-0000-4000-a000-000000000001','{"role":"owner","active":9}');
SELECT pg_temp.expect_kpis('01800000-0000-4000-a000-000000000002',
  '{"role":"admin","checked_in_today":5,"in_progress":1,"awaiting_customer_approval":1}');
RESET ROLE;

UPDATE djm.service_orders SET current_status='completed' WHERE order_number='QA-018-in_progress';
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_kpis('01800000-0000-4000-a000-000000000001','{"role":"owner","active":8}');
SELECT pg_temp.expect_kpis('01800000-0000-4000-a000-000000000002',
  '{"role":"admin","checked_in_today":5,"in_progress":0,"awaiting_customer_approval":1}');
RESET ROLE;

ROLLBACK;
SELECT 'PASS dashboard KPI grants, role projection, empty state, all statuses, Jakarta boundaries and refresh';
