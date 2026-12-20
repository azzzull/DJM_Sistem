-- Kandidat 040 untuk review. Penawaran hanya menyimpan snapshot dan keputusan.
-- Mutasi fisik memakai ledger yang sama dengan penerimaan dan opname.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.estimate_versions
  ADD COLUMN workshop_job_id uuid REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  ADD COLUMN sent_channel text CHECK (sent_channel IN ('whatsapp','phone','in_person','other')),
  ADD COLUMN vehicle_configuration_id uuid REFERENCES djm.vehicle_configurations(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX estimate_workshop_job_current ON djm.estimate_versions(workshop_job_id)
  WHERE workshop_job_id IS NOT NULL AND status<>'superseded';

ALTER TABLE djm.estimate_lines
  ADD COLUMN quoted_unit text,
  ADD COLUMN quoted_reference jsonb;

CREATE TABLE djm.pkb_estimate_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL UNIQUE REFERENCES djm.estimate_lines(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('approved','rejected')),
  channel text NOT NULL CHECK (channel IN ('whatsapp','phone','in_person','other')),
  confirmed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL,
  recorded_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  evidence_reference text CHECK (length(evidence_reference) BETWEEN 1 AND 1000),
  CHECK (isfinite(confirmed_at) AND confirmed_at<=recorded_at)
);

CREATE TABLE djm.pkb_stock_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES djm.estimate_lines(id) ON DELETE RESTRICT,
  original_issue_id uuid REFERENCES djm.pkb_stock_events(id) ON DELETE RESTRICT,
  movement_id uuid NOT NULL UNIQUE REFERENCES djm.stock_movements(id) ON DELETE RESTRICT,
  qty numeric(16,3) NOT NULL CHECK (qty>0),
  recorded_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL,
  note text CHECK (length(note) BETWEEN 1 AND 500),
  mechanics jsonb NOT NULL,
  CHECK (original_issue_id IS NULL OR note IS NOT NULL)
);
CREATE INDEX pkb_stock_events_line ON djm.pkb_stock_events(line_id);
CREATE INDEX pkb_stock_events_return ON djm.pkb_stock_events(original_issue_id) WHERE original_issue_id IS NOT NULL;
CREATE TRIGGER pkb_stock_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.pkb_stock_events
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
CREATE TRIGGER pkb_estimate_decisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON djm.pkb_estimate_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION djm.protect_service_job_events();
CREATE TRIGGER pkb_issued_estimate_lines_immutable BEFORE UPDATE OR DELETE ON djm.estimate_lines
  FOR EACH ROW WHEN (OLD.quoted_reference IS NOT NULL) EXECUTE FUNCTION djm.protect_service_job_events();

ALTER TABLE djm.pkb_estimate_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.pkb_stock_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_estimate_decisions,djm.pkb_stock_events FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION djm.pkb_command_hash(p_payload jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT encode(sha256(convert_to(p_payload::text,'UTF8')),'hex')
$$;

CREATE FUNCTION djm.pkb_command_complete(p_actor uuid,p_command text,p_key uuid,p_hash text,p_result jsonb) RETURNS jsonb
LANGUAGE sql SET search_path='' AS $$
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',p_hash,'result',p_result),
    completed_at=clock_timestamp() WHERE actor_user_id=p_actor AND command_name=p_command AND request_key=p_key
  RETURNING p_result
$$;

CREATE FUNCTION djm.pkb_work_approval(p_pkb uuid,p_job uuid,p_anchor uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN e.workshop_job_id IS NULL THEN (
    SELECT c.id FROM djm.customer_approvals c
    WHERE c.estimate_id=e.id AND a.item_type IN ('labor','external_service')
      AND e.status='accepted' AND c.outcome='approved'
      AND isfinite(c.customer_confirmed_at) AND c.customer_confirmed_at<=statement_timestamp()
  ) ELSE (
    -- An approved labor line authorizes work when labor is in the offer.
    -- A parts-only offer authorizes work once at least one part is approved.
    SELECT d.id FROM djm.estimate_lines l JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
    WHERE l.estimate_id=e.id AND d.outcome='approved' AND e.workshop_job_id=p_job
      AND e.status IN ('sent','accepted')
      AND (l.item_type='labor' OR NOT EXISTS (
        SELECT 1 FROM djm.estimate_lines labor WHERE labor.estimate_id=e.id AND labor.item_type='labor'
      ))
    ORDER BY d.confirmed_at,d.id LIMIT 1
  ) END
  FROM djm.estimate_lines a JOIN djm.estimate_versions e ON e.id=a.estimate_id
  WHERE a.id=p_anchor AND e.service_order_id=p_pkb
$$;

CREATE FUNCTION djm.pkb_issued_quantities(p_job uuid) RETURNS TABLE(sparepart_id uuid, net_qty numeric)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT l.sparepart_id,sum(CASE WHEN s.original_issue_id IS NULL THEN s.qty ELSE -s.qty END)
  FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
  JOIN djm.pkb_stock_events s ON s.line_id=l.id
  WHERE e.workshop_job_id=p_job GROUP BY l.sparepart_id
$$;

CREATE FUNCTION djm.pkb_lock_order(p_pkb uuid,p_allow_closed boolean DEFAULT false) RETURNS djm.service_orders
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_order djm.service_orders;
BEGIN
  SELECT * INTO v_order FROM djm.service_orders WHERE id=p_pkb FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF NOT p_allow_closed AND v_order.current_status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'PKB sudah ditutup.' USING ERRCODE='DJ074';
  END IF;
  RETURN v_order;
END;
$$;

CREATE FUNCTION djm.prevent_pkb_invoice_stock_posting() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM djm.invoice_lines l JOIN djm.invoices i ON i.id=l.invoice_id
    JOIN djm.estimate_versions e ON e.service_order_id=i.service_order_id
    WHERE l.id=NEW.source_id AND e.workshop_job_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Pemakaian stok PKB dicatat saat barang keluar.' USING ERRCODE='DJ078';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pkb_invoice_stock_guard BEFORE INSERT ON djm.stock_movements
  FOR EACH ROW WHEN (NEW.source_table='invoice_lines' AND NEW.movement_type='service_out')
  EXECUTE FUNCTION djm.prevent_pkb_invoice_stock_posting();

CREATE FUNCTION public.djm_issue_pkb_estimate(
  p_pkb_id uuid,p_job_id uuid,p_expected_job_version integer,p_previous_id uuid,p_request_key uuid,
  p_channel text,p_configuration_id uuid,p_lines jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='issue_pkb_estimate';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_expected_job_version,p_previous_id,p_channel,p_configuration_id,p_lines));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_previous uuid;
  v_vehicle djm.vehicles; v_quote uuid; v_version integer; v_line record; v_row uuid; v_anchor uuid;
  v_service djm.service_catalog; v_part djm.spareparts; v_price numeric; v_pricing jsonb;
  v_reference jsonb; v_unit text; v_label text; v_total numeric; v_at timestamptz;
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
  IF p_configuration_id IS NOT NULL THEN
    PERFORM 1 FROM djm.vehicle_configurations c JOIN djm.vehicle_models m ON m.id=c.model_id
    JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE c.id=p_configuration_id AND c.model_id=v_vehicle.model_id AND c.active AND m.is_active AND b.is_active
      AND (v_vehicle.production_year IS NULL OR v_vehicle.production_year BETWEEN coalesce(c.year_from,1900) AND coalesce(c.year_to,2200))
    FOR SHARE OF c,m,b;
    IF NOT FOUND THEN RAISE EXCEPTION 'Konfigurasi kendaraan tidak sesuai PKB.' USING ERRCODE='DJ076'; END IF;
  END IF;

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
  FOR v_line IN SELECT * FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric)
    ORDER BY kind,ref
  LOOP
    IF v_line.kind='labor' THEN
      SELECT * INTO v_service FROM djm.service_catalog WHERE id=v_line.ref AND is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jasa aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_pricing:=public.djm_resolve_service_tariff(v_service.id,v_vehicle.model_id);
      v_price:=(v_pricing->>'tariff')::numeric;
      v_reference:=v_pricing->'pricing_reference'||jsonb_build_object('source',v_pricing->>'source');
      v_unit:='jasa'; v_label:=v_service.name;
    ELSE
      SELECT * INTO v_part FROM djm.spareparts WHERE id=v_line.ref AND active AND master_status='active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'SKU aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_price:=CASE WHEN v_part.price_set_at IS NOT NULL THEN v_part.selling_price END;
      v_reference:=jsonb_build_object('sku',v_part.sku,'part_number',v_part.part_number,
        'brand',(SELECT name FROM djm.part_brands WHERE id=v_part.brand_id),'pricing_version',v_part.price_version,
        'verified_fit',p_configuration_id IS NOT NULL AND djm.sparepart_fits_configuration(v_part.id,p_configuration_id));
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

CREATE FUNCTION public.djm_record_pkb_estimate_decision(
  p_pkb_id uuid,p_line_id uuid,p_request_key uuid,p_outcome text,p_channel text,
  p_confirmed_at timestamptz,p_evidence_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='record_pkb_estimate_decision';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_line_id,p_outcome,p_channel,p_confirmed_at,p_evidence_reference));
  v_result jsonb; v_quote djm.estimate_versions; v_id uuid; v_at timestamptz;
  v_evidence text:=nullif(btrim(p_evidence_reference),'');
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  SELECT e.* INTO v_quote FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
  WHERE l.id=p_line_id AND e.service_order_id=p_pkb_id AND e.workshop_job_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Baris penawaran tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_quote.status<>'sent' OR EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions WHERE line_id=p_line_id) THEN
    RAISE EXCEPTION 'Versi atau keputusan sudah berubah.' USING ERRCODE='40001';
  END IF;
  v_at:=clock_timestamp();
  IF p_outcome IS NULL OR p_outcome NOT IN ('approved','rejected') OR p_channel IS NULL
    OR p_channel NOT IN ('whatsapp','phone','in_person','other') OR p_confirmed_at IS NULL
    OR NOT isfinite(p_confirmed_at) OR p_confirmed_at<v_quote.sent_at OR p_confirmed_at>v_at
    OR length(v_evidence)>1000 THEN RAISE EXCEPTION 'Periksa keputusan, kanal dan waktu konfirmasi pelanggan.' USING ERRCODE='22023'; END IF;

  INSERT INTO djm.pkb_estimate_decisions(line_id,outcome,channel,confirmed_at,recorded_at,recorded_by,evidence_reference)
  VALUES(p_line_id,p_outcome,p_channel,p_confirmed_at,v_at,v_actor,v_evidence) RETURNING id INTO v_id;
  IF NOT EXISTS (SELECT 1 FROM djm.estimate_lines l LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
      WHERE l.estimate_id=v_quote.id AND d.id IS NULL) THEN
    UPDATE djm.estimate_versions SET decided_at=v_at,status=CASE WHEN EXISTS (
      SELECT 1 FROM djm.estimate_lines l JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
      WHERE l.estimate_id=v_quote.id AND d.outcome='approved') THEN 'accepted' ELSE 'rejected' END
    WHERE id=v_quote.id;
  END IF;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_id,'line_id',p_line_id));
END;
$$;

CREATE FUNCTION public.djm_post_pkb_stock(
  p_pkb_id uuid,p_line_id uuid,p_original_issue_id uuid,p_request_key uuid,
  p_quantity numeric,p_stock_revision bigint,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='post_pkb_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_line_id,p_original_issue_id,trim_scale(p_quantity),p_stock_revision,p_note));
  v_result jsonb; v_quote djm.estimate_versions; v_line djm.estimate_lines; v_job djm.service_jobs;
  v_original djm.pkb_stock_events; v_available numeric; v_revision bigint; v_limit numeric;
  v_id uuid:=gen_random_uuid(); v_move uuid; v_note text:=nullif(btrim(p_note),'');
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
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_id,'movement_id',v_move));
END;
$$;

CREATE FUNCTION public.djm_get_pkb_estimation(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order djm.service_orders; v_vehicle djm.vehicles;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_order FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id;

  RETURN jsonb_build_object('pkb_id',p_pkb_id,'model_id',v_vehicle.model_id,'year',v_vehicle.production_year,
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
        'label',l.description,'unit',l.quoted_unit,'qty',s.qty::text,'at',s.recorded_at,'actor',staff.full_name,
        'stock_revision',coalesce(b.revision,0)::text,'returnable',(s.qty-coalesce(ret.qty,0))::text,
        'returns',coalesce(ret.events,'[]'::jsonb)
      ) ORDER BY s.recorded_at DESC,s.id) issues
      FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
      JOIN djm.pkb_stock_events s ON s.line_id=l.id AND s.original_issue_id IS NULL
      LEFT JOIN djm.staff_profiles staff ON staff.user_id=s.recorded_by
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

REVOKE ALL ON FUNCTION djm.pkb_command_hash(jsonb),djm.pkb_command_complete(uuid,text,uuid,text,jsonb),
  djm.pkb_work_approval(uuid,uuid,uuid),djm.pkb_issued_quantities(uuid),djm.pkb_lock_order(uuid,boolean),
  djm.prevent_pkb_invoice_stock_posting()
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_get_pkb_estimation(uuid),public.djm_issue_pkb_estimate(uuid,uuid,integer,uuid,uuid,text,uuid,jsonb),
  public.djm_record_pkb_estimate_decision(uuid,uuid,uuid,text,text,timestamptz,text),
  public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_get_pkb_estimation(uuid),public.djm_issue_pkb_estimate(uuid,uuid,integer,uuid,uuid,text,uuid,jsonb),
  public.djm_record_pkb_estimate_decision(uuid,uuid,uuid,text,text,timestamptz,text),
  public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text) TO authenticated;

-- Pertahankan kontrak 023 dan gunakan keputusan per baris untuk penawaran 040.
CREATE OR REPLACE FUNCTION public.djm_list_service_jobs(p_pkb_id uuid, p_offset integer, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_open boolean;
  v_rows jsonb;
  v_mechanics jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Halaman pekerjaan tidak valid.' USING ERRCODE = '22023';
  END IF;
  SELECT s.current_status NOT IN ('completed','cancelled') INTO v_open FROM djm.service_orders s WHERE s.id = p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002'; END IF;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'assignment_id', a.id, 'name', m.name, 'phone', m.phone, 'specialization', m.specialization
  ) ORDER BY m.name, a.id), '[]') INTO v_mechanics
  FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
  WHERE a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND m.is_active;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', j.id, 'description', j.description, 'status', j.status, 'version', j.row_version,
    'description_editable', j.status = 'planned' AND j.estimate_line_id IS NULL,
    'created_at', j.created_at, 'started_at', j.started_at, 'completed_at', j.completed_at,
    'mechanics', djm.workshop_mechanic_snapshot(duty.ids),
    'mechanics_ready', duty_status.ready,
    'mechanic', CASE WHEN a.id IS NOT NULL THEN pg_catalog.jsonb_build_object(
      'assignment_id', a.id, 'name', m.name, 'phone', m.phone, 'specialization', m.specialization,
      'eligible', a.unassigned_at IS NULL AND m.is_active
    ) END,
    'start_block', CASE WHEN j.status = 'planned' THEN
      CASE WHEN djm.pkb_work_approval(j.service_order_id,j.id,j.estimate_line_id) IS NULL THEN 'approval_required'
      WHEN NOT duty_status.ready THEN 'mechanic_required' END
      WHEN j.status='in_progress' AND EXISTS (SELECT 1 FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id)
        AND djm.pkb_work_approval(j.service_order_id,j.id,j.estimate_line_id) IS NULL THEN 'approval_required'
    END
  ) ORDER BY j.created_at DESC, j.id DESC), '[]') INTO v_rows
  FROM (SELECT * FROM djm.service_jobs WHERE service_order_id = p_pkb_id
    ORDER BY created_at DESC, id DESC LIMIT (p_limit + 1) OFFSET p_offset) j
  LEFT JOIN djm.mechanic_assignments a ON a.id = j.mechanic_assignment_id AND a.service_order_id = j.service_order_id
  LEFT JOIN djm.mechanics m ON m.id = a.mechanic_id
  CROSS JOIN LATERAL (SELECT djm.workshop_job_mechanic_ids(j.id) ids) duty
  CROSS JOIN LATERAL (SELECT CASE WHEN j.task_mechanics_defined THEN
    pg_catalog.cardinality(duty.ids)>0 AND NOT EXISTS (SELECT FROM djm.mechanics inactive
      WHERE inactive.id=ANY(duty.ids) AND NOT inactive.is_active)
    ELSE a.id IS NOT NULL AND a.unassigned_at IS NULL AND m.is_active END AS ready) duty_status;

  RETURN pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'can_write', v_open, 'eligible_mechanics', v_mechanics,
    'has_more', pg_catalog.jsonb_array_length(v_rows) > p_limit, 'items', v_rows - p_limit);
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_save_service_job(
  p_pkb_id uuid, p_request_key uuid, p_action text, p_job_id uuid, p_expected_version integer,
  p_description text, p_assignment_id uuid, p_note text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid;
  v_actor_name text;
  v_command constant text := 'save_service_job';
  v_fingerprint text;
  v_previous jsonb;
  v_result jsonb;
  v_pkb_status text;
  v_job djm.service_jobs;
  v_before jsonb;
  v_before_mechanic text;
  v_assignment uuid;
  v_inspection_id uuid;
  v_approval_id uuid;
  v_mechanic_name text;
  v_mechanic_ids uuid[] := '{}';
  v_description text := nullif(pg_catalog.btrim(p_description, E' \t\n\r'), '');
  v_note text := nullif(pg_catalog.btrim(p_note, E' \t\n\r'), '');
  v_at timestamptz;
BEGIN
  PERFORM djm.require_staff();
  v_actor := auth.uid();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles
    WHERE user_id = v_actor AND is_active AND role IN ('owner','admin') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE = '42501'; END IF;

  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_action IS NULL
    OR p_action NOT IN ('create','edit','diagnosis','start','progress','complete','inspection')
    OR (p_action = 'create' AND (p_job_id IS NOT NULL OR p_expected_version IS NOT NULL OR v_description IS NULL))
    OR (p_action NOT IN ('create','inspection') AND (p_job_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1))
    OR (p_action NOT IN ('create','edit','inspection') AND (p_description IS NOT NULL OR p_assignment_id IS NOT NULL))
    OR (p_action = 'inspection' AND (p_job_id IS NOT NULL OR p_expected_version IS NOT NULL OR p_description IS NOT NULL OR v_note IS NULL))
    OR (p_action IN ('diagnosis','progress','complete') AND v_note IS NULL)
    OR (p_action IN ('create','edit','start') AND p_note IS NOT NULL)
    OR pg_catalog.char_length(v_description) > 500 OR pg_catalog.char_length(v_note) > 3000 THEN
    RAISE EXCEPTION 'Data pekerjaan servis tidak valid.' USING ERRCODE = '22023', DETAIL = 'job_input_invalid';
  END IF;

  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
    p_pkb_id, p_action, p_job_id, p_expected_version, v_description, p_assignment_id, v_note
  )::text, 'UTF8')), 'hex');
  INSERT INTO djm.command_requests(actor_user_id, command_name, request_key)
    VALUES (v_actor, v_command, p_request_key) ON CONFLICT (actor_user_id, command_name, request_key) DO NOTHING;
  SELECT r.result_payload INTO STRICT v_previous FROM djm.command_requests r
    WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key FOR UPDATE;
  IF v_previous IS NOT NULL THEN
    IF v_previous->>'fingerprint' IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Kunci simpan sudah dipakai untuk perubahan lain.'
        USING ERRCODE = '22023', DETAIL = 'job_request_mismatch';
    END IF;
    RETURN v_previous->'result';
  END IF;

  -- Use the same table and parent row lock order as mutation 019.
  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT s.current_status INTO v_pkb_status FROM djm.service_orders s WHERE s.id = p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE = 'P0002'; END IF;
  IF v_pkb_status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'PKB sudah ditutup.' USING ERRCODE = '23514', DETAIL = 'job_pkb_closed';
  END IF;
  IF (p_action='create' AND p_assignment_id IS NOT NULL) OR (p_action='inspection' AND EXISTS (
    SELECT FROM djm.service_inspections WHERE service_order_id=p_pkb_id)) THEN
    RAISE EXCEPTION 'Gunakan formulir tugas yang terbaru.' USING ERRCODE='22023', DETAIL='workshop_state_invalid';
  END IF;

  IF p_action = 'inspection' THEN
    IF v_pkb_status <> 'diagnosing' THEN
      RAISE EXCEPTION 'PKB belum berada pada tahap pemeriksaan.'
        USING ERRCODE = '23514', DETAIL = 'pkb_inspection_state_invalid';
    END IF;
    IF p_assignment_id IS NOT NULL THEN
      SELECT m.name INTO v_mechanic_name FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
        WHERE a.id = p_assignment_id AND a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND m.is_active
        FOR SHARE OF m;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Pilih mekanik aktif yang masih ditugaskan pada PKB ini.'
          USING ERRCODE = '23514', DETAIL = 'job_mechanic_ineligible';
      END IF;
    END IF;
    v_at := pg_catalog.clock_timestamp();
    INSERT INTO djm.diagnoses(service_order_id, findings, recorded_by, created_at, mechanic_assignment_id)
      VALUES (p_pkb_id, v_note, v_actor, v_at, p_assignment_id) RETURNING id INTO v_inspection_id;
    INSERT INTO djm.audit_logs(actor_user_id, action, entity_type, entity_id, after_data, created_at)
      VALUES (v_actor, 'pkb_inspection_recorded', 'diagnosis', v_inspection_id, pg_catalog.jsonb_build_object(
        'pkb_id', p_pkb_id, 'assignment_id', p_assignment_id, 'mechanic_name', v_mechanic_name,
        'actor_name', v_actor_name, 'findings', v_note), v_at);
    v_result := pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'inspection_id', v_inspection_id);
    UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
      completed_at = v_at WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
    RETURN v_result;
  END IF;

  IF p_action <> 'create' THEN
    SELECT * INTO v_job FROM djm.service_jobs WHERE id = p_job_id AND service_order_id = p_pkb_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE = 'P0002'; END IF;
    IF v_job.row_version <> p_expected_version THEN
      RAISE EXCEPTION 'Pekerjaan sudah berubah.' USING ERRCODE = '40001', DETAIL = 'job_version_stale';
    END IF;
    IF p_action='edit' AND v_job.task_mechanics_defined THEN
      RAISE EXCEPTION 'Gunakan formulir pekerjaan yang terbaru.' USING ERRCODE='22023', DETAIL='workshop_state_invalid';
    END IF;
    IF v_job.status = 'completed'
      OR (p_action = 'edit' AND ((v_job.status = 'planned' AND v_description IS NULL)
        OR (v_job.status = 'in_progress' AND (p_description IS NOT NULL OR p_assignment_id IS NULL))))
      OR (p_action IN ('start','diagnosis') AND v_job.status <> 'planned')
      OR (p_action IN ('progress','complete') AND v_job.status <> 'in_progress') THEN
      RAISE EXCEPTION 'Aksi tidak sesuai dengan status pekerjaan.' USING ERRCODE = '23514', DETAIL = 'job_state_invalid';
    END IF;
    IF p_action = 'edit' AND v_job.status = 'planned' AND v_job.estimate_line_id IS NOT NULL
      AND v_description IS DISTINCT FROM v_job.description THEN
      RAISE EXCEPTION 'Deskripsi sudah terkait item estimasi.'
        USING ERRCODE = '23514', DETAIL = 'job_description_locked';
    END IF;
    SELECT m.name INTO v_before_mechanic FROM djm.mechanic_assignments a
      JOIN djm.mechanics m ON m.id = a.mechanic_id WHERE a.id = v_job.mechanic_assignment_id;
    v_before := pg_catalog.jsonb_build_object('description', v_job.description, 'status', v_job.status,
      'assignment_id', v_job.mechanic_assignment_id, 'mechanic_name', v_before_mechanic);
  END IF;

  IF p_action IN ('start','progress','complete') AND EXISTS (
    SELECT 1 FROM djm.estimate_versions WHERE workshop_job_id=v_job.id
  ) THEN
    v_approval_id:=djm.pkb_work_approval(p_pkb_id,v_job.id,v_job.estimate_line_id);
    IF v_approval_id IS NULL THEN
      RAISE EXCEPTION 'Persetujuan versi penawaran yang berlaku belum tercatat.'
        USING ERRCODE='23514', DETAIL='job_approval_required';
    END IF;
  ELSIF p_action = 'start' THEN
    SELECT c.id INTO v_approval_id FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id = l.estimate_id
      JOIN djm.customer_approvals c ON c.estimate_id = e.id
      WHERE l.id = v_job.estimate_line_id AND e.service_order_id = p_pkb_id
        AND l.item_type IN ('labor','external_service') AND e.status = 'accepted' AND c.outcome = 'approved'
        AND pg_catalog.isfinite(c.customer_confirmed_at) AND c.customer_confirmed_at <= pg_catalog.clock_timestamp()
      FOR SHARE OF l, e, c;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Persetujuan estimasi untuk pekerjaan ini belum tercatat.'
        USING ERRCODE = '23514', DETAIL = 'job_approval_required';
    END IF;
  END IF;

  v_assignment := CASE WHEN p_action IN ('create','edit') THEN p_assignment_id ELSE v_job.mechanic_assignment_id END;
  IF v_job.task_mechanics_defined AND p_action<>'create' THEN
    v_mechanic_ids := djm.workshop_job_mechanic_ids(v_job.id);
    IF p_action IN ('start','progress','complete') THEN
      IF pg_catalog.cardinality(v_mechanic_ids)=0 THEN
        RAISE EXCEPTION 'Pilih mekanik untuk pekerjaan ini.' USING ERRCODE='23514', DETAIL='workshop_mechanic_ineligible';
      END IF;
      PERFORM djm.require_workshop_mechanics(v_mechanic_ids);
    END IF;
  ELSIF (p_action IN ('create','edit') AND v_assignment IS NOT NULL) OR p_action IN ('start','progress','complete') THEN
    SELECT m.name INTO v_mechanic_name FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id = a.mechanic_id
      WHERE a.id = v_assignment AND a.service_order_id = p_pkb_id AND a.unassigned_at IS NULL AND m.is_active
      FOR SHARE OF m;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pilih mekanik aktif yang masih ditugaskan pada PKB ini.'
        USING ERRCODE = '23514', DETAIL = 'job_mechanic_ineligible';
    END IF;
  ELSE
    v_mechanic_name := CASE WHEN p_action = 'diagnosis' THEN v_before_mechanic END;
  END IF;

  v_at := pg_catalog.clock_timestamp();
  IF p_action = 'create' THEN
    INSERT INTO djm.service_jobs(service_order_id, description, mechanic_assignment_id, created_at)
      VALUES (p_pkb_id, v_description, v_assignment, v_at) RETURNING * INTO v_job;
  ELSE
    UPDATE djm.service_jobs j SET
      description = coalesce(v_description, j.description),
      mechanic_assignment_id = v_assignment,
      row_version = j.row_version + 1,
      status = CASE p_action WHEN 'start' THEN 'in_progress' WHEN 'complete' THEN 'completed' ELSE j.status END,
      started_at = CASE WHEN p_action = 'start' THEN v_at ELSE j.started_at END,
      completed_at = CASE WHEN p_action = 'complete' THEN v_at ELSE j.completed_at END
      WHERE j.id = v_job.id RETURNING * INTO v_job;
  END IF;
  IF p_action IN ('progress','complete') AND v_job.task_mechanics_defined THEN
    UPDATE djm.workshop_mechanic_links SET work_recorded_at=v_at
      WHERE job_id=v_job.id AND removed_at IS NULL AND work_recorded_at IS NULL;
  END IF;
  INSERT INTO djm.service_job_events(job_id, job_version, kind, actor_user_id, actor_name, occurred_at, note, before_data, after_data)
    VALUES (v_job.id, v_job.row_version, p_action, v_actor, v_actor_name, v_at, v_note, v_before, pg_catalog.jsonb_build_object(
      'description', v_job.description, 'status', v_job.status, 'assignment_id', v_job.mechanic_assignment_id,
      'mechanic_name', v_mechanic_name, 'mechanic_ids', v_mechanic_ids, 'mechanics',djm.workshop_mechanic_snapshot(v_mechanic_ids),
      'estimate_line_id', v_job.estimate_line_id, 'approval_id', v_approval_id));
  v_result := pg_catalog.jsonb_build_object('pkb_id', p_pkb_id, 'job_id', v_job.id, 'status', v_job.status, 'version', v_job.row_version);
  UPDATE djm.command_requests r SET result_payload = pg_catalog.jsonb_build_object('fingerprint', v_fingerprint, 'result', v_result),
    completed_at = v_at WHERE r.actor_user_id = v_actor AND r.command_name = v_command AND r.request_key = p_request_key;
  RETURN v_result;
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
