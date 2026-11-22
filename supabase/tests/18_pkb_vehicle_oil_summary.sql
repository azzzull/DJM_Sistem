-- Local only. Apply migrations/20261122001400_014_pkb_vehicle_oil_summary.sql after baseline 013.
BEGIN;
INSERT INTO auth.users(id) VALUES ('01400000-0000-4000-a000-000000000001');
INSERT INTO djm.staff_profiles(user_id,full_name,role)
VALUES ('01400000-0000-4000-a000-000000000001','QA PKB Oil','admin');
INSERT INTO djm.vehicles(id,current_plate) VALUES
  ('01400000-0000-4000-a000-000000000010','QA PKB OIL A'),
  ('01400000-0000-4000-a000-000000000020','QA PKB OIL B');
INSERT INTO djm.vehicle_maintenance_events(vehicle_id,actual_date,source,status,idempotency_key) VALUES
  ('01400000-0000-4000-a000-000000000010','2024-07-03','external_self_reported','confirmed',gen_random_uuid()),
  ('01400000-0000-4000-a000-000000000010','2024-04-12','external_self_reported','confirmed',gen_random_uuid()),
  ('01400000-0000-4000-a000-000000000010','2024-08-01','external_self_reported','voided',gen_random_uuid());
INSERT INTO djm.maintenance_schedules(vehicle_id, next_followup_at, reminder_enabled, followup_status) VALUES
  ('01400000-0000-4000-a000-000000000010','2025-02-07',true,'snoozed'),
  ('01400000-0000-4000-a000-000000000020','2025-02-10',false,'opted_out');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '01400000-0000-4000-a000-000000000001';
DO $$
BEGIN
  IF public.djm_get_vehicle_detail('01400000-0000-4000-a000-000000000010')->'latest_oil_change'
      IS DISTINCT FROM '{"actual_date":"2024-07-03","source":"external_self_reported"}'::jsonb
     OR public.djm_get_vehicle_detail('01400000-0000-4000-a000-000000000020')->'latest_oil_change'
      IS DISTINCT FROM 'null'::jsonb
     OR public.djm_get_vehicle_detail('01400000-0000-4000-a000-000000000010')->>'next_oil_reminder'
      IS DISTINCT FROM '2025-02-07'
     OR public.djm_get_vehicle_detail('01400000-0000-4000-a000-000000000020')->'next_oil_reminder'
      IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Ringkasan oli salah atau memuat catatan kendaraan lain.';
  END IF;
  IF has_function_privilege('anon','public.djm_get_vehicle_detail(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'RPC detail kendaraan memberi akses anon.';
  END IF;
END $$;
SET LOCAL request.jwt.claim.sub = '01400000-0000-4000-a000-000000000002';
DO $$
BEGIN
  PERFORM public.djm_get_vehicle_detail('01400000-0000-4000-a000-000000000010');
  RAISE EXCEPTION 'Akses nonstaf diterima.';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
ROLLBACK;
