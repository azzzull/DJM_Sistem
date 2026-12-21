-- KANDIDAT 054 · Pengadaan disederhanakan dan status Menunggu sparepart.
-- STATUS: kandidat. Bergantung pada 036, 042, 044, 045, 049/050. Jangan dijalankan ke produksi tanpa izin eksplisit.
--
-- Disetujui pengguna 21 Desember 2026:
--  * Barang non-stok tetap ACC Owner terpisah, tetapi cukup harga jual (batas anggaran opsional).
--    Admin mengisi cara pengadaan (beli langsung / pesan-inden), harga beli perkiraan, dan usulan harga jual.
--    Barang yang ditambahkan Owner langsung disetujui. Pembelian dapat sekaligus mencatat pemasangan.
--  * Pesan/inden: aksi 'order' menandai barang dipesan; PKB otomatis "Menunggu sparepart" (waiting_parts)
--    sampai barang dibeli/dipasang atau dibatalkan. Hal yang sama untuk pengadaan sparepart yang terkait PKB
--    dan sudah di-ACC tetapi belum diterima lengkap.
--  * Pengadaan sparepart: penugasan petugas pembelian/penerimaan dan batas anggaran opsional.
--    NULL = semua Owner dan Admin aktif boleh mencatat pembelian dan penerimaan; tanpa batas nilai.
-- Hanya Owner yang dapat ACC (tetap ditegakkan di RPC).
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. Skema additive.
ALTER TABLE djm.pkb_non_stock_items
  ADD COLUMN sourcing text NOT NULL DEFAULT 'direct' CHECK (sourcing IN ('direct','order')),
  ADD COLUMN proposed_cost numeric(18,2) CHECK (proposed_cost>=0),
  ADD COLUMN eta date,
  ADD COLUMN ordered_at timestamptz,
  ADD COLUMN ordered_by uuid REFERENCES auth.users(id),
  ADD CHECK ((ordered_at IS NULL)=(ordered_by IS NULL));

DO $do$
DECLARE v_name text;
BEGIN
  SELECT conname INTO STRICT v_name FROM pg_constraint
  WHERE conrelid='djm.procurement_versions'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%buyer_id IS NOT NULL%receiver_id IS NOT NULL%';
  EXECUTE format('ALTER TABLE djm.procurement_versions DROP CONSTRAINT %I',v_name);
END
$do$;
ALTER TABLE djm.procurement_versions ADD CONSTRAINT procurement_versions_decision_terms
  CHECK (status='approved' OR (budget IS NULL AND buyer_id IS NULL AND receiver_id IS NULL));

-- 2. Fungsi yang diganti (signature sama).
CREATE OR REPLACE FUNCTION djm.procurement_decide(
  p_request uuid,p_version integer,p_actor uuid,p_approve boolean,p_budget numeric,p_buyer uuid,p_receiver uuid,p_note text
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_approve IS NULL OR length(coalesce(p_note,''))>1000 OR (NOT p_approve AND nullif(btrim(p_note),'') IS NULL) THEN
    RAISE EXCEPTION 'Keputusan atau alasan belum valid.' USING ERRCODE='22023';
  END IF;
  -- 054: batas anggaran dan petugas opsional. NULL = tanpa batas / semua Owner dan Admin aktif.
  IF p_approve AND ((p_budget IS NOT NULL AND (NOT (p_budget>=0 AND p_budget<10000000000000000) OR p_budget<>round(p_budget,2)))
    OR (p_buyer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM djm.staff_profiles WHERE user_id=p_buyer AND is_active))
    OR (p_receiver IS NOT NULL AND NOT EXISTS (SELECT 1 FROM djm.staff_profiles WHERE user_id=p_receiver AND is_active))) THEN
    RAISE EXCEPTION 'Batas anggaran atau petugas tidak valid.' USING ERRCODE='22023';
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

CREATE OR REPLACE FUNCTION public.djm_record_procurement_purchase(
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
  IF v_terms.request_id IS NULL OR NOT (v_owner OR v_terms.buyer_id IS NULL OR v_terms.buyer_id=v_actor) THEN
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
  IF (v_terms.budget IS NOT NULL AND v_total>v_terms.budget) OR EXISTS (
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

CREATE OR REPLACE FUNCTION public.djm_receive_procurement_goods(p_key uuid,p_id uuid,p_purchase uuid,p_revision integer,p_items jsonb,p_note text)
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
  IF v_terms.request_id IS NULL OR NOT (v_owner OR v_terms.receiver_id IS NULL OR v_terms.receiver_id=v_actor) THEN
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

CREATE OR REPLACE FUNCTION public.djm_list_procurements(p_offset integer DEFAULT 0) RETURNS jsonb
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
    WHERE v_owner OR v.buyer_id IS NULL OR v.receiver_id IS NULL OR v_actor IN (r.created_by,v.submitted_by,v.buyer_id,v.receiver_id,p.buyer_id)
    ORDER BY r.request_number DESC LIMIT 31 OFFSET p_offset
  )
  SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(q)-'request_number' ORDER BY q.request_number DESC)
    FROM (SELECT * FROM page ORDER BY request_number DESC LIMIT 30) q),'[]'::jsonb),
    'has_more',(SELECT count(*)>30 FROM page)) INTO v_result;
  RETURN v_result;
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
  v_open boolean;
BEGIN
  SELECT * INTO v_request FROM djm.procurement_requests WHERE id=p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_terms FROM djm.procurement_versions WHERE request_id=p_id AND version=v_request.current_version;
  SELECT * INTO v_purchase FROM djm.purchases WHERE procurement_request_id=p_id;
  v_open := v_terms.buyer_id IS NULL OR v_terms.receiver_id IS NULL;
  IF NOT (v_owner OR v_open OR coalesce(v_actor IN (v_request.created_by,v_terms.submitted_by,v_terms.buyer_id,
    v_terms.receiver_id,v_purchase.buyer_id),false)) THEN RETURN NULL; END IF;
  -- 054: tanpa penugasan, Admin boleh melihat modal (AGENTS: Admin boleh melihat cost).
  v_finance := v_owner OR v_open OR CASE WHEN v_purchase.id IS NULL THEN
    coalesce(v_actor IN (v_terms.submitted_by,v_terms.buyer_id),false) ELSE v_purchase.buyer_id=v_actor END;

  RETURN jsonb_build_object(
    'id',p_id,'number','PR-'||v_request.request_number,'created_at',v_request.created_at,
    'requester',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_request.created_by),
    'version',v_terms.version,'decision',v_terms.status,'status',djm.procurement_status(v_terms.status,v_purchase.id),
    'supplier_id',v_terms.supplier_id,'supplier',v_terms.supplier_name,
    'pkb',(SELECT jsonb_build_object('id',id,'number',order_number) FROM djm.service_orders WHERE id=v_terms.service_order_id),
    'reason',v_terms.reason,'note',CASE WHEN v_finance THEN v_terms.note END,
    'estimated',CASE WHEN v_finance THEN v_terms.estimated_amount::text END,
    'budget',CASE WHEN v_owner OR v_open OR (v_purchase.id IS NULL AND v_terms.buyer_id=v_actor)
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
    'can_buy',v_purchase.id IS NULL AND v_terms.status='approved' AND (v_owner OR v_terms.buyer_id IS NULL OR v_terms.buyer_id=v_actor),
    'can_receive',v_purchase.id IS NOT NULL AND v_purchase.status='posted'
      AND (v_owner OR v_terms.receiver_id IS NULL OR v_terms.receiver_id=v_actor)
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

CREATE OR REPLACE FUNCTION public.djm_save_pkb_non_stock(
  p_pkb_id uuid,p_job_id uuid,p_id uuid,p_version integer,p_key uuid,p_action text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='save_pkb_non_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_id,p_version,p_action,p_data));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_item djm.pkb_non_stock_items;
  v_id uuid; v_role text; v_note text; v_label text; v_unit text; v_qty numeric;
  v_proposed numeric; v_pcost numeric; v_sourcing text; v_eta date; v_install boolean; v_price numeric; v_budget numeric; v_cost numeric; v_refund numeric; v_seller text; v_ref text; v_date date;
  v_today date:=(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  v_role:=djm.require_staff();
  IF p_action IN ('authorize','adjust_budget','adjust_price','adjust_cost') AND v_role<>'owner' THEN RAISE EXCEPTION 'ACC hanya oleh Owner.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_action IS NULL OR p_action NOT IN ('add','authorize','adjust_budget','adjust_price','adjust_cost','order','buy','install','cancel','return')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR (p_action='add')<>(p_id IS NULL AND p_version IS NULL)
    OR (p_id IS NULL)<>(p_version IS NULL) THEN
    RAISE EXCEPTION 'Data barang non-stok tidak valid.' USING ERRCODE='22023';
  END IF;
  v_order:=djm.pkb_lock_order(p_pkb_id,p_action IN ('cancel','return'));
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_item FROM djm.pkb_non_stock_items WHERE id=p_id AND job_id=p_job_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Barang non-stok tidak ditemukan pada pekerjaan ini.' USING ERRCODE='P0002'; END IF;
    IF v_item.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Barang non-stok sudah berubah.' USING ERRCODE='40001'; END IF;
  END IF;
  v_note:=nullif(btrim(p_data->>'note'),'');
  IF length(v_note)>500 THEN RAISE EXCEPTION 'Catatan maksimal 500 karakter.' USING ERRCODE='22023'; END IF;

  CASE p_action
    WHEN 'add' THEN
      IF v_job.estimate_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM djm.estimate_versions WHERE workshop_job_id=p_job_id) THEN
        RAISE EXCEPTION 'Pekerjaan memakai penawaran historis.' USING ERRCODE='DJ075';
      END IF;
      v_label:=nullif(btrim(p_data->>'label'),''); v_unit:=nullif(btrim(p_data->>'unit'),''); v_qty:=(p_data->>'qty')::numeric;
      IF v_label IS NULL OR length(v_label)>160 OR v_unit IS NULL OR length(v_unit)>24
        OR NOT coalesce(v_qty>0 AND v_qty<1e13 AND v_qty=round(v_qty,3),false) THEN
        RAISE EXCEPTION 'Isi nama, satuan dan jumlah barang.' USING ERRCODE='22023';
      END IF;
      v_proposed:=nullif(btrim(coalesce(p_data->>'proposed_price','')),'')::numeric;
      IF v_proposed IS NOT NULL AND NOT (v_proposed>=0 AND v_proposed<1e16 AND v_proposed=round(v_proposed,2)
        AND round(v_proposed*v_qty,2)<1e16) THEN
        RAISE EXCEPTION 'Usulan harga tidak valid.' USING ERRCODE='22023';
      END IF;
      -- 054: cara pengadaan, harga beli perkiraan, dan perkiraan datang (pesanan/inden).
      v_sourcing:=coalesce(nullif(btrim(p_data->>'sourcing'),''),'direct');
      v_pcost:=nullif(btrim(coalesce(p_data->>'proposed_cost','')),'')::numeric;
      v_eta:=nullif(btrim(coalesce(p_data->>'eta','')),'')::date;
      IF v_sourcing NOT IN ('direct','order') OR (v_pcost IS NOT NULL AND NOT (v_pcost>=0 AND v_pcost<1e16 AND v_pcost=round(v_pcost,2)
        AND round(v_pcost*v_qty,2)<1e16)) OR (v_eta IS NOT NULL AND (v_sourcing<>'order' OR NOT isfinite(v_eta) OR v_eta<v_today)) THEN
        RAISE EXCEPTION 'Periksa cara pengadaan, harga beli, atau perkiraan datang.' USING ERRCODE='22023';
      END IF;
      IF v_role='owner' THEN
        -- Owner tidak perlu menunggu ACC dirinya sendiri: harga jual wajib dan langsung disetujui.
        IF v_proposed IS NULL OR (v_proposed=0 AND v_note IS NULL) THEN
          RAISE EXCEPTION 'Isi harga jual (dan alasan bila gratis).' USING ERRCODE='22023';
        END IF;
        INSERT INTO djm.pkb_non_stock_items(job_id,label,unit,qty,proposed_price,proposed_cost,sourcing,eta,created_by,
          state,selling_price,authorized_at,authorized_by)
          VALUES(p_job_id,v_label,v_unit,v_qty,v_proposed,v_pcost,v_sourcing,v_eta,v_actor,
          'authorized',v_proposed,clock_timestamp(),v_actor) RETURNING id INTO v_id;
      ELSE
        INSERT INTO djm.pkb_non_stock_items(job_id,label,unit,qty,proposed_price,proposed_cost,sourcing,eta,created_by)
          VALUES(p_job_id,v_label,v_unit,v_qty,v_proposed,v_pcost,v_sourcing,v_eta,v_actor) RETURNING id INTO v_id;
      END IF;
    WHEN 'authorize' THEN
      -- 054: batas anggaran opsional (NULL = tanpa batas).
      v_price:=(p_data->>'selling_price')::numeric; v_budget:=nullif(btrim(coalesce(p_data->>'budget','')),'')::numeric;
      IF NOT coalesce(v_price>=0 AND v_price<1e16 AND v_price=round(v_price,2) AND round(v_price*v_item.qty,2)<1e16,false)
        OR (v_budget IS NOT NULL AND NOT (v_budget>=0 AND v_budget<1e16 AND v_budget=round(v_budget,2)))
        OR (v_price=0 AND v_note IS NULL) THEN
        RAISE EXCEPTION 'Isi harga jual dan alasan bila gratis.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET state='authorized',selling_price=v_price,budget=v_budget,authorized_at=clock_timestamp(),
        authorized_by=v_actor,version=version+1 WHERE id=p_id AND state='proposed' RETURNING id INTO v_id;
    WHEN 'adjust_budget' THEN
      v_budget:=(p_data->>'budget')::numeric;
      IF v_note IS NULL OR NOT coalesce(v_budget>=0 AND v_budget<1e16 AND v_budget=round(v_budget,2),false) THEN
        RAISE EXCEPTION 'Isi batas anggaran baru dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET budget=v_budget,version=version+1
        WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
    WHEN 'adjust_price' THEN
      v_price:=(p_data->>'selling_price')::numeric;
      IF v_note IS NULL OR NOT coalesce(v_price>=0 AND v_price<1e16 AND v_price=round(v_price,2)
        AND round(v_price*v_item.qty,2)<1e16,false) THEN
        RAISE EXCEPTION 'Isi harga jual baru dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET selling_price=v_price,version=version+1
        WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
    WHEN 'adjust_cost' THEN
      v_cost:=(p_data->>'unit_cost')::numeric;
      IF v_note IS NULL OR NOT coalesce(v_cost>=0 AND v_cost<1e16 AND v_cost=round(v_cost,2)
        AND (v_item.budget IS NULL OR round(v_cost*v_item.qty,2)<=v_item.budget),false) THEN
        RAISE EXCEPTION 'Isi harga beli aktual baru dalam batas anggaran dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET unit_cost=v_cost,version=version+1
        WHERE id=p_id AND state IN ('purchased','installed') RETURNING id INTO v_id;
    WHEN 'order', 'buy', 'install' THEN
      IF NOT EXISTS (SELECT 1 FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
        JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
        WHERE l.non_stock_item_id=p_id AND e.workshop_job_id=p_job_id AND e.status IN ('sent','accepted')) THEN
        RAISE EXCEPTION 'Catat ACC pelanggan atas item pada penawaran aktif.' USING ERRCODE='DJ087';
      END IF;
      IF p_action='order' THEN
        -- 054: barang dipesan/inden; PKB menjadi Menunggu sparepart sampai dibeli atau dibatalkan.
        v_seller:=nullif(btrim(p_data->>'seller'),''); v_eta:=nullif(btrim(coalesce(p_data->>'eta','')),'')::date;
        IF length(v_seller)>160 OR (v_eta IS NOT NULL AND (NOT isfinite(v_eta) OR v_eta<v_today)) THEN
          RAISE EXCEPTION 'Periksa penjual atau perkiraan datang.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET ordered_at=clock_timestamp(),ordered_by=v_actor,seller=coalesce(v_seller,seller),
          eta=coalesce(v_eta,eta),version=version+1 WHERE id=p_id AND state='authorized' AND ordered_at IS NULL RETURNING id INTO v_id;
      ELSIF p_action='buy' THEN
        v_install:=coalesce((p_data->>'install')::boolean,false);
        IF v_install AND v_job.status<>'in_progress' THEN
          RAISE EXCEPTION 'Mulai pekerjaan sebelum mencatat pemasangan.' USING ERRCODE='DJ087';
        END IF;
        v_cost:=(p_data->>'unit_cost')::numeric; v_seller:=nullif(btrim(p_data->>'seller'),'');
        v_ref:=nullif(btrim(p_data->>'reference'),''); v_date:=(p_data->>'date')::date;
        IF NOT coalesce(v_cost>=0 AND v_cost<1e16 AND v_cost=round(v_cost,2) AND (v_item.budget IS NULL OR round(v_cost*v_item.qty,2)<=v_item.budget),false)
          OR v_seller IS NULL OR length(v_seller)>160 OR length(v_ref)>100 OR v_date IS NULL
          OR NOT isfinite(v_date) OR v_date>v_today OR v_date<greatest((v_item.authorized_at AT TIME ZONE 'Asia/Jakarta')::date,
            (SELECT (max(a.created_at) AT TIME ZONE 'Asia/Jakarta')::date FROM djm.audit_logs a
             WHERE a.entity_type='pkb_non_stock_item' AND a.entity_id=v_item.id AND a.action='pkb_non_stock_adjust_budget')) THEN
          RAISE EXCEPTION 'Periksa penjual, tanggal dan biaya aktual terhadap ACC Owner.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET state=CASE WHEN v_install THEN 'installed' ELSE 'purchased' END,
          installed_at=CASE WHEN v_install THEN clock_timestamp() END,seller=v_seller,purchase_reference=v_ref,purchase_date=v_date,
          unit_cost=v_cost,version=version+1 WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
      ELSE
        UPDATE djm.pkb_non_stock_items SET state='installed',installed_at=clock_timestamp(),version=version+1
          WHERE id=p_id AND state='purchased' AND v_job.status='in_progress' RETURNING id INTO v_id;
      END IF;
    WHEN 'cancel', 'return' THEN
      IF v_note IS NULL THEN RAISE EXCEPTION 'Isi alasan pembatalan atau retur.' USING ERRCODE='22023'; END IF;
      IF p_action='cancel' THEN
        UPDATE djm.pkb_non_stock_items SET state='cancelled',version=version+1
          WHERE id=p_id AND state IN ('proposed','authorized') RETURNING id INTO v_id;
      ELSE
        v_refund:=(p_data->>'refund')::numeric;
        IF NOT coalesce(v_refund>=0 AND v_refund=round(v_refund,2) AND v_refund<=round(v_item.qty*v_item.unit_cost,2),false) THEN
          RAISE EXCEPTION 'Isi pengembalian dana sesuai biaya beli aktual.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET state='returned',refund=v_refund,version=version+1
          WHERE id=p_id AND state IN ('purchased','installed') RETURNING id INTO v_id;
      END IF;
  END CASE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Aksi tidak berlaku pada status barang ini.' USING ERRCODE='DJ087'; END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  SELECT v_actor,'pkb_non_stock_'||p_action,'pkb_non_stock_item',v_id,
    CASE WHEN p_id IS NOT NULL THEN to_jsonb(v_item) END,to_jsonb(n)||jsonb_build_object('pkb_id',v_order.id,'note',v_note)
  FROM djm.pkb_non_stock_items n WHERE n.id=v_id;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_key,v_hash,jsonb_build_object('id',v_id));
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
      'non_stock_items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',n.id,'label',n.label,'unit',n.unit,'qty',n.qty::text,
        'version',n.version,'state',n.state,'selling_price',n.selling_price::text,'budget',n.budget::text,
        'seller',n.seller,'purchase_reference',n.purchase_reference,'purchase_date',n.purchase_date,
        'unit_cost',n.unit_cost::text,'installed_at',n.installed_at,'refund',n.refund::text,
        'authorized_by',owner.full_name,'authorized_at',n.authorized_at,
        'proposed_price',n.proposed_price::text,'proposed_cost',n.proposed_cost::text,'sourcing',n.sourcing,
        'ordered_at',n.ordered_at,'eta',n.eta,
        'audit',(SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.created_at,'actor',staff.full_name,
          'note',a.after_data->>'note') ORDER BY a.created_at,a.id)
          FROM djm.audit_logs a LEFT JOIN djm.staff_profiles staff ON staff.user_id=a.actor_user_id
          WHERE a.entity_type='pkb_non_stock_item' AND a.entity_id=n.id)
        ) ORDER BY n.created_at,n.id) FROM djm.pkb_non_stock_items n
        LEFT JOIN djm.staff_profiles owner ON owner.user_id=n.authorized_by WHERE n.job_id=j.id),'[]'::jsonb),
      'quotes',coalesce(q.quotes,'[]'::jsonb),'issues',coalesce(i.issues,'[]'::jsonb),
      'price_requests',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pr.id,'service_id',pr.service_id,'status',pr.status,
        'suggested_price',pr.suggested_price::text,'note',pr.note,'price',pr.price::text,'basis',pr.basis,'reason',pr.reason,
        'requester',rq.full_name,'decided_by',dq.full_name,'requested_at',pr.requested_at,'decided_at',pr.decided_at)
        ORDER BY pr.requested_at DESC,pr.id)
        FROM djm.pkb_service_price_requests pr JOIN djm.staff_profiles rq ON rq.user_id=pr.requested_by
        LEFT JOIN djm.staff_profiles dq ON dq.user_id=pr.decided_by WHERE pr.job_id=j.id),'[]'::jsonb)
    ) ORDER BY j.created_at,j.id)
    FROM djm.service_jobs j
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',e.id,'version',e.version_no,'status',e.status,
        'sent_at',e.sent_at,'channel',e.sent_channel,'total',e.total_estimate::text,
        'configuration_id',e.vehicle_configuration_id,'lines',(
          SELECT jsonb_agg(jsonb_build_object('id',l.id,'kind',l.item_type,'reference_id',coalesce(l.sparepart_id,l.service_catalog_id,l.non_stock_item_id),
            'label',l.description,'qty',l.qty::text,'unit',l.quoted_unit,'price',l.unit_price::text,'amount',l.line_total::text,
            'price_source',l.quoted_reference->>'source','price_reason',l.quoted_reference->>'custom_reason',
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

CREATE OR REPLACE FUNCTION public.djm_owner_inbox() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN jsonb_build_object(
    'price_requests',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.requested_at,q.id) FROM (
      SELECT pr.id,o.id AS pkb_id,o.order_number AS pkb_number,j.id AS job_id,j.description AS job,pr.service_id,s.name AS service,
        s.general_tariff::text AS general_tariff,pr.suggested_price::text AS suggested_price,pr.note,rq.full_name AS requester,
        pr.requested_at,public.djm_resolve_service_tariff(s.id,v.model_id,v.vehicle_configuration_id) AS official
      FROM djm.pkb_service_price_requests pr JOIN djm.service_jobs j ON j.id=pr.job_id
      JOIN djm.service_orders o ON o.id=j.service_order_id JOIN djm.vehicles v ON v.id=o.vehicle_id
      JOIN djm.service_catalog s ON s.id=pr.service_id JOIN djm.staff_profiles rq ON rq.user_id=pr.requested_by
      WHERE pr.status='pending' AND j.status<>'completed' ORDER BY pr.requested_at,pr.id LIMIT 100) q),'[]'::jsonb),
    'non_stock',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.id) FROM (
      SELECT n.id,n.label,n.qty::text AS qty,n.unit,n.proposed_price::text AS proposed_price,n.proposed_cost::text AS proposed_cost,n.sourcing,n.eta,n.created_at,n.version,
        o.id AS pkb_id,o.order_number AS pkb_number,j.id AS job_id,j.description AS job,creator.full_name AS requester
      FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id JOIN djm.service_orders o ON o.id=j.service_order_id
      LEFT JOIN djm.staff_profiles creator ON creator.user_id=n.created_by
      WHERE n.state='proposed' AND j.status<>'completed' AND o.current_status NOT IN ('completed','cancelled')
      ORDER BY n.created_at,n.id LIMIT 100) q),'[]'::jsonb),
    'procurements',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.id) FROM (
      SELECT * FROM djm.owner_inbox_procurements() ORDER BY created_at,id LIMIT 100) q),'[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION djm.derive_pkb_status(p_order uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_cur text; v_waiting boolean; v_jobs int; v_done int; v_started int; v_lines int; v_decided int; v_approved int;
BEGIN
  SELECT current_status INTO v_cur FROM djm.service_orders WHERE id=p_order;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_cur IN ('completed','cancelled') THEN RETURN v_cur; END IF;
  SELECT count(*),count(*) FILTER (WHERE status='completed'),count(*) FILTER (WHERE status IN ('in_progress','completed'))
    INTO v_jobs,v_done,v_started FROM djm.service_jobs WHERE service_order_id=p_order;
  SELECT count(l.id),count(d.id),count(d.id) FILTER (WHERE d.outcome='approved')
    INTO v_lines,v_decided,v_approved
  FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
  LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
  WHERE e.service_order_id=p_order AND e.status NOT IN ('draft','superseded');
  IF v_jobs>0 AND v_done=v_jobs THEN RETURN 'ready_for_pickup'; END IF;
  -- 054: Menunggu sparepart otomatis selama ada barang non-stok yang dipesan/inden atau pengadaan PKB
  -- yang sudah di-ACC tetapi belum diterima lengkap.
  v_waiting:=EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id
      WHERE j.service_order_id=p_order AND j.status<>'completed' AND n.state='authorized' AND n.ordered_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.procurement_requests r JOIN djm.procurement_versions v ON (v.request_id,v.version)=(r.id,r.current_version)
      LEFT JOIN djm.purchases p ON p.procurement_request_id=r.id
      WHERE v.service_order_id=p_order AND v.status='approved'
        AND djm.procurement_status(v.status,p.id) IN ('approved','purchased','partial'));
  IF v_started>0 OR (v_lines>0 AND v_decided=v_lines AND v_approved>0) THEN
    IF v_waiting THEN RETURN 'waiting_parts'; END IF;
    IF v_cur='waiting_parts' THEN RETURN CASE WHEN v_started>0 THEN 'in_progress' ELSE 'approved' END; END IF;
  END IF;
  IF v_started>0 THEN
    RETURN CASE WHEN v_cur IN ('in_progress','on_hold','quality_check') THEN v_cur ELSE 'in_progress' END;
  END IF;
  IF v_lines>0 AND v_decided=v_lines AND v_approved>0 THEN RETURN 'approved'; END IF;
  IF v_lines>0 THEN RETURN 'awaiting_customer_approval'; END IF;
  IF v_cur IN ('awaiting_customer_approval','approved','in_progress','waiting_parts','on_hold','quality_check','ready_for_pickup') THEN
    RETURN 'diagnosing';
  END IF;
  RETURN v_cur;
END;
$$;

-- 3. Sinkron status PKB saat barang non-stok dipesan/dibeli dan saat pengadaan PKB berubah.
CREATE FUNCTION djm.pkb_waiting_parts_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order uuid;
BEGIN
  IF TG_TABLE_NAME='pkb_non_stock_items' THEN
    SELECT service_order_id INTO v_order FROM djm.service_jobs WHERE id=NEW.job_id;
  ELSIF TG_TABLE_NAME='procurement_versions' THEN
    v_order:=NEW.service_order_id;
  ELSIF TG_TABLE_NAME='purchase_lines' THEN
    SELECT v.service_order_id INTO v_order FROM djm.purchases p JOIN djm.procurement_versions v
      ON (v.request_id,v.version)=(p.procurement_request_id,p.procurement_version) WHERE p.id=NEW.purchase_id;
  ELSE
    SELECT v.service_order_id INTO v_order FROM djm.goods_receipts r JOIN djm.purchases p ON p.id=r.purchase_id
      JOIN djm.procurement_versions v ON (v.request_id,v.version)=(p.procurement_request_id,p.procurement_version)
    WHERE r.id=NEW.receipt_id;
  END IF;
  IF v_order IS NOT NULL THEN PERFORM djm.sync_pkb_status(v_order); END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER pkb_waiting_parts_non_stock AFTER INSERT OR UPDATE OF state,ordered_at ON djm.pkb_non_stock_items
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_waiting_parts_trigger();
CREATE TRIGGER pkb_waiting_parts_procurement AFTER INSERT OR UPDATE OF status ON djm.procurement_versions
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_waiting_parts_trigger();
-- Baris pembelian (bukan header): sisa penerimaan baru terhitung setelah baris tersimpan.
CREATE TRIGGER pkb_waiting_parts_purchase AFTER INSERT ON djm.purchase_lines
  FOR EACH ROW WHEN (NEW.procurement_item_id IS NOT NULL) EXECUTE FUNCTION djm.pkb_waiting_parts_trigger();
-- Baris penerimaan (bukan header) agar sisa penerimaan sudah terhitung saat status dihitung ulang.
CREATE TRIGGER pkb_waiting_parts_receipt AFTER INSERT ON djm.goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_waiting_parts_trigger();

REVOKE ALL ON FUNCTION djm.pkb_waiting_parts_trigger(),djm.derive_pkb_status(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 4. Data yang sedang berjalan langsung disamakan.
SELECT djm.sync_pkb_status(id) FROM djm.service_orders WHERE current_status NOT IN ('completed','cancelled');

NOTIFY pgrst,'reload schema';
COMMIT;
