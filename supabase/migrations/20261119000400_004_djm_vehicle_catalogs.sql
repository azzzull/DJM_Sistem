-- DJM Schema v1.1 - Vehicle make/model catalogs and multi-vehicle customer API
-- Run AFTER migrations 001, 002, 003 on a DEVELOPMENT project.
-- Adds catalog tables and columns without dropping original data.
BEGIN;

CREATE TABLE djm.vehicle_brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX vehicle_brands_name_ci_uq
  ON djm.vehicle_brands (lower(btrim(name)));

CREATE TABLE djm.vehicle_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL REFERENCES djm.vehicle_brands(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,brand_id) -- Ensures a vehicle model belongs to the selected brand.
);
CREATE UNIQUE INDEX vehicle_models_brand_name_ci_uq
  ON djm.vehicle_models (brand_id, lower(btrim(name)));
CREATE INDEX vehicle_models_brand_idx ON djm.vehicle_models (brand_id);

ALTER TABLE djm.vehicles
  ADD COLUMN brand_id uuid REFERENCES djm.vehicle_brands(id) ON DELETE RESTRICT,
  ADD COLUMN model_id uuid;
ALTER TABLE djm.vehicles
  ADD CONSTRAINT vehicles_model_requires_brand CHECK (model_id IS NULL OR brand_id IS NOT NULL),
  ADD CONSTRAINT vehicles_model_matches_brand
    FOREIGN KEY(model_id,brand_id) REFERENCES djm.vehicle_models(id,brand_id) ON DELETE RESTRICT;
CREATE INDEX vehicles_brand_model_idx ON djm.vehicles(brand_id,model_id);

-- Preserve and normalize any legacy free-text makes/models from schema v1.0.
-- Rows with a model but no known make remain with model_id NULL for review.
INSERT INTO djm.vehicle_brands(name)
SELECT DISTINCT btrim(make) FROM djm.vehicles
WHERE NULLIF(btrim(make),'') IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO djm.vehicle_models(brand_id,name)
SELECT DISTINCT b.id, btrim(v.model)
FROM djm.vehicles v
JOIN djm.vehicle_brands b ON lower(btrim(b.name))=lower(btrim(v.make))
WHERE NULLIF(btrim(v.model),'') IS NOT NULL
ON CONFLICT DO NOTHING;

-- Convenience seed for DJM Korea-specialist workshop. Extendable in catalog.
INSERT INTO djm.vehicle_brands(name) VALUES ('Hyundai'),('Kia') ON CONFLICT DO NOTHING;
INSERT INTO djm.vehicle_models(brand_id,name)
SELECT b.id, model_name
FROM djm.vehicle_brands b
JOIN (VALUES ('Hyundai','Trajet'),('Hyundai','Avega'),
             ('Kia','Rio'),('Kia','Carnival')) AS example(brand_name,model_name)
  ON lower(btrim(b.name))=lower(example.brand_name)
ON CONFLICT DO NOTHING;

-- Backfill foreign keys from existing make/model. Leave textual columns unchanged
-- as legacy snapshots; new UI and new commands must use brand_id and model_id.
UPDATE djm.vehicles v SET brand_id=b.id
FROM djm.vehicle_brands b
WHERE v.brand_id IS NULL AND NULLIF(btrim(v.make),'') IS NOT NULL
  AND lower(btrim(b.name))=lower(btrim(v.make));
UPDATE djm.vehicles v SET model_id=m.id
FROM djm.vehicle_models m
WHERE v.model_id IS NULL AND v.brand_id=m.brand_id
  AND NULLIF(btrim(v.model),'') IS NOT NULL
  AND lower(btrim(m.name))=lower(btrim(v.model));

-- New internal tables inherit the existing deny-by-default boundary.
ALTER TABLE djm.vehicle_brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.vehicle_models ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.vehicle_brands,djm.vehicle_models FROM PUBLIC,anon,authenticated;

-- Master catalog read; exposes no private customer information.
CREATE FUNCTION public.djm_list_vehicle_catalog()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id',b.id,'name',b.name,
      'models', COALESCE((
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id',m.id,'name',m.name) ORDER BY m.name)
        FROM djm.vehicle_models m WHERE m.brand_id=b.id AND m.is_active
      ),'[]'::jsonb)
    ) ORDER BY b.name
  ),'[]'::jsonb) INTO v_result
  FROM djm.vehicle_brands b WHERE b.is_active;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_vehicle_catalog() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_vehicle_catalog() TO authenticated;

-- Search all CURRENTLY OWNED vehicles for one customer (one customer -> N cars).
-- Old owners remain in vehicle_ownership_history, but are not exposed by this function.
CREATE FUNCTION public.djm_list_customer_vehicles(p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_customer_id IS NULL THEN RAISE EXCEPTION 'Customer harus dipilih'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.customers WHERE id=p_customer_id) THEN
    RAISE EXCEPTION 'Customer tidak ditemukan';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'vehicle_id',v.id,'plate',v.current_plate,
      'brand_id',v.brand_id,'brand',b.name,
      'model_id',v.model_id,'model',m.name,
      'year',v.production_year,'chassis_number',v.chassis_number,
      'engine_number',v.current_engine_number
    ) ORDER BY b.name,m.name,v.current_plate
  ),'[]'::jsonb) INTO v_result
  FROM djm.vehicle_ownership_history o
  JOIN djm.vehicles v ON v.id=o.vehicle_id
  LEFT JOIN djm.vehicle_brands b ON b.id=v.brand_id
  LEFT JOIN djm.vehicle_models m ON m.id=v.model_id
  WHERE o.customer_id=p_customer_id AND o.valid_to IS NULL AND v.is_active;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_customer_vehicles(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_customer_vehicles(uuid) TO authenticated;

-- Register a NEW vehicle to an EXISTING customer. One customer may own N vehicles.
-- Always make a fresh vehicle UUID; do NOT duplicate a vehicle when a plate/owner changes.
-- Ownership transfer and plate/engine updates require separately-reviewed commands.
CREATE FUNCTION public.djm_register_vehicle(
  p_customer_id uuid, p_brand_id uuid, p_model_id uuid DEFAULT NULL,
  p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL,
  p_engine text DEFAULT NULL, p_year integer DEFAULT NULL,
  p_color text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_vehicle uuid; v_brand text; v_model text;
        v_plate text; v_chassis text; v_engine text;
BEGIN
  PERFORM djm.require_staff();
  IF p_customer_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM djm.customers WHERE id=p_customer_id AND is_active
  ) THEN RAISE EXCEPTION 'Customer tidak ditemukan atau nonaktif'; END IF;

  SELECT b.name INTO v_brand FROM djm.vehicle_brands b
    WHERE b.id=p_brand_id AND b.is_active;
  IF v_brand IS NULL THEN RAISE EXCEPTION 'Merek kendaraan tidak valid'; END IF;

  IF p_model_id IS NOT NULL THEN
    SELECT m.name INTO v_model FROM djm.vehicle_models m
      WHERE m.id=p_model_id AND m.brand_id=p_brand_id AND m.is_active;
    IF v_model IS NULL THEN
      RAISE EXCEPTION 'Model tidak sesuai dengan merek kendaraan';
    END IF;
  END IF;

  v_plate := NULLIF(btrim(p_plate),'');
  v_chassis := NULLIF(btrim(p_chassis),'');
  v_engine := NULLIF(btrim(p_engine),'');

  IF v_plate IS NULL AND v_chassis IS NULL AND v_engine IS NULL THEN
    RAISE EXCEPTION 'Minimal isi plat, nomor rangka, atau nomor mesin';
  END IF;

  INSERT INTO djm.vehicles(
    current_plate,chassis_number,chassis_verified,current_engine_number,
    brand_id,model_id,make,model,production_year,color
  ) VALUES(
    v_plate,v_chassis,false,v_engine,
    p_brand_id,p_model_id,v_brand,v_model,p_year,NULLIF(btrim(p_color),'')
  ) RETURNING id INTO v_vehicle;

  INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from,recorded_by)
    VALUES(v_vehicle,p_customer_id,(now() AT TIME ZONE 'Asia/Jakarta')::date,(SELECT auth.uid()));
  IF v_plate IS NOT NULL THEN
    INSERT INTO djm.vehicle_plate_history(vehicle_id,plate_number,valid_from,recorded_by)
      VALUES(v_vehicle,v_plate,(now() AT TIME ZONE 'Asia/Jakarta')::date,(SELECT auth.uid()));
  END IF;
  IF v_engine IS NOT NULL THEN
    INSERT INTO djm.vehicle_engine_history(vehicle_id,engine_number,valid_from,recorded_by)
      VALUES(v_vehicle,v_engine,(now() AT TIME ZONE 'Asia/Jakarta')::date,(SELECT auth.uid()));
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES((SELECT auth.uid()),'vehicle_registered','vehicle',v_vehicle,
      pg_catalog.jsonb_build_object('customer_id',p_customer_id,'brand_id',p_brand_id,'model_id',p_model_id));
  RETURN pg_catalog.jsonb_build_object('vehicle_id',v_vehicle,'customer_id',p_customer_id);
END; $$;
REVOKE ALL ON FUNCTION public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text) TO authenticated;

COMMIT;
