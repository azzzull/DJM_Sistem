-- Run on a disposable PostgreSQL fixture through migration 020.
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('02000000-0000-4000-a000-000000000001'), ('02000000-0000-4000-a000-000000000002'),
  ('02000000-0000-4000-a000-000000000003');
INSERT INTO djm.staff_profiles(user_id,full_name,role) VALUES
  ('02000000-0000-4000-a000-000000000001','Owner Uji','owner'),
  ('02000000-0000-4000-a000-000000000002','Admin Uji','admin');
INSERT INTO djm.customers(id,name,phone,whatsapp_phone,address) VALUES
  ('02000000-0000-4000-a000-000000000011','Pelanggan Uji','+6281220000011','+6281220000012','Alamat yang tercatat'),
  ('02000000-0000-4000-a000-000000000012','Pelanggan Uji',NULL,NULL,'Alamat pemilik saat ini');
INSERT INTO djm.vehicles(id,current_plate) VALUES ('02000000-0000-4000-a000-000000000021','B 2000 QA');
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES
  ('02000000-0000-4000-a000-000000000021','02000000-0000-4000-a000-000000000012','2026-11-23');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,assignment_version) VALUES
  ('02000000-0000-4000-a000-000000000031','PKB-ABCE2345','02000000-0000-4000-a000-000000000011','02000000-0000-4000-a000-000000000021',3);
INSERT INTO djm.mechanics(id,name,phone,specialization) VALUES
  ('02000000-0000-4000-a000-000000000041','Mekanik A','+6281220000041','Mesin'),
  ('02000000-0000-4000-a000-000000000042','Mekanik B',NULL,NULL),
  ('02000000-0000-4000-a000-000000000043','Mekanik Lama',NULL,NULL);
INSERT INTO djm.mechanic_assignments(service_order_id,mechanic_id)
  SELECT '02000000-0000-4000-a000-000000000031',id FROM djm.mechanics;
UPDATE djm.mechanic_assignments SET unassigned_at=clock_timestamp()
  WHERE mechanic_id='02000000-0000-4000-a000-000000000043';
UPDATE djm.mechanics SET is_active=false WHERE id='02000000-0000-4000-a000-000000000042';

DO $$ BEGIN
  IF has_function_privilege('anon','public.djm_get_service_order(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.djm_get_service_order(uuid)','EXECUTE')
    OR has_schema_privilege('authenticated','djm','USAGE') THEN RAISE EXCEPTION 'Detail privilege changed'; END IF;
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.djm_get_service_order('02000000-0000-4000-a000-000000000031');
  RAISE EXCEPTION 'Anonymous detail request succeeded';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02000000-0000-4000-a000-000000000003';
DO $$ BEGIN
  PERFORM public.djm_get_service_order('02000000-0000-4000-a000-000000000031');
  RAISE EXCEPTION 'Nonstaff detail request succeeded';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
DECLARE
  v_actor text;
  v_row jsonb;
  v_customer jsonb;
  v_a constant text := '02000000-0000-4000-a000-000000000041';
  v_b constant text := '02000000-0000-4000-a000-000000000042';
BEGIN
  FOREACH v_actor IN ARRAY ARRAY['02000000-0000-4000-a000-000000000001','02000000-0000-4000-a000-000000000002'] LOOP
    PERFORM set_config('request.jwt.claim.sub',v_actor,true);
    v_row := public.djm_get_service_order('02000000-0000-4000-a000-000000000031');
    v_customer := public.djm_get_customer_detail((v_row->>'customer_id')::uuid);
    IF v_row->>'customer_id' IS DISTINCT FROM '02000000-0000-4000-a000-000000000011'
      OR v_customer->>'address' IS DISTINCT FROM 'Alamat yang tercatat'
      OR v_customer->>'phone' IS DISTINCT FROM '+6281220000011'
      OR v_customer->>'whatsapp_phone' IS DISTINCT FROM '+6281220000012'
      OR v_row->'mechanic_ids' IS DISTINCT FROM jsonb_build_array(v_a,v_b)
      OR v_row->'mechanics' IS DISTINCT FROM '["Mekanik A","Mekanik B"]'::jsonb
      OR v_row->'assignment_version' IS DISTINCT FROM '3'::jsonb
      OR v_row->'mechanic_details' IS DISTINCT FROM jsonb_build_object(
        v_a,jsonb_build_object('phone','+6281220000041','specialization','Mesin','is_active',true),
        v_b,jsonb_build_object('phone',NULL,'specialization',NULL,'is_active',false)) THEN
      RAISE EXCEPTION 'PKB profile or mechanic metadata contract mismatch';
    END IF;
  END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS PKB-linked customer UUID, staff access, mechanic metadata and assignment history';
