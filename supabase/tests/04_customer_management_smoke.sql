-- Disposable local PostgreSQL with Auth shim. Use synthetic fixtures and roll back everything.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('09000000-0000-4000-a000-000000000091'),('09000000-0000-4000-a000-000000000092'),
  ('09000000-0000-4000-a000-000000000093'),('09000000-0000-4000-a000-000000000094');
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  ('09000000-0000-4000-a000-000000000091','Owner QA','owner',true),
  ('09000000-0000-4000-a000-000000000092','Admin QA','admin',true),
  ('09000000-0000-4000-a000-000000000093','Staf QA nonaktif','owner',false);

SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.djm_search_customers('Budi');
    RAISE EXCEPTION 'Anon could search';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_create_customer(gen_random_uuid(),'Anon QA');
    RAISE EXCEPTION 'Anon could create';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_identity uuid;
  v_key constant uuid := '09000000-0000-4000-a000-000000000095';
  v_first jsonb;
  v_second jsonb;
  v_update jsonb;
  v_id uuid;
  v_page jsonb;
BEGIN
  FOREACH v_identity IN ARRAY ARRAY[NULL::uuid,'09000000-0000-4000-a000-000000000093','09000000-0000-4000-a000-000000000094'] LOOP
    PERFORM set_config('request.jwt.claim.sub',COALESCE(v_identity::text,''),true);
    BEGIN
      PERFORM public.djm_search_customers('Budi');
      RAISE EXCEPTION 'Invalid staff could search';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM public.djm_update_customer(gen_random_uuid(),1,'Invalid QA');
      RAISE EXCEPTION 'Invalid staff passed write guard';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub','09000000-0000-4000-a000-000000000092',true);
  IF has_schema_privilege(current_user,'djm','USAGE')
    OR has_function_privilege(current_user,'public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Client can bypass RPC boundary';
  END IF;
  v_first := public.djm_create_customer(v_key,' Budi  QA ','0812-3456-7890',NULL,'Alamat QA','Catatan QA');
  v_id := (v_first->>'id')::uuid;
  IF v_first->>'phone' IS DISTINCT FROM '+6281234567890' OR v_first->>'row_version' IS DISTINCT FROM '1'
    OR public.djm_get_customer_detail(v_id) IS DISTINCT FROM v_first
    OR (public.djm_create_customer(v_key,'Budi QA','+62 (812) 3456 7890',NULL,'Alamat QA','Catatan QA')->>'id')::uuid IS DISTINCT FROM v_id THEN
    RAISE EXCEPTION 'Canonical contact, detail or retry mismatch';
  END IF;
  BEGIN
    PERFORM public.djm_create_customer(v_key,'Changed QA','081234567890');
    RAISE EXCEPTION 'Request key reused for a changed payload';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_create_customer(gen_random_uuid(),'Invalid phone QA','+11 81234567890');
    RAISE EXCEPTION 'Foreign number accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub','09000000-0000-4000-a000-000000000091',true);
  v_second := public.djm_create_customer(gen_random_uuid(),'Budi QA',NULL,'+6281234567890');
  IF v_second->>'id' IS NOT DISTINCT FROM v_first->>'id'
    OR jsonb_array_length(public.djm_find_customer_candidates('Nama lain','081234567890')->'items') <> 2
    OR jsonb_array_length(public.djm_find_customer_candidates(' BUDI QA ',NULL,NULL,v_id)->'items') <> 1
    OR jsonb_array_length(public.djm_search_customers('budi qa')->'items') <> 2
    OR jsonb_array_length(public.djm_search_customers('0812-345')->'items') <> 2
    OR jsonb_array_length(public.djm_search_customers('+62 (812) 345')->'items') <> 2
    OR jsonb_array_length(public.djm_search_customers('6281234567890')->'items') <> 2 THEN
    RAISE EXCEPTION 'Shared contact search, exclusion or warning mismatch';
  END IF;
  v_page := public.djm_search_customers('budi qa',1,0);
  IF v_page->>'next_offset' IS DISTINCT FROM '1' OR jsonb_array_length(v_page->'items') <> 1
    OR (v_page#>>'{items,0,id}') IS NOT DISTINCT FROM (public.djm_search_customers('budi qa',1,1)#>>'{items,0,id}') THEN
    RAISE EXCEPTION 'Unstable pagination';
  END IF;
  v_update := public.djm_update_customer((v_second->>'id')::uuid,1,'Budi QA Owner',NULL,'081234567890');
  IF v_update->>'row_version' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'Owner edit failed'; END IF;

  PERFORM set_config('request.jwt.claim.sub','09000000-0000-4000-a000-000000000092',true);
  v_update := public.djm_update_customer(v_id,1,'Budi QA Admin','+6281234567890',NULL,'Alamat baru QA');
  IF v_update->>'row_version' IS DISTINCT FROM '2' OR v_update->>'id' IS DISTINCT FROM v_id::text THEN
    RAISE EXCEPTION 'Update changed ID or failed to advance version';
  END IF;
  BEGIN
    PERFORM public.djm_update_customer(v_id,1,'Stale QA');
    RAISE EXCEPTION 'Concurrent update overwrote current data';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.djm_deactivate_customer(v_id,2,'Admin QA');
    RAISE EXCEPTION 'Admin could deactivate';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('djm_qa.customer_id',v_id::text,true);
END;
$$;
RESET ROLE;

INSERT INTO djm.customers(id,name,phone) VALUES
  ('09100000-0000-4000-a000-000000000001','QA ownership',NULL),
  ('09100000-0000-4000-a000-000000000002','QA active order',NULL),
  ('09100000-0000-4000-a000-000000000003','QA unpaid invoice',NULL),
  ('09100000-0000-4000-a000-000000000004','QA reminders',NULL),
  ('09100000-0000-4000-a000-000000000005','QA handover',NULL),
  ('09100000-0000-4000-a000-000000000006','QA settled history','000123');
INSERT INTO djm.vehicles(id) VALUES ('09200000-0000-4000-a000-000000000001'),('09200000-0000-4000-a000-000000000006');
INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from,valid_to) VALUES
  ('09200000-0000-4000-a000-000000000001','09100000-0000-4000-a000-000000000001',CURRENT_DATE,NULL),
  ('09200000-0000-4000-a000-000000000001','09100000-0000-4000-a000-000000000006',CURRENT_DATE-2,CURRENT_DATE-1);
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id,current_status) VALUES
  ('09300000-0000-4000-a000-000000000002','QA-OPEN','09100000-0000-4000-a000-000000000002','09200000-0000-4000-a000-000000000001','received'),
  ('09300000-0000-4000-a000-000000000005','QA-TITIP','09100000-0000-4000-a000-000000000005','09200000-0000-4000-a000-000000000001','completed'),
  ('09300000-0000-4000-a000-000000000006','QA-PAID','09100000-0000-4000-a000-000000000006','09200000-0000-4000-a000-000000000001','completed');
INSERT INTO djm.vehicle_handovers(service_order_id) VALUES ('09300000-0000-4000-a000-000000000005');
INSERT INTO djm.invoices(id,invoice_number,invoice_kind,service_order_id,customer_id,status,subtotal,grand_total) VALUES
  ('09400000-0000-4000-a000-000000000003','QA-UNPAID','cash_sale',NULL,'09100000-0000-4000-a000-000000000003','issued',100,100),
  ('09400000-0000-4000-a000-000000000006','QA-PAID','service','09300000-0000-4000-a000-000000000006',NULL,'issued',100,100);
INSERT INTO djm.payments(invoice_id,amount,method) VALUES ('09400000-0000-4000-a000-000000000006',100,'cash');
INSERT INTO djm.maintenance_schedules(id,vehicle_id,contact_customer_id,reminder_enabled,followup_status) VALUES
  ('09500000-0000-4000-a000-000000000004','09200000-0000-4000-a000-000000000001','09100000-0000-4000-a000-000000000004',true,'scheduled'),
  ('09500000-0000-4000-a000-000000000006','09200000-0000-4000-a000-000000000006','09100000-0000-4000-a000-000000000006',false,'opted_out');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='09000000-0000-4000-a000-000000000091';
DO $$
DECLARE
  v_obligation integer;
  v_head constant text := '09100000-0000-4000-a000-00000000000';
  v_closed constant uuid := '09100000-0000-4000-a000-000000000006';
BEGIN
  FOR v_obligation IN 1..5 LOOP
    BEGIN
      PERFORM public.djm_deactivate_customer((v_head||v_obligation)::uuid,1,'QA reason');
      RAISE EXCEPTION 'Operational obligation % was bypassed', v_obligation;
    EXCEPTION WHEN check_violation THEN NULL; END;
  END LOOP;
  IF public.djm_update_customer(v_closed,1,'QA settled history','000123')->>'phone' IS DISTINCT FROM '000123'
    OR jsonb_array_length(public.djm_search_customers('000123')->'items') <> 1 THEN
    RAISE EXCEPTION 'Legacy contact not preserved or searchable';
  END IF;
  IF public.djm_deactivate_customer(v_closed,2,'QA reason')->>'is_active' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Deactivation failed';
  END IF;
  IF jsonb_array_length(public.djm_search_customers('QA settled history')->'items') <> 0
    OR (public.djm_find_customer_candidates('QA settled history')#>>'{items,0,is_active}') IS DISTINCT FROM 'false'
    OR public.djm_get_customer_detail(v_closed)->>'row_version' IS DISTINCT FROM '3' THEN
    RAISE EXCEPTION 'Archived history or successful deactivation mismatch';
  END IF;
  BEGIN
    PERFORM public.djm_record_oil_followup('09500000-0000-4000-a000-000000000006',1,'reactivated');
    RAISE EXCEPTION 'Legacy RPC reactivated a reminder for an inactive customer';
  EXCEPTION WHEN check_violation THEN NULL; END;
END;
$$;
RESET ROLE;

DO $$
DECLARE v_id uuid := current_setting('djm_qa.customer_id')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_id AND action='customer_created') <> 1
    OR NOT EXISTS(SELECT 1 FROM djm.audit_logs WHERE entity_id=v_id AND action='customer_updated'
      AND actor_user_id='09000000-0000-4000-a000-000000000092' AND before_data->>'row_version'='1' AND after_data->>'row_version'='2')
    OR NOT EXISTS(SELECT 1 FROM djm.audit_logs WHERE entity_id='09100000-0000-4000-a000-000000000006'
      AND action='customer_deactivated' AND metadata->>'reason'='QA reason'
      AND before_data->>'is_active'='true' AND after_data->>'is_active'='false')
    OR NOT EXISTS(SELECT 1 FROM djm.vehicle_ownership_history
      WHERE customer_id='09100000-0000-4000-a000-000000000006' AND valid_to IS NOT NULL) THEN
    RAISE EXCEPTION 'Audit or retained history mismatch';
  END IF;
  RAISE NOTICE 'PASS Owner/Admin, invalid identities, phone/search, duplicate candidates, retry, version guard, 5 deactivation safeguards and audit';
END;
$$;
ROLLBACK;
