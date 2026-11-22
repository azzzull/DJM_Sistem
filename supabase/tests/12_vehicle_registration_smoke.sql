\set ON_ERROR_STOP on
BEGIN;

INSERT INTO auth.users(id) VALUES ('01200000-0000-4000-a000-000000000001'), ('01200000-0000-4000-a000-000000000002'),
  ('01200000-0000-4000-a000-000000000003'), ('01200000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id, full_name, role, is_active) VALUES
  ('01200000-0000-4000-a000-000000000001','P203 QA Owner','owner',true),
  ('01200000-0000-4000-a000-000000000002','P203 QA Admin','admin',true),
  ('01200000-0000-4000-a000-000000000004','P203 QA Nonaktif','admin',false);
INSERT INTO djm.customers(id,name,is_active,phone,address) VALUES
  ('01200000-0000-4000-a000-000000000010','P203 A',true,null,null),
  ('01200000-0000-4000-a000-000000000011','P203 B',true,'pii-test-phone','pii-test-address'),
  ('01200000-0000-4000-a000-000000000012','P203 C',false,null,null);
INSERT INTO djm.vehicle_brands(id,name,is_active) VALUES
  ('01200000-0000-4000-a000-000000000020','P203 Brand',true),
  ('01200000-0000-4000-a000-000000000021','P203 Other Brand',true),
  ('01200000-0000-4000-a000-000000000022','P203 Disabled Brand',false);
INSERT INTO djm.vehicle_models(id,brand_id,name,is_active) VALUES
  ('01200000-0000-4000-a000-000000000030','01200000-0000-4000-a000-000000000020','P203 Model',true),
  ('01200000-0000-4000-a000-000000000031','01200000-0000-4000-a000-000000000021','P203 Other Model',true),
  ('01200000-0000-4000-a000-000000000032','01200000-0000-4000-a000-000000000020','P203 Disabled Model',false);

CREATE FUNCTION pg_temp.assert_ok(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'P2-03: %', label; END IF;
END;
$$;

DO $$
DECLARE signature text; rel regclass;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_find_vehicle_candidates(uuid,text,text,text)',
    'public.djm_register_vehicle_checked(uuid,uuid,uuid,uuid,text,text,text,integer,text,boolean)',
    'public.djm_list_vehicles(text,text,text,integer,integer)', 'public.djm_get_vehicle_detail(uuid)'
  ] LOOP
    PERFORM pg_temp.assert_ok(NOT has_function_privilege('anon', signature, 'EXECUTE'), 'anon denied ' || signature);
    PERFORM pg_temp.assert_ok(has_function_privilege('authenticated', signature, 'EXECUTE'), 'authenticated granted ' || signature);
    PERFORM pg_temp.assert_ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""']
      FROM pg_proc WHERE oid = to_regprocedure(signature)), 'definer and locked search path ' || signature);
  END LOOP;
  FOREACH rel IN ARRAY ARRAY['djm.vehicles','djm.customers','djm.vehicle_ownership_history','djm.vehicle_plate_history',
    'djm.vehicle_engine_history','djm.vehicle_brands','djm.vehicle_models','djm.audit_logs','djm.command_requests']::regclass[] LOOP
    PERFORM pg_temp.assert_ok((SELECT relrowsecurity FROM pg_class WHERE oid = rel), 'RLS remains enabled');
    PERFORM pg_temp.assert_ok(NOT has_table_privilege('authenticated', rel, 'SELECT,INSERT,UPDATE,DELETE'), 'no internal table grants');
  END LOOP;
  PERFORM pg_temp.assert_ok(NOT has_schema_privilege('authenticated','djm','USAGE'), 'internal schema denied');
  PERFORM pg_temp.assert_ok(NOT has_function_privilege('authenticated',
    'public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE'), 'legacy authenticated denied');
  PERFORM pg_temp.assert_ok(NOT has_function_privilege('anon',
    'public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE'), 'legacy anon denied');
END;
$$;

SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.djm_list_vehicles();
  RAISE EXCEPTION 'anon listed vehicles';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '01200000-0000-4000-a000-000000000003';
DO $$ BEGIN
  PERFORM public.djm_find_vehicle_candidates('01200000-0000-4000-a000-000000000010', 'QA 012');
  RAISE EXCEPTION 'non-staff searched vehicles';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SET LOCAL request.jwt.claim.sub = '01200000-0000-4000-a000-000000000004';
DO $$ BEGIN
  PERFORM public.djm_list_vehicles();
  RAISE EXCEPTION 'inactive admin listed vehicles';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

SET LOCAL request.jwt.claim.sub = '01200000-0000-4000-a000-000000000002';
DO $$
DECLARE
  c uuid := '01200000-0000-4000-a000-000000000010';
  b uuid := '01200000-0000-4000-a000-000000000020';
  m uuid := '01200000-0000-4000-a000-000000000030';
  k uuid := '01200000-0000-4000-a000-000000000040';
  first_result jsonb; reply jsonb; detail jsonb;
BEGIN
  PERFORM pg_temp.assert_ok(public.djm_find_vehicle_candidates(c, 'QA 012 AB')->>'classification' = 'clear', 'new preflight');
  first_result := public.djm_register_vehicle_checked(c,b,k,m,' QA 012 AB ','QA-VIN-1','QA-ENGINE-1',2022,'Merah',true);
  PERFORM pg_temp.assert_ok(first_result->>'status' = 'registered' AND first_result->>'customer_id' = c::text, 'register admin');
  PERFORM pg_temp.assert_ok(first_result = public.djm_register_vehicle_checked(c,b,k,m,'QA 012 AB','QA-VIN-1','QA-ENGINE-1',2022,'Merah',true), 'identical replay');
  BEGIN
    PERFORM public.djm_register_vehicle_checked(c,b,k,m,'QA 999 AB');
    RAISE EXCEPTION 'different payload replay succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  reply := public.djm_find_vehicle_candidates(c, p_chassis => ' qa vin 1 ');
  PERFORM pg_temp.assert_ok(reply->>'classification' = 'exact' AND reply#>>'{items,0,ownership}' = 'same_customer'
    AND reply#>>'{items,0,vehicle_id}' = first_result->>'vehicle_id', 'canonical VIN match');
  reply := public.djm_find_vehicle_candidates(c, 'qa-012 ab');
  PERFORM pg_temp.assert_ok(reply->>'classification' = 'potential', 'plate alone is potential');
  reply := public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_plate => 'QA012AB');
  PERFORM pg_temp.assert_ok(reply->>'status' = 'verification_required', 'active plate blocked on save');
  reply := public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_chassis => 'QAVIN1',p_identity_confirmed => true);
  PERFORM pg_temp.assert_ok(reply->>'status' = 'conflict' AND reply#>>'{candidates,items,0,ownership}' = 'same_customer', 'same owner dedup');
  reply := public.djm_register_vehicle_checked('01200000-0000-4000-a000-000000000011',b,gen_random_uuid(),
    p_chassis => 'QAVIN1',p_identity_confirmed => true);
  PERFORM pg_temp.assert_ok(reply->>'status' = 'conflict' AND reply#>>'{candidates,items,0,ownership}' = 'other_customer', 'other owner blocked');
  detail := public.djm_get_vehicle_detail((first_result->>'vehicle_id')::uuid);
  PERFORM pg_temp.assert_ok(detail->>'owner_name' = 'P203 A' AND detail->>'chassis_number' = 'QA-VIN-1'
    AND detail->>'engine_number' = 'QA-ENGINE-1' AND detail#>>'{engine_history,items,0,identifier}' = 'QA-ENGINE-1'
    AND detail#>>'{plate_history,items,0,identifier}' = 'QA 012 AB', 'detail and first identity history');
  PERFORM pg_temp.assert_ok(public.djm_list_vehicles('qa vin 1','active')->>'total' = '1'
    AND public.djm_list_vehicles('P203 Brand P203 Model')->>'total' = '1', 'server search with status');
  BEGIN
    PERFORM public.djm_register_vehicle_checked(c,b,gen_random_uuid(),'01200000-0000-4000-a000-000000000031','QA 930');
    RAISE EXCEPTION 'wrong model accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_register_vehicle_checked(c,b,gen_random_uuid(),'01200000-0000-4000-a000-000000000032','QA 931');
    RAISE EXCEPTION 'inactive model accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_register_vehicle_checked(c,'01200000-0000-4000-a000-000000000022',gen_random_uuid(),p_plate => 'QA 932');
    RAISE EXCEPTION 'inactive brand accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_register_vehicle_checked('01200000-0000-4000-a000-000000000012',b,gen_random_uuid(),p_plate => 'QA 933');
    RAISE EXCEPTION 'inactive customer accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_engine => 'QA 934');
    RAISE EXCEPTION 'missing staff confirmation accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_plate => 'QA 935',p_year => 2201);
    RAISE EXCEPTION 'invalid year accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_find_vehicle_candidates(c, p_plate => '💥');
    RAISE EXCEPTION 'invalid identity accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END;
$$;
RESET ROLE;

DO $$
DECLARE v uuid;
BEGIN
  SELECT id INTO STRICT v FROM djm.vehicles WHERE chassis_number = 'QA-VIN-1';
  PERFORM pg_temp.assert_ok((SELECT count(*) = 1 FROM djm.vehicle_ownership_history
    WHERE vehicle_id = v AND valid_to IS NULL AND customer_id = '01200000-0000-4000-a000-000000000010'), 'single initial ownership');
  PERFORM pg_temp.assert_ok((SELECT count(*) = 1 FROM djm.audit_logs WHERE entity_id = v AND action = 'vehicle_registered'
    AND actor_user_id = '01200000-0000-4000-a000-000000000002' AND metadata->>'chassis_confirmed' = 'true'), 'audit actor and attestation');
  BEGIN
    INSERT INTO djm.vehicle_ownership_history(vehicle_id, customer_id, valid_from)
      VALUES (v, '01200000-0000-4000-a000-000000000011', current_date);
    RAISE EXCEPTION 'second active owner accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO djm.vehicles(id, current_plate) VALUES ('01200000-0000-4000-a000-000000000060', 'QA ISOLATED');
  BEGIN
    UPDATE djm.vehicles SET id = gen_random_uuid() WHERE id = '01200000-0000-4000-a000-000000000060';
    RAISE EXCEPTION 'vehicle UUID changed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO djm.vehicle_plate_history(vehicle_id, plate_number, valid_from, valid_to)
    VALUES (v, 'QA HISTORIC PLATE', '2020-01-01', '2021-01-01');
  INSERT INTO djm.vehicle_engine_history(vehicle_id, engine_number, valid_from, valid_to)
    VALUES (v, 'QA HISTORIC ENGINE', '2020-01-01', '2021-01-01');

  INSERT INTO djm.vehicles(id, current_plate, is_active) VALUES ('01200000-0000-4000-a000-000000000061','QA 2 PLATE',false);
  INSERT INTO djm.vehicle_ownership_history(vehicle_id, customer_id, valid_from)
    VALUES ('01200000-0000-4000-a000-000000000061', '01200000-0000-4000-a000-000000000011', current_date);
  WITH inserted AS (
    INSERT INTO djm.vehicles(brand_id, current_plate, production_year)
    SELECT '01200000-0000-4000-a000-000000000020','QA HIST ' || n, 2000 + n FROM generate_series(1, 21) AS series(n)
    RETURNING id
  )
  INSERT INTO djm.vehicle_plate_history(vehicle_id, plate_number, valid_from, valid_to)
    SELECT inserted.id, 'REUSED QA PLATE', '2019-01-01', '2020-01-01' FROM inserted;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '01200000-0000-4000-a000-000000000001';
DO $$
DECLARE
  c uuid := '01200000-0000-4000-a000-000000000010';
  b uuid := '01200000-0000-4000-a000-000000000020';
  reply jsonb; a jsonb; next_row jsonb;
BEGIN
  reply := public.djm_find_vehicle_candidates(c,'qa historic plate');
  PERFORM pg_temp.assert_ok(reply#>>'{items,0,matched_historical_plate}' = 'true', 'closed plate detected');
  reply := public.djm_find_vehicle_candidates(c,p_engine => 'qa historic engine');
  PERFORM pg_temp.assert_ok(reply#>>'{items,0,matched_historical_engine}' = 'true', 'closed engine detected');
  PERFORM pg_temp.assert_ok(public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_engine => 'qa historic engine',
    p_identity_confirmed => true)->>'status' = 'conflict', 'closed engine with current mismatch blocks register');
  reply := public.djm_find_vehicle_candidates(c,'qa 2 plate','qa vin 1');
  PERFORM pg_temp.assert_ok(reply->>'classification' = 'conflicting' AND reply->>'total_matches' = '2', 'split identity is conflicting');
  reply := public.djm_find_vehicle_candidates(c,'QA 2 PLATE');
  PERFORM pg_temp.assert_ok(reply#>>'{items,0,is_active}' = 'false' AND reply#>>'{items,0,ownership}' = 'other_customer'
    AND reply::text NOT LIKE '%pii-test%' AND reply::text NOT LIKE '%P203 B%'
    AND reply#>'{items,0}' ? 'engine_suffix' AND NOT (reply#>'{items,0}' ? 'owner_name'), 'inactive and privacy');
  reply := public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_plate => 'QA 2 PLATE');
  PERFORM pg_temp.assert_ok(reply->>'status' = 'verification_required', 'inactive duplicate prohibited');
  reply := public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_plate => 'reused qa plate');
  PERFORM pg_temp.assert_ok(reply->>'status' = 'verification_required' AND reply#>>'{candidates,classification}' = 'multiple'
    AND reply#>>'{candidates,total_matches}' = '21' AND reply#>>'{candidates,has_more}' = 'true'
    AND jsonb_array_length(reply#>'{candidates,items}') = 20, 'truncated registry lookup blocks save');
  a := public.djm_list_vehicles('qa hist','all','year_desc',1,0);
  next_row := public.djm_list_vehicles('qa hist','all','year_desc',1,1);
  PERFORM pg_temp.assert_ok(a->>'total' = '21' AND a#>>'{items,0,year}' = '2021'
    AND next_row#>>'{items,0,year}' = '2020', 'server-side stable sort and pagination');
  PERFORM pg_temp.assert_ok(public.djm_register_vehicle_checked(c,b,gen_random_uuid(),p_plate => 'QA OWNER NEW')->>'status'
    = 'registered', 'owner can register plate only');
END;
$$;
RESET ROLE;
ROLLBACK;

\echo PASS P2-03 registration, identity history, ownership, candidates, idempotency, ACL, audit and registry reads
