-- Kandidat Migration 046. REVIEW ONLY: belum dijalankan di database mana pun.
-- Menambah penanda sparepart yang berlaku untuk semua kendaraan (oli, lampu, wiper, dan sejenisnya).
-- Urutan: setelah 044 (membawa djm.pkb_part_compatibility). 045 tidak wajib.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF to_regprocedure('djm.pkb_part_compatibility(uuid,djm.vehicles)') IS NULL
    OR to_regprocedure('djm.sparepart_fits_configuration(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Kandidat 046 memerlukan 039 dan 044.';
  END IF;
END;
$$;

ALTER TABLE djm.spareparts ADD COLUMN fits_all_vehicles boolean NOT NULL DEFAULT false;

-- Sparepart universal dianggap cocok untuk konfigurasi apa pun, termasuk kendaraan tanpa konfigurasi.
CREATE OR REPLACE FUNCTION djm.sparepart_fits_configuration(p_id uuid,p_configuration_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM djm.spareparts p WHERE p.id=p_id AND p.fits_all_vehicles
      AND coalesce(p.master_status,CASE WHEN p.active THEN 'active' ELSE 'inactive' END)='active')
    OR EXISTS (SELECT 1 FROM djm.sparepart_vehicle_configurations f
    JOIN djm.spareparts p ON p.id=f.sparepart_id
    JOIN djm.vehicle_configurations c ON c.id=f.configuration_id
    JOIN djm.vehicle_models m ON m.id=c.model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE f.sparepart_id=p_id AND f.configuration_id=p_configuration_id AND f.verified
      AND coalesce(p.master_status,CASE WHEN p.active THEN 'active' ELSE 'inactive' END)='active'
      AND c.active AND m.is_active AND b.is_active)
$$;

CREATE OR REPLACE FUNCTION djm.pkb_part_compatibility(p_part uuid,p_vehicle djm.vehicles) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH scope AS (
    SELECT id FROM djm.vehicle_configurations WHERE id=p_vehicle.vehicle_configuration_id AND active
  ), configured AS (
    SELECT c.id,c.model_id,f.verified FROM djm.sparepart_vehicle_configurations f
    JOIN djm.vehicle_configurations c ON c.id=f.configuration_id AND c.active
    WHERE f.sparepart_id=p_part
  ), legacy AS (
    SELECT f.* FROM djm.sparepart_vehicle_models f
    JOIN djm.vehicle_models m ON m.id=f.vehicle_model_id AND m.is_active
    JOIN djm.vehicle_brands b ON b.id=m.brand_id AND b.is_active
    WHERE f.sparepart_id=p_part AND f.verified
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM djm.spareparts p WHERE p.id=p_part AND p.fits_all_vehicles
      AND coalesce(p.master_status,CASE WHEN p.active THEN 'active' ELSE 'inactive' END)='active') THEN 'verified'
    WHEN EXISTS (SELECT 1 FROM djm.spareparts p WHERE p.id=p_part
      AND btrim(p.category) ~* '^(oli|fluida|pelumas|coolant|minyak rem|minyak transmisi|cairan)([[:space:]&/(-]|$)'
      AND (nullif(btrim(p.specification),'') IS NULL OR NOT EXISTS (
        SELECT 1 FROM configured JOIN scope USING(id) WHERE verified))) THEN 'fluid_unverified'
    WHEN EXISTS (SELECT 1 FROM configured JOIN scope USING(id) WHERE verified) THEN 'verified'
    WHEN EXISTS (SELECT 1 FROM configured WHERE id=(SELECT id FROM scope)
      OR (NOT EXISTS (SELECT 1 FROM scope) AND model_id=p_vehicle.model_id)) THEN 'unknown'
    WHEN EXISTS (SELECT 1 FROM scope) AND EXISTS (SELECT 1 FROM configured WHERE verified) THEN 'incompatible'
    WHEN p_vehicle.model_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM legacy
      WHERE vehicle_model_id=p_vehicle.model_id AND (p_vehicle.production_year IS NULL
        OR p_vehicle.production_year BETWEEN coalesce(year_from,1900) AND coalesce(year_to,2200)))
      AND (EXISTS (SELECT 1 FROM configured WHERE verified) OR EXISTS (SELECT 1 FROM legacy)) THEN 'incompatible'
    ELSE 'unknown'
  END
$$;

CREATE FUNCTION public.djm_set_sparepart_universal(p_sparepart_id uuid,p_universal boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_before boolean; v_status text; v_reason text:=nullif(btrim(p_reason),'');
BEGIN
  PERFORM djm.require_staff();
  IF p_universal IS NULL OR (v_reason IS NOT NULL AND length(v_reason)>500) THEN
    RAISE EXCEPTION 'Data universal tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT fits_all_vehicles,coalesce(master_status,CASE WHEN active THEN 'active' ELSE 'inactive' END)
    INTO v_before,v_status FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF p_universal AND v_status<>'active' THEN
    RAISE EXCEPTION 'Hanya sparepart aktif yang bisa ditandai universal.' USING ERRCODE='22023';
  END IF;
  IF v_before IS DISTINCT FROM p_universal THEN
    UPDATE djm.spareparts SET fits_all_vehicles=p_universal WHERE id=p_sparepart_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
    VALUES(auth.uid(),'sparepart_universal_changed','sparepart',p_sparepart_id,
      jsonb_build_object('fits_all_vehicles',v_before),jsonb_build_object('fits_all_vehicles',p_universal),
      jsonb_build_object('reason',v_reason));
  END IF;
  RETURN jsonb_build_object('id',p_sparepart_id,'fits_all_vehicles',p_universal);
END;
$$;

CREATE FUNCTION public.djm_list_universal_spareparts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN coalesce((SELECT jsonb_agg(id ORDER BY id) FROM djm.spareparts WHERE fits_all_vehicles),'[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.djm_set_sparepart_universal(uuid,boolean,text),public.djm_list_universal_spareparts()
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_set_sparepart_universal(uuid,boolean,text),public.djm_list_universal_spareparts() TO authenticated;
REVOKE ALL ON FUNCTION djm.sparepart_fits_configuration(uuid,uuid),djm.pkb_part_compatibility(uuid,djm.vehicles)
  FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
