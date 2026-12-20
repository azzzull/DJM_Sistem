-- KANDIDAT 047 · Penawaran PKB diajukan ke Owner dulu (dengan diskon), baru disampaikan ke pelanggan.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Jangan dijalankan ke Supabase produksi tanpa rencana baseline dan izin eksplisit.
--
-- Prinsip:
--  * Hanya MENAMBAH objek baru (tabel, trigger, RPC). Tidak mengganti fungsi 040–046, jadi tidak bergantung pada 045/046.
--  * Perilaku lama tidak berubah sampai Owner menyalakan syaratnya lewat public.djm_set_pkb_quote_owner_review(true).
--    Nyalakan hanya setelah frontend dengan VITE_DJM_QUOTE_OWNER_REVIEW_API=true ter-deploy.
--  * Satu "review" mewadahi beberapa penawaran (satu per pekerjaan) dalam satu PKB, dengan satu diskon untuk seluruhnya.
--  * Selama review belum disetujui Owner, keputusan pelanggan per item ditolak oleh trigger (DJ090).
BEGIN;

CREATE TABLE djm.pkb_quote_review_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  required boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO djm.pkb_quote_review_settings(singleton) VALUES (true);

CREATE TABLE djm.pkb_quote_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','returned')),
  subtotal numeric(18,2) NOT NULL CHECK (subtotal >= 0),
  discount_type text CHECK (discount_type IN ('percent','amount')),
  discount_value numeric(18,2) CHECK (discount_value >= 0),
  discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  grand_total numeric(18,2) NOT NULL CHECK (grand_total >= 0),
  submitted_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  decision_note text CHECK (length(decision_note) BETWEEN 1 AND 500),
  CHECK ((discount_type IS NULL) = (discount_value IS NULL)),
  CHECK (discount_type IS DISTINCT FROM 'percent' OR discount_value <= 100),
  CHECK (discount_amount <= subtotal),
  CHECK (grand_total = subtotal - discount_amount),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK (status <> 'returned' OR decision_note IS NOT NULL)
);
CREATE INDEX pkb_quote_reviews_order_idx ON djm.pkb_quote_reviews(service_order_id, submitted_at DESC);

CREATE TABLE djm.pkb_quote_review_items (
  review_id uuid NOT NULL REFERENCES djm.pkb_quote_reviews(id) ON DELETE RESTRICT,
  estimate_id uuid NOT NULL UNIQUE REFERENCES djm.estimate_versions(id) ON DELETE RESTRICT,
  PRIMARY KEY (review_id, estimate_id)
);

ALTER TABLE djm.pkb_quote_review_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.pkb_quote_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.pkb_quote_review_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_quote_review_settings, djm.pkb_quote_reviews, djm.pkb_quote_review_items FROM PUBLIC, anon, authenticated;

-- Keputusan pelanggan hanya boleh dicatat setelah Owner menyetujui review penawarannya (bila syarat dinyalakan).
CREATE FUNCTION djm.require_pkb_quote_owner_review() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_settings djm.pkb_quote_review_settings; v_created timestamptz;
BEGIN
  SELECT * INTO v_settings FROM djm.pkb_quote_review_settings;
  IF NOT v_settings.required THEN RETURN NEW; END IF;
  SELECT e.created_at INTO v_created FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
  WHERE l.id=NEW.line_id;
  IF v_created IS NULL OR v_created < v_settings.enabled_at THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM djm.estimate_lines l JOIN djm.pkb_quote_review_items i ON i.estimate_id=l.estimate_id
    JOIN djm.pkb_quote_reviews r ON r.id=i.review_id
    WHERE l.id=NEW.line_id AND r.status='approved'
  ) THEN
    RAISE EXCEPTION 'Penawaran harus disetujui Owner sebelum keputusan pelanggan dicatat.' USING ERRCODE='DJ090';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pkb_decisions_require_quote_owner_review BEFORE INSERT ON djm.pkb_estimate_decisions
  FOR EACH ROW EXECUTE FUNCTION djm.require_pkb_quote_owner_review();

-- Owner menyalakan atau mematikan syarat persetujuan Owner. Penawaran lama tidak terpengaruh.
CREATE FUNCTION public.djm_set_pkb_quote_owner_review(p_required boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_before boolean;
BEGIN
  IF djm.require_staff() <> 'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat mengubah pengaturan ini.' USING ERRCODE='42501'; END IF;
  IF p_required IS NULL THEN RAISE EXCEPTION 'Nilai wajib diisi.' USING ERRCODE='22023'; END IF;
  SELECT required INTO v_before FROM djm.pkb_quote_review_settings FOR UPDATE;
  UPDATE djm.pkb_quote_review_settings SET required=p_required,
    enabled_at=CASE WHEN p_required AND NOT v_before THEN clock_timestamp() ELSE enabled_at END,
    updated_by=v_actor, updated_at=clock_timestamp();
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,before_data,after_data)
  VALUES(v_actor,'pkb_quote_owner_review_setting','pkb_quote_review_settings',jsonb_build_object('required',v_before),jsonb_build_object('required',p_required));
  RETURN jsonb_build_object('required',p_required);
END;
$$;

-- Admin atau Owner mengajukan penawaran terbaru (satu per pekerjaan) sebagai satu review.
CREATE FUNCTION public.djm_submit_pkb_quote_review(p_pkb_id uuid,p_request_key uuid,p_estimate_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='submit_pkb_quote_review';
  v_ids uuid[]:=(SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_estimate_ids) x);
  v_hash text; v_result jsonb; v_subtotal numeric; v_review uuid; v_count integer;
BEGIN
  PERFORM djm.require_staff();
  IF v_ids IS NULL OR cardinality(v_ids) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Pilih penawaran yang diajukan.' USING ERRCODE='22023';
  END IF;
  v_hash:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,to_jsonb(v_ids)));
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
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
$$;

-- Hanya Owner: setujui (dengan diskon persen atau nominal untuk seluruh penawaran) atau kembalikan untuk direvisi.
CREATE FUNCTION public.djm_decide_pkb_quote_review(
  p_pkb_id uuid,p_review_id uuid,p_request_key uuid,p_outcome text,
  p_discount_type text,p_discount_value numeric,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='decide_pkb_quote_review';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_review_id,p_outcome,p_discount_type,p_discount_value,p_note));
  v_result jsonb; v_review djm.pkb_quote_reviews; v_note text:=nullif(btrim(p_note),''); v_discount numeric:=0; v_at timestamptz;
BEGIN
  IF djm.require_staff() <> 'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat memutuskan penawaran.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('approved','returned') THEN
    RAISE EXCEPTION 'Pilih setujui atau kembalikan.' USING ERRCODE='22023';
  END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_review FROM djm.pkb_quote_reviews WHERE id=p_review_id AND service_order_id=p_pkb_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan penawaran tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_review.status<>'pending' OR EXISTS (
    SELECT 1 FROM djm.pkb_quote_review_items i JOIN djm.estimate_versions e ON e.id=i.estimate_id
    WHERE i.review_id=p_review_id AND e.status<>'sent'
  ) THEN RAISE EXCEPTION 'Pengajuan sudah berubah.' USING ERRCODE='40001'; END IF;

  IF p_outcome='returned' THEN
    IF v_note IS NULL OR length(v_note)<3 THEN RAISE EXCEPTION 'Isi alasan pengembalian (minimal 3 karakter).' USING ERRCODE='22023'; END IF;
    IF p_discount_type IS NOT NULL OR p_discount_value IS NOT NULL THEN
      RAISE EXCEPTION 'Diskon hanya untuk penawaran yang disetujui.' USING ERRCODE='22023';
    END IF;
  ELSIF p_discount_type IS NOT NULL OR p_discount_value IS NOT NULL THEN
    IF p_discount_type IS NULL OR p_discount_type NOT IN ('percent','amount') OR p_discount_value IS NULL
      OR p_discount_value<0 OR p_discount_value<>round(p_discount_value,2) OR p_discount_value>=1e16
      OR (p_discount_type='percent' AND p_discount_value>100) THEN
      RAISE EXCEPTION 'Periksa diskon.' USING ERRCODE='22023';
    END IF;
    v_discount:=CASE p_discount_type WHEN 'percent' THEN round(v_review.subtotal*p_discount_value/100,2) ELSE p_discount_value END;
    IF v_discount>v_review.subtotal THEN RAISE EXCEPTION 'Diskon melebihi total penawaran.' USING ERRCODE='22023'; END IF;
  END IF;
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;

  v_at:=clock_timestamp();
  UPDATE djm.pkb_quote_reviews SET status=p_outcome,decided_by=v_actor,decided_at=v_at,decision_note=v_note,
    discount_type=CASE WHEN p_outcome='approved' THEN p_discount_type END,
    discount_value=CASE WHEN p_outcome='approved' THEN p_discount_value END,
    discount_amount=v_discount,grand_total=v_review.subtotal-v_discount
  WHERE id=p_review_id;
  -- Saat disetujui, penawaran dianggap disampaikan ke pelanggan pada saat ini (batas bawah waktu konfirmasi pelanggan).
  IF p_outcome='approved' THEN
    UPDATE djm.estimate_versions SET sent_at=v_at WHERE id IN (SELECT estimate_id FROM djm.pkb_quote_review_items WHERE review_id=p_review_id);
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_actor,'pkb_quote_review_'||p_outcome,'pkb_quote_review',p_review_id,jsonb_build_object('status',v_review.status),
    jsonb_build_object('pkb_id',p_pkb_id,'discount_type',p_discount_type,'discount_value',p_discount_value,
      'discount_amount',v_discount,'grand_total',v_review.subtotal-v_discount,'note',v_note));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',p_review_id,'status',p_outcome,
    'discount_amount',v_discount,'grand_total',v_review.subtotal-v_discount));
END;
$$;

-- Baca status review PKB: syarat aktif atau tidak, daftar review yang masih berlaku, dan penawaran yang belum diajukan.
CREATE FUNCTION public.djm_get_pkb_quote_review(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_required boolean; v_enabled timestamptz;
BEGIN
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT required,enabled_at INTO v_required,v_enabled FROM djm.pkb_quote_review_settings;
  RETURN jsonb_build_object(
    'pkb_id',p_pkb_id,'required',v_required,'can_decide',v_role='owner',
    'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',r.id,'status',r.status,'subtotal',r.subtotal,'discount_type',r.discount_type,'discount_value',r.discount_value,
      'discount_amount',r.discount_amount,'grand_total',r.grand_total,'submitted_at',r.submitted_at,
      'submitted_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=r.submitted_by),
      'decided_at',r.decided_at,'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=r.decided_by),
      'note',r.decision_note,
      'estimate_ids',(SELECT coalesce(jsonb_agg(i.estimate_id ORDER BY i.estimate_id),'[]') FROM djm.pkb_quote_review_items i WHERE i.review_id=r.id)
    ) ORDER BY r.submitted_at DESC) FROM djm.pkb_quote_reviews r WHERE r.service_order_id=p_pkb_id AND EXISTS (
      SELECT 1 FROM djm.pkb_quote_review_items i JOIN djm.estimate_versions e ON e.id=i.estimate_id
      WHERE i.review_id=r.id AND e.status<>'superseded')),'[]'::jsonb),
    'unsubmitted',coalesce((SELECT jsonb_agg(e.id ORDER BY e.version_no) FROM djm.estimate_versions e
      WHERE e.service_order_id=p_pkb_id AND e.workshop_job_id IS NOT NULL AND e.status='sent'
        AND NOT EXISTS (SELECT 1 FROM djm.pkb_quote_review_items i WHERE i.estimate_id=e.id)),'[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.djm_set_pkb_quote_owner_review(boolean), public.djm_submit_pkb_quote_review(uuid,uuid,uuid[]),
  public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,text,numeric,text), public.djm_get_pkb_quote_review(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_set_pkb_quote_owner_review(boolean), public.djm_submit_pkb_quote_review(uuid,uuid,uuid[]),
  public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,text,numeric,text), public.djm_get_pkb_quote_review(uuid)
  TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
