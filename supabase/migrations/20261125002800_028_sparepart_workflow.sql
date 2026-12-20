-- Kandidat setelah 027. Terapkan pada fixture lokal sampai ada persetujuan deployment.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.spareparts DROP CONSTRAINT spareparts_inv01_price_evidence,
  ADD CONSTRAINT spareparts_inv01_price_evidence CHECK (
    (price_set_at IS NULL AND price_set_by IS NULL AND NOT free_price_approved)
    OR (price_set_at IS NOT NULL AND price_set_by IS NOT NULL AND selling_price IS NOT NULL
      AND selling_price < 10000000000000000 AND (unit_cost IS NULL OR unit_cost < 10000000000000000)
      AND free_price_approved = (selling_price=0)));

ALTER TABLE djm.stock_movements DROP CONSTRAINT stock_movements_movement_type_check,
  ADD CONSTRAINT stock_movements_movement_type_check CHECK (movement_type IN (
    'purchase_in','service_out','cash_sale_out','return_in','purchase_return_out','opname_adjustment','opening_stock'));

CREATE FUNCTION djm.inventory_catalog_fields(p djm.spareparts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    -- Baseline 027 has no reservation writer or reservation rows. Change this formula when reservations are introduced.
    'available_stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=p.id),0),
    'rack_code',(SELECT r.code FROM djm.rack_locations r WHERE r.id=p.rack_id),
    'vehicle_models',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'brand_id',b.id,'brand',b.name,
        'active',m.is_active AND b.is_active) ORDER BY b.name,m.name,m.id)
      FROM djm.sparepart_vehicle_models pm JOIN djm.vehicle_models m ON m.id=pm.vehicle_model_id
      JOIN djm.vehicle_brands b ON b.id=m.brand_id WHERE pm.sparepart_id=p.id
    ),'[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.djm_list_inventory_spareparts(p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Pagination tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(jsonb_agg(djm.inventory_sparepart_record(t.part,v_owner) || djm.inventory_catalog_fields(t.part)
    ORDER BY t.name,t.id),'[]'::jsonb) INTO v_result
  FROM (SELECT p AS part,p.name,p.id FROM djm.spareparts p ORDER BY p.name,p.id LIMIT p_limit OFFSET p_offset) t;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_inventory_sparepart(p_sparepart_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_part djm.spareparts;
BEGIN
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  RETURN djm.inventory_sparepart_record(v_part,v_owner) || djm.inventory_catalog_fields(v_part)
    || jsonb_build_object('suppliers',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'active',s.is_active) ORDER BY s.name,s.id)
      FROM djm.sparepart_suppliers ps JOIN djm.suppliers s ON s.id=ps.supplier_id WHERE ps.sparepart_id=v_part.id
    ),'[]'::jsonb))
    || CASE WHEN v_owner AND v_part.master_status IN ('draft','pending') THEN jsonb_build_object(
      'review_token',encode(sha256(convert_to(to_jsonb(v_part)::text,'UTF8')),'hex')) ELSE '{}'::jsonb END;
END;
$$;

CREATE FUNCTION public.djm_list_inventory_racks() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code) ORDER BY code,id),'[]'::jsonb)
    FROM djm.rack_locations WHERE is_active);
END;
$$;

CREATE FUNCTION djm.validate_inventory_price(p_cost numeric,p_price numeric,p_free boolean) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF (p_cost IS NOT NULL AND (NOT (p_cost>=0 AND p_cost<10000000000000000) OR p_cost<>round(p_cost,2)))
    OR p_price IS NULL OR NOT (p_price>=0 AND p_price<10000000000000000) OR p_price<>round(p_price,2)
    OR p_free IS DISTINCT FROM (p_price=0) THEN
    RAISE EXCEPTION 'Harga atau konfirmasi gratis tidak valid.' USING ERRCODE='22023';
  END IF;
END;
$$;

CREATE FUNCTION djm.inventory_command_replay(p_actor uuid,p_name text,p_key uuid,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_receipt jsonb;
BEGIN
  IF p_key IS NULL THEN RAISE EXCEPTION 'Kunci simpan wajib.' USING ERRCODE='22023'; END IF;
  INSERT INTO djm.command_requests(actor_user_id,command_name,request_key)
  VALUES(p_actor,p_name,p_key) ON CONFLICT (actor_user_id,command_name,request_key) DO NOTHING;
  SELECT result_payload INTO STRICT v_receipt FROM djm.command_requests
  WHERE actor_user_id=p_actor AND command_name=p_name AND request_key=p_key FOR UPDATE;
  IF v_receipt IS NOT NULL AND v_receipt->>'fingerprint' IS DISTINCT FROM p_hash THEN
    RAISE EXCEPTION 'Kunci simpan sudah digunakan.' USING ERRCODE='22023';
  END IF;
  RETURN v_receipt->'result';
END;
$$;

CREATE FUNCTION public.djm_register_inventory_sparepart(
  p_request_key uuid,p_name text,p_unit text,p_procurement_method text,
  p_part_number text DEFAULT NULL,p_category text DEFAULT NULL,p_rack_id uuid DEFAULT NULL,
  p_supplier_ids uuid[] DEFAULT NULL,p_vehicle_model_ids uuid[] DEFAULT NULL,
  p_unit_cost numeric DEFAULT NULL,p_selling_price numeric DEFAULT NULL,p_confirm_free boolean DEFAULT false,
  p_opening_stock numeric DEFAULT NULL,p_opening_verified boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner'; v_actor uuid := auth.uid();
  v_command constant text := 'register_inventory_sparepart';
  v_name text := nullif(btrim(p_name),''); v_unit text := nullif(btrim(p_unit),'');
  v_oem text := nullif(btrim(p_part_number),''); v_category text := nullif(btrim(p_category),'');
  v_suppliers uuid[] := ARRAY(SELECT DISTINCT id FROM unnest(p_supplier_ids) id ORDER BY id);
  v_models uuid[] := ARRAY(SELECT DISTINCT id FROM unnest(p_vehicle_model_ids) id ORDER BY id);
  v_input jsonb; v_hash text; v_result jsonb; v_part djm.spareparts; v_sku text; v_locked integer; v_movement uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT v_owner AND (p_unit_cost IS NOT NULL OR p_selling_price IS NOT NULL OR p_confirm_free IS DISTINCT FROM false
    OR p_opening_stock IS NOT NULL OR p_opening_verified IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Harga dan stok awal khusus Owner.' USING ERRCODE='42501';
  END IF;
  IF v_owner THEN PERFORM djm.validate_inventory_price(p_unit_cost,p_selling_price,p_confirm_free); END IF;
  IF v_name IS NULL OR length(v_name)>200 OR v_unit IS NULL OR length(v_unit)>50 OR length(v_oem)>100 OR length(v_category)>100
    OR p_procurement_method IS NULL OR p_procurement_method NOT IN ('stock','by_order')
    OR cardinality(v_suppliers)>100 OR cardinality(v_models)>100
    OR p_opening_verified IS DISTINCT FROM (p_opening_stock IS NOT NULL)
    OR (p_opening_stock IS NOT NULL AND (NOT (p_opening_stock>0 AND p_opening_stock<10000000000000)
      OR p_opening_stock<>round(p_opening_stock,3))) THEN
    RAISE EXCEPTION 'Data sparepart atau verifikasi stok awal tidak valid.' USING ERRCODE='22023';
  END IF;
  v_input := jsonb_build_array(v_owner,v_name,v_unit,p_procurement_method,v_oem,v_category,p_rack_id,v_suppliers,v_models,
    p_unit_cost::numeric(18,2),p_selling_price::numeric(18,2),p_confirm_free,p_opening_stock::numeric(16,3),p_opening_verified);
  v_hash := encode(sha256(convert_to(v_input::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF p_rack_id IS NOT NULL THEN
    PERFORM 1 FROM djm.rack_locations WHERE id=p_rack_id AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Rak utama tidak ditemukan atau nonaktif.' USING ERRCODE='23514'; END IF;
  END IF;
  PERFORM 1 FROM djm.suppliers WHERE id=ANY(v_suppliers) AND is_active ORDER BY id FOR SHARE;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked<>cardinality(v_suppliers) THEN RAISE EXCEPTION 'Supplier tidak tersedia.' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id=m.brand_id
  WHERE m.id=ANY(v_models) AND m.is_active AND b.is_active ORDER BY m.id FOR SHARE OF m,b;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked<>cardinality(v_models) THEN RAISE EXCEPTION 'Model kendaraan tidak tersedia.' USING ERRCODE='23514'; END IF;

  LOOP
    v_sku := nextval('djm.sparepart_sku_seq'::regclass)::text;
    INSERT INTO djm.spareparts(sku,name,unit,procurement_method,part_number,category,rack_id,active,master_status,
      unit_cost,selling_price,price_set_at,price_set_by,free_price_approved)
    VALUES('SP-'||lpad(v_sku,greatest(6,length(v_sku)),'0'),v_name,v_unit,p_procurement_method,v_oem,v_category,p_rack_id,
      v_owner,CASE WHEN v_owner THEN 'active' ELSE 'pending' END,p_unit_cost,p_selling_price,
      CASE WHEN v_owner THEN v_now END,CASE WHEN v_owner THEN v_actor END,p_confirm_free)
    ON CONFLICT (sku) DO NOTHING RETURNING * INTO v_part;
    EXIT WHEN FOUND;
  END LOOP;
  INSERT INTO djm.sparepart_suppliers SELECT v_part.id,id FROM unnest(v_suppliers) id;
  INSERT INTO djm.sparepart_vehicle_models SELECT v_part.id,id FROM unnest(v_models) id;
  IF p_opening_stock IS NOT NULL THEN
    v_movement := djm.apply_stock_delta(v_part.id,p_opening_stock,'opening_stock','spareparts',v_part.id,
      'opening-stock:'||v_part.id::text,v_actor,'Stok awal diverifikasi Owner saat pembuatan Master.');
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data,metadata)
  VALUES(v_actor,CASE WHEN v_owner THEN 'sparepart_created_active' ELSE 'sparepart_proposed' END,'sparepart',v_part.id,
    to_jsonb(v_part),jsonb_build_object('supplier_ids',v_suppliers,'vehicle_model_ids',v_models,
      'authorized_at',CASE WHEN v_owner THEN v_now END,'stock_movement_id',v_movement));
  v_result := jsonb_build_object('id',v_part.id,'sku',v_part.sku,'master_status',v_part.master_status);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_approve_inventory_sparepart(
  p_request_key uuid,p_sparepart_id uuid,p_review_token text,p_selling_price numeric,
  p_unit_cost numeric DEFAULT NULL,p_confirm_free boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid(); v_command constant text := 'approve_inventory_sparepart';
  v_before djm.spareparts; v_after djm.spareparts; v_input jsonb; v_hash text; v_result jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  PERFORM djm.validate_inventory_price(p_unit_cost,p_selling_price,p_confirm_free);
  v_input := jsonb_build_array(p_sparepart_id,p_review_token,p_selling_price::numeric(18,2),p_unit_cost::numeric(18,2),p_confirm_free);
  v_hash := encode(sha256(convert_to(v_input::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  SELECT * INTO v_before FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF p_review_token IS DISTINCT FROM encode(sha256(convert_to(to_jsonb(v_before)::text,'UTF8')),'hex')
    OR v_before.master_status IS NULL OR v_before.master_status NOT IN ('draft','pending') THEN
    RAISE EXCEPTION 'Versi usulan berubah atau sudah diputuskan.' USING ERRCODE='40001';
  END IF;
  IF v_before.procurement_method IS NULL THEN RAISE EXCEPTION 'Metode pengadaan belum ditetapkan.' USING ERRCODE='23514'; END IF;
  UPDATE djm.spareparts SET active=true,master_status='active',selling_price=p_selling_price,unit_cost=p_unit_cost,
    price_set_at=clock_timestamp(),price_set_by=v_actor,free_price_approved=p_confirm_free,price_version=price_version+1
  WHERE id=p_sparepart_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,'sparepart_approved','sparepart',v_after.id,to_jsonb(v_before),to_jsonb(v_after));
  v_result := jsonb_build_object('id',v_after.id,'sku',v_after.sku,'master_status',v_after.master_status);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- Existing callers keep the same signature, guard, version check and audit.
CREATE OR REPLACE FUNCTION public.djm_set_sparepart_prices(
  p_sparepart_id uuid,p_expected_version integer,p_unit_cost numeric,p_selling_price numeric,
  p_reason text,p_confirm_free boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_actor uuid := auth.uid(); v_before djm.spareparts; v_after djm.spareparts;
  v_reason text := nullif(btrim(p_reason),'');
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  PERFORM djm.validate_inventory_price(p_unit_cost,p_selling_price,p_confirm_free);
  IF v_reason IS NULL OR length(v_reason)>500 THEN RAISE EXCEPTION 'Alasan penetapan tidak valid.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_before FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before.master_status IN ('draft','pending','rejected') THEN
    RAISE EXCEPTION 'Penetapan harga usulan memerlukan pengesahan Master.' USING ERRCODE='23514';
  END IF;
  IF p_expected_version IS DISTINCT FROM v_before.price_version THEN RAISE EXCEPTION 'Versi harga berubah.' USING ERRCODE='40001'; END IF;
  IF v_before.price_set_at IS NOT NULL AND (v_before.unit_cost,v_before.selling_price) IS NOT DISTINCT FROM (p_unit_cost,p_selling_price) THEN
    RETURN djm.inventory_sparepart_record(v_before,true);
  END IF;
  UPDATE djm.spareparts SET unit_cost=p_unit_cost,selling_price=p_selling_price,
    price_set_at=clock_timestamp(),price_set_by=v_actor,free_price_approved=p_confirm_free,price_version=price_version+1
  WHERE id=p_sparepart_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
  VALUES(v_actor,'sparepart_prices_set','sparepart',p_sparepart_id,djm.inventory_sparepart_record(v_before,true),
    djm.inventory_sparepart_record(v_after,true),jsonb_build_object('reason',v_reason,'free_price_approved',p_confirm_free));
  RETURN djm.inventory_sparepart_record(v_after,true);
END;
$$;

REVOKE ALL ON FUNCTION djm.inventory_catalog_fields(djm.spareparts),djm.validate_inventory_price(numeric,numeric,boolean),
  djm.inventory_command_replay(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_list_inventory_racks(),
  public.djm_register_inventory_sparepart(uuid,text,text,text,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean),
  public.djm_approve_inventory_sparepart(uuid,uuid,text,numeric,numeric,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_inventory_racks(),
  public.djm_register_inventory_sparepart(uuid,text,text,text,text,text,uuid,uuid[],uuid[],numeric,numeric,boolean,numeric,boolean),
  public.djm_approve_inventory_sparepart(uuid,uuid,text,numeric,numeric,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
