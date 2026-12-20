-- Kandidat 042, setelah 041. Jalankan pada fixture sampai disetujui untuk produksi.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION djm.is_packaged_oil(p_category text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(lower(regexp_replace(btrim(p_category),'[[:space:]]+',' ','g'))='oli kemasan',false)
$$;

CREATE FUNCTION djm.workshop_variant_key(p_brand uuid,p_number text,p_spec text,p_category text,p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN NOT djm.is_packaged_oil(p_category) THEN djm.sparepart_variant_key(p_brand,p_number,p_spec)
    WHEN p_brand IS NOT NULL AND nullif(btrim(p_name),'') IS NOT NULL
      AND lower(p_spec) ~ '^[^[:space:]].+[0-9][[:space:]]*(ml|l)[[:space:]]*$' THEN
    jsonb_build_array('oli kemasan',p_brand,lower(regexp_replace(btrim(p_name),'[[:space:]]+',' ','g')),
      regexp_replace(lower(regexp_replace(btrim(p_spec),'[[:space:]]+',' ','g')),'([0-9])[[:space:]]+(ml|l)$','\1\2'))::text END
$$;

CREATE OR REPLACE FUNCTION djm.set_sparepart_variant_key() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP='INSERT' OR (NEW.brand_id,NEW.part_number,NEW.specification) IS DISTINCT FROM (OLD.brand_id,OLD.part_number,OLD.specification)
    OR ((djm.is_packaged_oil(NEW.category) OR djm.is_packaged_oil(OLD.category))
      AND (NEW.name,NEW.category) IS DISTINCT FROM (OLD.name,OLD.category)) THEN
    NEW.variant_key:=djm.workshop_variant_key(NEW.brand_id,NEW.part_number,NEW.specification,NEW.category,NEW.name);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER set_sparepart_variant_key BEFORE INSERT OR UPDATE OF brand_id,part_number,specification,category,name
  ON djm.spareparts FOR EACH ROW EXECUTE FUNCTION djm.set_sparepart_variant_key();

CREATE FUNCTION djm.validate_packaged_oil() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sku djm.spareparts;
BEGIN
  SELECT * INTO v_sku FROM djm.spareparts WHERE id=NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF TG_OP='UPDATE' AND djm.is_packaged_oil(OLD.category) AND OLD.variant_key IS NOT NULL
    AND OLD.variant_key IS DISTINCT FROM v_sku.variant_key AND (
      EXISTS (SELECT 1 FROM djm.stock_movements WHERE sparepart_id=NEW.id)
      OR EXISTS (SELECT 1 FROM djm.procurement_items WHERE sparepart_id=NEW.id)
      OR EXISTS (SELECT 1 FROM djm.estimate_lines WHERE sparepart_id=NEW.id)
    ) THEN RAISE EXCEPTION 'Gunakan SKU baru untuk identitas oli kemasan yang berbeda setelah SKU dipakai.' USING ERRCODE='DJ082'; END IF;
  IF NOT djm.is_packaged_oil(v_sku.category) THEN RETURN NULL; END IF;
  IF v_sku.variant_key IS NULL OR lower(btrim(v_sku.unit)) NOT IN ('botol','kemasan') THEN
    RAISE EXCEPTION 'Oli kemasan memerlukan merek, nama seri, spesifikasi diakhiri ukuran (misalnya 1 L), dan satuan botol atau kemasan.' USING ERRCODE='DJ081';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.spareparts s WHERE s.id<>v_sku.id AND s.brand_id=v_sku.brand_id
    AND djm.is_packaged_oil(s.category)
    AND djm.workshop_variant_key(s.brand_id,s.part_number,s.specification,s.category,s.name)=v_sku.variant_key) THEN
    RAISE EXCEPTION 'Varian oli kemasan sudah terdaftar.' USING ERRCODE='23505';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.stock_balances WHERE sparepart_id=NEW.id AND on_hand<>trunc(on_hand))
    OR EXISTS (SELECT 1 FROM djm.procurement_items WHERE sparepart_id=NEW.id AND qty<>trunc(qty))
    OR EXISTS (SELECT 1 FROM djm.estimate_lines WHERE sparepart_id=NEW.id AND qty<>trunc(qty)) THEN
    RAISE EXCEPTION 'SKU dengan histori pecahan tidak dapat diubah menjadi oli kemasan.' USING ERRCODE='DJ080';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER validate_packaged_oil AFTER INSERT OR UPDATE OF brand_id,part_number,specification,category,name,unit
  ON djm.spareparts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION djm.validate_packaged_oil();

CREATE FUNCTION djm.check_packaged_oil_quantity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_qty numeric;
BEGIN
  IF TG_TABLE_NAME='stock_movements' THEN v_qty:=NEW.qty_delta; ELSE v_qty:=NEW.qty; END IF;
  IF v_qty <> trunc(v_qty) AND EXISTS (
    SELECT 1 FROM djm.spareparts WHERE id=NEW.sparepart_id AND djm.is_packaged_oil(category) FOR SHARE
  ) THEN RAISE EXCEPTION 'Jumlah oli kemasan harus bilangan bulat.' USING ERRCODE='DJ080'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stock_whole_oil BEFORE INSERT ON djm.stock_movements
  FOR EACH ROW EXECUTE FUNCTION djm.check_packaged_oil_quantity();
CREATE TRIGGER request_whole_oil BEFORE INSERT OR UPDATE OF qty,sparepart_id ON djm.procurement_items
  FOR EACH ROW EXECUTE FUNCTION djm.check_packaged_oil_quantity();
CREATE TRIGGER purchase_whole_oil BEFORE INSERT OR UPDATE OF qty,sparepart_id ON djm.purchase_lines
  FOR EACH ROW EXECUTE FUNCTION djm.check_packaged_oil_quantity();
CREATE TRIGGER quote_whole_oil BEFORE INSERT ON djm.estimate_lines
  FOR EACH ROW EXECUTE FUNCTION djm.check_packaged_oil_quantity();

CREATE FUNCTION djm.pkb_fitment_vehicle_scope(p_vehicle djm.vehicles) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('vehicle_id',p_vehicle.id,'brand_id',p_vehicle.brand_id,'model_id',p_vehicle.model_id,
    'year',p_vehicle.production_year,'configuration_id',p_vehicle.vehicle_configuration_id)
$$;

CREATE FUNCTION djm.pkb_part_fitment_confirmed(p_line djm.estimate_lines,p_vehicle djm.vehicles) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT djm.sparepart_fits_configuration(p_line.sparepart_id,p_vehicle.vehicle_configuration_id)
    OR coalesce(p_line.quoted_reference->'pkb_fitment_confirmation' @>
      djm.pkb_fitment_vehicle_scope(p_vehicle),false)
$$;

CREATE FUNCTION djm.require_approval_fitment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_line djm.estimate_lines; v_vehicle djm.vehicles;
BEGIN
  IF NEW.outcome<>'approved' THEN RETURN NEW; END IF;
  SELECT l.* INTO STRICT v_line FROM djm.estimate_lines l WHERE l.id=NEW.line_id;
  IF v_line.sparepart_id IS NULL THEN RETURN NEW; END IF;
  SELECT v.* INTO STRICT v_vehicle FROM djm.estimate_versions e
    JOIN djm.service_orders s ON s.id=e.service_order_id JOIN djm.vehicles v ON v.id=s.vehicle_id
    WHERE e.id=v_line.estimate_id FOR SHARE OF v;
  IF NOT djm.pkb_part_fitment_confirmed(v_line,v_vehicle) THEN
    RAISE EXCEPTION 'Konfirmasi kecocokan SKU pada revisi penawaran sebelum mencatat persetujuan.' USING ERRCODE='DJ079';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pkb_decisions_require_fitment BEFORE INSERT ON djm.pkb_estimate_decisions
  FOR EACH ROW EXECUTE FUNCTION djm.require_approval_fitment();

REVOKE ALL ON FUNCTION djm.is_packaged_oil(text),djm.workshop_variant_key(uuid,text,text,text,text),
  djm.validate_packaged_oil(),djm.check_packaged_oil_quantity(),djm.pkb_fitment_vehicle_scope(djm.vehicles),
  djm.pkb_part_fitment_confirmed(djm.estimate_lines,djm.vehicles),
  djm.require_approval_fitment() FROM PUBLIC,anon,authenticated,service_role;

-- Kontrak RPC 036–041 dengan validasi kontekstual.

CREATE OR REPLACE FUNCTION public.djm_register_sparepart_variants(
  p_request_key uuid,p_name text,p_category text,p_variants jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'register_sparepart_variants';
  v_hash text;
  v_result jsonb;
  v_items jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_entry jsonb;
  v_row record;
  v_key text;
  v_position integer;
BEGIN
  PERFORM djm.require_staff();
  IF jsonb_typeof(p_variants) IS DISTINCT FROM 'array' OR jsonb_array_length(p_variants) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Satu simpan memerlukan 1 sampai 50 varian.' USING ERRCODE='22023';
  END IF;
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_name,p_category,p_variants)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  -- Every inner command and its audit/stock changes share the enclosing RPC transaction.
  FOR v_entry,v_position IN
    SELECT x.value,x.position FROM jsonb_array_elements(p_variants) WITH ORDINALITY AS x(value,position)
    ORDER BY x.position
  LOOP
    BEGIN
      SELECT x.* INTO STRICT v_row FROM jsonb_to_record(v_entry) AS x(
        brand_id uuid,part_number text,specification text,unit text,procurement_method text,rack_id uuid,
        supplier_ids uuid[],model_ids uuid[],fitments jsonb,unit_cost numeric,selling_price numeric,
        confirm_free boolean,opening_stock numeric,opening_verified boolean);
      v_key := djm.workshop_variant_key(v_row.brand_id,v_row.part_number,v_row.specification,p_category,p_name);
      IF djm.is_packaged_oil(p_category) AND (v_key IS NULL OR coalesce(lower(btrim(v_row.unit)),'') NOT IN ('botol','kemasan')) THEN
        RAISE EXCEPTION 'Oli kemasan memerlukan merek, nama seri, spesifikasi diakhiri ukuran (misalnya 1 L), dan satuan botol atau kemasan.' USING ERRCODE='DJ081';
      ELSIF v_key IS NULL THEN
        RAISE EXCEPTION 'Merek dan nomor part wajib diisi.' USING ERRCODE='DJ060';
      END IF;
      IF v_key=ANY(v_seen) THEN
        RAISE EXCEPTION 'Varian sparepart yang sama dimasukkan lebih dari sekali.' USING ERRCODE='23505';
      END IF;
      v_seen := array_append(v_seen,v_key);
      v_result := public.djm_register_sparepart_variant(gen_random_uuid(),p_name,v_row.unit,v_row.procurement_method,
        v_row.brand_id,v_row.part_number,p_category,v_row.rack_id,v_row.supplier_ids,v_row.model_ids,
        v_row.specification,v_row.fitments,v_row.unit_cost,v_row.selling_price,coalesce(v_row.confirm_free,false),
        v_row.opening_stock,coalesce(v_row.opening_verified,false));
      v_items := v_items||jsonb_build_array(v_result);
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR SQLSTATE 'DJ060' OR SQLSTATE 'DJ081' OR SQLSTATE 'DJ080' THEN
      RAISE EXCEPTION USING MESSAGE=SQLERRM, ERRCODE=SQLSTATE, DETAIL='variant_index='||v_position;
    END;
  END LOOP;

  v_result := jsonb_build_object('items',v_items);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_record_procurement_purchase(
  p_key uuid,p_id uuid,p_version integer,p_supplier uuid,p_date date,p_reference text,
  p_evidence_type text,p_evidence_base64 text,p_note text,p_deviation text,p_items jsonb,p_occasional_supplier text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_actor uuid := auth.uid();
  v_command constant text := 'record_procurement_purchase';
  v_result jsonb;
  v_hash text;
  v_current integer;
  v_terms djm.procurement_versions;
  v_id uuid := gen_random_uuid();
  v_supplier text;
  v_occasional text := nullif(btrim(p_occasional_supplier),'');
  v_bytes bytea;
  v_total numeric;
  v_deviation boolean;
BEGIN
  IF length(coalesce(p_evidence_base64,''))>2796204 THEN
    RAISE EXCEPTION 'Lampiran maksimal 2 MB.' USING ERRCODE='22023';
  END IF;
  v_hash := encode(sha256(convert_to((jsonb_build_array(p_id,p_version,p_supplier,p_date,p_reference,
    p_evidence_type,p_evidence_base64,p_note,p_deviation,p_items)
    || CASE WHEN v_occasional IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_occasional) END)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  SELECT current_version INTO v_current FROM djm.procurement_requests WHERE id=p_id FOR UPDATE;
  SELECT * INTO v_terms FROM djm.procurement_versions WHERE request_id=p_id AND version=v_current;
  IF v_terms.request_id IS NULL OR NOT (v_owner OR v_terms.buyer_id IS NOT DISTINCT FROM v_actor) THEN
    RAISE EXCEPTION 'Pembelian ini hanya untuk petugas yang ditugaskan.' USING ERRCODE='42501';
  END IF;
  IF v_current IS DISTINCT FROM p_version OR v_terms.status<>'approved'
    OR EXISTS (SELECT 1 FROM djm.purchases WHERE procurement_request_id=p_id) THEN
    RAISE EXCEPTION 'Pembelian memerlukan versi ACC yang berlaku dan belum direalisasikan.' USING ERRCODE='DJ051';
  END IF;
  IF p_date IS NULL OR p_date<(v_terms.decided_at AT TIME ZONE 'Asia/Jakarta')::date
    OR p_date>(now() AT TIME ZONE 'Asia/Jakarta')::date OR length(coalesce(p_reference,''))>200
    OR length(coalesce(p_note,''))>1000 OR length(coalesce(p_deviation,''))>1000
    OR (p_evidence_type IS NULL)<>(p_evidence_base64 IS NULL)
    OR (nullif(btrim(p_reference),'') IS NULL AND p_evidence_base64 IS NULL)
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Tanggal, bukti pembelian, atau baris pembelian belum valid.' USING ERRCODE='22023';
  END IF;
  IF v_terms.supplier_id IS NOT NULL AND v_terms.supplier_id IS DISTINCT FROM p_supplier THEN
    RAISE EXCEPTION 'Perubahan supplier memerlukan revisi pengajuan dan ACC Owner.' USING ERRCODE='DJ052';
  END IF;
  IF v_occasional IS NOT NULL THEN
    IF p_supplier IS NOT NULL OR length(v_occasional)>160 OR v_occasional ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'Periksa nama penjual aktual atau pilih supplier terdaftar.' USING ERRCODE='22023';
    END IF;
    v_supplier:=v_occasional;
  ELSE
    SELECT name INTO v_supplier FROM djm.suppliers WHERE id=p_supplier AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Supplier aktif tidak ditemukan.' USING ERRCODE='22023'; END IF;
  END IF;
  IF p_evidence_base64 IS NOT NULL THEN
    v_bytes := decode(p_evidence_base64,'base64');
    IF octet_length(v_bytes)>2097152 OR NOT (CASE p_evidence_type
      WHEN 'application/pdf' THEN substring(v_bytes FROM 1 FOR 5)=decode('255044462d','hex')
      WHEN 'image/jpeg' THEN substring(v_bytes FROM 1 FOR 3)=decode('ffd8ff','hex')
      WHEN 'image/png' THEN substring(v_bytes FROM 1 FOR 8)=decode('89504e470d0a1a0a','hex')
      ELSE false END) THEN
      RAISE EXCEPTION 'Pilih lampiran PDF, JPEG, atau PNG yang valid, maksimal 2 MB.' USING ERRCODE='22023';
    END IF;
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS x(item_id uuid,qty numeric,unit_price numeric)
    LEFT JOIN djm.procurement_items i ON i.id=x.item_id AND i.request_id=p_id AND i.version=p_version
    LEFT JOIN djm.spareparts s ON s.id=i.sparepart_id
    WHERE i.id IS NULL OR s.unit IS DISTINCT FROM i.unit OR x.qty IS NULL OR NOT (x.qty>0 AND x.qty<10000000000000)
      OR x.qty<>round(x.qty,3) OR x.unit_price IS NULL OR NOT (x.unit_price>=0 AND x.unit_price<10000000000000000)
      OR x.unit_price<>round(x.unit_price,2)
  ) OR (SELECT count(DISTINCT x.item_id) FROM jsonb_to_recordset(p_items) AS x(item_id uuid))<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Baris pembelian, satuan, jumlah atau harga tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT sum(round(x.qty*x.unit_price,2)) INTO v_total
  FROM jsonb_to_recordset(p_items) AS x(qty numeric,unit_price numeric);
  IF v_total>v_terms.budget OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS x(item_id uuid,qty numeric)
    JOIN djm.procurement_items i ON i.id=x.item_id WHERE x.qty>i.qty
  ) THEN
    RAISE EXCEPTION 'Jumlah atau nilai melampaui ACC. Revisi pengajuan dan minta ACC Owner.' USING ERRCODE='DJ052';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM djm.procurement_items i
    LEFT JOIN jsonb_to_recordset(p_items) AS x(item_id uuid,qty numeric) ON x.item_id=i.id
    WHERE i.request_id=p_id AND i.version=p_version AND i.qty IS DISTINCT FROM x.qty
  ) OR (v_terms.estimated_amount IS NOT NULL AND v_total<>v_terms.estimated_amount)
  INTO v_deviation;
  IF v_deviation AND nullif(btrim(p_deviation),'') IS NULL THEN
    RAISE EXCEPTION 'Jelaskan selisih jumlah atau nilai dari pengajuan.' USING ERRCODE='DJ053';
  END IF;

  -- Lock catalogue units in the same order as the receipt ledger writes.
  PERFORM s.id FROM djm.spareparts s JOIN djm.procurement_items i ON i.sparepart_id=s.id
  JOIN jsonb_to_recordset(p_items) AS x(item_id uuid) ON x.item_id=i.id ORDER BY s.id FOR SHARE OF s;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS x(item_id uuid)
    JOIN djm.procurement_items i ON i.id=x.item_id JOIN djm.spareparts s ON s.id=i.sparepart_id WHERE s.unit<>i.unit) THEN
    RAISE EXCEPTION 'Satuan sparepart berubah. Revisi pengajuan.' USING ERRCODE='DJ051';
  END IF;
  INSERT INTO djm.purchases(id,purchase_number,supplier_id,procurement_supplier_name,purchase_kind,service_order_id,
    status,purchased_on,supplier_reference,note,created_by,posted_at,procurement_request_id,procurement_version,buyer_id,
    deviation_note,evidence_type,evidence_data)
  SELECT v_id,'PB-'||r.request_number,p_supplier,v_supplier,
    CASE WHEN v_terms.service_order_id IS NULL THEN 'restock' ELSE 'direct_for_service' END,v_terms.service_order_id,
    'posted',p_date,nullif(btrim(p_reference),''),nullif(btrim(p_note),''),v_actor,clock_timestamp(),p_id,p_version,v_actor,
    nullif(btrim(p_deviation),''),p_evidence_type,v_bytes FROM djm.procurement_requests r WHERE r.id=p_id;
  INSERT INTO djm.purchase_lines(purchase_id,line_type,sparepart_id,description,qty,cost_unit,procurement_item_id)
  SELECT v_id,'part',i.sparepart_id,i.name,x.qty,x.unit_price,i.id
  FROM jsonb_to_recordset(p_items) AS x(item_id uuid,qty numeric,unit_price numeric)
  JOIN djm.procurement_items i ON i.id=x.item_id;
  RETURN djm.procurement_finish(v_actor,v_command,p_key,v_hash,v_id,'procurement_purchase_recorded');
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_procurement_pkb_vehicle(p_number text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (
    SELECT jsonb_build_object('model_id',m.id,'vehicle_name',concat_ws(' ',coalesce(b.name,v.make),coalesce(m.name,v.model)),
      'year',v.production_year,'configuration_id',v.vehicle_configuration_id)
    FROM djm.service_orders s JOIN djm.vehicles v ON v.id=s.vehicle_id
    LEFT JOIN djm.vehicle_models m ON m.id=v.model_id
    LEFT JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE s.order_number=nullif(btrim(p_number),'')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_procurement(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_actor uuid := auth.uid();
  v_request djm.procurement_requests;
  v_terms djm.procurement_versions;
  v_purchase djm.purchases;
  v_finance boolean;
BEGIN
  SELECT * INTO v_request FROM djm.procurement_requests WHERE id=p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_terms FROM djm.procurement_versions WHERE request_id=p_id AND version=v_request.current_version;
  SELECT * INTO v_purchase FROM djm.purchases WHERE procurement_request_id=p_id;
  IF NOT (v_owner OR coalesce(v_actor IN (v_request.created_by,v_terms.submitted_by,v_terms.buyer_id,
    v_terms.receiver_id,v_purchase.buyer_id),false)) THEN RETURN NULL; END IF;
  v_finance := v_owner OR CASE WHEN v_purchase.id IS NULL THEN
    coalesce(v_actor IN (v_terms.submitted_by,v_terms.buyer_id),false) ELSE v_purchase.buyer_id=v_actor END;

  RETURN jsonb_build_object(
    'id',p_id,'number','PR-'||v_request.request_number,'created_at',v_request.created_at,
    'requester',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_request.created_by),
    'version',v_terms.version,'decision',v_terms.status,'status',djm.procurement_status(v_terms.status,v_purchase.id),
    'supplier_id',v_terms.supplier_id,'supplier',v_terms.supplier_name,
    'pkb',(SELECT jsonb_build_object('id',id,'number',order_number) FROM djm.service_orders WHERE id=v_terms.service_order_id),
    'reason',v_terms.reason,'note',CASE WHEN v_finance THEN v_terms.note END,
    'estimated',CASE WHEN v_finance THEN v_terms.estimated_amount::text END,
    'budget',CASE WHEN v_owner OR (v_purchase.id IS NULL AND v_terms.buyer_id=v_actor)
      OR v_purchase.buyer_id=v_actor THEN v_terms.budget::text END,
    'buyer_id',v_terms.buyer_id,'receiver_id',v_terms.receiver_id,
    'buyer',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_terms.buyer_id),
    'receiver',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_terms.receiver_id),
    'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_terms.decided_by),
    'decided_at',v_terms.decided_at,'decision_note',CASE WHEN v_finance OR
      (v_terms.status='rejected' AND v_actor=v_request.created_by) THEN v_terms.decision_note END,
    'can_decide',v_owner AND v_terms.status='pending',
    'can_revise',v_purchase.id IS NULL AND (v_owner OR v_actor IN (v_request.created_by,v_terms.submitted_by)
      OR v_terms.buyer_id IS NOT DISTINCT FROM v_actor),
    'can_buy',v_purchase.id IS NULL AND v_terms.status='approved' AND (v_owner OR v_terms.buyer_id IS NOT DISTINCT FROM v_actor),
    'can_receive',v_purchase.id IS NOT NULL AND v_purchase.status='posted'
      AND (v_owner OR v_terms.receiver_id IS NOT DISTINCT FROM v_actor)
      AND EXISTS (SELECT 1 FROM djm.procurement_progress g WHERE g.purchase_id=v_purchase.id AND g.outstanding>0),
    'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'sparepart_id',i.sparepart_id,'name',i.name,
      'sku',i.sku,'variant',i.variant,'unit',i.unit,'whole_quantity',djm.is_packaged_oil(s.category),'requested',i.qty::text,'purchase_line_id',l.id,'purchased',g.qty::text,
      'received',g.received::text,'outstanding',g.outstanding::text,
      'rack',nullif(concat_ws(' · ',rl.code,nullif(btrim(rl.description),'')),''),
      'unit_price',CASE WHEN v_finance THEN l.cost_unit::text END,'amount',CASE WHEN v_finance THEN l.amount::text END)
      ORDER BY i.name,i.sku,i.id),'[]'::jsonb)
      FROM djm.procurement_items i JOIN djm.spareparts s ON s.id=i.sparepart_id
      LEFT JOIN djm.rack_locations rl ON rl.id=s.rack_id
      LEFT JOIN djm.purchase_lines l ON l.procurement_item_id=i.id AND l.purchase_id=v_purchase.id
      LEFT JOIN djm.procurement_progress g ON g.id=l.id WHERE i.request_id=p_id AND i.version=v_terms.version),
    'purchase',CASE WHEN v_purchase.id IS NOT NULL THEN jsonb_build_object('id',v_purchase.id,'number',v_purchase.purchase_number,
      'supplier',v_purchase.procurement_supplier_name,'date',v_purchase.purchased_on,
      'receiving_revision',v_purchase.receiving_revision,
      'buyer',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_purchase.buyer_id),
      'total',CASE WHEN v_finance THEN (SELECT sum(amount)::text FROM djm.purchase_lines WHERE purchase_id=v_purchase.id) END,
      'has_evidence',v_finance AND v_purchase.evidence_type IS NOT NULL,
      'reference',CASE WHEN v_finance THEN v_purchase.supplier_reference END,
      'note',CASE WHEN v_finance THEN v_purchase.note END,'deviation',CASE WHEN v_finance THEN v_purchase.deviation_note END) END,
    'receipts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number','GR-'||r.receipt_number,'at',r.received_at,
      'receiver',s.full_name,'note',r.note,'items',(SELECT jsonb_agg(jsonb_build_object('id',l.id,
        'sparepart_id',pl.sparepart_id,'name',pl.description,'sku',i.sku,'variant',i.variant,'unit',i.unit,'qty',l.qty::text,'rack',l.rack_label) ORDER BY pl.description,l.id)
        FROM djm.goods_receipt_lines l JOIN djm.purchase_lines pl ON pl.id=l.purchase_line_id
        JOIN djm.procurement_items i ON i.id=pl.procurement_item_id WHERE l.receipt_id=r.id))
      ORDER BY r.receipt_number DESC),'[]'::jsonb)
      FROM djm.goods_receipts r JOIN djm.staff_profiles s ON s.user_id=r.received_by WHERE r.purchase_id=v_purchase.id),
    'versions',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',x.version,'decision',x.status,
      'submitted_at',x.submitted_at,'submitted_by',s.full_name,'decided_at',x.decided_at,'decided_by',d.full_name,
      'decision_note',CASE WHEN v_owner OR x.submitted_by=v_actor OR x.buyer_id=v_actor
        THEN x.decision_note END,'budget',CASE WHEN v_owner THEN x.budget::text END,
      'items',(SELECT jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'sku',i.sku,'variant',i.variant,'unit',i.unit,'qty',i.qty::text) ORDER BY i.name,i.id)
        FROM djm.procurement_items i WHERE (i.request_id,i.version)=(x.request_id,x.version)))
      ORDER BY x.version DESC),'[]'::jsonb)
      FROM djm.procurement_versions x JOIN djm.staff_profiles s ON s.user_id=x.submitted_by
      LEFT JOIN djm.staff_profiles d ON d.user_id=x.decided_by WHERE x.request_id=p_id AND x.version<v_terms.version)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_issue_pkb_estimate(
  p_pkb_id uuid,p_job_id uuid,p_expected_job_version integer,p_previous_id uuid,p_request_key uuid,
  p_channel text,p_configuration_id uuid,p_lines jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='issue_pkb_estimate';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_expected_job_version,p_previous_id,p_channel,p_configuration_id,p_lines));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_previous uuid;
  v_vehicle djm.vehicles; v_quote uuid; v_version integer; v_line record; v_row uuid; v_anchor uuid;
  v_service djm.service_catalog; v_part djm.spareparts; v_price numeric; v_pricing jsonb;
  v_reference jsonb; v_verified_fit boolean; v_unit text; v_label text; v_total numeric; v_at timestamptz;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF p_channel IS NULL OR p_channel NOT IN ('whatsapp','phone','in_person','other') OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Kanal dan baris penawaran wajib.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric)
    WHERE kind NOT IN ('labor','part') OR kind IS NULL OR ref IS NULL OR qty IS NULL OR qty<=0
      OR qty>=1e13 OR qty<>round(qty,3) OR (kind='labor' AND qty<>1)
      OR expected_price IS NULL OR expected_price<0 OR expected_price>=1e16 OR expected_price<>round(expected_price,2)
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid)
    GROUP BY kind,CASE WHEN kind='part' THEN ref END HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'Periksa item, kuantitas dan harga penawaran.' USING ERRCODE='22023'; END IF;

  v_order:=djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  SELECT id INTO v_previous FROM djm.estimate_versions WHERE workshop_job_id=v_job.id AND status<>'superseded';
  IF v_job.row_version IS DISTINCT FROM p_expected_job_version OR v_previous IS DISTINCT FROM p_previous_id THEN
    RAISE EXCEPTION 'Pekerjaan atau penawaran sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF v_previous IS NULL AND v_job.estimate_line_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pekerjaan sudah memiliki kaitan penawaran historis.' USING ERRCODE='DJ075';
  END IF;

  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id FOR SHARE;
  IF p_configuration_id IS DISTINCT FROM v_vehicle.vehicle_configuration_id THEN
    RAISE EXCEPTION 'Konfigurasi kendaraan berubah. Muat ulang PKB.' USING ERRCODE = 'DJ076';
  END IF;
  PERFORM 1 FROM djm.vehicle_configurations WHERE id = p_configuration_id FOR SHARE;

  IF EXISTS (
    SELECT 1 FROM djm.pkb_issued_quantities(v_job.id) issued
    LEFT JOIN jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric)
      ON x.kind='part' AND x.ref=issued.sparepart_id
    WHERE issued.net_qty>coalesce(x.qty,0)
  ) THEN
    RAISE EXCEPTION 'Retur fisik harus dicatat sebelum mengganti atau mengurangi part yang sudah keluar.' USING ERRCODE='DJ077';
  END IF;

  v_at:=clock_timestamp();
  SELECT coalesce(max(version_no),0)+1 INTO v_version FROM djm.estimate_versions WHERE service_order_id=p_pkb_id;
  IF v_previous IS NOT NULL THEN UPDATE djm.estimate_versions SET status='superseded' WHERE id=v_previous; END IF;
  INSERT INTO djm.estimate_versions(service_order_id,version_no,workshop_job_id,vehicle_configuration_id,status,sent_at,sent_channel,created_by)
    VALUES(p_pkb_id,v_version,v_job.id,p_configuration_id,'sent',v_at,p_channel,v_actor) RETURNING id INTO v_quote;

  -- Ordered catalog locks give a consistent price and avoid competing opposite-order reservations.
  FOR v_line IN SELECT * FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric,fitment_confirmed boolean)
    ORDER BY kind,ref
  LOOP
    IF v_line.kind='labor' THEN
      SELECT * INTO v_service FROM djm.service_catalog WHERE id=v_line.ref AND is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jasa aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_pricing:=public.djm_resolve_service_tariff(v_service.id,v_vehicle.model_id,v_vehicle.vehicle_configuration_id);
      v_price:=(v_pricing->>'tariff')::numeric;
      v_reference:=v_pricing->'pricing_reference'||jsonb_build_object('source',v_pricing->>'source');
      v_unit:='jasa'; v_label:=v_service.name;
    ELSE
      SELECT * INTO v_part FROM djm.spareparts WHERE id=v_line.ref AND active AND master_status='active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'SKU aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_price:=CASE WHEN v_part.price_set_at IS NOT NULL THEN v_part.selling_price END;
      v_verified_fit:=djm.sparepart_fits_configuration(v_part.id,p_configuration_id);
      IF NOT v_verified_fit AND v_line.fitment_confirmed IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Konfirmasi kecocokan SKU ini pada PKB.' USING ERRCODE='DJ079';
      END IF;
      v_reference:=jsonb_build_object('sku',v_part.sku,'part_number',v_part.part_number,
        'brand',(SELECT name FROM djm.part_brands WHERE id=v_part.brand_id),'pricing_version',v_part.price_version,
        'verified_fit',v_verified_fit);
      IF NOT v_verified_fit THEN
        v_reference:=v_reference||jsonb_build_object('pkb_fitment_confirmation',
          djm.pkb_fitment_vehicle_scope(v_vehicle)||jsonb_build_object('actor_id',v_actor,'at',v_at));
      END IF;
      v_unit:=v_part.unit; v_label:=v_part.name;
    END IF;
    IF v_price IS NULL THEN RAISE EXCEPTION 'Harga perlu ditetapkan Owner.' USING ERRCODE='DJ070'; END IF;
    IF v_price IS DISTINCT FROM v_line.expected_price THEN RAISE EXCEPTION 'Harga resmi berubah.' USING ERRCODE='40001'; END IF;
    INSERT INTO djm.estimate_lines(estimate_id,item_type,description,sparepart_id,service_catalog_id,qty,unit_price,quoted_unit,quoted_reference)
    VALUES(v_quote,v_line.kind,v_label,CASE WHEN v_line.kind='part' THEN v_line.ref END,
      CASE WHEN v_line.kind='labor' THEN v_line.ref END,v_line.qty,v_price,v_unit,v_reference) RETURNING id INTO v_row;
    v_anchor:=coalesce(v_anchor,v_row);
  END LOOP;

  SELECT sum(line_total) INTO v_total FROM djm.estimate_lines WHERE estimate_id=v_quote;
  UPDATE djm.estimate_versions SET total_estimate=v_total WHERE id=v_quote;
  UPDATE djm.service_jobs SET estimate_line_id=v_anchor,row_version=row_version+1 WHERE id=v_job.id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_estimate_issued','estimate',v_quote,jsonb_build_object('pkb_id',p_pkb_id,'job_id',p_job_id,
    'previous_id',v_previous,'version',v_version,'channel',p_channel,'vehicle_configuration_id',p_configuration_id,'total',v_total));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_quote,'version',v_version));
END;
$$;

CREATE FUNCTION public.djm_post_pkb_stock(
  p_pkb_id uuid,p_line_id uuid,p_original_issue_id uuid,p_request_key uuid,
  p_quantity numeric,p_stock_revision bigint,p_note text,p_fitment_confirmed boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='post_pkb_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_line_id,p_original_issue_id,trim_scale(p_quantity),p_stock_revision,p_note)
    || CASE WHEN p_fitment_confirmed IS TRUE THEN '[true]'::jsonb ELSE '[]'::jsonb END);
  v_result jsonb; v_quote djm.estimate_versions; v_line djm.estimate_lines; v_job djm.service_jobs;
  v_original djm.pkb_stock_events; v_available numeric; v_revision bigint; v_limit numeric;
  v_id uuid:=gen_random_uuid(); v_move uuid; v_note text:=nullif(btrim(p_note),'');
  v_vehicle djm.vehicles; v_needs_fitment boolean:=false;
  v_return boolean:=p_original_issue_id IS NOT NULL;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_quantity IS NULL OR p_quantity<=0 OR p_quantity>=1e13 OR p_quantity<>round(p_quantity,3) OR
    p_stock_revision IS NULL OR p_stock_revision<0 OR length(v_note)>500 OR (v_return AND v_note IS NULL) THEN
    RAISE EXCEPTION 'Periksa kuantitas aktual, revisi stok, dan catatan retur.' USING ERRCODE='22023';
  END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id,v_return);
  SELECT l.* INTO v_line FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
  WHERE l.id=p_line_id AND l.item_type='part' AND l.sparepart_id IS NOT NULL
    AND e.service_order_id=p_pkb_id AND e.workshop_job_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item sparepart tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT v_quote FROM djm.estimate_versions WHERE id=v_line.estimate_id;
  SELECT * INTO STRICT v_job FROM djm.service_jobs WHERE id=v_quote.workshop_job_id AND service_order_id=p_pkb_id;
  IF v_return THEN
    SELECT * INTO v_original FROM djm.pkb_stock_events WHERE id=p_original_issue_id AND line_id=v_line.id AND original_issue_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pengeluaran asal tidak ditemukan.' USING ERRCODE='P0002'; END IF;
    SELECT v_original.qty-coalesce(sum(qty),0) INTO v_limit FROM djm.pkb_stock_events WHERE original_issue_id=v_original.id;
  ELSE
    IF v_job.status='completed' OR v_quote.status NOT IN ('accepted','sent')
      OR djm.pkb_work_approval(p_pkb_id,v_job.id,v_job.estimate_line_id) IS NULL
      OR NOT EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions WHERE line_id=v_line.id AND outcome='approved') THEN
      RAISE EXCEPTION 'Item dan pekerjaan harus disetujui pelanggan.' USING ERRCODE='DJ071';
    END IF;
    PERFORM 1 FROM djm.spareparts WHERE id=v_line.sparepart_id AND unit=v_line.quoted_unit FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Satuan SKU tidak lagi cocok dengan versi penawaran.' USING ERRCODE='DJ073'; END IF;
    IF EXISTS (SELECT 1 FROM djm.invoices i JOIN djm.invoice_lines l ON l.invoice_id=i.id
      JOIN djm.stock_movements m ON m.source_table='invoice_lines' AND m.source_id=l.id
      WHERE i.service_order_id=p_pkb_id AND m.sparepart_id=v_line.sparepart_id AND m.movement_type='service_out') THEN
      RAISE EXCEPTION 'SKU ini sudah memiliki pengeluaran historis dari tagihan PKB.' USING ERRCODE='DJ078';
    END IF;
    SELECT v.* INTO STRICT v_vehicle FROM djm.service_orders s
      JOIN djm.vehicles v ON v.id=s.vehicle_id WHERE s.id=p_pkb_id FOR SHARE OF v;
    v_needs_fitment:=NOT djm.pkb_part_fitment_confirmed(v_line,v_vehicle);
    IF v_needs_fitment AND p_fitment_confirmed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Konfirmasi kecocokan SKU sebelum barang keluar.' USING ERRCODE='DJ079';
    END IF;
    v_limit:=v_line.qty-coalesce((SELECT net_qty FROM djm.pkb_issued_quantities(v_job.id)
      WHERE sparepart_id=v_line.sparepart_id),0);
  END IF;
  IF p_quantity>v_limit THEN RAISE EXCEPTION 'Kuantitas melebihi sisa yang diizinkan.' USING ERRCODE='DJ072'; END IF;
  SELECT on_hand,revision INTO v_available,v_revision FROM djm.stock_balances WHERE sparepart_id=v_line.sparepart_id FOR UPDATE;
  IF coalesce(v_revision,0)<>p_stock_revision THEN RAISE EXCEPTION 'Stok berubah sejak dibuka.' USING ERRCODE='40001'; END IF;
  IF NOT v_return AND p_quantity>coalesce(v_available,0) THEN RAISE EXCEPTION 'Stok fisik tidak mencukupi.' USING ERRCODE='DJ073'; END IF;

  v_move:=djm.apply_stock_delta(v_line.sparepart_id,CASE WHEN v_return THEN p_quantity ELSE -p_quantity END,
    CASE WHEN v_return THEN 'return_in' ELSE 'service_out' END,'pkb_stock_events',v_id,'pkb-stock:'||v_id,v_actor,v_note);
  INSERT INTO djm.pkb_stock_events(id,line_id,original_issue_id,movement_id,qty,recorded_by,recorded_at,note,mechanics)
  VALUES(v_id,v_line.id,p_original_issue_id,v_move,p_quantity,v_actor,clock_timestamp(),v_note,
    CASE WHEN v_job.task_mechanics_defined THEN djm.workshop_mechanic_snapshot(djm.workshop_job_mechanic_ids(v_job.id))
      ELSE coalesce((SELECT jsonb_build_array(jsonb_build_object('id',m.id,'name',m.name))
        FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id=a.mechanic_id WHERE a.id=v_job.mechanic_assignment_id),'[]') END);
  IF v_needs_fitment THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'pkb_issue_fitment_confirmed','pkb_stock_event',v_id,jsonb_build_object(
      'pkb_id',p_pkb_id,'line_id',p_line_id,'sparepart_id',v_line.sparepart_id)||djm.pkb_fitment_vehicle_scope(v_vehicle));
  END IF;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_id,'movement_id',v_move));
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_pkb_estimation(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order djm.service_orders; v_vehicle djm.vehicles;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_order FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id;

  RETURN jsonb_build_object('pkb_id',p_pkb_id,'vehicle_id',v_order.vehicle_id,'brand_id',v_vehicle.brand_id,
    'model_id',v_vehicle.model_id,'year',v_vehicle.production_year,
    'configuration',djm.registered_vehicle_configuration(v_vehicle.vehicle_configuration_id),
    'can_write',v_order.current_status NOT IN ('completed','cancelled'),'jobs',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',j.id,'description',j.description,'status',j.status,'version',j.row_version,
      'legacy_quote',j.estimate_line_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id),
      'work_approved',djm.pkb_work_approval(p_pkb_id,j.id,j.estimate_line_id) IS NOT NULL,
      'mechanics',CASE WHEN j.task_mechanics_defined THEN djm.workshop_mechanic_snapshot(djm.workshop_job_mechanic_ids(j.id))
        ELSE coalesce((SELECT jsonb_build_array(jsonb_build_object('id',m.id,'name',m.name))
          FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id=a.mechanic_id WHERE a.id=j.mechanic_assignment_id),'[]') END,
      'quotes',coalesce(q.quotes,'[]'::jsonb),'issues',coalesce(i.issues,'[]'::jsonb)
    ) ORDER BY j.created_at,j.id)
    FROM djm.service_jobs j
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',e.id,'version',e.version_no,'status',e.status,
        'sent_at',e.sent_at,'channel',e.sent_channel,'total',e.total_estimate::text,
        'configuration_id',e.vehicle_configuration_id,'lines',(
          SELECT jsonb_agg(jsonb_build_object('id',l.id,'kind',l.item_type,'reference_id',coalesce(l.sparepart_id,l.service_catalog_id),
            'label',l.description,'qty',l.qty::text,'unit',l.quoted_unit,'price',l.unit_price::text,'amount',l.line_total::text,
            'sku',l.quoted_reference->>'sku','brand',l.quoted_reference->>'brand','part_number',l.quoted_reference->>'part_number',
            'verified_fit',coalesce((l.quoted_reference->>'verified_fit')::boolean,false)
              AND (e.status='superseded' OR djm.sparepart_fits_configuration(l.sparepart_id,e.vehicle_configuration_id)),
            'context_fitment_confirmed',l.quoted_reference ? 'pkb_fitment_confirmation',
            'requires_issue_fitment',l.sparepart_id IS NOT NULL AND NOT djm.pkb_part_fitment_confirmed(l,v_vehicle),
            'whole_quantity',djm.is_packaged_oil(p.category),
            'decision',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('outcome',d.outcome,'channel',d.channel,
              'confirmed_at',d.confirmed_at,'evidence_reference',d.evidence_reference,'actor',staff.full_name) END,
            'stock',CASE WHEN e.status<>'superseded' AND l.sparepart_id IS NOT NULL THEN
              jsonb_build_object('physical',coalesce(b.on_hand,0)::text,'available',coalesce(b.on_hand,0)::text,
                'revision',coalesce(b.revision,0)::text,'rack',concat_ws(' · ',r.code,nullif(btrim(r.description),'')),
                'issued',coalesce(net.net_qty,0)::text,'remaining',greatest(0,l.qty-coalesce(net.net_qty,0))::text)
            END
          ) ORDER BY l.item_type,l.description,l.id)
          FROM djm.estimate_lines l
          LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
          LEFT JOIN djm.staff_profiles staff ON staff.user_id=d.recorded_by
          LEFT JOIN djm.stock_balances b ON b.sparepart_id=l.sparepart_id
          LEFT JOIN djm.spareparts p ON p.id=l.sparepart_id
          LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
          LEFT JOIN djm.pkb_issued_quantities(j.id) net ON net.sparepart_id=l.sparepart_id
          WHERE l.estimate_id=e.id
        )) ORDER BY e.version_no DESC) quotes
      FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id
    ) q ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'sku',l.quoted_reference->>'sku',
        'label',l.description,'unit',l.quoted_unit,'whole_quantity',djm.is_packaged_oil(p.category),'qty',s.qty::text,'at',s.recorded_at,'actor',staff.full_name,
        'stock_revision',coalesce(b.revision,0)::text,'returnable',(s.qty-coalesce(ret.qty,0))::text,
        'returns',coalesce(ret.events,'[]'::jsonb)
      ) ORDER BY s.recorded_at DESC,s.id) issues
      FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
      JOIN djm.pkb_stock_events s ON s.line_id=l.id AND s.original_issue_id IS NULL
      LEFT JOIN djm.staff_profiles staff ON staff.user_id=s.recorded_by
      LEFT JOIN djm.spareparts p ON p.id=l.sparepart_id
      LEFT JOIN djm.stock_balances b ON b.sparepart_id=l.sparepart_id
      LEFT JOIN LATERAL (
        SELECT sum(z.qty) qty,jsonb_agg(jsonb_build_object('id',z.id,'qty',z.qty::text,'at',z.recorded_at,'note',z.note,
          'actor',person.full_name) ORDER BY z.recorded_at,z.id) events
        FROM djm.pkb_stock_events z LEFT JOIN djm.staff_profiles person ON person.user_id=z.recorded_by WHERE z.original_issue_id=s.id
      ) ret ON true
      WHERE e.workshop_job_id=j.id
    ) i ON true
    WHERE j.service_order_id=p_pkb_id
  ),'[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_record_procurement_purchase(
  p_key uuid,p_id uuid,p_version integer,p_supplier uuid,p_date date,p_reference text,
  p_evidence_type text,p_evidence_base64 text,p_note text,p_deviation text,p_items jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
  SELECT public.djm_record_procurement_purchase(p_key,p_id,p_version,p_supplier,p_date,p_reference,
    p_evidence_type,p_evidence_base64,p_note,p_deviation,p_items,NULL::text)
$$;

CREATE OR REPLACE FUNCTION public.djm_post_pkb_stock(
  p_pkb_id uuid,p_line_id uuid,p_original_issue_id uuid,p_request_key uuid,
  p_quantity numeric,p_stock_revision bigint,p_note text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
  SELECT public.djm_post_pkb_stock(p_pkb_id,p_line_id,p_original_issue_id,p_request_key,p_quantity,p_stock_revision,p_note,false)
$$;

REVOKE ALL ON FUNCTION public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb,text),
  public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb,text),
  public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
