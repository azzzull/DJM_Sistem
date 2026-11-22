-- DIANT JAYA MOTOR - Critical transactional database commands v1.0
-- Foundation only: CRUD/builders, invoice revision/reversal and PDF issuance still require
-- reviewed server-side commands before production. Run after 002.
BEGIN;

-- Internal-only function: atomic inventory mutation; never exposed through Data API.
CREATE FUNCTION djm.apply_stock_delta(
  p_part_id uuid, p_delta numeric, p_movement_type text,
  p_source_table text, p_source_id uuid, p_idempotency_key text,
  p_actor uuid, p_note text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old numeric(16,3); v_next numeric(16,3); v_id uuid;
BEGIN
  IF p_delta IS NULL OR p_delta=0 OR p_source_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'Invalid stock movement';
  END IF;
  INSERT INTO djm.stock_balances(sparepart_id, on_hand)
    VALUES (p_part_id, 0)
    ON CONFLICT (sparepart_id) DO NOTHING;
  SELECT on_hand INTO STRICT v_old FROM djm.stock_balances
    WHERE sparepart_id=p_part_id FOR UPDATE;
  SELECT id INTO v_id FROM djm.stock_movements
    WHERE idempotency_key=p_idempotency_key
      AND sparepart_id=p_part_id AND qty_delta=p_delta
      AND source_table=p_source_table AND source_id=p_source_id;
  IF v_id IS NOT NULL THEN
    -- Retried identical source action: do not post twice.
    RETURN v_id;
  END IF;
  IF EXISTS (SELECT 1 FROM djm.stock_movements WHERE idempotency_key=p_idempotency_key) THEN
    RAISE EXCEPTION 'Idempotency key digunakan untuk mutasi lain';
  END IF;
  v_next := v_old + p_delta;
  IF v_next < 0 THEN
    RAISE EXCEPTION 'Stok tidak mencukupi' USING ERRCODE='23514';
  END IF;
  INSERT INTO djm.stock_movements(
    sparepart_id,movement_type,qty_delta,balance_before,balance_after,
    source_table,source_id,idempotency_key,actor_user_id,note
  ) VALUES (
    p_part_id,p_movement_type,p_delta,v_old,v_next,
    p_source_table,p_source_id,p_idempotency_key,p_actor,p_note
  ) RETURNING id INTO v_id;
  UPDATE djm.stock_balances SET on_hand=v_next, revision=revision+1,
    updated_at=now() WHERE sparepart_id=p_part_id;
  RETURN v_id;
END; $$;
REVOKE ALL ON FUNCTION djm.apply_stock_delta(uuid,numeric,text,text,uuid,text,uuid,text)
  FROM PUBLIC, anon, authenticated;

-- Admin may move rack; item quantity MUST remain unchanged.
CREATE FUNCTION public.djm_move_part_rack(p_part_id uuid, p_new_rack uuid, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old uuid; v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_new_rack IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM djm.rack_locations WHERE id=p_new_rack AND is_active
  ) THEN RAISE EXCEPTION 'Rak tujuan tidak ditemukan / nonaktif'; END IF;
  SELECT rack_id INTO STRICT v_old FROM djm.spareparts WHERE id=p_part_id FOR UPDATE;
  IF v_old IS NOT DISTINCT FROM p_new_rack THEN
    RETURN pg_catalog.jsonb_build_object('changed',false,'part_id',p_part_id);
  END IF;
  UPDATE djm.spareparts SET rack_id=p_new_rack WHERE id=p_part_id;
  INSERT INTO djm.rack_movements(sparepart_id,old_rack_id,new_rack_id,reason,moved_by)
    VALUES(p_part_id,v_old,p_new_rack,p_reason,(SELECT auth.uid()));
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES ((SELECT auth.uid()),'rack_moved','sparepart',p_part_id,
    pg_catalog.jsonb_build_object('old_rack',v_old,'new_rack',p_new_rack));
  RETURN pg_catalog.jsonb_build_object('changed',true,'part_id',p_part_id,
    'old_rack',v_old,'new_rack',p_new_rack);
END; $$;
REVOKE ALL ON FUNCTION public.djm_move_part_rack(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_move_part_rack(uuid,uuid,text) TO authenticated;

-- Post supplier purchase: restock moves warehouse stock; direct / outsourced does not.
CREATE FUNCTION public.djm_post_purchase(p_purchase_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_purchase djm.purchases%ROWTYPE; v_line record; v_count integer := 0;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO STRICT v_purchase FROM djm.purchases WHERE id=p_purchase_id FOR UPDATE;
  IF v_purchase.status='posted' THEN
    RETURN pg_catalog.jsonb_build_object('status','posted','id',p_purchase_id,'replayed',true);
  END IF;
  IF v_purchase.status <> 'draft' THEN RAISE EXCEPTION 'Pembelian tidak dapat diposting'; END IF;
  FOR v_line IN SELECT * FROM djm.purchase_lines WHERE purchase_id=p_purchase_id ORDER BY id LOOP
    v_count := v_count+1;
    IF (v_purchase.purchase_kind='external_service' AND v_line.line_type <> 'external_service')
       OR (v_purchase.purchase_kind <> 'external_service' AND v_line.line_type <> 'part') THEN
      RAISE EXCEPTION 'Jenis item pembelian tidak cocok';
    END IF;
    IF v_purchase.purchase_kind='restock' THEN
      PERFORM djm.apply_stock_delta(v_line.sparepart_id, v_line.qty,
        'purchase_in','purchase_lines',v_line.id, 'purchase-in:'||v_line.id::text,
        (SELECT auth.uid()));
    END IF;
  END LOOP;
  IF v_count=0 THEN RAISE EXCEPTION 'Pembelian kosong'; END IF;
  UPDATE djm.purchases SET status='posted',posted_at=now() WHERE id=p_purchase_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'purchase_posted','purchase',p_purchase_id);
  RETURN pg_catalog.jsonb_build_object('status','posted','id',p_purchase_id,'replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_post_purchase(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_post_purchase(uuid) TO authenticated;

-- Invoice draft is constructed by a separate trusted builder (not delivered here).
-- Submit is the SINGLE stock-out point. Approval NEVER posts inventory again.
CREATE FUNCTION public.djm_submit_invoice(p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_invoice djm.invoices%ROWTYPE; v_line record; v_subtotal numeric(18,2);
  v_count integer := 0;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO STRICT v_invoice FROM djm.invoices WHERE id=p_invoice_id FOR UPDATE;
  IF v_invoice.status='pending_owner_approval' THEN
    RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status',v_invoice.status,'replayed',true);
  END IF;
  IF v_invoice.status <> 'draft' THEN RAISE EXCEPTION 'Hanya draft kwitansi yang bisa diajukan'; END IF;
  IF v_invoice.invoice_kind = 'cash_sale' THEN
    RAISE EXCEPTION 'Alur nota tunai belum diaktifkan sampai aturan approval owner diputuskan';
  END IF;
  SELECT COALESCE(sum(line_total),0),count(*) INTO v_subtotal,v_count
    FROM djm.invoice_lines WHERE invoice_id=p_invoice_id;
  IF v_count=0 THEN RAISE EXCEPTION 'Kwitansi belum memiliki item'; END IF;
  IF v_invoice.discount_amount > v_subtotal THEN RAISE EXCEPTION 'Diskon melebihi subtotal'; END IF;
  FOR v_line IN
    SELECT il.*, sp.selling_price AS master_price,
           sl.service_order_id AS service_line_order,
           sl.qty AS service_qty, sl.line_status AS service_line_status,
           sl.kind AS service_kind, sl.sparepart_id AS service_part,
           sl.cost_unit_snapshot AS service_cost,
           sl.sale_unit_snapshot AS service_price, sl.source_type AS service_source
    FROM djm.invoice_lines il
    LEFT JOIN djm.spareparts sp ON sp.id=il.sparepart_id
    LEFT JOIN djm.service_lines sl ON sl.id=il.service_line_id
    WHERE il.invoice_id=p_invoice_id ORDER BY il.id
  LOOP
    IF v_invoice.invoice_kind='cash_sale' THEN
      IF v_line.item_type <> 'part' OR v_line.source_type <> 'inventory' OR
         v_line.service_line_id IS NOT NULL OR
         v_line.master_price IS NULL OR
         v_line.unit_price_snapshot <> v_line.master_price THEN
        RAISE EXCEPTION 'Item penjualan langsung tidak valid / harga jual tidak sesuai';
      END IF;
    ELSE
      IF v_line.service_line_id IS NULL OR
         v_line.service_line_order IS DISTINCT FROM v_invoice.service_order_id OR
         v_line.service_line_status <> 'performed' OR
         v_line.qty <> v_line.service_qty OR
         v_line.unit_price_snapshot <> v_line.service_price OR
         v_line.source_type <> v_line.service_source OR
         v_line.item_type <> v_line.service_kind OR
         v_line.sparepart_id IS DISTINCT FROM v_line.service_part OR
         v_line.unit_cost_snapshot <> v_line.service_cost THEN
        RAISE EXCEPTION 'Item servis tidak sesuai pekerjaan aktual';
      END IF;
    END IF;
    IF v_line.source_type='inventory' THEN
      PERFORM djm.apply_stock_delta(v_line.sparepart_id,-v_line.qty,
        CASE WHEN v_invoice.invoice_kind='cash_sale' THEN 'cash_sale_out' ELSE 'service_out' END,
        'invoice_lines',v_line.id,'invoice-out:'||v_line.id::text,(SELECT auth.uid()));
    END IF;
  END LOOP;
  UPDATE djm.invoices SET subtotal=v_subtotal,
      grand_total=v_subtotal-discount_amount,
      status='pending_owner_approval',stock_posted_at=now()
      WHERE id=p_invoice_id;
  INSERT INTO djm.invoice_approval_events(invoice_id,invoice_version,action,actor_user_id)
    VALUES(p_invoice_id,v_invoice.version_no,'submitted',(SELECT auth.uid()));
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'invoice_submitted','invoice',p_invoice_id);
  RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status','pending_owner_approval',
       'stock_posted',true,'replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_submit_invoice(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_submit_invoice(uuid) TO authenticated;

CREATE FUNCTION public.djm_approve_invoice(p_invoice_id uuid, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_invoice djm.invoices%ROWTYPE;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO STRICT v_invoice FROM djm.invoices WHERE id=p_invoice_id FOR UPDATE;
  IF v_invoice.status='approved' THEN
    RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status','approved','replayed',true);
  END IF;
  IF v_invoice.status <> 'pending_owner_approval' THEN
    RAISE EXCEPTION 'Kwitansi belum menunggu persetujuan';
  END IF;
  -- The same owner approval can approve the matching discount request for this version.
  IF v_invoice.discount_amount > 0 THEN
    IF NOT EXISTS (SELECT 1 FROM djm.discount_requests
      WHERE invoice_id=p_invoice_id AND invoice_version=v_invoice.version_no
        AND requested_amount=v_invoice.discount_amount AND status='pending')
       AND NOT EXISTS (SELECT 1 FROM djm.discount_requests
      WHERE invoice_id=p_invoice_id AND invoice_version=v_invoice.version_no
        AND requested_amount=v_invoice.discount_amount AND status='approved') THEN
       RAISE EXCEPTION 'Diskon tidak mempunyai permintaan persetujuan yang cocok';
    END IF;
    UPDATE djm.discount_requests SET status='approved',decided_by=(SELECT auth.uid()),decided_at=now()
      WHERE invoice_id=p_invoice_id AND invoice_version=v_invoice.version_no
        AND requested_amount=v_invoice.discount_amount AND status='pending';
  END IF;
  UPDATE djm.invoices SET status='approved',approved_by=(SELECT auth.uid()),approved_at=now()
    WHERE id=p_invoice_id;
  INSERT INTO djm.invoice_approval_events(invoice_id,invoice_version,action,actor_user_id,note)
    VALUES(p_invoice_id,v_invoice.version_no,'approved',(SELECT auth.uid()),p_note);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'invoice_approved','invoice',p_invoice_id);
  RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status','approved','replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_approve_invoice(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_approve_invoice(uuid,text) TO authenticated;

-- Approve stock opname only if every product balance is unchanged since counting.
CREATE FUNCTION public.djm_approve_stock_opname(p_opname_id uuid, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_opname djm.stock_opnames%ROWTYPE; v_line record; v_revision bigint; v_on_hand numeric(16,3);
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO STRICT v_opname FROM djm.stock_opnames WHERE id=p_opname_id FOR UPDATE;
  IF v_opname.status='approved' THEN
    RETURN pg_catalog.jsonb_build_object('id',p_opname_id,'status','approved','replayed',true);
  END IF;
  IF v_opname.status <> 'submitted' THEN RAISE EXCEPTION 'Opname belum diajukan'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.stock_opname_lines WHERE opname_id=p_opname_id) THEN
    RAISE EXCEPTION 'Opname kosong';
  END IF;
  -- First acquire ALL product locks in stable order. Prevent interleaving while verifying.
  FOR v_line IN SELECT * FROM djm.stock_opname_lines
    WHERE opname_id=p_opname_id ORDER BY sparepart_id
  LOOP
    INSERT INTO djm.stock_balances(sparepart_id,on_hand) VALUES(v_line.sparepart_id,0)
      ON CONFLICT(sparepart_id) DO NOTHING;
    SELECT revision,on_hand INTO v_revision,v_on_hand FROM djm.stock_balances
      WHERE sparepart_id=v_line.sparepart_id FOR UPDATE;
    IF v_revision IS DISTINCT FROM v_line.balance_revision OR
       v_on_hand IS DISTINCT FROM v_line.snapshot_qty THEN
      RAISE EXCEPTION 'Stok berubah setelah opname; perlu hitung ulang.';
    END IF;
  END LOOP;
  FOR v_line IN SELECT * FROM djm.stock_opname_lines
    WHERE opname_id=p_opname_id ORDER BY sparepart_id
  LOOP
    IF v_line.adjustment_qty <> 0 THEN
      PERFORM djm.apply_stock_delta(v_line.sparepart_id,v_line.adjustment_qty,
        'opname_adjustment','stock_opname_lines',v_line.id,
        'opname:'||v_line.id::text,(SELECT auth.uid()),p_note);
    END IF;
  END LOOP;
  UPDATE djm.stock_opnames SET status='approved',decided_by=(SELECT auth.uid()),
    decided_at=now(),decision_note=p_note WHERE id=p_opname_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'opname_approved','stock_opname',p_opname_id);
  RETURN pg_catalog.jsonb_build_object('id',p_opname_id,'status','approved','replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_approve_stock_opname(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_approve_stock_opname(uuid,text) TO authenticated;

-- Internal schedule recalculation: latest confirmed ACTUAL event wins, never a WhatsApp contact.
CREATE FUNCTION djm.recalculate_engine_oil_schedule(p_vehicle_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_latest djm.vehicle_maintenance_events%ROWTYPE; v_due date; v_owner uuid;
BEGIN
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_latest FROM djm.vehicle_maintenance_events
    WHERE vehicle_id=p_vehicle_id AND maintenance_type='engine_oil'
      AND status='confirmed'
    ORDER BY actual_date DESC,created_at DESC,id DESC LIMIT 1;
  IF v_latest.id IS NOT NULL THEN
    v_due := (v_latest.actual_date + interval '6 months')::date;
  ELSE
    v_due := NULL;
  END IF;
  SELECT customer_id INTO v_owner FROM djm.vehicle_ownership_history
    WHERE vehicle_id=p_vehicle_id AND valid_to IS NULL LIMIT 1;
  INSERT INTO djm.maintenance_schedules(
    vehicle_id,maintenance_type,latest_event_id,last_actual_date,maintenance_due_at,
    next_followup_at,contact_customer_id
  ) VALUES(
    p_vehicle_id,'engine_oil',v_latest.id,v_latest.actual_date,v_due,v_due,v_owner
  ) ON CONFLICT(vehicle_id,maintenance_type) DO UPDATE SET
    latest_event_id=EXCLUDED.latest_event_id,
    last_actual_date=EXCLUDED.last_actual_date,
    maintenance_due_at=EXCLUDED.maintenance_due_at,
    contact_customer_id=EXCLUDED.contact_customer_id,
    next_followup_at=CASE
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN CASE WHEN djm.maintenance_schedules.reminder_enabled THEN EXCLUDED.maintenance_due_at ELSE NULL END
      ELSE djm.maintenance_schedules.next_followup_at END,
    snoozed_until=CASE
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN NULL ELSE djm.maintenance_schedules.snoozed_until END,
    followup_status=CASE
      WHEN NOT djm.maintenance_schedules.reminder_enabled THEN 'opted_out'
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id THEN 'scheduled'
      ELSE djm.maintenance_schedules.followup_status END,
    version=djm.maintenance_schedules.version+1;
END; $$;
REVOKE ALL ON FUNCTION djm.recalculate_engine_oil_schedule(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.djm_record_oil_change(
  p_vehicle_id uuid, p_actual_date date, p_source text,
  p_service_order_id uuid, p_request_key uuid, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_existing djm.vehicle_maintenance_events%ROWTYPE; v_event_id uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR p_actual_date IS NULL OR p_actual_date > v_today THEN
    RAISE EXCEPTION 'Tanggal oli atau request key tidak valid';
  END IF;
  IF p_source NOT IN ('djm','external_self_reported') THEN
    RAISE EXCEPTION 'Sumber penggantian oli tidak valid';
  END IF;
  IF p_source='djm' AND NOT EXISTS(
    SELECT 1 FROM djm.service_orders WHERE id=p_service_order_id
      AND vehicle_id=p_vehicle_id AND current_status='completed'
  ) THEN RAISE EXCEPTION 'Servis ganti oli DJM harus selesai'; END IF;
  IF p_source='djm' AND NOT EXISTS(
    SELECT 1 FROM djm.service_lines
    WHERE service_order_id=p_service_order_id AND maintenance_type='engine_oil'
      AND line_status='performed'
  ) THEN
    RAISE EXCEPTION 'Pekerjaan ganti oli aktual belum tercatat sebagai selesai';
  END IF;
  IF p_source='external_self_reported' AND p_service_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Servis luar tidak terhubung dengan WO DJM';
  END IF;
  -- Lock stable vehicle row so simultaneous schedule updates serialize.
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_existing FROM djm.vehicle_maintenance_events
    WHERE idempotency_key=p_request_key;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.vehicle_id IS DISTINCT FROM p_vehicle_id OR
       v_existing.actual_date IS DISTINCT FROM p_actual_date OR
       v_existing.source IS DISTINCT FROM p_source OR
       v_existing.service_order_id IS DISTINCT FROM p_service_order_id THEN
      RAISE EXCEPTION 'Idempotency key sudah digunakan untuk operasi lain';
    END IF;
    RETURN pg_catalog.jsonb_build_object('event_id',v_existing.id,'replayed',true);
  END IF;
  INSERT INTO djm.vehicle_maintenance_events(
    vehicle_id,actual_date,source,service_order_id,idempotency_key,notes,recorded_by
  ) VALUES(p_vehicle_id,p_actual_date,p_source,
    CASE WHEN p_source='djm' THEN p_service_order_id ELSE NULL END,
    p_request_key,p_notes,(SELECT auth.uid())) RETURNING id INTO v_event_id;
  PERFORM djm.recalculate_engine_oil_schedule(p_vehicle_id);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'oil_change_recorded','maintenance_event',v_event_id);
  RETURN pg_catalog.jsonb_build_object('event_id',v_event_id,'replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_record_oil_change(uuid,date,text,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_record_oil_change(uuid,date,text,uuid,uuid,text) TO authenticated;

-- Record contact outcome. DOES NOT change maintenance events or due date.
CREATE FUNCTION public.djm_record_oil_followup(
  p_schedule_id uuid, p_expected_version integer, p_outcome text,
  p_contact_method text DEFAULT 'whatsapp', p_next_followup date DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_schedule djm.maintenance_schedules%ROWTYPE; v_next date; v_active boolean;
 v_status text; v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules
    WHERE id=p_schedule_id FOR UPDATE;
  IF v_schedule.version <> p_expected_version THEN
    RAISE EXCEPTION 'Reminder sudah diperbarui pengguna lain, muat ulang data';
  END IF;
  IF p_contact_method NOT IN ('whatsapp','phone','in_person','other') THEN
    RAISE EXCEPTION 'Metode komunikasi tidak valid';
  END IF;
  IF NOT v_schedule.reminder_enabled AND p_outcome <> 'reactivated' THEN
    RAISE EXCEPTION 'Reminder nonaktif. Aktifkan kembali dengan izin pelanggan.';
  END IF;
  IF p_outcome NOT IN ('no_response','not_ready','outside_date_unknown',
     'opt_out','reactivated','contacted_no_outcome') THEN
     RAISE EXCEPTION 'Gunakan pencatatan event oli untuk hasil sudah ganti oli';
  END IF;
  IF p_outcome='no_response' THEN
    v_next := (v_today + interval '6 months')::date;
    v_status := 'snoozed'; v_active := true;
  ELSIF p_outcome='not_ready' OR p_outcome='outside_date_unknown' THEN
    IF p_next_followup IS NULL OR p_next_followup <= v_today THEN
      RAISE EXCEPTION 'Pilih tanggal follow-up di masa depan'; END IF;
    v_next := p_next_followup; v_status := 'snoozed'; v_active := true;
  ELSIF p_outcome='opt_out' THEN
    v_next := NULL; v_status := 'opted_out'; v_active := false;
  ELSIF p_outcome='reactivated' THEN
    v_next := COALESCE(v_schedule.maintenance_due_at,v_today);
    v_status := 'scheduled'; v_active := true;
  ELSE
    v_next := COALESCE(p_next_followup,v_schedule.next_followup_at);
    v_status := v_schedule.followup_status; v_active := v_schedule.reminder_enabled;
  END IF;
  INSERT INTO djm.maintenance_reminder_logs(
    schedule_id,vehicle_id,actor_user_id,contacted_customer_id,
    method,outcome,previous_followup_at,next_followup_at,note
  ) VALUES(p_schedule_id,v_schedule.vehicle_id,(SELECT auth.uid()),
    v_schedule.contact_customer_id,p_contact_method,p_outcome,
    v_schedule.next_followup_at,v_next,p_note);
  UPDATE djm.maintenance_schedules SET
    next_followup_at=v_next, reminder_enabled=v_active,
    followup_status=v_status,
    snoozed_until=CASE WHEN v_status='snoozed' THEN v_next ELSE NULL END,
    last_contacted_at=now(),version=version+1 WHERE id=p_schedule_id;
  RETURN pg_catalog.jsonb_build_object('schedule_id',p_schedule_id,
      'next_followup_at',v_next,'last_actual_date',v_schedule.last_actual_date,
      'maintenance_due_at',v_schedule.maintenance_due_at,'new_version',v_schedule.version+1);
END; $$;
REVOKE ALL ON FUNCTION public.djm_record_oil_followup(uuid,integer,text,text,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_record_oil_followup(uuid,integer,text,text,date,text) TO authenticated;

CREATE FUNCTION public.djm_due_oil_reminders(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb; v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit<1 OR p_limit>200 THEN RAISE EXCEPTION 'Limit tidak valid'; END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(x.payload ORDER BY x.next_followup), '[]'::jsonb)
   INTO v_result FROM (
    SELECT s.next_followup_at AS next_followup,
     pg_catalog.jsonb_build_object('schedule_id',s.id,'version',s.version,
       'vehicle_id',s.vehicle_id,'plate',v.current_plate,'vehicle',
       pg_catalog.concat_ws(' ',v.make,v.model),
       'customer_name',c.name,'whatsapp_phone',c.whatsapp_phone,
       'last_actual_date',s.last_actual_date,'maintenance_due_at',s.maintenance_due_at,
       'next_followup_at',s.next_followup_at,'status',s.followup_status) payload
    FROM djm.maintenance_schedules s
    JOIN djm.vehicles v ON v.id=s.vehicle_id
    LEFT JOIN djm.customers c ON c.id=s.contact_customer_id
    WHERE s.reminder_enabled AND s.next_followup_at <= v_today
    ORDER BY s.next_followup_at,s.id LIMIT p_limit
   ) x;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_due_oil_reminders(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_due_oil_reminders(integer) TO authenticated;

-- Append-only history: no silent editing/deletion of posted ledger/audit events.
CREATE FUNCTION djm.reject_history_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Riwayat bersifat append-only. Gunakan koreksi / reversal baru.';
END; $$;
CREATE TRIGGER protect_stock_movements BEFORE UPDATE OR DELETE ON djm.stock_movements
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_audit_logs BEFORE UPDATE OR DELETE ON djm.audit_logs
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_invoice_approval_events BEFORE UPDATE OR DELETE ON djm.invoice_approval_events
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_rack_movements BEFORE UPDATE OR DELETE ON djm.rack_movements
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_reminder_logs BEFORE UPDATE OR DELETE ON djm.maintenance_reminder_logs
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_issued_documents BEFORE UPDATE OR DELETE ON djm.issued_documents
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
REVOKE ALL ON FUNCTION djm.reject_history_mutation() FROM PUBLIC, anon, authenticated;
COMMIT;
