-- KANDIDAT 062 · Kendali Owner atas penawaran.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 047/048.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Migration ini TIDAK menyalakan syarat ACC Owner (047).
--
--  1. Mengajukan penawaran yang sudah masuk antrean otomatis mengembalikan antrean itu, sehingga penawaran Owner bisa langsung disetujui.
--  2. Keputusan Owner membawa daftar penawaran yang ia lihat dan ditolak (DJ091) bila isinya sudah berbeda.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.djm_submit_pkb_quote_review(p_pkb_id uuid, p_request_key uuid, p_estimate_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='submit_pkb_quote_review';
  v_ids uuid[]:=(SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_estimate_ids) x);
  v_hash text; v_result jsonb; v_subtotal numeric; v_review uuid; v_count integer; v_role text; v_shared uuid;
BEGIN
  v_role:=djm.require_staff();
  IF v_ids IS NULL OR cardinality(v_ids) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Pilih penawaran yang diajukan.' USING ERRCODE='22023';
  END IF;
  v_hash:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,to_jsonb(v_ids)));
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);

  -- Antrean otomatis (048) sudah memuat penawaran ini: kembalikan antreannya, jangan ditolak.
  SELECT i.review_id,sum(e.total_estimate) INTO v_shared,v_subtotal FROM djm.pkb_quote_review_items i
    JOIN djm.pkb_quote_reviews r ON r.id=i.review_id JOIN djm.estimate_versions e ON e.id=i.estimate_id
  WHERE i.estimate_id=ANY(v_ids) AND r.service_order_id=p_pkb_id AND r.status='pending' AND e.status='sent'
  GROUP BY i.review_id HAVING count(*)=cardinality(v_ids);
  IF FOUND THEN
    v_review:=v_shared;
    -- Owner menyetujui penawarannya sendiri secara langsung: penawaran petugas lain tidak boleh ikut disetujui.
    IF v_role='owner' AND EXISTS (SELECT 1 FROM djm.pkb_quote_review_items WHERE review_id=v_shared AND estimate_id<>ALL(v_ids)) THEN
      INSERT INTO djm.pkb_quote_reviews(service_order_id,subtotal,grand_total,submitted_by)
      VALUES(p_pkb_id,v_subtotal,v_subtotal,v_actor) RETURNING id INTO v_review;
      UPDATE djm.pkb_quote_review_items SET review_id=v_review WHERE estimate_id=ANY(v_ids);
      UPDATE djm.pkb_quote_reviews SET subtotal=subtotal-v_subtotal,grand_total=grand_total-v_subtotal WHERE id=v_shared;
      INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
      VALUES(v_actor,'pkb_quote_review_split','pkb_quote_review',v_review,
        jsonb_build_object('pkb_id',p_pkb_id,'from_review_id',v_shared,'estimate_ids',to_jsonb(v_ids),'subtotal',v_subtotal));
    END IF;
    RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,
      jsonb_build_object('id',v_review,'status','pending','subtotal',v_subtotal));
  END IF;

  SELECT count(*),coalesce(sum(total_estimate),0) INTO v_count,v_subtotal FROM djm.estimate_versions
  WHERE id=ANY(v_ids) AND service_order_id=p_pkb_id AND workshop_job_id IS NOT NULL AND status='sent'
    AND NOT EXISTS (SELECT 1 FROM djm.pkb_quote_review_items i WHERE i.estimate_id=estimate_versions.id);
  IF v_count<>cardinality(v_ids) THEN
    RAISE EXCEPTION 'Penawaran sudah berubah atau sudah diajukan.' USING ERRCODE='40001';
  END IF;
  INSERT INTO djm.pkb_quote_reviews(service_order_id,subtotal,grand_total,submitted_by)
  VALUES(p_pkb_id,v_subtotal,v_subtotal,v_actor) RETURNING id INTO v_review;
  INSERT INTO djm.pkb_quote_review_items(review_id,estimate_id) SELECT v_review,unnest(v_ids);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_quote_review_submitted','pkb_quote_review',v_review,
    jsonb_build_object('pkb_id',p_pkb_id,'estimate_ids',to_jsonb(v_ids),'subtotal',v_subtotal));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,
    jsonb_build_object('id',v_review,'status','pending','subtotal',v_subtotal));
END;
$function$;

-- Parameter baru mengganti versi lama agar hanya ada satu jalur keputusan.
DROP FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text);
CREATE FUNCTION public.djm_decide_pkb_quote_review(p_pkb_id uuid, p_review_id uuid, p_request_key uuid, p_outcome text, p_line_discounts jsonb, p_discount_type text, p_discount_value numeric, p_note text, p_estimate_ids uuid[] DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='decide_pkb_quote_review_v2';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_review_id,p_outcome,p_line_discounts,p_discount_type,p_discount_value,p_note,to_jsonb(p_estimate_ids)));
  v_result jsonb; v_review djm.pkb_quote_reviews; v_note text:=nullif(btrim(p_note),'');
  v_allowed jsonb; v_lines numeric:=0; v_order numeric:=0; v_at timestamptz;
BEGIN
  IF djm.require_staff() <> 'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat memutuskan penawaran.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('approved','returned') THEN
    RAISE EXCEPTION 'Pilih setujui atau kembalikan.' USING ERRCODE='22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_review FROM djm.pkb_quote_reviews WHERE id=p_review_id AND service_order_id=p_pkb_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan penawaran tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_review.status<>'pending' OR EXISTS (
    SELECT 1 FROM djm.pkb_quote_review_items i JOIN djm.estimate_versions e ON e.id=i.estimate_id
    WHERE i.review_id=p_review_id AND e.status<>'sent'
  ) THEN RAISE EXCEPTION 'Pengajuan sudah berubah.' USING ERRCODE='40001'; END IF;
  -- Owner hanya memutuskan isi yang ia lihat. Tanpa daftar (aplikasi lama) hanya boleh selama syarat ACC belum menyala.
  IF (p_estimate_ids IS NULL AND (SELECT required FROM djm.pkb_quote_review_settings))
    OR (p_estimate_ids IS NOT NULL AND (SELECT array_agg(estimate_id ORDER BY estimate_id) FROM djm.pkb_quote_review_items WHERE review_id=p_review_id)
      IS DISTINCT FROM (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_estimate_ids) x)) THEN
    RAISE EXCEPTION 'Isi penawaran berubah sejak dibuka.' USING ERRCODE='DJ091';
  END IF;

  IF p_outcome='returned' THEN
    IF v_note IS NULL OR length(v_note)<3 THEN RAISE EXCEPTION 'Isi alasan pengembalian (minimal 3 karakter).' USING ERRCODE='22023'; END IF;
    IF p_discount_type IS NOT NULL OR p_discount_value IS NOT NULL
      OR (jsonb_typeof(p_line_discounts)='array' AND jsonb_array_length(p_line_discounts)>0) THEN
      RAISE EXCEPTION 'Diskon hanya untuk penawaran yang disetujui.' USING ERRCODE='22023';
    END IF;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',l.id,'amount',l.line_total)),'[]') INTO v_allowed
    FROM djm.pkb_quote_review_items i JOIN djm.estimate_lines l ON l.estimate_id=i.estimate_id WHERE i.review_id=p_review_id;
    INSERT INTO djm.pkb_quote_review_line_discounts(review_id,line_id,amount)
    SELECT p_review_id,d.line_id,d.amount FROM djm.pkb_line_discount_input(p_line_discounts,v_allowed) d WHERE d.amount>0;
    SELECT coalesce(sum(amount),0) INTO v_lines FROM djm.pkb_quote_review_line_discounts WHERE review_id=p_review_id;
    v_order:=djm.pkb_order_discount(v_review.subtotal-v_lines,p_discount_type,p_discount_value);
  END IF;

  v_at:=clock_timestamp();
  UPDATE djm.pkb_quote_reviews SET status=p_outcome,decided_by=v_actor,decided_at=v_at,decision_note=v_note,
    discount_type=CASE WHEN p_outcome='approved' THEN p_discount_type END,
    discount_value=CASE WHEN p_outcome='approved' THEN p_discount_value END,
    line_discount_amount=v_lines,discount_amount=v_lines+v_order,grand_total=v_review.subtotal-v_lines-v_order
  WHERE id=p_review_id;
  IF p_outcome='approved' THEN
    UPDATE djm.estimate_versions SET sent_at=v_at WHERE id IN (SELECT estimate_id FROM djm.pkb_quote_review_items WHERE review_id=p_review_id);
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,'pkb_quote_review_'||p_outcome,'pkb_quote_review',p_review_id,jsonb_build_object('status',v_review.status),
    jsonb_build_object('pkb_id',p_pkb_id,'line_discount_amount',v_lines,'discount_type',p_discount_type,'discount_value',p_discount_value,
      'order_discount_amount',v_order,'grand_total',v_review.subtotal-v_lines-v_order,'note',v_note));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',p_review_id,'status',p_outcome,
    'line_discount_amount',v_lines,'discount_amount',v_lines+v_order,'grand_total',v_review.subtotal-v_lines-v_order));
END;
$function$;

REVOKE ALL ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text,uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text,uuid[]) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
