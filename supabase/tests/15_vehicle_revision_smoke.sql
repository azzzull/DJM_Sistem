\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('01300000-0000-4000-a000-000000000001'), ('01300000-0000-4000-a000-000000000002'), ('01300000-0000-4000-a000-000000000003');
INSERT INTO djm.staff_profiles(user_id, full_name, role) VALUES
  ('01300000-0000-4000-a000-000000000001', 'P203R Owner', 'owner'),
  ('01300000-0000-4000-a000-000000000002', 'P203R Admin', 'admin');
INSERT INTO djm.customers(id,name) VALUES ('01300000-0000-4000-a000-000000000010','P203R Customer');
INSERT INTO djm.vehicle_brands(id,name) VALUES
  ('01300000-0000-4000-a000-000000000020','P203R Brand'),
  ('01300000-0000-4000-a000-000000000021','P203R Other Brand');
INSERT INTO djm.vehicle_models(id,brand_id,name) VALUES
  ('01300000-0000-4000-a000-000000000030','01300000-0000-4000-a000-000000000020','P203R Model'),
  ('01300000-0000-4000-a000-000000000031','01300000-0000-4000-a000-000000000021','P203R Other Model');

DO $$
DECLARE signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_update_vehicle_details(uuid,integer,uuid,uuid,integer,text)',
    'public.djm_update_vehicle_identity(uuid,integer,text,text,text,text,boolean,text,date)',
    'public.djm_deactivate_vehicle(uuid,integer,text)'
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure(signature) AND prosecdef
         AND proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION 'Unexpected grant or definer config %', signature;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  customer constant uuid := '01300000-0000-4000-a000-000000000010';
  brand constant uuid := '01300000-0000-4000-a000-000000000020';
  model constant uuid := '01300000-0000-4000-a000-000000000030';
  owner_id constant uuid := '01300000-0000-4000-a000-000000000001';
  admin_id constant uuid := '01300000-0000-4000-a000-000000000002';
  vehicle uuid; other_vehicle uuid; service_id uuid; reply jsonb;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', '01300000-0000-4000-a000-000000000003', true);
  BEGIN
    PERFORM public.djm_update_vehicle_details(gen_random_uuid(),1,brand,model,2020,'Hitam');
    RAISE EXCEPTION 'Non-staff edited vehicle';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  reply := public.djm_register_vehicle_checked(customer,brand,gen_random_uuid(),model,p_plate=>'QA 013 A');
  vehicle := (reply->>'vehicle_id')::uuid;
  IF vehicle IS NULL OR reply->>'status' IS DISTINCT FROM 'registered' THEN RAISE EXCEPTION 'Plate-only registration failed'; END IF;
  reply := public.djm_update_vehicle_details(vehicle,1,brand,model,2020,'Hitam');
  IF reply->>'row_version' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'General edit did not advance version'; END IF;
  BEGIN
    PERFORM public.djm_update_vehicle_details(vehicle,1,brand,model,2021,'Biru');
    RAISE EXCEPTION 'Stale edit accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.djm_update_vehicle_details(vehicle,2,brand,'01300000-0000-4000-a000-000000000031',2020,'Hitam');
    RAISE EXCEPTION 'Foreign model accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  reply := public.djm_update_vehicle_identity(vehicle,2,'QA 013 B','QA VIN 013','QA ENG 013','Lengkapi identitas',true);
  IF reply->>'vehicle_id' IS DISTINCT FROM vehicle::text OR reply->>'row_version' IS DISTINCT FROM '3' THEN
    RAISE EXCEPTION 'Initial identity completion failed';
  END IF;
  BEGIN
    PERFORM public.djm_update_vehicle_identity(vehicle,3,'QA 013 B','VIN BARU','QA ENG 013','Koreksi nomor',true);
    RAISE EXCEPTION 'Admin corrected VIN';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_update_vehicle_identity(vehicle,3,'QA 013 B','QA VIN 013','QA ENG 014','Tanpa jenis',true);
    RAISE EXCEPTION 'Untyped engine change accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.djm_update_vehicle_identity(vehicle,3,'QA 013 B','QA VIN 013','QA ENG 014','Tanpa bukti',false,'replacement');
    RAISE EXCEPTION 'Unverified identity accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  reply := public.djm_update_vehicle_identity(vehicle,3,'QA 013 B','QA VIN 013','QA ENG 014','Ganti mesin',true,'replacement');
  IF reply->>'row_version' IS DISTINCT FROM '4' THEN RAISE EXCEPTION 'Engine replacement failed'; END IF;
  reply := public.djm_find_vehicle_candidates(customer,'QA 013 A',p_engine=>'QA ENG 013');
  IF reply#>>'{items,0,matched_historical_plate}' IS DISTINCT FROM 'true'
     OR reply#>>'{items,0,matched_historical_engine}' IS DISTINCT FROM 'true'
     OR reply#>>'{items,0,year}' IS DISTINCT FROM '2020'
     OR reply#>>'{items,0,color}' IS DISTINCT FROM 'Hitam' THEN
    RAISE EXCEPTION 'Identity history or candidate summary unavailable';
  END IF;
  other_vehicle := (public.djm_register_vehicle_checked(customer,brand,gen_random_uuid(),p_plate=>'QA 013 OTHER')->>'vehicle_id')::uuid;
  BEGIN
    PERFORM public.djm_update_vehicle_identity(other_vehicle,1,'QA 013 A',NULL,NULL,'Cek plat historis',true);
    RAISE EXCEPTION 'Historical plate collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM public.djm_update_vehicle_identity(other_vehicle,1,'QA 013 OTHER','QA VIN 013',NULL,'Cek nomor rangka',true);
    RAISE EXCEPTION 'Current VIN collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM public.djm_deactivate_vehicle(vehicle,4,'Cek akses');
    RAISE EXCEPTION 'Admin deactivated vehicle';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_deactivate_vehicle_model(model,1);
    RAISE EXCEPTION 'Admin deactivated model';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF public.djm_update_vehicle_brand(brand,1,'P203R Correct Brand')->>'id' IS DISTINCT FROM brand::text
     OR public.djm_update_vehicle_model(model,1,'P203R Correct Model')->>'id' IS DISTINCT FROM model::text THEN
    RAISE EXCEPTION 'Admin rename did not preserve catalog IDs';
  END IF;
  BEGIN
    PERFORM public.djm_update_vehicle_brand(brand,2,' p203r  other BRAND ');
    RAISE EXCEPTION 'Normalized collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  BEGIN
    PERFORM public.djm_deactivate_vehicle_brand(brand,2);
    RAISE EXCEPTION 'Brand with live records deactivated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.djm_deactivate_vehicle_model(model,2);
    RAISE EXCEPTION 'Used model deactivated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  reply := public.djm_update_vehicle_identity(vehicle,4,'QA 013 B','QA VIN 013 CORRECT','QA ENG 014','Koreksi VIN dengan verifikasi',true);
  IF reply->>'row_version' IS DISTINCT FROM '5' THEN RAISE EXCEPTION 'Owner VIN correction failed'; END IF;
  RESET ROLE;
  INSERT INTO djm.service_orders(customer_id,vehicle_id,order_number) VALUES(customer,vehicle,'PKB-013-TEST') RETURNING id INTO service_id;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.djm_deactivate_vehicle(vehicle,5,'Masih ada PKB');
    RAISE EXCEPTION 'Vehicle with active work order deactivated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
  UPDATE djm.service_orders SET current_status='completed',vehicle_handover_status='received' WHERE id=service_id;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.djm_deactivate_vehicle(vehicle,5,'Masih dititipkan');
    RAISE EXCEPTION 'Vehicle with custody deactivated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
  UPDATE djm.service_orders SET vehicle_handover_status='not_required' WHERE id=service_id;
  INSERT INTO djm.maintenance_schedules(vehicle_id,maintenance_type) VALUES(vehicle,'engine_oil');
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.djm_deactivate_vehicle(vehicle,5,'Masih ada pengingat');
    RAISE EXCEPTION 'Vehicle with enabled reminder deactivated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
  UPDATE djm.maintenance_schedules SET reminder_enabled=false,followup_status='opted_out' WHERE vehicle_id=vehicle;
  SET LOCAL ROLE authenticated;
  reply := public.djm_deactivate_vehicle(vehicle,5,'Arsip operasional');
  IF reply->>'is_active' IS DISTINCT FROM 'false'
     OR public.djm_get_vehicle_detail(vehicle)->>'row_version' IS DISTINCT FROM '6'
     OR jsonb_array_length(public.djm_list_customer_vehicles(customer)) <> 1 THEN
    RAISE EXCEPTION 'Safe deactivation or filtered picker failed';
  END IF;
  IF public.djm_deactivate_vehicle_model(model,2)->>'is_active' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Unused model stayed active';
  END IF;
  BEGIN
    PERFORM public.djm_deactivate_vehicle_brand(brand,2);
    RAISE EXCEPTION 'Brand used by another vehicle was deactivated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM public.djm_deactivate_vehicle(other_vehicle,1,'Arsip operasional');
  IF public.djm_deactivate_vehicle_brand(brand,2)->>'is_active' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Unused brand stayed active';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM djm.vehicle_ownership_history WHERE vehicle_id=vehicle AND customer_id=customer AND valid_to IS NULL)
     OR NOT EXISTS (SELECT 1 FROM djm.service_orders WHERE id=service_id AND vehicle_id=vehicle)
     OR NOT EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id=vehicle AND actor_user_id=admin_id
       AND action='vehicle_identity_updated' AND metadata->>'engine_change'='replacement'
       AND before_data->>'current_engine_number'='QA ENG 013' AND after_data->>'current_engine_number'='QA ENG 014')
     OR NOT EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id=vehicle AND actor_user_id=owner_id
       AND action='vehicle_deactivated' AND metadata->>'reason'='Arsip operasional') THEN
    RAISE EXCEPTION 'Expected preserved relations or audit missing';
  END IF;
  BEGIN
    UPDATE djm.maintenance_schedules SET reminder_enabled=true,followup_status='scheduled' WHERE vehicle_id=vehicle;
    RAISE EXCEPTION 'Reminder enabled on inactive vehicle';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK;
\echo PASS 013 identity completion and corrections, history, stale version, roles, audit, and safe deactivation
