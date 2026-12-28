-- KANDIDAT 061 · Pekerjaan yang ditolak pelanggan tidak menahan tagihan, dan Owner dapat membatalkan PKB.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 048/049/051/056/060.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.

BEGIN;

-- 1. Pekerjaan ditolak ------------------------------------------------------------------------------------------------
-- Ditolak = belum dimulai, semua item penawaran terakhirnya ditolak, dan tidak ada barang yang sudah keluar atau dibeli.
-- Penawaran ulang (versi baru, belum diputuskan) otomatis membuat pekerjaan kembali menahan tagihan.
CREATE FUNCTION djm.service_job_declined(p_job uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM djm.service_jobs j JOIN djm.estimate_versions e ON e.workshop_job_id=j.id AND e.status NOT IN ('draft','superseded')
      JOIN djm.estimate_lines l ON l.estimate_id=e.id LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
    WHERE j.id=p_job AND j.status='planned'
    HAVING count(*)>0 AND bool_and(coalesce(d.outcome='rejected',false)))
  AND NOT EXISTS (SELECT 1 FROM djm.pkb_issued_quantities(p_job) WHERE net_qty>0)
  AND NOT EXISTS (SELECT 1 FROM djm.pkb_non_stock_items WHERE job_id=p_job AND state IN ('purchased','installed'));
$$;

-- Sama dengan 056, tetapi pekerjaan ditolak tidak dihitung.
CREATE OR REPLACE FUNCTION djm.derive_pkb_status(p_order uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_cur text; v_waiting boolean; v_jobs int; v_done int; v_started int; v_lines int; v_decided int; v_approved int;
BEGIN
  SELECT current_status INTO v_cur FROM djm.service_orders WHERE id=p_order;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_cur IN ('completed','cancelled') THEN RETURN v_cur; END IF;
  SELECT count(*),count(*) FILTER (WHERE status='completed'),count(*) FILTER (WHERE status IN ('in_progress','completed'))
    INTO v_jobs,v_done,v_started FROM djm.service_jobs WHERE service_order_id=p_order AND NOT djm.service_job_declined(id);
  SELECT count(l.id),count(d.id),count(d.id) FILTER (WHERE d.outcome='approved')
    INTO v_lines,v_decided,v_approved
  FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
  LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
  WHERE e.service_order_id=p_order AND e.status NOT IN ('draft','superseded');
  IF v_jobs>0 AND v_done=v_jobs THEN RETURN 'ready_for_pickup'; END IF;
  -- 054: Menunggu sparepart otomatis selama ada barang non-stok yang dipesan/inden atau pengadaan PKB
  -- yang sudah di-ACC tetapi belum diterima lengkap. 056: juga bila pekerjaan ditandai menunggu sparepart.
  v_waiting:=EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id
      WHERE j.service_order_id=p_order AND j.status<>'completed' AND n.state='authorized' AND n.ordered_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM djm.procurement_requests r JOIN djm.procurement_versions v ON (v.request_id,v.version)=(r.id,r.current_version)
      LEFT JOIN djm.purchases p ON p.procurement_request_id=r.id
      WHERE v.service_order_id=p_order AND v.status='approved'
        AND djm.procurement_status(v.status,p.id) IN ('approved','purchased','partial'))
    OR EXISTS (SELECT 1 FROM djm.service_jobs j WHERE j.service_order_id=p_order AND j.status='in_progress'
      AND j.work_state='waiting_parts');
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
$function$;

-- Sama dengan 048, tetapi pekerjaan ditolak tidak dihitung dan minimal satu pekerjaan harus selesai.
CREATE OR REPLACE FUNCTION public.djm_get_pkb_final_bill(p_pkb_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_role text:=djm.require_staff(); v_open integer; v_jobs integer;
BEGIN
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT count(*),count(*) FILTER (WHERE status<>'completed') INTO v_jobs,v_open FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND NOT djm.service_job_declined(id);
  RETURN jsonb_build_object('pkb_id',p_pkb_id,'can_decide',v_role='owner',
    'ready',v_jobs>0 AND v_open=0,'open_jobs',v_open,
    'preview',jsonb_build_object(
      'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',s.estimate_line_id,'job_id',s.job_id,'kind',s.item_type,
        'label',s.description,'unit',s.unit,'quoted_qty',s.quoted_qty::text,'qty',s.actual_qty::text,'price',s.unit_price::text,
        'amount',s.amount::text,'suggested_discount',s.suggested_discount::text)),'[]') FROM djm.pkb_final_bill_source(p_pkb_id) s),
      'subtotal',(SELECT coalesce(sum(amount),0)::numeric(18,2)::text FROM djm.pkb_final_bill_source(p_pkb_id)),
      'suggested_line_discount',(SELECT coalesce(sum(suggested_discount),0)::numeric(18,2)::text FROM djm.pkb_final_bill_source(p_pkb_id)),
      'suggested_order_discount',djm.pkb_final_bill_suggested_order_discount(p_pkb_id)::numeric(18,2)::text),
    'bills',coalesce((SELECT jsonb_agg(djm.pkb_final_bill_json(b.id) ORDER BY b.version_no DESC)
      FROM djm.pkb_final_bills b WHERE b.service_order_id=p_pkb_id),'[]'::jsonb));
END;
$function$;

CREATE OR REPLACE FUNCTION public.djm_submit_pkb_final_bill(p_pkb_id uuid, p_request_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='submit_pkb_final_bill';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id)); v_result jsonb;
  v_bill uuid; v_version integer; v_subtotal numeric; v_lines numeric; v_order numeric;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  IF NOT EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status='completed')
    OR EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status<>'completed' AND NOT djm.service_job_declined(id)) THEN
    RAISE EXCEPTION 'Semua pekerjaan harus selesai sebelum tagihan aktual diajukan.' USING ERRCODE='23514',DETAIL='jobs_not_completed';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_final_bills WHERE service_order_id=p_pkb_id AND status IN ('pending','approved')) THEN
    RAISE EXCEPTION 'Tagihan aktual sudah diajukan.' USING ERRCODE='40001';
  END IF;
  SELECT coalesce(sum(amount),0),coalesce(sum(suggested_discount),0) INTO v_subtotal,v_lines FROM djm.pkb_final_bill_source(p_pkb_id);
  IF v_subtotal<=0 THEN RAISE EXCEPTION 'Belum ada item disetujui yang terpakai.' USING ERRCODE='23514',DETAIL='bill_empty'; END IF;
  v_order:=least(djm.pkb_final_bill_suggested_order_discount(p_pkb_id),v_subtotal-v_lines);
  SELECT coalesce(max(version_no),0)+1 INTO v_version FROM djm.pkb_final_bills WHERE service_order_id=p_pkb_id;
  INSERT INTO djm.pkb_final_bills(service_order_id,version_no,subtotal,line_discount_amount,discount_type,discount_value,
    order_discount_amount,grand_total,submitted_by)
  VALUES(p_pkb_id,v_version,v_subtotal,v_lines,CASE WHEN v_order>0 THEN 'amount' END,CASE WHEN v_order>0 THEN v_order END,
    v_order,v_subtotal-v_lines-v_order,v_actor) RETURNING id INTO v_bill;
  INSERT INTO djm.pkb_final_bill_lines(bill_id,estimate_line_id,job_id,item_type,description,unit,quoted_qty,actual_qty,
    unit_price,amount,suggested_discount,discount_amount)
  SELECT v_bill,estimate_line_id,job_id,item_type,description,unit,quoted_qty,actual_qty,unit_price,amount,suggested_discount,suggested_discount
  FROM djm.pkb_final_bill_source(p_pkb_id);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_final_bill_submitted','pkb_final_bill',v_bill,
    jsonb_build_object('pkb_id',p_pkb_id,'version',v_version,'subtotal',v_subtotal,'grand_total',v_subtotal-v_lines-v_order));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_bill,'status','pending',
    'version',v_version,'grand_total',v_subtotal-v_lines-v_order));
END;
$function$;

CREATE OR REPLACE FUNCTION public.djm_decide_pkb_final_bill(p_pkb_id uuid, p_bill_id uuid, p_request_key uuid, p_outcome text, p_line_discounts jsonb, p_discount_type text, p_discount_value numeric, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='decide_pkb_final_bill';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_bill_id,p_outcome,p_line_discounts,p_discount_type,p_discount_value,p_note));
  v_result jsonb; v_bill djm.pkb_final_bills; v_note text:=nullif(btrim(p_note),'');
  v_allowed jsonb; v_lines numeric:=0; v_order numeric:=0;
BEGIN
  IF djm.require_staff() <> 'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat menyetujui tagihan.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('approved','returned') THEN RAISE EXCEPTION 'Pilih setujui atau kembalikan.' USING ERRCODE='22023'; END IF;
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_bill FROM djm.pkb_final_bills WHERE id=p_bill_id AND service_order_id=p_pkb_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tagihan aktual tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_bill.status<>'pending' THEN RAISE EXCEPTION 'Tagihan sudah diputuskan.' USING ERRCODE='40001'; END IF;

  IF p_outcome='returned' THEN
    IF v_note IS NULL OR length(v_note)<3 THEN RAISE EXCEPTION 'Isi alasan pengembalian (minimal 3 karakter).' USING ERRCODE='22023'; END IF;
    v_lines:=v_bill.line_discount_amount; v_order:=v_bill.order_discount_amount;
  ELSE
    IF EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status<>'completed' AND NOT djm.service_job_declined(id)) OR EXISTS (
      (SELECT estimate_line_id,actual_qty,unit_price FROM djm.pkb_final_bill_source(p_pkb_id)
       EXCEPT SELECT estimate_line_id,actual_qty,unit_price FROM djm.pkb_final_bill_lines WHERE bill_id=p_bill_id)
      UNION ALL
      (SELECT estimate_line_id,actual_qty,unit_price FROM djm.pkb_final_bill_lines WHERE bill_id=p_bill_id
       EXCEPT SELECT estimate_line_id,actual_qty,unit_price FROM djm.pkb_final_bill_source(p_pkb_id))
    ) THEN
      RAISE EXCEPTION 'Pemakaian atau pekerjaan berubah sejak tagihan diajukan. Kembalikan lalu ajukan ulang.' USING ERRCODE='40001',DETAIL='bill_stale';
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',estimate_line_id,'amount',amount)),'[]') INTO v_allowed
    FROM djm.pkb_final_bill_lines WHERE bill_id=p_bill_id;
    UPDATE djm.pkb_final_bill_lines SET discount_amount=0 WHERE bill_id=p_bill_id;
    UPDATE djm.pkb_final_bill_lines l SET discount_amount=d.amount
    FROM djm.pkb_line_discount_input(p_line_discounts,v_allowed) d WHERE l.bill_id=p_bill_id AND l.estimate_line_id=d.line_id;
    SELECT coalesce(sum(discount_amount),0) INTO v_lines FROM djm.pkb_final_bill_lines WHERE bill_id=p_bill_id;
    v_order:=djm.pkb_order_discount(v_bill.subtotal-v_lines,p_discount_type,p_discount_value);
  END IF;

  UPDATE djm.pkb_final_bills SET status=p_outcome,decided_by=v_actor,decided_at=clock_timestamp(),decision_note=v_note,
    line_discount_amount=v_lines,order_discount_amount=v_order,grand_total=subtotal-v_lines-v_order,
    discount_type=CASE WHEN p_outcome='approved' THEN p_discount_type ELSE discount_type END,
    discount_value=CASE WHEN p_outcome='approved' THEN p_discount_value ELSE discount_value END
  WHERE id=p_bill_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,'pkb_final_bill_'||p_outcome,'pkb_final_bill',p_bill_id,
    jsonb_build_object('grand_total',v_bill.grand_total),
    jsonb_build_object('pkb_id',p_pkb_id,'line_discount_amount',v_lines,'order_discount_amount',v_order,
      'grand_total',v_bill.subtotal-v_lines-v_order,'note',v_note));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',p_bill_id,'status',p_outcome,
    'grand_total',v_bill.subtotal-v_lines-v_order));
END;
$function$;

-- Sama dengan 060, tetapi pekerjaan ditolak tidak menahan serah terima.
CREATE OR REPLACE FUNCTION djm.require_jobs_done_before_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=NEW.id AND status<>'completed' AND NOT djm.service_job_declined(id))
    AND NOT EXISTS (SELECT 1 FROM djm.staff_profiles WHERE user_id=auth.uid() AND is_active AND role='owner') THEN
    RAISE EXCEPTION 'Masih ada pekerjaan yang belum selesai. Selesaikan dulu, atau minta Owner menyerahkan kendaraan.'
      USING ERRCODE='23514', DETAIL='jobs_open';
  END IF;
  RETURN NEW;
END;
$$;

-- Setelah tagihan di-ACC, pekerjaan yang ditolak tidak dapat ditawarkan ulang pada PKB yang sama.
CREATE TRIGGER approved_bill_blocks_quotes BEFORE INSERT ON djm.estimate_versions
  FOR EACH ROW EXECUTE FUNCTION djm.block_after_approved_bill();

-- 2. Owner membatalkan PKB --------------------------------------------------------------------------------------------
-- Hanya untuk PKB tanpa pekerjaan selesai, barang keluar/dibeli/dipesan, uang tersisa, atau tagihan yang berjalan.
CREATE FUNCTION public.djm_cancel_pkb(p_pkb_id uuid, p_request_key uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='cancel_pkb'; v_note text:=nullif(btrim(p_note),'');
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,v_note)); v_result jsonb; v_order djm.service_orders;
  v_at timestamptz:=clock_timestamp(); v_reason text;
BEGIN
  IF djm.require_staff()<>'owner' THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat membatalkan PKB.' USING ERRCODE='42501';
  END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF v_note IS NULL OR length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Isi alasan pembatalan (3–500 karakter).' USING ERRCODE='22023', DETAIL='cancel_note_invalid';
  END IF;
  v_order:=djm.pkb_lock_order(p_pkb_id);
  IF EXISTS (SELECT 1 FROM djm.pkb_final_bills WHERE service_order_id=p_pkb_id AND status IN ('pending','approved')) THEN
    RAISE EXCEPTION 'Tagihan aktual sudah diajukan.' USING ERRCODE='23514', DETAIL='cancel_bill_exists';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status='completed') THEN
    RAISE EXCEPTION 'Ada pekerjaan yang sudah selesai.' USING ERRCODE='23514', DETAIL='cancel_job_completed';
  END IF;
  IF djm.pkb_net_paid(p_pkb_id)<>0 THEN
    RAISE EXCEPTION 'Uang muka belum dikembalikan.' USING ERRCODE='23514', DETAIL='cancel_paid';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.service_jobs j CROSS JOIN LATERAL djm.pkb_issued_quantities(j.id) i
    WHERE j.service_order_id=p_pkb_id AND i.net_qty>0) THEN
    RAISE EXCEPTION 'Sparepart yang keluar belum diretur.' USING ERRCODE='23514', DETAIL='cancel_stock_out';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id WHERE j.service_order_id=p_pkb_id
    AND (n.state IN ('purchased','installed') OR (n.state='authorized' AND n.ordered_at IS NOT NULL))) THEN
    RAISE EXCEPTION 'Barang non-stok sudah dibeli atau dipesan.' USING ERRCODE='23514', DETAIL='cancel_non_stock';
  END IF;
  v_reason:=left('PKB dibatalkan: '||v_note,500);

  -- Permintaan ACC yang masih menunggu ditutup agar tidak tertinggal di kotak masuk Owner.
  UPDATE djm.pkb_quote_reviews SET status='returned',decided_by=v_actor,decided_at=v_at,decision_note=v_reason
    WHERE service_order_id=p_pkb_id AND status='pending';
  UPDATE djm.pkb_service_price_requests r SET status='rejected',decided_by=v_actor,decided_at=v_at,reason=v_reason
    FROM djm.service_jobs j WHERE j.id=r.job_id AND j.service_order_id=p_pkb_id AND r.status='pending';
  UPDATE djm.pkb_non_stock_items n SET state='cancelled',version=n.version+1
    FROM djm.service_jobs j WHERE j.id=n.job_id AND j.service_order_id=p_pkb_id AND n.state IN ('proposed','authorized');

  UPDATE djm.service_orders SET current_status='cancelled',
    vehicle_handover_status=CASE WHEN vehicle_handover_status='received' THEN 'released' ELSE vehicle_handover_status END
    WHERE id=p_pkb_id;
  UPDATE djm.vehicle_handovers SET released_at=v_at,released_by=v_actor WHERE service_order_id=p_pkb_id AND released_at IS NULL;
  INSERT INTO djm.service_status_events(service_order_id,previous_status,next_status,note,changed_by,occurred_at)
    VALUES (p_pkb_id,v_order.current_status,'cancelled',v_note,v_actor,v_at);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (v_actor,'pkb_cancelled','service_order',p_pkb_id,jsonb_build_object('previous_status',v_order.current_status,'note',v_note));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('pkb_id',p_pkb_id,'status','cancelled'));
END;
$$;

-- 3. Hak akses --------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION djm.service_job_declined(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_cancel_pkb(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_cancel_pkb(uuid,uuid,text) TO authenticated;

-- 4. PKB yang sudah terlanjur tertahan pekerjaan ditolak.
SELECT djm.sync_pkb_status(id) FROM djm.service_orders WHERE current_status NOT IN ('completed','cancelled');

NOTIFY pgrst,'reload schema';
COMMIT;
