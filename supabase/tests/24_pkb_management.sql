-- Fixture disposable. This file also leaves data for the two-session checks in 24_pkb_management_local.ps1.
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('01900000-0000-4000-a000-000000000001'), ('01900000-0000-4000-a000-000000000002'),
  ('01900000-0000-4000-a000-000000000003'), ('01900000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  ('01900000-0000-4000-a000-000000000001','QA Owner','owner',true),
  ('01900000-0000-4000-a000-000000000002','QA Admin','admin',true),
  ('01900000-0000-4000-a000-000000000003','QA Nonaktif','admin',false);
INSERT INTO djm.customers(id,name) VALUES ('01900000-0000-4000-a000-000000000011','QA Pelanggan Uji');
INSERT INTO djm.vehicles(id,current_plate) VALUES ('01900000-0000-4000-a000-000000000012','B 1901 QA');
INSERT INTO djm.mechanics(id,name,is_active) VALUES
  ('01900000-0000-4000-a000-000000000031','QA Mekanik A',true),
  ('01900000-0000-4000-a000-000000000032','QA Mekanik B',true),
  ('01900000-0000-4000-a000-000000000033','QA Mekanik C',false);
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id) VALUES
  ('01900000-0000-4000-a000-000000000021','PKB-ABCD2345','01900000-0000-4000-a000-000000000011','01900000-0000-4000-a000-000000000012'),
  ('01900000-0000-4000-a000-000000000022','PKB-BCDE3456','01900000-0000-4000-a000-000000000011','01900000-0000-4000-a000-000000000012');

CREATE FUNCTION pg_temp.expect_error(p_statement text, p_state text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  EXECUTE p_statement;
  RAISE EXCEPTION 'Expected %, operation succeeded', p_state;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF SQLSTATE <> p_state OR (p_detail IS NOT NULL AND v_detail <> p_detail) THEN RAISE; END IF;
END;
$$;

DO $$
DECLARE v_rpc text; v_role text;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY['public.djm_set_pkb_mechanics(uuid,integer,uuid[])',
    'public.djm_transition_pkb_status(uuid,text,text)', 'public.djm_get_service_order(uuid)'] LOOP
    IF has_function_privilege('anon', v_rpc, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_rpc, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected RPC grant: %', v_rpc;
    END IF;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(v_role,'djm','USAGE')
      OR has_table_privilege(v_role,'djm.service_orders','SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(v_role,'djm.mechanic_assignments','SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(v_role,'djm.service_status_events','SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(v_role,'djm.audit_logs','SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Internal storage is exposed: %', v_role;
    END IF;
  END LOOP;
END $$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_error('SELECT public.djm_set_pkb_mechanics(NULL,NULL,NULL)', '42501');
SELECT pg_temp.expect_error('SELECT public.djm_transition_pkb_status(NULL,NULL,NULL)', '42501');
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_actor text;
BEGIN
  FOREACH v_actor IN ARRAY ARRAY['','01900000-0000-4000-a000-000000000003','01900000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub',v_actor,true);
    PERFORM pg_temp.expect_error('SELECT public.djm_set_pkb_mechanics(NULL,NULL,NULL)', '42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_transition_pkb_status(NULL,NULL,NULL)', '42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_get_service_order(NULL)', '42501');
  END LOOP;
END $$;

SET LOCAL request.jwt.claim.sub='01900000-0000-4000-a000-000000000002';
DO $$
DECLARE
  v_order constant uuid := '01900000-0000-4000-a000-000000000021';
  v_a constant uuid := '01900000-0000-4000-a000-000000000031';
  v_b constant uuid := '01900000-0000-4000-a000-000000000032';
  v_inactive constant uuid := '01900000-0000-4000-a000-000000000033';
  v_detail jsonb;
  v_query text;
  v_empty jsonb;
  v_one jsonb;
  v_two jsonb;
  v_unchanged jsonb;
  v_kpis jsonb := public.djm_get_dashboard_pkb_kpis();
BEGIN
  v_detail := public.djm_get_service_order(v_order);
  IF v_detail->>'id' IS DISTINCT FROM v_order::text OR v_detail->>'order_number' IS DISTINCT FROM 'PKB-ABCD2345'
    OR v_detail->'assignment_version' IS DISTINCT FROM '1'::jsonb
    OR v_detail->'mechanic_ids' IS DISTINCT FROM '[]'::jsonb OR v_detail->'mechanics' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Initial detail contract failed';
  END IF;
  FOREACH v_query IN ARRAY ARRAY['PKB-ABCD2345','b 1901 qa','pelanggan uji'] LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.djm_list_pkb(v_query,'received')->'items') item
      WHERE item->>'id'=v_order::text) THEN RAISE EXCEPTION 'Search and status filter failed for %',v_query; END IF;
  END LOOP;

  v_empty := public.djm_set_pkb_mechanics(v_order,1,'{}');
  v_one := public.djm_set_pkb_mechanics(v_order,1,ARRAY[v_a]);
  v_two := public.djm_set_pkb_mechanics(v_order,2,ARRAY[v_b,v_a]);
  v_unchanged := public.djm_set_pkb_mechanics(v_order,3,ARRAY[v_a,v_b]);
  IF v_empty IS DISTINCT FROM
    jsonb_build_object('pkb_id',v_order,'assignment_version',1,'mechanic_ids','[]'::jsonb)
    OR v_one->'assignment_version' IS DISTINCT FROM '2'::jsonb
    OR v_two->'assignment_version' IS DISTINCT FROM '3'::jsonb
    OR v_unchanged IS DISTINCT FROM v_two THEN
    RAISE EXCEPTION 'Add, normalize, or no-op failed';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_set_pkb_mechanics(%L,3,NULL)',v_order),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_set_pkb_mechanics(%L,3,%L::uuid[])',v_order,ARRAY[v_a,NULL]),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_set_pkb_mechanics(%L,3,%L::uuid[])',v_order,ARRAY[v_a,v_a]),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_set_pkb_mechanics(%L,2,%L::uuid[])',v_order,ARRAY[v_a]),'40001','pkb_assignment_stale');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_set_pkb_mechanics(%L,3,%L::uuid[])',v_order,ARRAY[v_inactive]),'23514','pkb_mechanic_inactive');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_set_pkb_mechanics(%L,3,%L::uuid[])',v_order,ARRAY[gen_random_uuid()]),'23514','pkb_mechanic_inactive');
  PERFORM pg_temp.expect_error('SELECT public.djm_set_pkb_mechanics(gen_random_uuid(),1,''{}'')','P0002');
  BEGIN
    PERFORM public.djm_set_pkb_mechanics(v_order,3,'{}');
    PERFORM public.djm_transition_pkb_status(v_order,'received','diagnosing');
    RAISE EXCEPTION USING ERRCODE='P7777';
  EXCEPTION WHEN SQLSTATE 'P7777' THEN NULL;
  END;
  v_detail := public.djm_get_service_order(v_order);
  IF v_detail->'assignment_version' IS DISTINCT FROM '3'::jsonb OR v_detail->>'status' IS DISTINCT FROM 'received'
    OR v_detail->'mechanic_ids' IS DISTINCT FROM to_jsonb(ARRAY[v_a,v_b])
    OR v_detail->'mechanics' IS DISTINCT FROM '["QA Mekanik A","QA Mekanik B"]'::jsonb THEN
    RAISE EXCEPTION 'Persisted detail changed after invalid or rolled-back writes';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_transition_pkb_status(%L,''received'',''in_progress'')',v_order),'22023','pkb_transition_unsupported');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_transition_pkb_status(%L,''received'',''cancelled'')',v_order),'22023','pkb_transition_unsupported');
  IF public.djm_transition_pkb_status(v_order,'received','diagnosing') IS DISTINCT FROM
    jsonb_build_object('pkb_id',v_order,'status','diagnosing') THEN RAISE EXCEPTION 'Diagnostic transition failed'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_transition_pkb_status(%L,''received'',''diagnosing'')',v_order),'40001','pkb_status_stale');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_transition_pkb_status(%L,''diagnosing'',''awaiting_customer_approval'')',v_order),'22023','pkb_transition_unsupported');
  IF public.djm_get_service_order(v_order)->>'status' IS DISTINCT FROM 'diagnosing'
    OR public.djm_list_pkb('PKB-ABCD2345','received')->'total' IS DISTINCT FROM '0'::jsonb
    OR public.djm_list_pkb('PKB-ABCD2345','diagnosing')->'items'->0->>'id' IS DISTINCT FROM v_order::text
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.djm_list_recent_pkb()) item
      WHERE item->>'id'=v_order::text AND item->>'status'='diagnosing')
    OR public.djm_get_dashboard_pkb_kpis() IS DISTINCT FROM v_kpis THEN
    RAISE EXCEPTION 'Detail, list, recent work or Admin KPI inconsistent after transition';
  END IF;
END $$;

SET LOCAL request.jwt.claim.sub='01900000-0000-4000-a000-000000000001';
DO $$
DECLARE
  v_order constant uuid := '01900000-0000-4000-a000-000000000021';
  v_a constant uuid := '01900000-0000-4000-a000-000000000031';
  v_b constant uuid := '01900000-0000-4000-a000-000000000032';
  v_removed jsonb;
  v_replaced jsonb;
  v_empty jsonb;
BEGIN
  v_removed := public.djm_set_pkb_mechanics(v_order,3,ARRAY[v_b]);
  v_replaced := public.djm_set_pkb_mechanics(v_order,4,ARRAY[v_a]);
  v_empty := public.djm_set_pkb_mechanics(v_order,5,'{}');
  IF v_removed->'assignment_version' IS DISTINCT FROM '4'::jsonb
    OR v_replaced->'assignment_version' IS DISTINCT FROM '5'::jsonb
    OR v_empty->'assignment_version' IS DISTINCT FROM '6'::jsonb
    OR public.djm_get_service_order(v_order)->'mechanic_ids' IS DISTINCT FROM '[]'::jsonb
    OR public.djm_get_dashboard_pkb_kpis()->'active' IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Remove, replace, clear or Owner KPI failed';
  END IF;
END $$;
RESET ROLE;

DO $$
DECLARE v_order constant uuid := '01900000-0000-4000-a000-000000000021';
BEGIN
  IF (SELECT count(*) FROM djm.mechanic_assignments WHERE service_order_id=v_order) <> 3
    OR EXISTS (SELECT 1 FROM djm.mechanic_assignments a WHERE a.service_order_id=v_order AND
      (a.unassigned_at IS NULL OR NOT EXISTS (SELECT 1 FROM djm.audit_logs l WHERE l.entity_id=v_order
        AND l.action='service_order_mechanics_changed' AND l.created_at=a.unassigned_at
        AND l.actor_user_id='01900000-0000-4000-a000-000000000001'
        AND (l.before_data->'mechanic_ids') ? a.mechanic_id::text AND NOT ((l.after_data->'mechanic_ids') ? a.mechanic_id::text))))
    OR (SELECT count(*) FROM djm.audit_logs WHERE entity_id=v_order AND action='service_order_mechanics_changed') <> 5
    OR (SELECT count(*) FROM djm.mechanic_assignments a JOIN djm.audit_logs l ON l.entity_id=a.service_order_id
      AND l.created_at=a.assigned_at AND l.actor_user_id=a.assigned_by AND l.action='service_order_mechanics_changed'
      WHERE a.service_order_id=v_order) <> 3 THEN RAISE EXCEPTION 'Assignment history or attribution is inconsistent'; END IF;
  IF (SELECT count(*) FROM djm.service_status_events WHERE service_order_id=v_order) <> 1
    OR (SELECT count(*) FROM djm.service_status_events e JOIN djm.audit_logs l ON l.entity_id=e.service_order_id
      AND l.actor_user_id=e.changed_by AND l.created_at=e.occurred_at AND l.action='service_order_status_changed'
      WHERE e.service_order_id=v_order AND e.previous_status='received' AND e.next_status='diagnosing'
        AND e.changed_by='01900000-0000-4000-a000-000000000002'
        AND l.before_data->>'status'=e.previous_status AND l.after_data->>'status'=e.next_status) <> 1 THEN
    RAISE EXCEPTION 'Status event or audit is inconsistent';
  END IF;
END $$;
COMMIT;
SELECT 'PASS PKB read API, role permissions, assignment validation and history, atomic rollback and lifecycle';
