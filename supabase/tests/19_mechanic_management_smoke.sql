-- Local only. Apply migrations through 015 before running with ON_ERROR_STOP.
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('01500000-0000-4000-a000-000000000001'), ('01500000-0000-4000-a000-000000000002'),
  ('01500000-0000-4000-a000-000000000003'), ('01500000-0000-4000-a000-000000000004');
INSERT INTO djm.staff_profiles(user_id,full_name,role,is_active) VALUES
  ('01500000-0000-4000-a000-000000000001','QA Owner','owner',true),
  ('01500000-0000-4000-a000-000000000002','QA Admin','admin',true),
  ('01500000-0000-4000-a000-000000000003','QA Nonaktif','admin',false);

CREATE FUNCTION pg_temp.expect_error(p_sql text,p_state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'Expected SQLSTATE %, but the operation succeeded',p_state;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> p_state THEN RAISE; END IF;
END;
$$;

DO $$
DECLARE signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.djm_list_mechanics(text,text,integer,integer)',
    'public.djm_create_mechanic(uuid,text,text,text)','public.djm_update_mechanic(uuid,integer,text,text,text)',
    'public.djm_deactivate_mechanic(uuid,integer)'] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE') THEN
      RAISE EXCEPTION 'Incorrect RPC grants for %',signature;
    END IF;
  END LOOP;
  IF has_schema_privilege('authenticated','djm','USAGE')
      OR has_table_privilege('authenticated','djm.mechanics','SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('authenticated','djm.mechanic_assignments','INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Internal mechanics tables are reachable by the client';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_error('SELECT public.djm_list_mechanics()','42501');
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['','01500000-0000-4000-a000-000000000003','01500000-0000-4000-a000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub',actor,true);
    PERFORM pg_temp.expect_error('SELECT public.djm_list_mechanics()','42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_create_mechanic(gen_random_uuid(),''Tidak sah'')','42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_update_mechanic(gen_random_uuid(),1,''Tidak sah'')','42501');
    PERFORM pg_temp.expect_error('SELECT public.djm_deactivate_mechanic(gen_random_uuid(),1)','42501');
  END LOOP;
END $$;

SET LOCAL request.jwt.claim.sub='01500000-0000-4000-a000-000000000002';
DO $$
DECLARE
  request_key uuid := gen_random_uuid(); created jsonb; changed jsonb; uncontacted jsonb; mechanic_id uuid;
BEGIN
  PERFORM pg_temp.expect_error('SELECT public.djm_create_mechanic(gen_random_uuid(),E'' \t '')','22023');
  PERFORM pg_temp.expect_error('SELECT public.djm_create_mechanic(gen_random_uuid(),''QA Nama'',''bukan nomor'')','22023');
  PERFORM pg_temp.expect_error('SELECT public.djm_list_mechanics(p_limit=>51)','22023');
  PERFORM pg_temp.expect_error('SELECT public.djm_list_mechanics(p_status=>''bad'')','22023');
  created := public.djm_create_mechanic(request_key,' QA  Mekanik ','0812-3000-0150',' Tune-up ');
  mechanic_id := (created->>'mechanic_id')::uuid;
  IF created->>'name' IS DISTINCT FROM 'QA Mekanik' OR created->>'phone' IS DISTINCT FROM '+6281230000150'
    OR created->>'specialization' IS DISTINCT FROM 'Tune-up' OR created->>'row_version' IS DISTINCT FROM '1'
    OR created->>'is_active' IS DISTINCT FROM 'true'
    OR public.djm_create_mechanic(request_key,'QA Mekanik','+6281230000150','Tune-up') IS DISTINCT FROM created THEN
    RAISE EXCEPTION 'Create, normalization, or safe replay failed';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_create_mechanic(%L,''Different payload'')',request_key),'22023');
  PERFORM pg_temp.expect_error('SELECT public.djm_create_mechanic(gen_random_uuid(),''qa mekanik'',''+6281230000150'')','23505');
  uncontacted := public.djm_create_mechanic(gen_random_uuid(),'QA Mekanik');
  IF uncontacted->'phone' IS DISTINCT FROM 'null'::jsonb OR uncontacted->'specialization' IS DISTINCT FROM 'null'::jsonb
    OR uncontacted->>'mechanic_id' = public.djm_create_mechanic(gen_random_uuid(),'QA Mekanik')->>'mechanic_id' THEN
    RAISE EXCEPTION 'Optional fields or independent same-name identities failed';
  END IF;
  PERFORM public.djm_create_mechanic(gen_random_uuid(),'QA Mekanik','081230000151');
  IF public.djm_list_mechanics('QA MEKANIK','all',1,1)->>'total' IS DISTINCT FROM '4'
    OR jsonb_array_length(public.djm_list_mechanics('QA MEKANIK','all',1,1)->'items') <> 1
    OR public.djm_list_mechanics('081230000150')->'items'->0 IS DISTINCT FROM created
    OR public.djm_list_mechanics('tune-UP')->'items'->0 IS DISTINCT FROM created
    OR public.djm_list_mechanics('%')->>'total' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Text, contact, specialization or pagination search failed';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_deactivate_mechanic(%L,1)',mechanic_id),'42501');
  PERFORM pg_temp.expect_error(format('SELECT public.djm_update_mechanic(%L,1,''QA Mekanik'',''081230000151'')',mechanic_id),'23505');
  changed := public.djm_update_mechanic(mechanic_id,1,'QA Mekanik','081230000150','Kelistrikan');
  IF changed->>'mechanic_id' IS DISTINCT FROM mechanic_id::text OR changed->>'row_version' IS DISTINCT FROM '2'
    OR changed->>'specialization' IS DISTINCT FROM 'Kelistrikan'
    OR public.djm_update_mechanic(mechanic_id,2,'QA Mekanik','081230000150','Kelistrikan') IS DISTINCT FROM changed THEN
    RAISE EXCEPTION 'Versioned update or no-op failed';
  END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.djm_update_mechanic(%L,1,''Stale edit'')',mechanic_id),'40001');
  PERFORM set_config('djm.qa_mechanic_id',mechanic_id::text,true);
  PERFORM set_config('djm.qa_other_mechanic_id',uncontacted->>'mechanic_id',true);
END $$;
RESET ROLE;

INSERT INTO djm.customers(id,name) VALUES ('01500000-0000-4000-a000-000000000010','QA Customer');
INSERT INTO djm.vehicles(id,current_plate) VALUES ('01500000-0000-4000-a000-000000000020','QA MEK A');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id) VALUES
  ('01500000-0000-4000-a000-000000000030','QA-MEK-A','01500000-0000-4000-a000-000000000010','01500000-0000-4000-a000-000000000020'),
  ('01500000-0000-4000-a000-000000000031','QA-MEK-B','01500000-0000-4000-a000-000000000010','01500000-0000-4000-a000-000000000020');
INSERT INTO djm.mechanic_assignments(service_order_id,mechanic_id) VALUES
  ('01500000-0000-4000-a000-000000000030',current_setting('djm.qa_mechanic_id')::uuid),
  ('01500000-0000-4000-a000-000000000030',current_setting('djm.qa_other_mechanic_id')::uuid);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='01500000-0000-4000-a000-000000000001';
DO $$
DECLARE mechanic_id uuid := current_setting('djm.qa_mechanic_id')::uuid; retired jsonb;
BEGIN
  PERFORM pg_temp.expect_error(format('SELECT public.djm_deactivate_mechanic(%L,1)',mechanic_id),'40001');
  retired := public.djm_deactivate_mechanic(mechanic_id,2);
  IF retired->>'is_active' IS DISTINCT FROM 'false' OR retired->>'row_version' IS DISTINCT FROM '3'
    OR public.djm_deactivate_mechanic(mechanic_id,2) IS DISTINCT FROM retired
    OR public.djm_list_mechanics('081230000150','active')->'items' IS DISTINCT FROM '[]'::jsonb
    OR public.djm_list_mechanics('081230000150','inactive')->'items'->0 IS DISTINCT FROM retired THEN
    RAISE EXCEPTION 'Deactivation, safe retry, or state filtering failed';
  END IF;
  PERFORM pg_temp.expect_error('SELECT public.djm_create_mechanic(gen_random_uuid(),''QA Mekanik'',''081230000150'')','23505');
END $$;
RESET ROLE;

DO $$
DECLARE v_mechanic_id uuid := current_setting('djm.qa_mechanic_id')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.mechanic_assignments WHERE service_order_id='01500000-0000-4000-a000-000000000030') <> 2
     OR NOT EXISTS (SELECT 1 FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id=a.mechanic_id
       WHERE a.mechanic_id=v_mechanic_id AND a.unassigned_at IS NULL AND NOT m.is_active) THEN
    RAISE EXCEPTION 'Multiple assignments or existing references were lost';
  END IF;
  PERFORM pg_temp.expect_error(format('INSERT INTO djm.mechanic_assignments(service_order_id,mechanic_id)
    VALUES (''01500000-0000-4000-a000-000000000031'',%L)',v_mechanic_id),'23514');
  UPDATE djm.mechanic_assignments a SET unassigned_at=now() WHERE a.mechanic_id=v_mechanic_id;
  PERFORM pg_temp.expect_error(format('UPDATE djm.mechanic_assignments SET unassigned_at=NULL WHERE mechanic_id=%L',v_mechanic_id),'23514');
  PERFORM pg_temp.expect_error(format('DELETE FROM djm.mechanics WHERE id=%L',v_mechanic_id),'23503');
  PERFORM pg_temp.expect_error('INSERT INTO djm.mechanics(name) VALUES (''   '')','23514');
  IF (SELECT count(*) FROM djm.audit_logs WHERE entity_type='mechanic' AND entity_id=v_mechanic_id) <> 3
    OR NOT EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id=v_mechanic_id AND action='mechanic_created'
      AND actor_user_id='01500000-0000-4000-a000-000000000002' AND after_data->>'row_version'='1')
    OR NOT EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id=v_mechanic_id AND action='mechanic_updated'
      AND before_data->>'specialization'='Tune-up' AND after_data->>'specialization'='Kelistrikan')
    OR NOT EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id=v_mechanic_id AND action='mechanic_deactivated'
      AND actor_user_id='01500000-0000-4000-a000-000000000001'
      AND before_data->>'is_active'='true' AND after_data->>'is_active'='false') THEN
    RAISE EXCEPTION 'Missing, incorrect, or duplicate audit records';
  END IF;
END $$;

ROLLBACK;
