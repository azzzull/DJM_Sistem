-- Kandidat review INV-01. Jalankan setelah 023 pada fixture sampai perubahan keamanan disetujui.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.spareparts
  ADD COLUMN part_number text,
  ADD COLUMN procurement_method text CHECK (procurement_method IN ('stock','by_order')),
  ADD COLUMN master_status text CHECK (master_status IN ('draft','pending','active','inactive','rejected')),
  ADD COLUMN price_set_at timestamptz,
  ADD COLUMN price_set_by uuid REFERENCES djm.staff_profiles(user_id) ON DELETE RESTRICT,
  ADD COLUMN free_price_approved boolean NOT NULL DEFAULT false,
  ADD COLUMN price_version integer NOT NULL DEFAULT 1 CHECK (price_version > 0),
  ALTER COLUMN unit_cost DROP DEFAULT,
  ALTER COLUMN unit_cost DROP NOT NULL,
  ALTER COLUMN selling_price DROP DEFAULT,
  ALTER COLUMN selling_price DROP NOT NULL,
  ALTER COLUMN active SET DEFAULT false;

-- NULL status menandai baris lama. Tetapkan default setelah kolom ditambah tanpa backfill.
ALTER TABLE djm.spareparts
  ALTER COLUMN master_status SET DEFAULT 'draft',
  ADD CONSTRAINT spareparts_inv01_price_evidence CHECK (
    (price_set_at IS NULL AND price_set_by IS NULL AND NOT free_price_approved)
    OR (price_set_at IS NOT NULL AND price_set_by IS NOT NULL
      AND unit_cost IS NOT NULL AND selling_price IS NOT NULL
      AND unit_cost < 10000000000000000 AND selling_price < 10000000000000000
      AND free_price_approved = (selling_price=0))
  ),
  ADD CONSTRAINT spareparts_inv01_status CHECK (
    master_status IS NULL OR (
      active = (master_status='active')
      AND (master_status<>'active' OR (price_set_at IS NOT NULL AND procurement_method IS NOT NULL))
      AND (master_status NOT IN ('draft','pending','rejected')
        OR (price_set_at IS NULL AND unit_cost IS NULL AND selling_price IS NULL))
    )
  );

ALTER TABLE djm.suppliers ADD COLUMN row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0);

CREATE SEQUENCE djm.sparepart_sku_seq;
CREATE TABLE djm.sparepart_suppliers (
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  supplier_id uuid NOT NULL REFERENCES djm.suppliers(id) ON DELETE RESTRICT,
  PRIMARY KEY (sparepart_id,supplier_id)
);
CREATE INDEX sparepart_suppliers_supplier_idx ON djm.sparepart_suppliers(supplier_id);
CREATE TABLE djm.sparepart_vehicle_models (
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  vehicle_model_id uuid NOT NULL REFERENCES djm.vehicle_models(id) ON DELETE RESTRICT,
  PRIMARY KEY (sparepart_id,vehicle_model_id)
);
CREATE INDEX sparepart_vehicle_models_model_idx ON djm.sparepart_vehicle_models(vehicle_model_id);
ALTER TABLE djm.sparepart_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.sparepart_vehicle_models ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.sparepart_suppliers,djm.sparepart_vehicle_models FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE djm.sparepart_sku_seq FROM PUBLIC,anon,authenticated;

CREATE FUNCTION djm.inventory_sparepart_record(p djm.spareparts, p_owner boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id',p.id,'sku',p.sku,'name',p.name,'part_number',p.part_number,
    'brand_id',p.brand_id,'brand',(SELECT name FROM djm.part_brands WHERE id=p.brand_id),'category',p.category,'unit',p.unit,
    'procurement_method',p.procurement_method,'minimum_stock',p.minimum_stock,
    'active',p.active,'master_status',coalesce(p.master_status,CASE WHEN p.active THEN 'active' ELSE 'inactive' END),
    'selling_price',CASE WHEN p.price_set_at IS NOT NULL THEN p.selling_price END,
    'price_status',CASE WHEN p.price_set_at IS NOT NULL THEN 'official'
      WHEN p.selling_price IS NULL THEN 'missing'
      WHEN p.selling_price=0 THEN 'zero_review' ELSE 'legacy_unverified' END
  ) || CASE WHEN p_owner THEN jsonb_build_object(
    'unit_cost',p.unit_cost,'recorded_selling_price',p.selling_price,
    'margin_amount',CASE WHEN p.price_set_at IS NOT NULL THEN p.selling_price-p.unit_cost END,
    'price_version',p.price_version,'price_set_at',p.price_set_at,'price_set_by',p.price_set_by
  ) ELSE '{}'::jsonb END;
$$;

-- Signature, argumen default, ACL dan bentuk array milik 002 dipertahankan.
-- Nilai jual yang belum resmi menjadi NULL. Respons Admin tidak memiliki key unit_cost.
CREATE OR REPLACE FUNCTION public.djm_list_spareparts(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Pagination tidak valid';
  END IF;
  SELECT coalesce(jsonb_agg(t.payload ORDER BY t.name,t.id),'[]'::jsonb) INTO v_result
  FROM (
    SELECT p.id,p.name,jsonb_build_object(
      'id',p.id,'sku',p.sku,'name',p.name,'unit',p.unit,
      'selling_price',CASE WHEN p.price_set_at IS NOT NULL THEN p.selling_price END,
      'rack_code',r.code,'on_hand',coalesce(b.on_hand,0),
      'minimum_stock',p.minimum_stock,'active',p.active
    ) || CASE WHEN v_owner THEN jsonb_build_object('unit_cost',p.unit_cost) ELSE '{}'::jsonb END AS payload
    FROM djm.spareparts p
    LEFT JOIN djm.stock_balances b ON b.sparepart_id=p.id
    LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
    ORDER BY p.name,p.id LIMIT p_limit OFFSET p_offset
  ) t;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_list_inventory_spareparts(p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Pagination tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(jsonb_agg(djm.inventory_sparepart_record(t.part,v_owner) ORDER BY t.name,t.id),'[]'::jsonb)
  INTO v_result FROM (
    SELECT p AS part,p.name,p.id FROM djm.spareparts p ORDER BY p.name,p.id LIMIT p_limit OFFSET p_offset
  ) t;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_get_inventory_sparepart(p_sparepart_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_part djm.spareparts;
BEGIN
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  RETURN djm.inventory_sparepart_record(v_part,v_owner) || jsonb_build_object(
    'suppliers',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'active',s.is_active) ORDER BY s.name,s.id)
      FROM djm.sparepart_suppliers ps JOIN djm.suppliers s ON s.id=ps.supplier_id
      WHERE ps.sparepart_id=v_part.id
    ),'[]'::jsonb),
    'vehicle_models',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'brand_id',b.id,'brand',b.name,
        'active',m.is_active AND b.is_active) ORDER BY b.name,m.name,m.id)
      FROM djm.sparepart_vehicle_models pm
      JOIN djm.vehicle_models m ON m.id=pm.vehicle_model_id JOIN djm.vehicle_brands b ON b.id=m.brand_id
      WHERE pm.sparepart_id=v_part.id
    ),'[]'::jsonb)
  );
END;
$$;

CREATE FUNCTION public.djm_list_inventory_suppliers(p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Pagination tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'phone',s.phone,
    'address',s.address,'active',s.is_active,'row_version',s.row_version) ORDER BY s.name,s.id),'[]'::jsonb)
  INTO v_result FROM (
    SELECT id,name,phone,address,is_active,row_version FROM djm.suppliers ORDER BY name,id LIMIT p_limit OFFSET p_offset
  ) s;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_create_sparepart_draft(
  p_request_key uuid,p_name text,p_unit text,p_procurement_method text,
  p_part_number text DEFAULT NULL,p_brand_id uuid DEFAULT NULL,p_category text DEFAULT NULL,
  p_minimum_stock numeric DEFAULT 0,p_supplier_ids uuid[] DEFAULT NULL,p_vehicle_model_ids uuid[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'create_sparepart_draft';
  v_name text := nullif(btrim(p_name),'');
  v_unit text := nullif(btrim(p_unit),'');
  v_part_number text := nullif(btrim(p_part_number),'');
  v_category text := nullif(btrim(p_category),'');
  v_suppliers uuid[] := ARRAY(SELECT DISTINCT id FROM unnest(p_supplier_ids) id ORDER BY id);
  v_models uuid[] := ARRAY(SELECT DISTINCT id FROM unnest(p_vehicle_model_ids) id ORDER BY id);
  v_fingerprint text; v_receipt jsonb; v_part djm.spareparts; v_sku text; v_locked integer;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR v_name IS NULL OR length(v_name)>200 OR v_unit IS NULL OR length(v_unit)>50
    OR length(v_part_number)>100 OR length(v_category)>100
    OR p_procurement_method IS NULL OR p_procurement_method NOT IN ('stock','by_order')
    OR p_minimum_stock IS NULL OR NOT (p_minimum_stock>=0 AND p_minimum_stock<10000000000000)
    OR p_minimum_stock<>round(p_minimum_stock,3)
    OR cardinality(v_suppliers)>100 OR cardinality(v_models)>100 THEN
    RAISE EXCEPTION 'Data draft sparepart tidak valid.' USING ERRCODE='22023';
  END IF;
  v_fingerprint := encode(sha256(convert_to(jsonb_build_array(v_name,v_unit,p_procurement_method,
    v_part_number,p_brand_id,v_category,p_minimum_stock::numeric(16,3),v_suppliers,v_models)::text,'UTF8')),'hex');
  INSERT INTO djm.command_requests(actor_user_id,command_name,request_key)
  VALUES(v_actor,v_command,p_request_key) ON CONFLICT (actor_user_id,command_name,request_key) DO NOTHING;
  SELECT result_payload INTO STRICT v_receipt FROM djm.command_requests
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key FOR UPDATE;
  IF v_receipt IS NOT NULL THEN
    IF v_receipt->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Kunci simpan sudah digunakan.' USING ERRCODE='22023';
    END IF;
    RETURN v_receipt->'result';
  END IF;

  -- FOR SHARE menahan perubahan status referensi sampai draft dan relasi tersimpan.
  PERFORM 1 FROM djm.suppliers WHERE id=ANY(v_suppliers) AND is_active ORDER BY id FOR SHARE;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked <> cardinality(v_suppliers) THEN
    RAISE EXCEPTION 'Supplier referensi tidak ditemukan atau nonaktif.' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id=m.brand_id
  WHERE m.id=ANY(v_models) AND m.is_active AND b.is_active ORDER BY m.id FOR SHARE OF m,b;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked <> cardinality(v_models) THEN
    RAISE EXCEPTION 'Model kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE='23514';
  END IF;

  LOOP
    v_sku := nextval('djm.sparepart_sku_seq'::regclass)::text;
    INSERT INTO djm.spareparts(sku,name,unit,procurement_method,part_number,brand_id,category,minimum_stock)
    VALUES('SP-' || lpad(v_sku,greatest(6,length(v_sku)),'0'),v_name,v_unit,p_procurement_method,
      v_part_number,p_brand_id,v_category,p_minimum_stock)
    ON CONFLICT (sku) DO NOTHING RETURNING * INTO v_part;
    EXIT WHEN FOUND;
  END LOOP;
  INSERT INTO djm.sparepart_suppliers SELECT v_part.id,id FROM unnest(v_suppliers) id;
  INSERT INTO djm.sparepart_vehicle_models SELECT v_part.id,id FROM unnest(v_models) id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'sparepart_draft_created','sparepart',v_part.id,public.djm_get_inventory_sparepart(v_part.id));

  v_receipt := jsonb_build_object('id',v_part.id,'sku',v_part.sku,'master_status',v_part.master_status);
  UPDATE djm.command_requests SET
    result_payload=jsonb_build_object('fingerprint',v_fingerprint,'result',v_receipt),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_receipt;
END;
$$;

CREATE FUNCTION public.djm_set_sparepart_prices(
  p_sparepart_id uuid,p_expected_version integer,p_unit_cost numeric,p_selling_price numeric,
  p_reason text,p_confirm_free boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_actor uuid := auth.uid(); v_before djm.spareparts; v_after djm.spareparts;
  v_reason text := nullif(btrim(p_reason),'');
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_unit_cost IS NULL OR NOT (p_unit_cost>=0 AND p_unit_cost<10000000000000000)
    OR p_selling_price IS NULL OR NOT (p_selling_price>=0 AND p_selling_price<10000000000000000)
    OR p_unit_cost<>round(p_unit_cost,2) OR p_selling_price<>round(p_selling_price,2)
    OR p_confirm_free IS DISTINCT FROM (p_selling_price=0)
    OR v_reason IS NULL OR length(v_reason)>500 THEN
    RAISE EXCEPTION 'Harga atau alasan penetapan tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_before FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before.master_status IN ('draft','pending','rejected') THEN
    RAISE EXCEPTION 'Penetapan harga usulan memerlukan pengesahan Master.' USING ERRCODE='23514';
  END IF;
  IF p_expected_version IS DISTINCT FROM v_before.price_version THEN
    RAISE EXCEPTION 'Versi harga sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF v_before.price_set_at IS NOT NULL AND (v_before.unit_cost,v_before.selling_price)=(p_unit_cost,p_selling_price) THEN
    RETURN djm.inventory_sparepart_record(v_before,true);
  END IF;
  UPDATE djm.spareparts SET unit_cost=p_unit_cost,selling_price=p_selling_price,
    price_set_at=clock_timestamp(),price_set_by=v_actor,free_price_approved=p_confirm_free,price_version=price_version+1
  WHERE id=p_sparepart_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
  VALUES(v_actor,'sparepart_prices_set','sparepart',p_sparepart_id,
    djm.inventory_sparepart_record(v_before,true),djm.inventory_sparepart_record(v_after,true),
    jsonb_build_object('reason',v_reason,'free_price_approved',p_confirm_free));
  RETURN djm.inventory_sparepart_record(v_after,true);
END;
$$;

CREATE FUNCTION public.djm_save_inventory_supplier(
  p_supplier_id uuid,p_expected_version integer,p_name text,p_phone text,p_address text,p_active boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_actor uuid := auth.uid(); v_before djm.suppliers; v_after djm.suppliers;
  v_name text := nullif(btrim(p_name),'');
  v_phone text := nullif(btrim(p_phone),'');
  v_address text := nullif(btrim(p_address),'');
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_supplier_id IS NULL OR p_expected_version IS NULL OR p_expected_version<0 OR p_active IS NULL
    OR v_name IS NULL OR length(v_name)>200 OR length(v_phone)>80 OR length(v_address)>500 THEN
    RAISE EXCEPTION 'Data supplier tidak valid.' USING ERRCODE='22023';
  END IF;
  IF p_expected_version=0 THEN
    INSERT INTO djm.suppliers(id,name,phone,address,is_active)
    VALUES(p_supplier_id,v_name,v_phone,v_address,p_active)
    ON CONFLICT (id) DO NOTHING RETURNING * INTO v_after;
  END IF;
  IF v_after.id IS NULL THEN
    SELECT * INTO v_before FROM djm.suppliers WHERE id=p_supplier_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Supplier tidak ditemukan.' USING ERRCODE='P0002'; END IF;
    IF p_expected_version IS DISTINCT FROM v_before.row_version AND NOT (
      p_expected_version=0 AND v_before.row_version=1
      AND (v_name,v_phone,v_address,p_active) IS NOT DISTINCT FROM
        (v_before.name,v_before.phone,v_before.address,v_before.is_active)
    ) THEN
      RAISE EXCEPTION 'Versi supplier sudah berubah.' USING ERRCODE='40001';
    END IF;
    IF (v_name,v_phone,v_address,p_active) IS NOT DISTINCT FROM
      (v_before.name,v_before.phone,v_before.address,v_before.is_active) THEN
      v_after := v_before;
    ELSE
      UPDATE djm.suppliers SET name=v_name,phone=v_phone,address=v_address,is_active=p_active,row_version=row_version+1
      WHERE id=p_supplier_id RETURNING * INTO v_after;
    END IF;
  END IF;
  IF v_after IS DISTINCT FROM v_before THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES(v_actor,CASE WHEN v_before.id IS NULL THEN 'supplier_created' ELSE 'supplier_updated' END,
      'supplier',p_supplier_id,CASE WHEN v_before.id IS NOT NULL THEN to_jsonb(v_before) END,to_jsonb(v_after));
  END IF;
  RETURN jsonb_build_object('id',v_after.id,'name',v_after.name,'phone',v_after.phone,
    'address',v_after.address,'active',v_after.is_active,'row_version',v_after.row_version);
END;
$$;

CREATE FUNCTION public.djm_set_sparepart_procurement_method(
  p_sparepart_id uuid,p_expected_method text,p_method text,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_before text; v_reason text := nullif(btrim(p_reason),'');
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_method IS NULL OR p_method NOT IN ('stock','by_order') OR v_reason IS NULL OR length(v_reason)>500 THEN
    RAISE EXCEPTION 'Metode pengadaan atau alasan tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT procurement_method INTO v_before FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before IS DISTINCT FROM p_expected_method THEN
    RAISE EXCEPTION 'Metode pengadaan sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF v_before IS DISTINCT FROM p_method THEN
    UPDATE djm.spareparts SET procurement_method=p_method WHERE id=p_sparepart_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
    VALUES(auth.uid(),'sparepart_procurement_changed','sparepart',p_sparepart_id,
      jsonb_build_object('procurement_method',v_before),jsonb_build_object('procurement_method',p_method),
      jsonb_build_object('reason',v_reason));
  END IF;
  RETURN jsonb_build_object('id',p_sparepart_id,'procurement_method',p_method);
END;
$$;

REVOKE ALL ON FUNCTION djm.inventory_sparepart_record(djm.spareparts,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_list_inventory_spareparts(integer,integer),
  public.djm_get_inventory_sparepart(uuid),public.djm_list_inventory_suppliers(integer,integer),
  public.djm_create_sparepart_draft(uuid,text,text,text,text,uuid,text,numeric,uuid[],uuid[]),
  public.djm_set_sparepart_prices(uuid,integer,numeric,numeric,text,boolean),
  public.djm_set_sparepart_procurement_method(uuid,text,text,text),
  public.djm_save_inventory_supplier(uuid,integer,text,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_inventory_spareparts(integer,integer),
  public.djm_get_inventory_sparepart(uuid),public.djm_list_inventory_suppliers(integer,integer),
  public.djm_create_sparepart_draft(uuid,text,text,text,text,uuid,text,numeric,uuid[],uuid[]),
  public.djm_set_sparepart_prices(uuid,integer,numeric,numeric,text,boolean),
  public.djm_set_sparepart_procurement_method(uuid,text,text,text),
  public.djm_save_inventory_supplier(uuid,integer,text,text,text,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
