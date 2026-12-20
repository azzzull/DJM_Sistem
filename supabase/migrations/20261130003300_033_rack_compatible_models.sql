-- Kandidat baca-saja setelah 032. Pertahankan signature, role, dan ACL yang sudah ada.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.djm_get_inventory_rack(p_rack_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_rack djm.rack_locations;
BEGIN
  SELECT * INTO v_rack FROM djm.rack_locations WHERE id=p_rack_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN djm.inventory_rack_record(v_rack,v_owner) || jsonb_build_object('spareparts',(
    WITH linked AS MATERIALIZED (
      SELECT p.id,p.name,p.sku,p.unit,djm.inventory_catalog_fields(p) AS catalog
      FROM djm.spareparts p WHERE p.rack_id=p_rack_id
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,
      'available_stock',p.catalog->'available_stock','vehicle_models',p.catalog->'vehicle_models') ORDER BY p.name,p.id),'[]'::jsonb)
    FROM linked p));
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
