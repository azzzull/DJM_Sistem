-- Kandidat 030. Terapkan setelah 029 dan persetujuan produksi.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.djm_list_sparepart_brands() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id),'[]'::jsonb)
    FROM djm.part_brands);
END;
$$;

CREATE FUNCTION public.djm_create_sparepart_reference(p_kind text,p_value text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_value text := nullif(btrim(p_value),'');
  v_id uuid; v_label text; v_active boolean;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_kind IS NULL OR p_kind NOT IN ('brand','rack') OR v_value IS NULL OR v_value ~ '[[:cntrl:]]'
    OR length(v_value)>(CASE WHEN p_kind='rack' THEN 50 ELSE 100 END) THEN
    RAISE EXCEPTION 'Nama merek atau kode rak tidak valid.' USING ERRCODE='22023';
  END IF;
  IF p_kind='rack' THEN v_value := upper(v_value); END IF;
  -- Serialize candidate callers by normalized label, including case-only retries.
  PERFORM pg_advisory_xact_lock(hashtextextended('sparepart-reference:'||p_kind||':'||lower(v_value),0));
  IF p_kind='brand' THEN
    SELECT id,name INTO v_id,v_label FROM djm.part_brands WHERE lower(btrim(name))=lower(v_value)
    ORDER BY (name=v_value) DESC,id LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('id',v_id,'name',v_label); END IF;
    INSERT INTO djm.part_brands(name) VALUES(v_value) RETURNING id,name INTO v_id,v_label;
  ELSE
    SELECT id,code,is_active INTO v_id,v_label,v_active FROM djm.rack_locations WHERE lower(btrim(code))=lower(v_value)
    ORDER BY is_active DESC,(code=v_value) DESC,id LIMIT 1;
    IF FOUND THEN
      IF NOT v_active THEN
        RAISE EXCEPTION 'Kode rak sudah dipakai oleh rak nonaktif. Pilih kode lain.' USING ERRCODE='DJ037';
      END IF;
      RETURN jsonb_build_object('id',v_id,'name',v_label);
    END IF;
    INSERT INTO djm.rack_locations(code) VALUES(v_value) RETURNING id,code INTO v_id,v_label;
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(auth.uid(),CASE WHEN p_kind='brand' THEN 'sparepart_brand_created' ELSE 'rack_location_created' END,
    CASE WHEN p_kind='brand' THEN 'sparepart_brand' ELSE 'rack_location' END,v_id,jsonb_build_object('name',v_label));
  RETURN jsonb_build_object('id',v_id,'name',v_label);
END;
$$;

CREATE FUNCTION public.djm_register_inventory_sparepart_with_brand(
  p_request_key uuid,p_name text,p_unit text,p_procurement_method text,p_brand_id uuid,
  p_part_number text,p_category text,p_rack_id uuid,p_supplier_ids uuid[],p_vehicle_model_ids uuid[],
  p_unit_cost numeric,p_selling_price numeric,p_confirm_free boolean,p_opening_stock numeric,p_opening_verified boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'register_inventory_sparepart_with_brand';
  v_hash text; v_result jsonb; v_id uuid;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_name,p_unit,p_procurement_method,p_brand_id,
    p_part_number,p_category,p_rack_id,p_supplier_ids,p_vehicle_model_ids,trim_scale(p_unit_cost),
    trim_scale(p_selling_price),p_confirm_free,trim_scale(p_opening_stock),p_opening_verified)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  -- Lock the 028 receipt before delegating. A completed 028-only save cannot be changed by a new request.
  PERFORM djm.inventory_command_replay(v_actor,'register_inventory_sparepart',p_request_key,'');
  IF p_brand_id IS NOT NULL THEN
    PERFORM 1 FROM djm.part_brands WHERE id=p_brand_id FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Merek sparepart tidak ditemukan.' USING ERRCODE='23514';
    END IF;
  END IF;
  v_result := public.djm_register_inventory_sparepart(p_request_key,p_name,p_unit,p_procurement_method,
    p_part_number,p_category,p_rack_id,p_supplier_ids,p_vehicle_model_ids,p_unit_cost,p_selling_price,
    p_confirm_free,p_opening_stock,p_opening_verified);
  v_id := (v_result->>'id')::uuid;
  IF p_brand_id IS NOT NULL THEN
    UPDATE djm.spareparts SET brand_id=p_brand_id WHERE id=v_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'sparepart_brand_assigned','sparepart',v_id,jsonb_build_object('brand_id',p_brand_id));
  END IF;
  v_result := v_result||jsonb_build_object('brand_id',p_brand_id);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_list_sparepart_brands(),public.djm_create_sparepart_reference(text,text),
  public.djm_register_inventory_sparepart_with_brand(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_sparepart_brands(),public.djm_create_sparepart_reference(text,text),
  public.djm_register_inventory_sparepart_with_brand(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean)
  TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
