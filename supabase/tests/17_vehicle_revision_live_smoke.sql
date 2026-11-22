-- Run only after 013. Uses live staff role contexts and rolls back all synthetic rows.
-- Nontransactional audit sequence values may advance.
DO $probe$
DECLARE
  v_admin uuid; v_owner uuid; v_customer uuid; v_vehicle uuid; v_brand uuid; v_model uuid;
  v_schedule uuid; v_event uuid; v_reply jsonb;
  v_request uuid := pg_catalog.gen_random_uuid();
  v_oil_request uuid := pg_catalog.gen_random_uuid();
  v_tag text := pg_catalog.upper('QA013' || pg_catalog.left(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 12));
  v_today date := (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_rolled_back boolean := false;
BEGIN
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  IF v_admin IS NULL OR v_owner IS NULL THEN
    RAISE EXCEPTION 'Probe 013 memerlukan profil Owner dan Admin aktif.';
  END IF;

  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.djm_update_vehicle_details(pg_catalog.gen_random_uuid(),1,NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Anon mempunyai akses ke mutasi kendaraan.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM pg_catalog.set_config('request.jwt.claim.sub',pg_catalog.gen_random_uuid()::text,true);
    PERFORM public.djm_record_oil_change(pg_catalog.gen_random_uuid(),v_today,'external_self_reported',NULL,v_oil_request);
    RAISE EXCEPTION 'Akun tanpa profil staf mempunyai akses ke pencatatan oli.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM pg_catalog.set_config('request.jwt.claim.sub',v_admin::text,true);
    v_customer := (public.djm_create_customer(pg_catalog.gen_random_uuid(),v_tag)->>'id')::uuid;
    v_brand := (public.djm_create_vehicle_brand(v_tag)->>'id')::uuid;
    v_model := (public.djm_create_vehicle_model(v_brand,'Model ' || v_tag)->>'id')::uuid;
    IF public.djm_update_vehicle_brand(v_brand,1,'Merek ' || v_tag)->>'name' IS DISTINCT FROM 'Merek ' || v_tag
       OR public.djm_update_vehicle_model(v_model,1,'Revisi ' || v_tag)->>'name' IS DISTINCT FROM 'Revisi ' || v_tag THEN
      RAISE EXCEPTION 'Rename merek atau model oleh Admin gagal.';
    END IF;
    v_reply := public.djm_register_vehicle_checked(v_customer,v_brand,v_request,v_model,p_plate=>v_tag);
    v_vehicle := (v_reply->>'vehicle_id')::uuid;
    IF v_vehicle IS NULL OR v_reply->>'status' IS DISTINCT FROM 'registered'
       OR v_reply IS DISTINCT FROM public.djm_register_vehicle_checked(v_customer,v_brand,v_request,v_model,p_plate=>v_tag)
       OR public.djm_find_vehicle_candidates(v_customer,v_tag)#>>'{items,0,vehicle_id}' IS DISTINCT FROM v_vehicle::text
       OR NOT EXISTS (SELECT FROM pg_catalog.jsonb_array_elements(public.djm_list_customer_vehicles(v_customer)) e
         WHERE e->>'vehicle_id'=v_vehicle::text)
       OR public.djm_get_vehicle_detail(v_vehicle)->>'chassis_number' IS NOT NULL THEN
      RAISE EXCEPTION 'Registrasi plat saja, replay, kandidat, daftar, atau detail gagal.';
    END IF;
    IF public.djm_update_vehicle_details(v_vehicle,1,v_brand,v_model,2020,'Hitam')->>'row_version' IS DISTINCT FROM '2' THEN
      RAISE EXCEPTION 'Edit informasi kendaraan gagal.';
    END IF;
    IF public.djm_update_vehicle_identity(v_vehicle,2,v_tag,'VIN' || v_tag,'ENG' || v_tag,'Lengkapi identitas',true)->>'row_version'
       IS DISTINCT FROM '3' THEN
      RAISE EXCEPTION 'Pelengkapan identitas gagal.';
    END IF;
    BEGIN
      PERFORM public.djm_update_vehicle_identity(v_vehicle,3,v_tag,'FIX' || v_tag,'ENG' || v_tag,'Koreksi identitas',true);
      RAISE EXCEPTION 'Admin dapat mengoreksi VIN yang telah terisi.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.djm_deactivate_vehicle(v_vehicle,3,'Cek akses');
      RAISE EXCEPTION 'Admin dapat menonaktifkan kendaraan.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.djm_deactivate_vehicle_brand(v_brand,2);
      RAISE EXCEPTION 'Admin dapat menonaktifkan merek.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.djm_deactivate_vehicle_model(v_model,2);
      RAISE EXCEPTION 'Admin dapat menonaktifkan model.';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    v_event := (public.djm_record_oil_change(v_vehicle,v_today-1,'external_self_reported',NULL,v_oil_request)->>'event_id')::uuid;
    IF v_event IS NULL OR public.djm_record_oil_change(v_vehicle,v_today-1,'external_self_reported',NULL,v_oil_request)->>'replayed'
       IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Pencatatan atau replay ganti oli gagal.';
    END IF;
    RESET ROLE;
    SELECT id INTO STRICT v_schedule FROM djm.maintenance_schedules WHERE vehicle_id=v_vehicle;
    SET LOCAL ROLE authenticated;
    PERFORM pg_catalog.set_config('request.jwt.claim.sub',v_admin::text,true);
    v_reply := public.djm_record_oil_followup(v_schedule,1,'not_ready',p_next_followup=>v_today+1);
    IF v_reply->>'last_actual_date' IS DISTINCT FROM (v_today-1)::text
       OR v_reply->>'next_followup_at' IS DISTINCT FROM (v_today+1)::text
       OR pg_catalog.jsonb_typeof(public.djm_due_oil_reminders()) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Follow-up mengubah tanggal aktual, atau daftar reminder gagal.';
    END IF;

    PERFORM pg_catalog.set_config('request.jwt.claim.sub',v_owner::text,true);
    IF public.djm_update_vehicle_identity(v_vehicle,3,'NEW' || v_tag,'FIX' || v_tag,'NEWENG' || v_tag,
         'Koreksi Owner',true,'correction')->>'row_version' IS DISTINCT FROM '4' THEN
      RAISE EXCEPTION 'Koreksi identitas Owner gagal.';
    END IF;
    BEGIN
      PERFORM public.djm_deactivate_vehicle(v_vehicle,4,'Uji dependensi aktif');
      RAISE EXCEPTION 'Kendaraan dengan reminder aktif dapat dinonaktifkan.';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    PERFORM public.djm_record_oil_followup(v_schedule,2,'opt_out');
    IF public.djm_deactivate_vehicle(v_vehicle,4,'Uji penonaktifan')->>'is_active' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'Penonaktifan kendaraan oleh Owner gagal.';
    END IF;
    IF public.djm_deactivate_vehicle_model(v_model,2)->>'is_active' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'Penonaktifan model oleh Owner gagal.';
    END IF;
    IF public.djm_deactivate_vehicle_brand(v_brand,2)->>'is_active' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'Penonaktifan merek oleh Owner gagal.';
    END IF;
    RESET ROLE;

    IF NOT EXISTS (SELECT FROM djm.vehicle_plate_history WHERE vehicle_id=v_vehicle AND plate_number=v_tag AND valid_to IS NOT NULL)
       OR NOT EXISTS (SELECT FROM djm.vehicle_engine_history WHERE vehicle_id=v_vehicle AND engine_number='ENG' || v_tag
         AND valid_to IS NOT NULL)
       OR NOT EXISTS (SELECT FROM djm.vehicle_ownership_history WHERE vehicle_id=v_vehicle AND customer_id=v_customer
         AND valid_to IS NULL) THEN
      RAISE EXCEPTION 'Histori plat, mesin, atau kepemilikan gagal.';
    END IF;
    IF NOT EXISTS (SELECT FROM djm.maintenance_schedules WHERE id=v_schedule AND latest_event_id=v_event
         AND last_actual_date=v_today-1 AND maintenance_due_at=(v_today-1+interval '6 months')::date AND NOT reminder_enabled)
       OR (SELECT count(*) FROM djm.maintenance_reminder_logs WHERE schedule_id=v_schedule AND
         ((outcome='not_ready' AND actor_user_id=v_admin) OR (outcome='opt_out' AND actor_user_id=v_owner))) <> 2 THEN
      RAISE EXCEPTION 'Jadwal atau log follow-up oli tidak sesuai.';
    END IF;
    IF (SELECT count(*) FROM djm.audit_logs WHERE
         (entity_id=v_vehicle AND ((action IN ('vehicle_registered','vehicle_details_updated','vehicle_identity_updated')
           AND actor_user_id=v_admin) OR (action IN ('vehicle_identity_updated','vehicle_deactivated') AND actor_user_id=v_owner)))
         OR (entity_id=v_brand AND ((action='vehicle_brand_updated' AND actor_user_id=v_admin)
           OR (action='vehicle_brand_deactivated' AND actor_user_id=v_owner)))
         OR (entity_id=v_model AND ((action='vehicle_model_updated' AND actor_user_id=v_admin)
           OR (action='vehicle_model_deactivated' AND actor_user_id=v_owner)))
         OR (entity_id=v_event AND action='oil_change_recorded' AND actor_user_id=v_admin)) <> 10 THEN
      RAISE EXCEPTION 'Aksi atau actor pada audit trail tidak sesuai.';
    END IF;
    RAISE EXCEPTION USING ERRCODE='P2D13', MESSAGE='Rollback fixture revisi 013.';
  EXCEPTION WHEN SQLSTATE 'P2D13' THEN
    v_rolled_back := true;
  END;

  IF NOT v_rolled_back
     OR EXISTS (SELECT FROM djm.vehicles WHERE id=v_vehicle)
     OR EXISTS (SELECT FROM djm.customers WHERE id=v_customer)
     OR EXISTS (SELECT FROM djm.vehicle_brands WHERE id=v_brand)
     OR EXISTS (SELECT FROM djm.vehicle_models WHERE id=v_model)
     OR EXISTS (SELECT FROM djm.vehicle_maintenance_events WHERE id=v_event)
     OR EXISTS (SELECT FROM djm.maintenance_schedules WHERE id=v_schedule)
     OR EXISTS (SELECT FROM djm.maintenance_reminder_logs WHERE schedule_id=v_schedule)
     OR EXISTS (SELECT FROM djm.audit_logs WHERE entity_id IN (v_customer,v_vehicle,v_brand,v_model,v_event))
     OR EXISTS (SELECT FROM djm.command_requests WHERE request_key=v_request) THEN
    RAISE EXCEPTION 'Rollback probe 013 gagal.';
  END IF;
  RAISE NOTICE 'PASS 013 Owner/Admin, anon/nonstaff, registry, identity, catalog, lifecycle, oil, audit and rollback.';
END;
$probe$;
