-- Kandidat 032. Terapkan setelah 031 dan persetujuan produksi.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX rack_locations_normalized_code_uidx ON djm.rack_locations (lower(btrim(code)));

CREATE FUNCTION djm.inventory_rack_record(p djm.rack_locations,p_owner boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id',p.id,'code',p.code,'name',nullif(btrim(p.description),''),
    'notes',nullif(btrim(p.category_note),''),'active',p.is_active,
    'part_count',(SELECT count(*) FROM djm.spareparts sp WHERE sp.rack_id=p.id),
    'edit_token',CASE WHEN p_owner THEN encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') END)
$$;

CREATE FUNCTION public.djm_list_inventory_rack_master() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner';
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(djm.inventory_rack_record(r,v_owner) ORDER BY r.code,r.id),'[]'::jsonb)
    FROM djm.rack_locations r);
END;
$$;

CREATE FUNCTION public.djm_get_inventory_rack(p_rack_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_rack djm.rack_locations;
BEGIN
  SELECT * INTO v_rack FROM djm.rack_locations WHERE id=p_rack_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN djm.inventory_rack_record(v_rack,v_owner) || jsonb_build_object('spareparts',(
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,
      'available_stock',djm.inventory_catalog_fields(p)->'available_stock') ORDER BY p.name,p.id),'[]'::jsonb)
    FROM djm.spareparts p WHERE p.rack_id=p_rack_id));
END;
$$;

CREATE FUNCTION public.djm_save_inventory_rack(
  p_request_key uuid,p_rack_id uuid,p_edit_token text,p_code text,p_name text,p_notes text,p_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_owner boolean := djm.require_staff()='owner';
  v_command constant text := 'save_inventory_rack';
  v_code text := nullif(upper(btrim(p_code)),'');
  v_name text := nullif(btrim(p_name),'');
  v_notes text := nullif(btrim(p_notes),'');
  v_hash text; v_result jsonb; v_before djm.rack_locations; v_after djm.rack_locations;
BEGIN
  IF p_rack_id IS NOT NULL AND NOT v_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah rak yang sudah ada.' USING ERRCODE='42501';
  END IF;
  IF v_code IS NULL OR length(v_code)>50 OR v_code ~ '[[:cntrl:]]'
    OR v_name IS NULL OR length(v_name)>100 OR v_name ~ '[[:cntrl:]]'
    OR length(v_notes)>500 OR p_active IS NULL
    OR (p_rack_id IS NULL AND (p_edit_token IS NOT NULL OR NOT p_active))
    OR (p_rack_id IS NOT NULL AND (p_edit_token IS NULL OR p_edit_token !~ '^[0-9a-f]{64}$')) THEN
    RAISE EXCEPTION 'Isi kode rak dan nama/area dengan benar.' USING ERRCODE='22023';
  END IF;

  v_hash := encode(sha256(convert_to(jsonb_build_array(p_rack_id,p_edit_token,v_code,v_name,v_notes,p_active)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN
    RETURN CASE WHEN v_owner THEN v_result ELSE v_result || jsonb_build_object('edit_token',NULL) END;
  END IF;

  -- Use the same normalized code lock as the deployed 030 compatibility writer.
  PERFORM pg_advisory_xact_lock(hashtextextended('sparepart-reference:rack:'||lower(v_code),0));
  IF p_rack_id IS NOT NULL THEN
    SELECT * INTO v_before FROM djm.rack_locations WHERE id=p_rack_id FOR UPDATE;
    IF NOT FOUND OR (djm.inventory_rack_record(v_before,true)->>'edit_token') IS DISTINCT FROM p_edit_token THEN
      RAISE EXCEPTION 'Rak berubah sejak formulir dibuka.' USING ERRCODE='40001';
    END IF;
    IF v_before.is_active AND NOT p_active
      AND EXISTS (SELECT 1 FROM djm.spareparts WHERE rack_id=p_rack_id) THEN
      RAISE EXCEPTION 'Pindahkan sparepart ke rak aktif lain sebelum menonaktifkan rak ini.' USING ERRCODE='DJ040';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM djm.rack_locations WHERE lower(btrim(code))=lower(v_code) AND id IS DISTINCT FROM p_rack_id) THEN
    RAISE EXCEPTION 'Kode rak sudah digunakan.' USING ERRCODE='DJ039';
  END IF;
  BEGIN
    IF p_rack_id IS NULL THEN
      INSERT INTO djm.rack_locations(code,description,category_note)
      VALUES(v_code,v_name,v_notes) RETURNING * INTO v_after;
    ELSE
      UPDATE djm.rack_locations SET code=v_code,description=v_name,category_note=v_notes,is_active=p_active
      WHERE id=p_rack_id RETURNING * INTO v_after;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Kode rak sudah digunakan.' USING ERRCODE='DJ039';
  END;

  IF p_rack_id IS NULL OR to_jsonb(v_before) IS DISTINCT FROM to_jsonb(v_after) THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES(v_actor,CASE WHEN p_rack_id IS NULL THEN 'rack_location_created' ELSE 'rack_location_updated' END,
      'rack_location',v_after.id,CASE WHEN p_rack_id IS NOT NULL THEN to_jsonb(v_before) END,to_jsonb(v_after));
  END IF;
  v_result := djm.inventory_rack_record(v_after,true);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),
    completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN CASE WHEN v_owner THEN v_result ELSE v_result || jsonb_build_object('edit_token',NULL) END;
END;
$$;

-- Serialize new assignments with deactivation, including the legacy move RPC.
-- Historical inactive references can remain attached or be moved elsewhere.
CREATE FUNCTION djm.validate_sparepart_rack_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.rack_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.rack_id IS NOT DISTINCT FROM NEW.rack_id THEN RETURN NEW; END IF;
  END IF;
  PERFORM 1 FROM djm.rack_locations WHERE id=NEW.rack_id AND is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rak utama tidak ditemukan atau nonaktif.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_sparepart_rack_assignment BEFORE INSERT OR UPDATE OF rack_id ON djm.spareparts
FOR EACH ROW EXECUTE FUNCTION djm.validate_sparepart_rack_assignment();

CREATE OR REPLACE FUNCTION public.djm_list_inventory_racks() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',nullif(btrim(description),''))
    ORDER BY code,id),'[]'::jsonb) FROM djm.rack_locations WHERE is_active);
END;
$$;

CREATE OR REPLACE FUNCTION djm.inventory_catalog_fields(p djm.spareparts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    -- Availability follows the same ledger-backed projection used by Sparepart.
    'available_stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=p.id),0),
    'rack_code',r.code,'rack_name',nullif(btrim(r.description),''),
    'vehicle_models',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'brand_id',b.id,'brand',b.name,
        'active',m.is_active AND b.is_active) ORDER BY b.name,m.name,m.id)
      FROM djm.sparepart_vehicle_models pm JOIN djm.vehicle_models m ON m.id=pm.vehicle_model_id
      JOIN djm.vehicle_brands b ON b.id=m.brand_id WHERE pm.sparepart_id=p.id
    ),'[]'::jsonb))
  FROM (SELECT 1) anchor LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
$$;

REVOKE ALL ON FUNCTION djm.inventory_rack_record(djm.rack_locations,boolean),djm.validate_sparepart_rack_assignment(),
  public.djm_list_inventory_rack_master(),public.djm_get_inventory_rack(uuid),
  public.djm_save_inventory_rack(uuid,uuid,text,text,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_inventory_rack_master(),public.djm_get_inventory_rack(uuid),
  public.djm_save_inventory_rack(uuid,uuid,text,text,text,text,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
