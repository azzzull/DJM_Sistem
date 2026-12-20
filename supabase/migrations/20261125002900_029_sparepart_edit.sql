-- Kandidat setelah 028. Jalankan hanya pada fixture sampai disetujui untuk produksi.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION djm.sparepart_edit_references(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'suppliers',ARRAY(SELECT supplier_id FROM djm.sparepart_suppliers WHERE sparepart_id=p_id ORDER BY supplier_id),
    'models',ARRAY(SELECT vehicle_model_id FROM djm.sparepart_vehicle_models WHERE sparepart_id=p_id ORDER BY vehicle_model_id))
$$;

CREATE FUNCTION djm.sparepart_edit_token(p_part djm.spareparts,p_references jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = '' SET timezone = 'UTC' AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(to_jsonb(p_part),p_references)::text,'UTF8')),'hex')
$$;

CREATE FUNCTION djm.sparepart_unit_lock_reason(p_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN EXISTS(SELECT 1 FROM djm.stock_balances WHERE sparepart_id=p_id AND on_hand<>0)
    OR EXISTS(SELECT 1 FROM djm.stock_movements WHERE sparepart_id=p_id)
    OR EXISTS(SELECT 1 FROM djm.stock_opname_lines WHERE sparepart_id=p_id) THEN 'stock'
    WHEN EXISTS(SELECT 1 FROM djm.estimate_lines WHERE sparepart_id=p_id)
    OR EXISTS(SELECT 1 FROM djm.service_lines WHERE sparepart_id=p_id)
    OR EXISTS(SELECT 1 FROM djm.purchase_lines WHERE sparepart_id=p_id)
    OR EXISTS(SELECT 1 FROM djm.invoice_lines WHERE sparepart_id=p_id) THEN 'transaction' END
$$;

CREATE FUNCTION djm.sparepart_opening_eligible(p_id uuid,p_on_hand numeric) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(p_on_hand,0)=0 AND NOT EXISTS(SELECT 1 FROM djm.stock_movements WHERE sparepart_id=p_id)
$$;

CREATE FUNCTION public.djm_get_sparepart_edit(p_sparepart_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_part djm.spareparts; v_balance djm.stock_balances;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_balance FROM djm.stock_balances WHERE sparepart_id=p_sparepart_id;
  RETURN public.djm_get_inventory_sparepart(p_sparepart_id) || jsonb_build_object(
    'edit_token',djm.sparepart_edit_token(v_part,djm.sparepart_edit_references(v_part.id)),
    'rack_id',v_part.rack_id,'minimum_stock_input',v_part.minimum_stock::text,
    'unit_cost_input',v_part.unit_cost::text,
    'selling_price_input',CASE WHEN v_part.price_set_at IS NOT NULL THEN v_part.selling_price::text END,
    'legacy_price_input',CASE WHEN v_part.price_set_at IS NULL THEN v_part.selling_price::text END,
    'unit_lock_reason',djm.sparepart_unit_lock_reason(v_part.id),
    'opening_stock_eligible',djm.sparepart_opening_eligible(v_part.id,v_balance.on_hand),
    'physical_stock',coalesce(v_balance.on_hand,0)::text,
    'stock_revision',coalesce(v_balance.revision,0)::text,
    'part_brands',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id)
      FROM djm.part_brands),'[]'::jsonb));
END;
$$;

CREATE FUNCTION public.djm_save_sparepart_edit(
  p_request_key uuid,p_sparepart_id uuid,p_edit_token text,p_name text,p_unit text,p_procurement_method text,
  p_part_number text,p_category text,p_brand_id uuid,p_rack_id uuid,p_minimum_stock numeric,
  p_supplier_ids uuid[],p_vehicle_model_ids uuid[],p_unit_cost numeric,p_selling_price numeric,
  p_confirm_free boolean,p_change_reason text,p_counted_stock numeric,p_stock_revision bigint,p_stock_reason text,
  p_opening_verified boolean,p_reactivate_rejected boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'save_sparepart_edit';
  v_name text := nullif(btrim(p_name),''); v_unit text := nullif(btrim(p_unit),'');
  v_oem text := nullif(btrim(p_part_number),''); v_category text := nullif(btrim(p_category),'');
  v_reason text := nullif(btrim(p_change_reason),''); v_stock_reason text := nullif(btrim(p_stock_reason),'');
  v_suppliers uuid[] := ARRAY(SELECT DISTINCT id FROM unnest(p_supplier_ids) id ORDER BY id);
  v_models uuid[] := ARRAY(SELECT DISTINCT id FROM unnest(p_vehicle_model_ids) id ORDER BY id);
  v_new_ids uuid[]; v_locked integer;
  v_before djm.spareparts; v_after djm.spareparts; v_refs jsonb;
  v_balance djm.stock_balances; v_opname uuid; v_movement uuid;
  v_price_changed boolean; v_method_changed boolean; v_unit_lock_reason text;
  v_hash text; v_result jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF length(v_reason)>500 OR length(v_stock_reason)>500
    OR (p_procurement_method IS NOT NULL AND p_procurement_method NOT IN ('stock','by_order'))
    OR p_supplier_ids IS NULL OR p_vehicle_model_ids IS NULL
    OR cardinality(v_suppliers)>100 OR cardinality(v_models)>100
    OR array_position(v_suppliers,NULL::uuid) IS NOT NULL OR array_position(v_models,NULL::uuid) IS NOT NULL
    OR p_minimum_stock IS NULL OR NOT (p_minimum_stock>=0 AND p_minimum_stock<10000000000000)
    OR p_minimum_stock<>round(p_minimum_stock,3)
    OR p_opening_verified IS NULL
    OR (p_counted_stock IS NULL AND (p_stock_revision IS NOT NULL OR v_stock_reason IS NOT NULL OR p_opening_verified))
    OR (p_counted_stock IS NOT NULL AND (
      NOT (p_counted_stock>=0 AND p_counted_stock<10000000000000) OR p_counted_stock<>round(p_counted_stock,3)
      OR p_stock_revision IS NULL OR p_stock_revision<0
      OR (p_opening_verified AND (p_counted_stock=0 OR v_stock_reason IS NOT NULL))
      OR (NOT p_opening_verified AND v_stock_reason IS NULL))) THEN
    RAISE EXCEPTION 'Data edit atau hitungan fisik tidak valid.' USING ERRCODE='22023';
  END IF;
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_sparepart_id,p_edit_token,p_name,p_unit,p_procurement_method,
    p_part_number,p_category,p_brand_id,p_rack_id,trim_scale(p_minimum_stock),v_suppliers,v_models,trim_scale(p_unit_cost),
    trim_scale(p_selling_price),p_confirm_free,v_reason,trim_scale(p_counted_stock),p_stock_revision,v_stock_reason,
    p_opening_verified,p_reactivate_rejected IS TRUE)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  SELECT * INTO v_before FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  v_refs := djm.sparepart_edit_references(v_before.id);
  IF p_edit_token IS DISTINCT FROM djm.sparepart_edit_token(v_before,v_refs) THEN
    RAISE EXCEPTION 'Data sparepart sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF p_reactivate_rejected IS TRUE THEN
    IF v_before.master_status IS DISTINCT FROM 'rejected' THEN
      RAISE EXCEPTION 'Aktifkan kembali hanya berlaku untuk barang Ditolak.' USING ERRCODE='22023';
    END IF;
    IF p_selling_price IS NULL THEN
      RAISE EXCEPTION 'Isi harga jual resmi untuk mengaktifkan kembali sparepart.' USING ERRCODE='DJ035';
    END IF;
  ELSIF v_before.master_status='rejected' AND (p_selling_price IS NOT NULL OR p_unit_cost IS NOT NULL OR p_confirm_free IS TRUE) THEN
    RAISE EXCEPTION 'Centang Aktifkan kembali untuk menyimpan harga resmi, atau kosongkan isian harga untuk menyimpan data saja.'
      USING ERRCODE='DJ034';
  END IF;
  IF p_selling_price IS NOT NULL THEN
    PERFORM djm.validate_inventory_price(p_unit_cost,p_selling_price,p_confirm_free);
  ELSIF p_confirm_free IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Konfirmasi gratis memerlukan harga jual nol.' USING ERRCODE='22023';
  END IF;
  -- Edit atribut lain tetap dapat menyimpan teks historis persis seperti semula.
  IF (p_name IS DISTINCT FROM v_before.name AND (v_name IS NULL OR length(v_name)>200))
    OR (p_unit IS DISTINCT FROM v_before.unit AND (v_unit IS NULL OR length(v_unit)>50))
    OR (p_part_number IS DISTINCT FROM v_before.part_number AND length(v_oem)>100)
    OR (p_category IS DISTINCT FROM v_before.category AND length(v_category)>100) THEN
    RAISE EXCEPTION 'Identitas sparepart tidak valid.' USING ERRCODE='22023';
  END IF;
  IF p_name IS NOT DISTINCT FROM v_before.name THEN v_name := v_before.name; END IF;
  IF p_unit IS NOT DISTINCT FROM v_before.unit THEN v_unit := v_before.unit; END IF;
  IF coalesce(p_part_number,'')=coalesce(v_before.part_number,'') THEN v_oem := v_before.part_number; END IF;
  IF coalesce(p_category,'')=coalesce(v_before.category,'') THEN v_category := v_before.category; END IF;
  IF v_unit IS DISTINCT FROM v_before.unit THEN
    v_unit_lock_reason := djm.sparepart_unit_lock_reason(v_before.id);
    IF v_unit_lock_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Satuan terkunci karena sudah digunakan.'
        USING ERRCODE=CASE WHEN v_unit_lock_reason='stock' THEN 'DJ029' ELSE 'DJ030' END;
    END IF;
  END IF;
  IF p_counted_stock IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_balance FROM djm.stock_balances WHERE sparepart_id=v_before.id FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'Stok sedang berubah. Hitung ulang sebelum menyimpan.' USING ERRCODE='DJ031';
    END;
    IF p_stock_revision IS DISTINCT FROM coalesce(v_balance.revision,0) THEN
      RAISE EXCEPTION 'Stok sudah berubah. Hitung ulang sebelum menyimpan.' USING ERRCODE='DJ031';
    END IF;
    IF p_opening_verified IS DISTINCT FROM djm.sparepart_opening_eligible(v_before.id,v_balance.on_hand) THEN
      RAISE EXCEPTION 'Mode pencatatan stok berbeda dari histori persediaan.' USING ERRCODE='DJ031';
    END IF;
    IF p_opening_verified AND nullif(btrim(v_unit),'') IS NULL THEN
      RAISE EXCEPTION 'Satuan wajib diisi untuk stok awal.' USING ERRCODE='DJ033';
    END IF;
  END IF;

  v_method_changed := p_procurement_method IS DISTINCT FROM v_before.procurement_method;
  IF p_selling_price IS NULL AND (v_before.price_set_at IS NOT NULL OR p_unit_cost IS DISTINCT FROM v_before.unit_cost) THEN
    RAISE EXCEPTION 'Harga jual resmi wajib saat mengubah harga atau modal.' USING ERRCODE='22023';
  END IF;
  v_price_changed := p_selling_price IS NOT NULL AND (v_before.price_set_at IS NULL
    OR (p_selling_price,p_unit_cost) IS DISTINCT FROM (v_before.selling_price,v_before.unit_cost));
  IF v_method_changed AND p_procurement_method IS NULL THEN
    RAISE EXCEPTION 'Metode pengadaan yang sudah ditetapkan tidak boleh dikosongkan.' USING ERRCODE='22023';
  END IF;
  IF (v_price_changed OR v_method_changed) AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Alasan perubahan harga atau metode pengadaan wajib.' USING ERRCODE='22023';
  END IF;
  IF v_price_changed AND v_before.master_status IN ('draft','pending','rejected') AND p_procurement_method IS NULL THEN
    RAISE EXCEPTION 'Metode pengadaan wajib untuk mengaktifkan sparepart.' USING ERRCODE='DJ032';
  END IF;
  IF p_brand_id IS DISTINCT FROM v_before.brand_id AND p_brand_id IS NOT NULL THEN
    PERFORM 1 FROM djm.part_brands WHERE id=p_brand_id FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Merek sparepart tidak ditemukan.' USING ERRCODE='23514'; END IF;
  END IF;
  IF p_rack_id IS DISTINCT FROM v_before.rack_id AND p_rack_id IS NOT NULL THEN
    PERFORM 1 FROM djm.rack_locations WHERE id=p_rack_id AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Rak utama tidak ditemukan atau nonaktif.' USING ERRCODE='23514'; END IF;
  END IF;
  v_new_ids := ARRAY(SELECT unnest(v_suppliers) EXCEPT SELECT supplier_id FROM djm.sparepart_suppliers WHERE sparepart_id=v_before.id);
  PERFORM 1 FROM djm.suppliers WHERE id=ANY(v_new_ids) AND is_active ORDER BY id FOR SHARE;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked<>cardinality(v_new_ids) THEN RAISE EXCEPTION 'Supplier tidak tersedia.' USING ERRCODE='23514'; END IF;
  v_new_ids := ARRAY(SELECT unnest(v_models) EXCEPT SELECT vehicle_model_id FROM djm.sparepart_vehicle_models WHERE sparepart_id=v_before.id);
  PERFORM 1 FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id=m.brand_id
  WHERE m.id=ANY(v_new_ids) AND m.is_active AND b.is_active ORDER BY m.id FOR SHARE OF m,b;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked<>cardinality(v_new_ids) THEN RAISE EXCEPTION 'Model kendaraan tidak tersedia.' USING ERRCODE='23514'; END IF;

  IF v_method_changed THEN
    PERFORM public.djm_set_sparepart_procurement_method(v_before.id,v_before.procurement_method,p_procurement_method,v_reason);
  END IF;
  IF p_rack_id IS DISTINCT FROM v_before.rack_id THEN
    PERFORM public.djm_move_part_rack(v_before.id,p_rack_id,v_reason);
  END IF;
  IF (v_name,v_unit,v_oem,v_category,p_brand_id,p_minimum_stock)
    IS DISTINCT FROM (v_before.name,v_before.unit,v_before.part_number,v_before.category,v_before.brand_id,v_before.minimum_stock) THEN
    UPDATE djm.spareparts SET name=v_name,unit=v_unit,part_number=v_oem,category=v_category,brand_id=p_brand_id,minimum_stock=p_minimum_stock
    WHERE id=v_before.id;
  END IF;
  DELETE FROM djm.sparepart_suppliers WHERE sparepart_id=v_before.id AND NOT (supplier_id=ANY(v_suppliers));
  INSERT INTO djm.sparepart_suppliers SELECT v_before.id,id FROM unnest(v_suppliers) id ON CONFLICT DO NOTHING;
  DELETE FROM djm.sparepart_vehicle_models WHERE sparepart_id=v_before.id AND NOT (vehicle_model_id=ANY(v_models));
  INSERT INTO djm.sparepart_vehicle_models SELECT v_before.id,id FROM unnest(v_models) id ON CONFLICT DO NOTHING;
  IF v_price_changed THEN
    IF v_before.master_status IN ('draft','pending') THEN
      SELECT * INTO STRICT v_after FROM djm.spareparts WHERE id=v_before.id;
      PERFORM public.djm_approve_inventory_sparepart(p_request_key,v_before.id,
        encode(sha256(convert_to(to_jsonb(v_after)::text,'UTF8')),'hex'),p_selling_price,p_unit_cost,p_confirm_free);
    ELSIF p_reactivate_rejected IS TRUE THEN
      UPDATE djm.spareparts SET active=true,master_status='active',unit_cost=p_unit_cost,selling_price=p_selling_price,
        price_set_at=clock_timestamp(),price_set_by=v_actor,free_price_approved=p_confirm_free,price_version=price_version+1
      WHERE id=v_before.id RETURNING * INTO v_after;
      INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
      VALUES(v_actor,'sparepart_reactivated','sparepart',v_before.id,to_jsonb(v_before),to_jsonb(v_after),
        jsonb_build_object('reason',v_reason));
    ELSE
      PERFORM public.djm_set_sparepart_prices(v_before.id,v_before.price_version,p_unit_cost,p_selling_price,v_reason,p_confirm_free);
    END IF;
  END IF;
  SELECT * INTO STRICT v_after FROM djm.spareparts WHERE id=v_before.id;
  IF v_before IS DISTINCT FROM v_after OR v_refs IS DISTINCT FROM djm.sparepart_edit_references(v_before.id) THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
    VALUES(v_actor,'sparepart_master_edited','sparepart',v_before.id,to_jsonb(v_before)||v_refs,
      to_jsonb(v_after)||djm.sparepart_edit_references(v_before.id),jsonb_build_object('reason',v_reason));
  END IF;

  IF p_opening_verified THEN
    v_movement := djm.apply_stock_delta(v_before.id,p_counted_stock,'opening_stock','spareparts',v_before.id,
      'opening-stock:'||v_before.id::text,v_actor,'Stok awal diverifikasi Owner saat melengkapi Master.');
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'sparepart_opening_stock_recorded','sparepart',v_before.id,
      jsonb_build_object('movement_id',v_movement,'physical_qty',p_counted_stock));
  ELSIF p_counted_stock IS NOT NULL THEN
    v_opname := gen_random_uuid();
    INSERT INTO djm.stock_opnames(id,opname_number,rack_id,status,submitted_by,submitted_at)
    VALUES(v_opname,'OPN-'||v_opname::text,v_after.rack_id,'submitted',v_actor,clock_timestamp());
    INSERT INTO djm.stock_opname_lines(opname_id,sparepart_id,snapshot_qty,balance_revision,physical_qty)
    VALUES(v_opname,v_before.id,coalesce(v_balance.on_hand,0),p_stock_revision,p_counted_stock);
    PERFORM public.djm_approve_stock_opname(v_opname,v_stock_reason);
    SELECT m.id INTO v_movement FROM djm.stock_opname_lines l JOIN djm.stock_movements m
      ON m.idempotency_key='opname:'||l.id::text WHERE l.opname_id=v_opname;
  END IF;
  v_result := jsonb_build_object('id',v_after.id,'sku',v_after.sku,'opname_id',v_opname,'movement_id',v_movement);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION djm.sparepart_edit_references(uuid),djm.sparepart_edit_token(djm.spareparts,jsonb),
  djm.sparepart_unit_lock_reason(uuid),djm.sparepart_opening_eligible(uuid,numeric) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_get_sparepart_edit(uuid),public.djm_save_sparepart_edit(
  uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_get_sparepart_edit(uuid),public.djm_save_sparepart_edit(
  uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean)
  TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
