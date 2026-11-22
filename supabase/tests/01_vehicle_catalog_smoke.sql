-- DJM v1.1 smoke test, for Supabase SQL Editor DEV ONLY.
-- Transaction always rolls back: no dummy customer or vehicle persists.
-- NOTE: this tests relationships and catalog IDs, NOT authenticated RPC / RLS.
BEGIN;
DO $$
DECLARE v_customer uuid; v_hyundai uuid; v_kia uuid; v_trajet uuid; v_rio uuid;
        v_car1 uuid; v_car2 uuid; v_count integer;
BEGIN
  SELECT id INTO STRICT v_hyundai FROM djm.vehicle_brands WHERE lower(name)='hyundai';
  SELECT id INTO STRICT v_kia FROM djm.vehicle_brands WHERE lower(name)='kia';
  SELECT id INTO STRICT v_trajet FROM djm.vehicle_models WHERE brand_id=v_hyundai AND lower(name)='trajet';
  SELECT id INTO STRICT v_rio FROM djm.vehicle_models WHERE brand_id=v_kia AND lower(name)='rio';
  INSERT INTO djm.customers(name,phone) VALUES ('DJM _SMOKE_TEST_ Customer','000000000') RETURNING id INTO v_customer;
  INSERT INTO djm.vehicles(current_plate,brand_id,model_id,make,model)
    VALUES ('TEST B 1111',v_hyundai,v_trajet,'Hyundai','Trajet') RETURNING id INTO v_car1;
  INSERT INTO djm.vehicles(current_plate,brand_id,model_id,make,model)
    VALUES ('TEST B 2222',v_kia,v_rio,'Kia','Rio') RETURNING id INTO v_car2;
  INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
    VALUES (v_car1,v_customer,current_date),(v_car2,v_customer,current_date);
  SELECT count(*) INTO v_count FROM djm.vehicle_ownership_history
    WHERE customer_id=v_customer AND valid_to IS NULL;
  IF v_count <> 2 THEN RAISE EXCEPTION 'FAILED: expected two cars, got %',v_count; END IF;
  -- Attempt a Hyundai vehicle referencing Kia Rio, must reject composite FK.
  BEGIN
    INSERT INTO djm.vehicles(current_plate,brand_id,model_id)
      VALUES('TEST WRONG MODEL',v_hyundai,v_rio);
    RAISE EXCEPTION 'FAILED: cross-brand model pairing accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'PASS: wrong brand/model pairing correctly rejected';
  END;
  RAISE NOTICE 'PASS: one customer owns two different cars';
  RAISE NOTICE 'PASS: seeded brands Hyundai/Kia and models Trajet/Rio';
END $$;
ROLLBACK;
