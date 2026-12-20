-- INV-05 / INV-06. Review candidate after Inventory 035.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE djm.procurement_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  created_by uuid NOT NULL REFERENCES djm.staff_profiles(user_id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  current_version integer NOT NULL DEFAULT 1 CHECK (current_version>0)
);

CREATE TABLE djm.procurement_versions (
  request_id uuid NOT NULL REFERENCES djm.procurement_requests(id),
  version integer NOT NULL CHECK (version>0),
  supplier_id uuid REFERENCES djm.suppliers(id),
  supplier_name text,
  service_order_id uuid REFERENCES djm.service_orders(id),
  reason text NOT NULL,
  note text,
  estimated_amount numeric(18,2),
  submitted_by uuid NOT NULL REFERENCES djm.staff_profiles(user_id),
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by uuid REFERENCES djm.staff_profiles(user_id),
  decided_at timestamptz,
  decision_note text,
  budget numeric(18,2),
  buyer_id uuid REFERENCES djm.staff_profiles(user_id),
  receiver_id uuid REFERENCES djm.staff_profiles(user_id),
  PRIMARY KEY (request_id,version),
  CHECK ((status='pending')=(decided_by IS NULL) AND (decided_by IS NULL)=(decided_at IS NULL)),
  CHECK ((status='approved')=(budget IS NOT NULL AND buyer_id IS NOT NULL AND receiver_id IS NOT NULL))
);

CREATE TABLE djm.procurement_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  version integer NOT NULL,
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id),
  name text NOT NULL,
  sku text NOT NULL,
  unit text NOT NULL,
  qty numeric(16,3) NOT NULL CHECK (qty>0),
  UNIQUE (request_id,version,sparepart_id),
  FOREIGN KEY (request_id,version) REFERENCES djm.procurement_versions(request_id,version)
);

ALTER TABLE djm.purchases
  ADD COLUMN procurement_request_id uuid UNIQUE,
  ADD COLUMN procurement_version integer,
  ADD COLUMN buyer_id uuid REFERENCES djm.staff_profiles(user_id),
  ADD COLUMN procurement_supplier_name text,
  ADD COLUMN deviation_note text,
  ADD COLUMN receiving_revision integer NOT NULL DEFAULT 0 CHECK (receiving_revision>=0),
  ADD COLUMN evidence_type text,
  ADD COLUMN evidence_data bytea,
  ADD FOREIGN KEY (procurement_request_id,procurement_version) REFERENCES djm.procurement_versions(request_id,version) MATCH FULL,
  ADD CHECK ((evidence_type IS NULL)=(evidence_data IS NULL));

ALTER TABLE djm.purchase_lines
  ADD COLUMN procurement_item_id uuid UNIQUE REFERENCES djm.procurement_items(id);

CREATE TABLE djm.goods_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  purchase_id uuid NOT NULL REFERENCES djm.purchases(id),
  received_by uuid NOT NULL REFERENCES djm.staff_profiles(user_id),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  note text
);
CREATE INDEX goods_receipts_purchase_idx ON djm.goods_receipts(purchase_id,receipt_number);

CREATE TABLE djm.goods_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES djm.goods_receipts(id),
  purchase_line_id uuid NOT NULL REFERENCES djm.purchase_lines(id),
  qty numeric(16,3) NOT NULL CHECK (qty>0),
  rack_id uuid REFERENCES djm.rack_locations(id),
  rack_label text,
  UNIQUE (receipt_id,purchase_line_id)
);
CREATE INDEX goods_receipt_lines_purchase_line_idx ON djm.goods_receipt_lines(purchase_line_id);

ALTER TABLE djm.procurement_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.procurement_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.procurement_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.goods_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.goods_receipt_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.procurement_requests,djm.procurement_versions,djm.procurement_items,djm.goods_receipts,djm.goods_receipt_lines
  FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE djm.procurement_requests_request_number_seq,djm.goods_receipts_receipt_number_seq
  FROM PUBLIC,anon,authenticated;

-- Inventory 035 audit found no legitimate callers. Keep definitions and historical data intact.
REVOKE EXECUTE ON FUNCTION public.djm_post_purchase(uuid), public.djm_submit_invoice(uuid)
  FROM PUBLIC,anon,authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    REVOKE EXECUTE ON FUNCTION public.djm_post_purchase(uuid),public.djm_submit_invoice(uuid) FROM service_role;
  END IF;
END;
$$;

CREATE FUNCTION djm.procurement_finish(p_actor uuid,p_command text,p_key uuid,p_hash text,p_entity uuid,p_event text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_result jsonb := jsonb_build_object('id',p_entity);
BEGIN
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
  VALUES(p_actor,p_event,'procurement',p_entity,jsonb_build_object('command_key',p_key));
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',p_hash,'result',v_result),
    completed_at=clock_timestamp()
  WHERE actor_user_id=p_actor AND command_name=p_command AND request_key=p_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION djm.procurement_decide(
  p_request uuid,p_version integer,p_actor uuid,p_approve boolean,p_budget numeric,p_buyer uuid,p_receiver uuid,p_note text
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_approve IS NULL OR length(coalesce(p_note,''))>1000 OR (NOT p_approve AND nullif(btrim(p_note),'') IS NULL) THEN
    RAISE EXCEPTION 'Keputusan atau alasan belum valid.' USING ERRCODE='22023';
  END IF;
  IF p_approve AND (p_budget IS NULL OR NOT (p_budget>=0 AND p_budget<10000000000000000)
    OR p_budget<>round(p_budget,2) OR (SELECT count(*) FROM djm.staff_profiles
      WHERE user_id IN (p_buyer,p_receiver) AND is_active) <> CASE WHEN p_buyer=p_receiver THEN 1 ELSE 2 END
    OR p_buyer IS NULL OR p_receiver IS NULL) THEN
    RAISE EXCEPTION 'Isi batas anggaran, pembeli dan penerima aktif.' USING ERRCODE='22023';
  END IF;
  UPDATE djm.procurement_versions SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    decided_by=p_actor,decided_at=clock_timestamp(),decision_note=nullif(btrim(p_note),''),
    budget=CASE WHEN p_approve THEN p_budget END,buyer_id=CASE WHEN p_approve THEN p_buyer END,
    receiver_id=CASE WHEN p_approve THEN p_receiver END
  WHERE request_id=p_request AND version=p_version AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Versi pengadaan sudah diputuskan.' USING ERRCODE='DJ051'; END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
  VALUES(p_actor,CASE WHEN p_approve THEN 'procurement_approved' ELSE 'procurement_rejected' END,
    'procurement',p_request,jsonb_build_object('version',p_version,'budget',CASE WHEN p_approve THEN p_budget END,
      'buyer_id',CASE WHEN p_approve THEN p_buyer END,'receiver_id',CASE WHEN p_approve THEN p_receiver END,'note',p_note));
END;
$$;

CREATE FUNCTION public.djm_save_procurement_request(
  p_key uuid,p_id uuid,p_expected_version integer,p_supplier uuid,p_pkb_number text,p_reason text,
  p_note text,p_estimate numeric,p_items jsonb,p_authorization jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_actor uuid := auth.uid();
  v_command constant text := 'save_procurement_request';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_id,p_expected_version,p_supplier,p_pkb_number,
    p_reason,p_note,p_estimate,p_items,p_authorization)::text,'UTF8')),'hex');
  v_result jsonb;
  v_id uuid;
  v_version integer := 1;
  v_request djm.procurement_requests;
  v_previous djm.procurement_versions;
  v_supplier text;
  v_pkb uuid;
BEGIN
  IF p_authorization IS NOT NULL AND NOT v_owner THEN
    RAISE EXCEPTION 'ACC hanya dapat dicatat oleh Owner.' USING ERRCODE='42501';
  END IF;
  v_result := djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF nullif(btrim(p_reason),'') IS NULL OR length(p_reason)>500 OR length(coalesce(p_note,''))>1000
    OR (p_estimate IS NOT NULL AND (NOT (p_estimate>=0 AND p_estimate<10000000000000000) OR p_estimate<>round(p_estimate,2)))
    OR (p_id IS NULL)<>(p_expected_version IS NULL)
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Pengajuan pembelian belum valid.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS x(sparepart_id uuid,qty numeric,unit text)
    LEFT JOIN djm.spareparts s ON s.id=x.sparepart_id
    WHERE s.id IS NULL OR coalesce(s.master_status,'active')<>'active' OR NOT s.active OR x.unit IS DISTINCT FROM s.unit
      OR x.qty IS NULL OR NOT (x.qty>0 AND x.qty<10000000000000) OR x.qty<>round(x.qty,3)
  ) OR (SELECT count(DISTINCT x.sparepart_id) FROM jsonb_to_recordset(p_items) AS x(sparepart_id uuid))<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Pilih 1–50 sparepart aktif yang berbeda dengan jumlah dan satuan yang valid.' USING ERRCODE='22023';
  END IF;
  IF p_supplier IS NOT NULL THEN
    SELECT name INTO v_supplier FROM djm.suppliers WHERE id=p_supplier AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Supplier aktif tidak ditemukan.' USING ERRCODE='22023'; END IF;
  END IF;
  IF nullif(btrim(p_pkb_number),'') IS NOT NULL THEN
    SELECT id INTO v_pkb FROM djm.service_orders WHERE order_number=btrim(p_pkb_number);
    IF NOT FOUND THEN RAISE EXCEPTION 'Nomor PKB tidak ditemukan.' USING ERRCODE='22023'; END IF;
  END IF;

  IF p_id IS NULL THEN
    IF v_owner AND p_authorization IS NULL THEN
      RAISE EXCEPTION 'Isi otorisasi untuk pengajuan Owner.' USING ERRCODE='22023';
    END IF;
    INSERT INTO djm.procurement_requests(created_by) VALUES(v_actor) RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_request FROM djm.procurement_requests WHERE id=p_id FOR UPDATE;
    SELECT * INTO v_previous FROM djm.procurement_versions
      WHERE request_id=v_request.id AND version=v_request.current_version;
    IF v_request.id IS NULL OR NOT (v_owner OR v_request.created_by=v_actor OR v_previous.submitted_by=v_actor
      OR v_previous.buyer_id IS NOT DISTINCT FROM v_actor) THEN
      RAISE EXCEPTION 'Pengajuan ini tidak dapat diubah.' USING ERRCODE='42501';
    END IF;
    IF v_request.current_version<>p_expected_version OR EXISTS (SELECT 1 FROM djm.purchases WHERE procurement_request_id=p_id) THEN
      RAISE EXCEPTION 'Versi pengadaan berubah atau pembelian sudah dicatat.' USING ERRCODE='DJ051';
    END IF;
    v_id := v_request.id;
    v_version := v_request.current_version+1;
    UPDATE djm.procurement_requests SET current_version=v_version WHERE id=v_id;
  END IF;
  INSERT INTO djm.procurement_versions(request_id,version,supplier_id,supplier_name,service_order_id,reason,note,estimated_amount,submitted_by)
  VALUES(v_id,v_version,p_supplier,v_supplier,v_pkb,btrim(p_reason),nullif(btrim(p_note),''),p_estimate,v_actor);
  INSERT INTO djm.procurement_items(request_id,version,sparepart_id,name,sku,unit,qty)
  SELECT v_id,v_version,s.id,s.name,s.sku,s.unit,x.qty
  FROM jsonb_to_recordset(p_items) AS x(sparepart_id uuid,qty numeric,unit text)
  JOIN djm.spareparts s ON s.id=x.sparepart_id
  WHERE coalesce(s.master_status,'active')='active' AND s.active AND x.unit=s.unit;
  IF (SELECT count(*) FROM djm.procurement_items WHERE request_id=v_id AND version=v_version)<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Katalog berubah saat pengajuan disimpan.' USING ERRCODE='DJ051';
  END IF;
  IF p_authorization IS NOT NULL THEN
    PERFORM djm.procurement_decide(v_id,v_version,v_actor,true,(p_authorization->>'budget')::numeric,
      (p_authorization->>'buyer_id')::uuid,(p_authorization->>'receiver_id')::uuid,p_authorization->>'note');
  END IF;
  RETURN djm.procurement_finish(v_actor,v_command,p_key,v_hash,v_id,
    CASE WHEN v_version=1 THEN 'procurement_requested' ELSE 'procurement_revised' END);
END;
$$;

CREATE FUNCTION public.djm_decide_procurement(
  p_key uuid,p_id uuid,p_version integer,p_approve boolean,p_budget numeric,p_buyer uuid,p_receiver uuid,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'decide_procurement';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_id,p_version,p_approve,p_budget,p_buyer,p_receiver,p_note)::text,'UTF8')),'hex');
  v_result jsonb;
  v_current integer;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_result := djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  SELECT current_version INTO v_current FROM djm.procurement_requests WHERE id=p_id FOR UPDATE;
  IF v_current IS NULL OR v_current IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'Versi pengadaan berubah.' USING ERRCODE='DJ051';
  END IF;
  PERFORM djm.procurement_decide(p_id,p_version,v_actor,p_approve,p_budget,p_buyer,p_receiver,p_note);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',jsonb_build_object('id',p_id)),
    completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_key;
  RETURN jsonb_build_object('id',p_id);
END;
$$;

CREATE FUNCTION public.djm_record_procurement_purchase(
  p_key uuid,p_id uuid,p_version integer,p_supplier uuid,p_date date,p_reference text,
  p_evidence_type text,p_evidence_base64 text,p_note text,p_deviation text,p_items jsonb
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
  v_bytes bytea;
  v_total numeric;
  v_deviation boolean;
BEGIN
  IF length(coalesce(p_evidence_base64,''))>2796204 THEN
    RAISE EXCEPTION 'Lampiran maksimal 2 MB.' USING ERRCODE='22023';
  END IF;
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_id,p_version,p_supplier,p_date,p_reference,
    p_evidence_type,p_evidence_base64,p_note,p_deviation,p_items)::text,'UTF8')),'hex');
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
  SELECT name INTO v_supplier FROM djm.suppliers WHERE id=p_supplier AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Supplier aktif tidak ditemukan.' USING ERRCODE='22023'; END IF;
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

CREATE FUNCTION public.djm_receive_procurement_goods(p_key uuid,p_id uuid,p_purchase uuid,p_revision integer,p_items jsonb,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_actor uuid := auth.uid();
  v_command constant text := 'receive_procurement_goods';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_id,p_purchase,p_revision,p_items,p_note)::text,'UTF8')),'hex');
  v_result jsonb;
  v_receipt uuid;
  v_line uuid;
  v_terms djm.procurement_versions;
  v_revision integer;
  v_item record;
BEGIN
  v_result := djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  -- This lock serializes the outstanding check across all receipts for this purchase.
  SELECT v.* INTO v_terms FROM djm.purchases p JOIN djm.procurement_versions v
    ON (v.request_id,v.version)=(p.procurement_request_id,p.procurement_version)
  WHERE p.id=p_purchase AND p.procurement_request_id=p_id AND p.status='posted' AND v.status='approved' FOR UPDATE OF p;
  IF v_terms.request_id IS NULL OR NOT (v_owner OR v_terms.receiver_id IS NOT DISTINCT FROM v_actor) THEN
    RAISE EXCEPTION 'Penerimaan memerlukan pembelian berizin dan petugas penerima.' USING ERRCODE='42501';
  END IF;
  SELECT receiving_revision INTO STRICT v_revision FROM djm.purchases WHERE id=p_purchase;
  IF v_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Penerimaan berubah sejak formulir dibuka. Periksa sisa dan riwayat.' USING ERRCODE='DJ055';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR length(coalesce(p_note,''))>1000 THEN
    RAISE EXCEPTION 'Data penerimaan belum valid.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS x(purchase_line_id uuid,qty numeric)
    LEFT JOIN djm.purchase_lines l ON l.id=x.purchase_line_id AND l.purchase_id=p_purchase
    WHERE l.id IS NULL OR x.qty IS NULL OR NOT (x.qty>0 AND x.qty<10000000000000) OR x.qty<>round(x.qty,3)
  ) OR (SELECT count(DISTINCT x.purchase_line_id) FROM jsonb_to_recordset(p_items) AS x(purchase_line_id uuid))<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Pilih baris pembelian dan jumlah aktual yang valid.' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS x(purchase_line_id uuid,qty numeric)
    JOIN djm.purchase_lines l ON l.id=x.purchase_line_id
    WHERE x.qty+coalesce((SELECT sum(grl.qty) FROM djm.goods_receipt_lines grl WHERE grl.purchase_line_id=l.id),0)>l.qty
  ) THEN
    RAISE EXCEPTION 'Jumlah diterima melebihi sisa pembelian. Muat ulang sebelum mencoba lagi.' USING ERRCODE='DJ054';
  END IF;
  -- Advance the locked row version so stricter transaction isolation cannot reuse a stale snapshot.
  UPDATE djm.purchases SET receiving_revision=receiving_revision+1 WHERE id=p_purchase;
  PERFORM s.id FROM djm.spareparts s JOIN djm.purchase_lines l ON l.sparepart_id=s.id
  JOIN jsonb_to_recordset(p_items) AS x(purchase_line_id uuid) ON x.purchase_line_id=l.id ORDER BY s.id FOR NO KEY UPDATE OF s;
  INSERT INTO djm.goods_receipts(purchase_id,received_by,note) VALUES(p_purchase,v_actor,nullif(btrim(p_note),''))
    RETURNING id INTO v_receipt;

  FOR v_item IN
    SELECT l.id,l.sparepart_id,x.qty,s.rack_id,concat_ws(' · ',r.code,nullif(btrim(r.description),'')) AS rack_label
    FROM jsonb_to_recordset(p_items) AS x(purchase_line_id uuid,qty numeric)
    JOIN djm.purchase_lines l ON l.id=x.purchase_line_id JOIN djm.spareparts s ON s.id=l.sparepart_id
    LEFT JOIN djm.rack_locations r ON r.id=s.rack_id ORDER BY s.id
  LOOP
    INSERT INTO djm.goods_receipt_lines(receipt_id,purchase_line_id,qty,rack_id,rack_label)
    VALUES(v_receipt,v_item.id,v_item.qty,v_item.rack_id,nullif(v_item.rack_label,'')) RETURNING id INTO v_line;
    PERFORM djm.apply_stock_delta(v_item.sparepart_id,v_item.qty,'purchase_in','goods_receipt_lines',v_line,
      'goods-receipt-in:'||v_line::text,v_actor,'Penerimaan barang aktual');
  END LOOP;
  RETURN djm.procurement_finish(v_actor,v_command,p_key,v_hash,v_receipt,'procurement_goods_received');
END;
$$;


CREATE VIEW djm.procurement_progress AS
SELECT l.id,l.purchase_id,l.qty,coalesce(sum(g.qty),0) AS received,l.qty-coalesce(sum(g.qty),0) AS outstanding
FROM djm.purchase_lines l LEFT JOIN djm.goods_receipt_lines g ON g.purchase_line_id=l.id
WHERE l.procurement_item_id IS NOT NULL
GROUP BY l.id;
REVOKE ALL ON djm.procurement_progress FROM PUBLIC,anon,authenticated;

CREATE FUNCTION djm.procurement_status(p_decision text,p_purchase uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_purchase IS NULL THEN p_decision
    WHEN NOT EXISTS (SELECT 1 FROM djm.procurement_progress g WHERE g.purchase_id=p_purchase AND g.outstanding>0) THEN 'received'
    WHEN EXISTS (SELECT 1 FROM djm.goods_receipts r WHERE r.purchase_id=p_purchase) THEN 'partial'
    ELSE 'purchased' END;
$$;

CREATE FUNCTION public.djm_list_procurements(p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_actor uuid := auth.uid(); v_result jsonb;
BEGIN
  IF p_offset IS NULL OR p_offset<0 THEN RAISE EXCEPTION 'Posisi daftar tidak valid.' USING ERRCODE='22023'; END IF;
  WITH page AS (
    SELECT r.id,r.request_number,'PR-'||r.request_number AS number,r.created_at,v.reason,s.full_name AS requester,
      coalesce(p.procurement_supplier_name,v.supplier_name) AS supplier,djm.procurement_status(v.status,p.id) AS status
    FROM djm.procurement_requests r JOIN djm.procurement_versions v ON (v.request_id,v.version)=(r.id,r.current_version)
    JOIN djm.staff_profiles s ON s.user_id=r.created_by
    LEFT JOIN djm.purchases p ON p.procurement_request_id=r.id
    WHERE v_owner OR v_actor IN (r.created_by,v.submitted_by,v.buyer_id,v.receiver_id,p.buyer_id)
    ORDER BY r.request_number DESC LIMIT 31 OFFSET p_offset
  )
  SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(q)-'request_number' ORDER BY q.request_number DESC)
    FROM (SELECT * FROM page ORDER BY request_number DESC LIMIT 30) q),'[]'::jsonb),
    'has_more',(SELECT count(*)>30 FROM page)) INTO v_result;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_list_procurement_staff() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',user_id,'name',full_name) ORDER BY full_name,user_id),'[]'::jsonb)
    FROM djm.staff_profiles WHERE is_active);
END;
$$;

CREATE FUNCTION public.djm_get_procurement(p_id uuid) RETURNS jsonb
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
      'sku',i.sku,'unit',i.unit,'requested',i.qty::text,'purchase_line_id',l.id,'purchased',g.qty::text,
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
        'sparepart_id',pl.sparepart_id,'name',pl.description,'unit',i.unit,'qty',l.qty::text,'rack',l.rack_label) ORDER BY pl.description,l.id)
        FROM djm.goods_receipt_lines l JOIN djm.purchase_lines pl ON pl.id=l.purchase_line_id
        JOIN djm.procurement_items i ON i.id=pl.procurement_item_id WHERE l.receipt_id=r.id))
      ORDER BY r.receipt_number DESC),'[]'::jsonb)
      FROM djm.goods_receipts r JOIN djm.staff_profiles s ON s.user_id=r.received_by WHERE r.purchase_id=v_purchase.id),
    'versions',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',x.version,'decision',x.status,
      'submitted_at',x.submitted_at,'submitted_by',s.full_name,'decided_at',x.decided_at,'decided_by',d.full_name,
      'decision_note',CASE WHEN v_owner OR x.submitted_by=v_actor OR x.buyer_id=v_actor
        THEN x.decision_note END,'budget',CASE WHEN v_owner THEN x.budget::text END,
      'items',(SELECT jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'unit',i.unit,'qty',i.qty::text) ORDER BY i.name,i.id)
        FROM djm.procurement_items i WHERE (i.request_id,i.version)=(x.request_id,x.version)))
      ORDER BY x.version DESC),'[]'::jsonb)
      FROM djm.procurement_versions x JOIN djm.staff_profiles s ON s.user_id=x.submitted_by
      LEFT JOIN djm.staff_profiles d ON d.user_id=x.decided_by WHERE x.request_id=p_id AND x.version<v_terms.version)
  );
END;
$$;

CREATE FUNCTION public.djm_get_procurement_evidence(p_purchase uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_result jsonb;
BEGIN
  SELECT jsonb_build_object('type',evidence_type,'data',encode(evidence_data,'base64')) INTO v_result
  FROM djm.purchases WHERE id=p_purchase AND procurement_request_id IS NOT NULL AND evidence_type IS NOT NULL
    AND (v_owner OR buyer_id=auth.uid());
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION djm.procurement_finish(uuid,text,uuid,text,uuid,text),
  djm.procurement_decide(uuid,integer,uuid,boolean,numeric,uuid,uuid,text),djm.procurement_status(text,uuid)
  FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_save_procurement_request(uuid,uuid,integer,uuid,text,text,text,numeric,jsonb,jsonb),
  public.djm_decide_procurement(uuid,uuid,integer,boolean,numeric,uuid,uuid,text),
  public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb),
  public.djm_receive_procurement_goods(uuid,uuid,uuid,integer,jsonb,text),public.djm_list_procurements(integer),
  public.djm_list_procurement_staff(),public.djm_get_procurement(uuid),public.djm_get_procurement_evidence(uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_save_procurement_request(uuid,uuid,integer,uuid,text,text,text,numeric,jsonb,jsonb),
  public.djm_decide_procurement(uuid,uuid,integer,boolean,numeric,uuid,uuid,text),
  public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb),
  public.djm_receive_procurement_goods(uuid,uuid,uuid,integer,jsonb,text),public.djm_list_procurements(integer),
  public.djm_list_procurement_staff(),public.djm_get_procurement(uuid),public.djm_get_procurement_evidence(uuid)
  TO authenticated;

-- Extend the existing operational history projection with the receipt document number.

CREATE OR REPLACE FUNCTION public.djm_get_inventory_stock(
  p_sparepart_id uuid, p_before_at timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_part djm.spareparts;
  v_balance djm.stock_balances;
  v_history jsonb;
  v_more boolean;
BEGIN
  IF (p_before_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Posisi riwayat stok tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_balance FROM djm.stock_balances WHERE sparepart_id=v_part.id;

  WITH batch AS (
    SELECT m.id,m.movement_type,m.qty_delta,m.balance_before,m.balance_after,m.source_table,m.source_id,
      m.note,m.actor_user_id,m.created_at
    FROM djm.stock_movements m
    WHERE m.sparepart_id=v_part.id
      AND (p_before_at IS NULL OR (m.created_at,m.id)<(p_before_at,p_before_id))
    ORDER BY m.created_at DESC,m.id DESC
    LIMIT 31
  ), page AS (
    SELECT * FROM batch ORDER BY created_at DESC,id DESC LIMIT 30
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.id,'type',m.movement_type,'delta',m.qty_delta::text,'balance_before',m.balance_before::text,
      'balance_after',m.balance_after::text,'source_table',m.source_table,'source_id',m.source_id,
      'source_number',coalesce(o.opname_number,p.purchase_number,i.invoice_number,'GR-'||gr.receipt_number),
      'reason',m.note,'actor',s.full_name,'created_at',m.created_at
    ) ORDER BY m.created_at DESC,m.id DESC),'[]'::jsonb), (SELECT count(*)>30 FROM batch)
  INTO v_history,v_more
  FROM page m
  LEFT JOIN djm.staff_profiles s ON s.user_id=m.actor_user_id
  LEFT JOIN djm.stock_opname_lines ol ON m.source_table='stock_opname_lines' AND ol.id=m.source_id
  LEFT JOIN djm.stock_opnames o ON o.id=ol.opname_id
  LEFT JOIN djm.purchase_lines pl ON m.source_table='purchase_lines' AND pl.id=m.source_id
  LEFT JOIN djm.purchases p ON p.id=pl.purchase_id
  LEFT JOIN djm.invoice_lines il ON m.source_table='invoice_lines' AND il.id=m.source_id
  LEFT JOIN djm.invoices i ON i.id=il.invoice_id
  LEFT JOIN djm.goods_receipt_lines grl ON m.source_table='goods_receipt_lines' AND grl.id=m.source_id
  LEFT JOIN djm.goods_receipts gr ON gr.id=grl.receipt_id;

  RETURN djm.inventory_catalog_fields(v_part) || jsonb_build_object(
    'id',v_part.id,'name',v_part.name,'sku',v_part.sku,'unit',v_part.unit,'category',v_part.category,
    'physical_stock',coalesce(v_balance.on_hand,0)::text,
    'opname_revision',CASE WHEN v_owner AND v_part.unit ~ '[^[:space:]]'
      AND NOT djm.sparepart_opening_eligible(v_part.id,v_balance.on_hand)
      THEN v_balance.revision::text END,
    'movements',v_history,'has_more',v_more);
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
