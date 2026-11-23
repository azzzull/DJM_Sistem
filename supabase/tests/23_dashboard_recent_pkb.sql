-- Run only on a fresh disposable database with official migrations through 018.
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('01900000-0000-4000-a000-000000000001'), ('01900000-0000-4000-a000-000000000002'),
  ('01900000-0000-4000-a000-000000000003'), ('01900000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id, full_name, role, is_active) VALUES
  ('01900000-0000-4000-a000-000000000001','QA Owner','owner',true),
  ('01900000-0000-4000-a000-000000000002','QA Admin','admin',true),
  ('01900000-0000-4000-a000-000000000003','QA Owner Nonaktif','owner',false);

DO $$
DECLARE rpc text := 'public.djm_list_recent_pkb()';
BEGIN
  IF has_function_privilege('anon', rpc, 'EXECUTE') OR NOT has_function_privilege('authenticated', rpc, 'EXECUTE')
    OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_table_privilege('authenticated','djm.pkb_summaries','SELECT') THEN
    RAISE EXCEPTION 'Unexpected recent PKB privileges';
  END IF;
END $$;

SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.djm_list_recent_pkb();
  RAISE EXCEPTION 'Anonymous recent PKB access succeeded';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['', '01900000-0000-4000-a000-000000000003', '01900000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub', actor, true);
    BEGIN
      PERFORM public.djm_list_recent_pkb();
      RAISE EXCEPTION 'Nonstaff or inactive staff recent PKB access succeeded';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub','01900000-0000-4000-a000-000000000002',true);
  IF public.djm_list_recent_pkb() IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Empty recent PKB response is invalid';
  END IF;
END $$;
RESET ROLE;

INSERT INTO djm.customers(id,name) VALUES ('01900000-0000-4000-a000-000000000011','QA Pelanggan');
INSERT INTO djm.vehicles(id,current_plate,make,model) VALUES
  ('01900000-0000-4000-a000-000000000012','B 1900 QA','Kia','Rio');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,current_status,created_at,checked_in_at)
SELECT format('01900000-0000-4000-a000-%s',lpad(i::text,12,'0'))::uuid, 'QA-019-' || i,
  '01900000-0000-4000-a000-000000000011','01900000-0000-4000-a000-000000000012',
  CASE WHEN i=7 THEN 'in_progress' ELSE 'received' END,
  '2026-11-15 08:00+07'::timestamptz + created_offset * interval '1 day',
  '2026-11-14 09:00+07'::timestamptz - i * interval '1 day'
FROM (VALUES (1,0),(2,1),(3,1),(4,2),(5,3),(6,4),(7,4)) rows(i, created_offset);

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  actor text;
  response jsonb;
  latest jsonb;
  detail jsonb;
BEGIN
  FOREACH actor IN ARRAY ARRAY['01900000-0000-4000-a000-000000000001', '01900000-0000-4000-a000-000000000002'] LOOP
    PERFORM set_config('request.jwt.claim.sub', actor, true);
    response := public.djm_list_recent_pkb();
    IF (SELECT array_agg(j->>'order_number' ORDER BY position) FROM jsonb_array_elements(response)
      WITH ORDINALITY AS rows(j,position)) IS DISTINCT FROM ARRAY['QA-019-7','QA-019-6','QA-019-5','QA-019-4','QA-019-3'] THEN
      RAISE EXCEPTION 'Recent PKB limit, creation order, or UUID tie-break failed';
    END IF;
    latest := response->0;
    detail := public.djm_get_service_order((latest->>'id')::uuid);
    IF latest->>'customer' IS DISTINCT FROM 'QA Pelanggan'
      OR latest->>'vehicle' IS DISTINCT FROM 'Kia Rio'
      OR latest->>'plate' IS DISTINCT FROM 'B 1900 QA'
      OR latest->>'status' IS DISTINCT FROM 'in_progress'
      OR (latest->>'checked_in_at')::timestamptz IS DISTINCT FROM '2026-11-07 09:00+07'::timestamptz
      OR detail->>'order_number' IS DISTINCT FROM latest->>'order_number' THEN
      RAISE EXCEPTION 'Recent work fields or canonical PKB detail are invalid';
    END IF;
  END LOOP;
END $$;
RESET ROLE;

ROLLBACK;
SELECT 'PASS recent PKB grants, empty result, five rows by creation and UUID, and canonical detail';
