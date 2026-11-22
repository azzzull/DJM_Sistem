-- Execute after 012 on the authorized target. All synthetic rows are rolled back.
-- Sequence values used by audit records can advance despite rollback.
DO $probe$
DECLARE
  v_owner uuid; v_admin uuid; v_brand uuid; v_model uuid;
  v_customer uuid; v_other_customer uuid; v_vehicle uuid; v_owner_vehicle uuid;
  v_request uuid := pg_catalog.gen_random_uuid();
  v_vin text := 'QAVIN' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  v_plate text := 'QA' || pg_catalog.left(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 16);
  v_other_plate text := 'QA' || pg_catalog.left(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 16);
  v_result jsonb; v_reply jsonb; v_rolled_back boolean := false;
BEGIN
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE role = 'owner' AND is_active ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE role = 'admin' AND is_active ORDER BY user_id LIMIT 1;
  SELECT b.id, m.id INTO v_brand, v_model FROM djm.vehicle_brands b
    JOIN djm.vehicle_models m ON m.brand_id = b.id AND m.is_active
    WHERE b.is_active ORDER BY b.id, m.id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL OR v_brand IS NULL THEN
    RAISE EXCEPTION 'Probe P2-03 memerlukan profil Owner/Admin dan katalog aktif.';
  END IF;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_admin::text, true);
    v_customer := (public.djm_create_customer(pg_catalog.gen_random_uuid(), 'Probe P2-03 ' || v_plate)->>'id')::uuid;
    v_other_customer := (public.djm_create_customer(pg_catalog.gen_random_uuid(), 'Probe P2-03 ' || v_other_plate)->>'id')::uuid;
    IF public.djm_find_vehicle_candidates(v_customer, v_plate, v_vin)->>'classification' IS DISTINCT FROM 'clear' THEN
      RAISE EXCEPTION 'Probe P2-03 tidak menemukan identitas kosong.';
    END IF;
    v_result := public.djm_register_vehicle_checked(v_customer,v_brand,v_request,v_model,v_plate,v_vin,
      p_identity_confirmed => true);
    v_vehicle := (v_result->>'vehicle_id')::uuid;
    IF v_result->>'status' IS DISTINCT FROM 'registered' OR v_vehicle IS NULL
       OR v_result IS DISTINCT FROM public.djm_register_vehicle_checked(v_customer,v_brand,v_request,v_model,v_plate,v_vin,
         p_identity_confirmed => true) THEN
      RAISE EXCEPTION 'Registrasi atau replay Admin P2-03 gagal.';
    END IF;
    v_reply := public.djm_find_vehicle_candidates(v_customer, p_chassis => v_vin);
    IF v_reply->>'classification' IS DISTINCT FROM 'exact' OR v_reply#>>'{items,0,vehicle_id}' IS DISTINCT FROM v_vehicle::text
       OR v_reply#>>'{items,0,ownership}' IS DISTINCT FROM 'same_customer'
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(public.djm_list_customer_vehicles(v_customer)) AS e
                      WHERE e->>'vehicle_id' = v_vehicle::text)
       OR public.djm_get_vehicle_detail(v_vehicle)->>'chassis_number' IS DISTINCT FROM pg_catalog.upper(v_vin)
       OR public.djm_list_vehicles(v_plate,'active')->>'total' IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Pembacaan Admin P2-03 gagal.';
    END IF;

    PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_owner::text, true);
    v_reply := public.djm_register_vehicle_checked(v_other_customer,v_brand,pg_catalog.gen_random_uuid(),
      p_chassis => v_vin,p_identity_confirmed => true);
    IF v_reply->>'status' IS DISTINCT FROM 'conflict'
       OR v_reply#>>'{candidates,items,0,ownership}' IS DISTINCT FROM 'other_customer' THEN
      RAISE EXCEPTION 'Konflik kepemilikan P2-03 gagal.';
    END IF;
    v_reply := public.djm_register_vehicle_checked(v_other_customer,v_brand,pg_catalog.gen_random_uuid(),p_plate => v_other_plate);
    v_owner_vehicle := (v_reply->>'vehicle_id')::uuid;
    IF v_reply->>'status' IS DISTINCT FROM 'registered' OR v_owner_vehicle IS NULL THEN
      RAISE EXCEPTION 'Registrasi Owner P2-03 gagal.';
    END IF;
    RESET ROLE;
    IF (SELECT pg_catalog.count(*) FROM djm.vehicle_ownership_history o
        WHERE o.vehicle_id = v_vehicle AND o.customer_id = v_customer AND o.valid_to IS NULL) <> 1
       OR (SELECT pg_catalog.count(*) FROM djm.audit_logs a WHERE a.action = 'vehicle_registered' AND
        ((a.entity_id = v_vehicle AND a.actor_user_id = v_admin) OR (a.entity_id = v_owner_vehicle AND a.actor_user_id = v_owner))) <> 2 THEN
      RAISE EXCEPTION 'Histori atau audit P2-03 gagal.';
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P2D03', MESSAGE = 'Rollback fixture registrasi P2-03.';
  EXCEPTION WHEN SQLSTATE 'P2D03' THEN
    v_rolled_back := true;
  END;
  IF NOT v_rolled_back OR EXISTS (SELECT 1 FROM djm.vehicles WHERE id IN (v_vehicle, v_owner_vehicle))
     OR EXISTS (SELECT 1 FROM djm.customers WHERE id IN (v_customer,v_other_customer))
     OR EXISTS (SELECT 1 FROM djm.audit_logs WHERE entity_id IN (v_vehicle,v_owner_vehicle))
     OR EXISTS (SELECT 1 FROM djm.command_requests WHERE request_key = v_request) THEN
    RAISE EXCEPTION 'Rollback probe P2-03 gagal.';
  END IF;
  RAISE NOTICE 'PASS P2-03 Owner/Admin, registry, replay, ownership conflict, audit, rollback.';
END;
$probe$;
