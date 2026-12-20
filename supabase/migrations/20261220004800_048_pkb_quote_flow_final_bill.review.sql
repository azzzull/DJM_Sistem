-- KANDIDAT 048 · Alur penawaran → pengerjaan → tagihan aktual PKB.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada kandidat 047 (ACC Owner penawaran).
-- Jangan dijalankan ke Supabase produksi tanpa rencana baseline dan izin eksplisit.
--
-- Isi (disetujui pengguna 20 Desember 2026, lihat docs/decisions/OPEN_DECISIONS.md):
--  1. Penawaran baru otomatis masuk antrean ACC Owner bila syarat 047 aktif (tanpa tombol "Ajukan").
--     Versi lama yang digantikan dikeluarkan dari antrean yang masih menunggu.
--  2. Owner dapat memberi diskon per item dan/atau diskon total saat menyetujui penawaran.
--  3. Item yang ditolak pelanggan dapat ditandai "lain kali" menjadi rekomendasi tertunda per kendaraan.
--  4. Tagihan aktual: dihitung dari item yang disetujui pelanggan dan pemakaian nyata (sparepart keluar bersih,
--     jasa disetujui, barang non-stok terpasang), lalu diajukan ke Owner yang menetapkan diskon akhir.
--     Penomoran kwitansi, pembayaran, dan pengiriman dokumen tetap di luar cakupan (lihat keputusan terbuka).
--
-- Prinsip: hanya menambah objek. Fungsi 040–046 tidak diganti. Dari 047 hanya djm_get_pkb_quote_review yang diganti
-- (keluaran bertambah, kunci lama tetap) dan overload keputusan lama dicabut aksesnya agar hanya ada satu jalur keputusan.
BEGIN;
SET LOCAL lock_timeout='5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Antrean ACC Owner otomatis
-- ---------------------------------------------------------------------------------------------------------------

-- Dijalankan di akhir transaksi penerbitan penawaran, saat baris dan total versi sudah final.
CREATE FUNCTION djm.enqueue_pkb_quote_owner_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_settings djm.pkb_quote_review_settings; v_quote djm.estimate_versions; v_review uuid; v_actor uuid;
  v_dropped record;
BEGIN
  SELECT * INTO v_settings FROM djm.pkb_quote_review_settings;
  IF NOT coalesce(v_settings.required,false) THEN RETURN NULL; END IF;
  SELECT * INTO v_quote FROM djm.estimate_versions WHERE id=NEW.id;
  IF NOT FOUND OR v_quote.workshop_job_id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM djm.service_orders WHERE id=v_quote.service_order_id FOR NO KEY UPDATE;

  -- Versi yang sudah digantikan tidak boleh tetap menunggu keputusan Owner.
  FOR v_dropped IN
    DELETE FROM djm.pkb_quote_review_items i USING djm.pkb_quote_reviews r, djm.estimate_versions e
    WHERE r.id=i.review_id AND e.id=i.estimate_id AND r.service_order_id=v_quote.service_order_id
      AND r.status='pending' AND e.status='superseded'
    RETURNING i.review_id,i.estimate_id
  LOOP
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(auth.uid(),'pkb_quote_review_item_superseded','pkb_quote_review',v_dropped.review_id,
      jsonb_build_object('estimate_id',v_dropped.estimate_id));
  END LOOP;
  DELETE FROM djm.pkb_quote_reviews r WHERE r.service_order_id=v_quote.service_order_id AND r.status='pending'
    AND NOT EXISTS (SELECT 1 FROM djm.pkb_quote_review_items i WHERE i.review_id=r.id);

  IF v_quote.status='sent' AND v_quote.created_at>=v_settings.enabled_at
    AND NOT EXISTS (SELECT 1 FROM djm.pkb_quote_review_items WHERE estimate_id=v_quote.id) THEN
    v_actor:=coalesce(auth.uid(),v_quote.created_by);
    IF v_actor IS NULL THEN RAISE EXCEPTION 'Pembuat penawaran tidak diketahui.' USING ERRCODE='22023'; END IF;
    SELECT id INTO v_review FROM djm.pkb_quote_reviews
      WHERE service_order_id=v_quote.service_order_id AND status='pending' ORDER BY submitted_at LIMIT 1 FOR UPDATE;
    IF v_review IS NULL THEN
      INSERT INTO djm.pkb_quote_reviews(service_order_id,subtotal,grand_total,submitted_by)
      VALUES(v_quote.service_order_id,0,0,v_actor) RETURNING id INTO v_review;
    END IF;
    INSERT INTO djm.pkb_quote_review_items(review_id,estimate_id) VALUES(v_review,v_quote.id);
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'pkb_quote_review_auto_submitted','pkb_quote_review',v_review,
      jsonb_build_object('pkb_id',v_quote.service_order_id,'estimate_id',v_quote.id,'total',v_quote.total_estimate));
  END IF;

  -- Subtotal antrean yang masih menunggu selalu mengikuti isi terkini (belum ada diskon sebelum diputuskan).
  UPDATE djm.pkb_quote_reviews r SET subtotal=s.total,grand_total=s.total
  FROM (SELECT i.review_id,sum(e.total_estimate) total FROM djm.pkb_quote_review_items i
        JOIN djm.estimate_versions e ON e.id=i.estimate_id GROUP BY i.review_id) s
  WHERE r.id=s.review_id AND r.service_order_id=v_quote.service_order_id AND r.status='pending';
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER pkb_quote_owner_review_enqueue AFTER INSERT ON djm.estimate_versions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION djm.enqueue_pkb_quote_owner_review();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Diskon per item saat Owner menyetujui penawaran
-- ---------------------------------------------------------------------------------------------------------------

ALTER TABLE djm.pkb_quote_reviews
  ADD COLUMN line_discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (line_discount_amount >= 0),
  ADD CONSTRAINT pkb_quote_reviews_line_discount_within CHECK (line_discount_amount <= discount_amount);

CREATE TABLE djm.pkb_quote_review_line_discounts (
  review_id uuid NOT NULL REFERENCES djm.pkb_quote_reviews(id) ON DELETE RESTRICT,
  line_id uuid NOT NULL REFERENCES djm.estimate_lines(id) ON DELETE RESTRICT,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (line_id),
  UNIQUE (review_id, line_id)
);
ALTER TABLE djm.pkb_quote_review_line_discounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_quote_review_line_discounts FROM PUBLIC, anon, authenticated;

-- Validasi daftar diskon per item: [{"line_id": uuid, "amount": "1000.00"}], hanya baris milik penawaran yang diulas.
CREATE FUNCTION djm.pkb_line_discount_input(p_lines jsonb, p_allowed jsonb)
RETURNS TABLE(line_id uuid, amount numeric) LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines)='null' THEN RETURN; END IF;
  IF jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines)>200 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lines) x WHERE jsonb_typeof(x)<>'object'
      OR jsonb_typeof(x->'line_id')<>'string' OR jsonb_typeof(x->'amount') NOT IN ('string','number')
  ) THEN RAISE EXCEPTION 'Daftar diskon per item tidak valid.' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) x GROUP BY x->>'line_id' HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Satu item hanya boleh punya satu diskon.' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lines) x
    LEFT JOIN jsonb_to_recordset(p_allowed) a(line_id uuid,amount numeric) ON a.line_id=(x->>'line_id')::uuid
    WHERE a.line_id IS NULL OR (x->>'amount')::numeric<0 OR (x->>'amount')::numeric<>round((x->>'amount')::numeric,2)
      OR (x->>'amount')::numeric>a.amount
  ) THEN RAISE EXCEPTION 'Diskon item harus milik penawaran ini dan tidak melebihi nilai item.' USING ERRCODE='22023'; END IF;
  RETURN QUERY
  SELECT (x->>'line_id')::uuid,(x->>'amount')::numeric FROM jsonb_array_elements(p_lines) x;
END;
$$;

-- Diskon total (persen/nominal) setelah diskon item. Mengembalikan nominal diskon total.
CREATE FUNCTION djm.pkb_order_discount(p_base numeric, p_type text, p_value numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v numeric;
BEGIN
  IF p_type IS NULL AND p_value IS NULL THEN RETURN 0; END IF;
  IF p_type IS NULL OR p_type NOT IN ('percent','amount') OR p_value IS NULL OR p_value<0
    OR p_value<>round(p_value,2) OR p_value>=1e16 OR (p_type='percent' AND p_value>100) THEN
    RAISE EXCEPTION 'Periksa diskon.' USING ERRCODE='22023';
  END IF;
  v:=CASE p_type WHEN 'percent' THEN round(p_base*p_value/100,2) ELSE p_value END;
  IF v>p_base THEN RAISE EXCEPTION 'Diskon melebihi total.' USING ERRCODE='22023'; END IF;
  RETURN v;
END;
$$;

-- Keputusan Owner dengan diskon per item. Menggantikan overload 047 (aksesnya dicabut di bawah).
CREATE FUNCTION public.djm_decide_pkb_quote_review(
  p_pkb_id uuid,p_review_id uuid,p_request_key uuid,p_outcome text,
  p_line_discounts jsonb,p_discount_type text,p_discount_value numeric,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='decide_pkb_quote_review_v2';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_review_id,p_outcome,p_line_discounts,p_discount_type,p_discount_value,p_note));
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
$$;

-- Baca review: sama dengan 047 ditambah diskon item per review. Nominal dikirim sebagai teks seperti RPC 040–044
-- (versi 047 mengirim angka JSON yang ditolak parser frontend).
CREATE OR REPLACE FUNCTION public.djm_get_pkb_quote_review(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_required boolean;
BEGIN
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT required INTO v_required FROM djm.pkb_quote_review_settings;
  RETURN jsonb_build_object(
    'pkb_id',p_pkb_id,'required',v_required,'can_decide',v_role='owner','auto_submit',true,
    'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',r.id,'status',r.status,'subtotal',r.subtotal::text,'discount_type',r.discount_type,'discount_value',r.discount_value::text,
      'discount_amount',r.discount_amount::text,'line_discount_amount',r.line_discount_amount::text,'grand_total',r.grand_total::text,
      'submitted_at',r.submitted_at,'submitted_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=r.submitted_by),
      'decided_at',r.decided_at,'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=r.decided_by),
      'note',r.decision_note,
      'estimate_ids',(SELECT coalesce(jsonb_agg(i.estimate_id ORDER BY i.estimate_id),'[]') FROM djm.pkb_quote_review_items i WHERE i.review_id=r.id),
      'line_discounts',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',d.line_id,'amount',d.amount::text) ORDER BY d.line_id),'[]')
        FROM djm.pkb_quote_review_line_discounts d WHERE d.review_id=r.id)
    ) ORDER BY r.submitted_at DESC) FROM djm.pkb_quote_reviews r WHERE r.service_order_id=p_pkb_id AND EXISTS (
      SELECT 1 FROM djm.pkb_quote_review_items i JOIN djm.estimate_versions e ON e.id=i.estimate_id
      WHERE i.review_id=r.id AND e.status<>'superseded')),'[]'::jsonb),
    'unsubmitted',coalesce((SELECT jsonb_agg(e.id ORDER BY e.version_no) FROM djm.estimate_versions e
      WHERE e.service_order_id=p_pkb_id AND e.workshop_job_id IS NOT NULL AND e.status='sent'
        AND NOT EXISTS (SELECT 1 FROM djm.pkb_quote_review_items i WHERE i.estimate_id=e.id)),'[]'::jsonb));
END;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Rekomendasi tertunda ("lain kali")
-- ---------------------------------------------------------------------------------------------------------------

CREATE TABLE djm.pkb_deferred_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL UNIQUE REFERENCES djm.estimate_lines(id) ON DELETE RESTRICT,
  decision_id uuid NOT NULL UNIQUE REFERENCES djm.pkb_estimate_decisions(id) ON DELETE RESTRICT,
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES djm.customers(id) ON DELETE RESTRICT,
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  follow_up_on date,
  note text CHECK (length(note) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','dismissed')),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  closed_at timestamptz,
  closed_note text CHECK (length(closed_note) BETWEEN 1 AND 500),
  closed_service_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  CHECK ((status='open') = (closed_at IS NULL)),
  CHECK ((status='open') = (closed_by IS NULL)),
  CHECK (closed_service_order_id IS NULL OR status='done')
);
CREATE INDEX pkb_deferred_recommendations_vehicle_idx ON djm.pkb_deferred_recommendations(vehicle_id, status, follow_up_on);
ALTER TABLE djm.pkb_deferred_recommendations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_deferred_recommendations FROM PUBLIC, anon, authenticated;

-- Tandai item yang ditolak pelanggan sebagai "lain kali". Keputusan pelanggan tetap 'rejected' (040 tidak berubah).
CREATE FUNCTION public.djm_defer_pkb_estimate_line(
  p_pkb_id uuid,p_request_key uuid,p_line_id uuid,p_follow_up_on date,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='defer_pkb_estimate_line';
  v_note text:=nullif(btrim(p_note),'');
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_line_id,p_follow_up_on,v_note));
  v_result jsonb; v_order djm.service_orders; v_line record; v_id uuid;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;
  IF p_follow_up_on IS NOT NULL AND p_follow_up_on<(now() AT TIME ZONE 'Asia/Jakarta')::date THEN
    RAISE EXCEPTION 'Tanggal pengingat tidak boleh di masa lalu.' USING ERRCODE='22023';
  END IF;
  v_order:=djm.pkb_lock_order(p_pkb_id,true);
  SELECT l.id,l.description,d.id decision_id,d.outcome INTO v_line FROM djm.estimate_lines l
    JOIN djm.estimate_versions e ON e.id=l.estimate_id AND e.service_order_id=p_pkb_id
    LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id WHERE l.id=p_line_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item penawaran tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_line.outcome IS DISTINCT FROM 'rejected' THEN
    RAISE EXCEPTION 'Hanya item yang ditolak pelanggan yang dapat ditunda.' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_deferred_recommendations WHERE line_id=p_line_id) THEN
    RAISE EXCEPTION 'Item ini sudah ditandai lain kali.' USING ERRCODE='40001';
  END IF;
  INSERT INTO djm.pkb_deferred_recommendations(line_id,decision_id,service_order_id,vehicle_id,customer_id,description,follow_up_on,note,created_by)
  VALUES(p_line_id,v_line.decision_id,p_pkb_id,v_order.vehicle_id,v_order.customer_id,left(v_line.description,500),p_follow_up_on,v_note,v_actor)
  RETURNING id INTO v_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_line_deferred','pkb_deferred_recommendation',v_id,
    jsonb_build_object('pkb_id',p_pkb_id,'line_id',p_line_id,'follow_up_on',p_follow_up_on));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_id,'status','open'));
END;
$$;

-- Tutup rekomendasi tertunda: dikerjakan (opsional menautkan PKB baru milik kendaraan yang sama) atau diabaikan.
CREATE FUNCTION public.djm_close_deferred_recommendation(
  p_id uuid,p_request_key uuid,p_outcome text,p_service_order_id uuid,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='close_deferred_recommendation';
  v_note text:=nullif(btrim(p_note),'');
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_id,p_outcome,p_service_order_id,v_note));
  v_result jsonb; v_row djm.pkb_deferred_recommendations;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('done','dismissed') THEN RAISE EXCEPTION 'Pilih dikerjakan atau diabaikan.' USING ERRCODE='22023'; END IF;
  IF p_outcome='dismissed' AND p_service_order_id IS NOT NULL THEN RAISE EXCEPTION 'PKB hanya untuk rekomendasi yang dikerjakan.' USING ERRCODE='22023'; END IF;
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_row FROM djm.pkb_deferred_recommendations WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rekomendasi tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_row.status<>'open' THEN RAISE EXCEPTION 'Rekomendasi sudah ditutup.' USING ERRCODE='40001'; END IF;
  IF p_service_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM djm.service_orders WHERE id=p_service_order_id AND vehicle_id=v_row.vehicle_id
  ) THEN RAISE EXCEPTION 'PKB harus milik kendaraan yang sama.' USING ERRCODE='22023'; END IF;
  UPDATE djm.pkb_deferred_recommendations SET status=p_outcome,closed_by=v_actor,closed_at=clock_timestamp(),
    closed_note=v_note,closed_service_order_id=p_service_order_id WHERE id=p_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_deferred_'||p_outcome,'pkb_deferred_recommendation',p_id,
    jsonb_build_object('service_order_id',p_service_order_id,'note',v_note));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',p_id,'status',p_outcome));
END;
$$;

-- Daftar rekomendasi tertunda untuk satu kendaraan (dipakai di PKB berikutnya dan follow-up WhatsApp manual).
CREATE FUNCTION public.djm_list_vehicle_deferred_recommendations(p_vehicle_id uuid,p_include_closed boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('vehicle_id',p_vehicle_id,'items',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',r.id,'line_id',r.line_id,'status',r.status,'description',r.description,'follow_up_on',r.follow_up_on,'note',r.note,
    'pkb_id',r.service_order_id,'pkb_number',o.order_number,'quoted_amount',l.line_total::text,'created_at',r.created_at,
    'created_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=r.created_by),
    'closed_at',r.closed_at,'closed_note',r.closed_note,'closed_pkb_id',r.closed_service_order_id
  ) ORDER BY r.status='open' DESC,r.follow_up_on NULLS LAST,r.created_at DESC)
  FROM djm.pkb_deferred_recommendations r JOIN djm.service_orders o ON o.id=r.service_order_id
  JOIN djm.estimate_lines l ON l.id=r.line_id
  WHERE r.vehicle_id=p_vehicle_id AND (coalesce(p_include_closed,false) OR r.status='open')),'[]'::jsonb));
END;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Tagihan aktual dengan ACC Owner
-- ---------------------------------------------------------------------------------------------------------------

CREATE TABLE djm.pkb_final_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  version_no integer NOT NULL CHECK (version_no >= 1),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','returned')),
  subtotal numeric(18,2) NOT NULL CHECK (subtotal >= 0),
  line_discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (line_discount_amount >= 0),
  discount_type text CHECK (discount_type IN ('percent','amount')),
  discount_value numeric(18,2) CHECK (discount_value >= 0),
  order_discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (order_discount_amount >= 0),
  grand_total numeric(18,2) NOT NULL CHECK (grand_total >= 0),
  submitted_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  decision_note text CHECK (length(decision_note) BETWEEN 1 AND 500),
  UNIQUE (service_order_id, version_no),
  CHECK ((discount_type IS NULL) = (discount_value IS NULL)),
  CHECK (discount_type IS DISTINCT FROM 'percent' OR discount_value <= 100),
  CHECK (grand_total = subtotal - line_discount_amount - order_discount_amount),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK (status <> 'returned' OR decision_note IS NOT NULL)
);
-- Satu tagihan aktual yang menunggu atau disetujui per PKB; versi baru dibuat setelah dikembalikan.
CREATE UNIQUE INDEX pkb_final_bills_open_idx ON djm.pkb_final_bills(service_order_id) WHERE status IN ('pending','approved');

CREATE TABLE djm.pkb_final_bill_lines (
  bill_id uuid NOT NULL REFERENCES djm.pkb_final_bills(id) ON DELETE RESTRICT,
  estimate_line_id uuid NOT NULL REFERENCES djm.estimate_lines(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  item_type text NOT NULL CHECK (item_type IN ('part','labor','external_service','non_stock')),
  description text NOT NULL,
  unit text,
  quoted_qty numeric NOT NULL CHECK (quoted_qty > 0),
  actual_qty numeric NOT NULL CHECK (actual_qty > 0 AND actual_qty <= quoted_qty),
  unit_price numeric(18,2) NOT NULL CHECK (unit_price >= 0),
  amount numeric(18,2) NOT NULL CHECK (amount >= 0),
  suggested_discount numeric(18,2) NOT NULL DEFAULT 0 CHECK (suggested_discount >= 0 AND suggested_discount <= amount),
  discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0 AND discount_amount <= amount),
  PRIMARY KEY (bill_id, estimate_line_id)
);
ALTER TABLE djm.pkb_final_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.pkb_final_bill_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_final_bills, djm.pkb_final_bill_lines FROM PUBLIC, anon, authenticated;

-- Sumber tagihan aktual: hanya item yang disetujui pelanggan pada versi penawaran terakhir tiap pekerjaan.
--  * Sparepart: jumlah keluar bersih (keluar dikurangi retur) per SKU, dibagikan ke baris berurutan, maksimal jumlah disetujui.
--  * Jasa/jasa luar: jumlah yang disetujui.  * Non-stok: jumlah disetujui bila barang sudah terpasang.
-- Diskon saran: diskon item dari ACC Owner diprorata sesuai jumlah aktual.
CREATE FUNCTION djm.pkb_final_bill_source(p_pkb uuid)
RETURNS TABLE(estimate_line_id uuid,job_id uuid,item_type text,description text,unit text,quoted_qty numeric,
  actual_qty numeric,unit_price numeric,amount numeric,suggested_discount numeric,review_id uuid)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH latest AS (
    SELECT DISTINCT ON (e.workshop_job_id) e.id,e.workshop_job_id FROM djm.estimate_versions e
    JOIN djm.service_jobs j ON j.id=e.workshop_job_id AND j.service_order_id=p_pkb
    WHERE e.service_order_id=p_pkb AND e.status<>'superseded' ORDER BY e.workshop_job_id,e.version_no DESC
  ), approved AS (
    SELECT l.*,q.workshop_job_id job FROM latest q JOIN djm.estimate_lines l ON l.estimate_id=q.id
    JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
  ), parts AS (
    SELECT a.id,greatest(0,least(a.qty,coalesce(i.net_qty,0)-coalesce(sum(a.qty) OVER (
      PARTITION BY a.job,a.sparepart_id ORDER BY a.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) qty
    FROM approved a LEFT JOIN LATERAL (SELECT net_qty FROM djm.pkb_issued_quantities(a.job) x WHERE x.sparepart_id=a.sparepart_id) i ON true
    WHERE a.item_type='part'
  ), actual AS (
    SELECT a.*,CASE a.item_type WHEN 'part' THEN p.qty
      WHEN 'non_stock' THEN CASE WHEN n.state='installed' THEN a.qty ELSE 0 END ELSE a.qty END actual
    FROM approved a LEFT JOIN parts p ON p.id=a.id LEFT JOIN djm.pkb_non_stock_items n ON n.id=a.non_stock_item_id
  )
  SELECT a.id,a.job,a.item_type,a.description,a.quoted_unit,a.qty,a.actual,a.unit_price,round(a.actual*a.unit_price,2),
    least(round(a.actual*a.unit_price,2),coalesce(round(ld.amount*a.actual/a.qty,2),0)),
    (SELECT i.review_id FROM djm.pkb_quote_review_items i JOIN djm.pkb_quote_reviews r ON r.id=i.review_id AND r.status='approved'
     WHERE i.estimate_id=a.estimate_id)
  FROM actual a LEFT JOIN djm.pkb_quote_review_line_discounts ld ON ld.line_id=a.id
  WHERE a.actual>0
$$;

-- Diskon total saran: diskon total tiap ACC penawaran diterapkan ulang pada nilai aktualnya (persen tetap persen,
-- nominal dibatasi nilai aktual).
CREATE FUNCTION djm.pkb_final_bill_suggested_order_discount(p_pkb uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(sum(CASE r.discount_type WHEN 'percent' THEN round(s.net*r.discount_value/100,2)
    WHEN 'amount' THEN least(r.discount_value,s.net) ELSE 0 END),0)
  FROM (SELECT review_id,sum(amount-suggested_discount) net FROM djm.pkb_final_bill_source(p_pkb)
        WHERE review_id IS NOT NULL GROUP BY review_id) s
  JOIN djm.pkb_quote_reviews r ON r.id=s.review_id
$$;

CREATE FUNCTION djm.pkb_final_bill_json(p_bill uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id',b.id,'version',b.version_no,'status',b.status,'subtotal',b.subtotal::text,
    'line_discount_amount',b.line_discount_amount::text,'discount_type',b.discount_type,'discount_value',b.discount_value::text,
    'order_discount_amount',b.order_discount_amount::text,'grand_total',b.grand_total::text,'submitted_at',b.submitted_at,
    'submitted_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=b.submitted_by),'decided_at',b.decided_at,
    'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=b.decided_by),'note',b.decision_note,
    'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',l.estimate_line_id,'job_id',l.job_id,'kind',l.item_type,
      'label',l.description,'unit',l.unit,'quoted_qty',l.quoted_qty::text,'qty',l.actual_qty::text,'price',l.unit_price::text,
      'amount',l.amount::text,'suggested_discount',l.suggested_discount::text,'discount',l.discount_amount::text) ORDER BY j.created_at,l.item_type,l.description),'[]')
      FROM djm.pkb_final_bill_lines l JOIN djm.service_jobs j ON j.id=l.job_id WHERE l.bill_id=b.id))
  FROM djm.pkb_final_bills b WHERE b.id=p_bill
$$;

-- Pratinjau + riwayat tagihan aktual. Owner dan Admin dapat membaca; tidak memuat modal atau margin.
CREATE FUNCTION public.djm_get_pkb_final_bill(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_open integer; v_jobs integer;
BEGIN
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT count(*),count(*) FILTER (WHERE status<>'completed') INTO v_jobs,v_open FROM djm.service_jobs WHERE service_order_id=p_pkb_id;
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
$$;

-- Ajukan tagihan aktual ke Owner setelah semua pekerjaan selesai. Snapshot memakai diskon saran.
CREATE FUNCTION public.djm_submit_pkb_final_bill(p_pkb_id uuid,p_request_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='submit_pkb_final_bill';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id)); v_result jsonb;
  v_bill uuid; v_version integer; v_subtotal numeric; v_lines numeric; v_order numeric;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  IF NOT EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id)
    OR EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status<>'completed') THEN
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
$$;

-- Owner menyetujui (dengan diskon item dan total final) atau mengembalikan tagihan aktual.
-- Tagihan ditolak bila data sumber berubah sejak diajukan (pemakaian, keputusan, atau pekerjaan baru).
CREATE FUNCTION public.djm_decide_pkb_final_bill(
  p_pkb_id uuid,p_bill_id uuid,p_request_key uuid,p_outcome text,
  p_line_discounts jsonb,p_discount_type text,p_discount_value numeric,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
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
    IF EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status<>'completed') OR EXISTS (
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
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Hak akses
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION djm.enqueue_pkb_quote_owner_review(), djm.pkb_line_discount_input(jsonb,jsonb),
  djm.pkb_order_discount(numeric,text,numeric), djm.pkb_final_bill_source(uuid),
  djm.pkb_final_bill_suggested_order_discount(uuid), djm.pkb_final_bill_json(uuid) FROM PUBLIC, anon, authenticated;
-- Satu jalur keputusan Owner: overload 047 tanpa diskon item tidak lagi dapat dipanggil dari API.
REVOKE ALL ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,text,numeric,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text),
  public.djm_defer_pkb_estimate_line(uuid,uuid,uuid,date,text), public.djm_close_deferred_recommendation(uuid,uuid,text,uuid,text),
  public.djm_list_vehicle_deferred_recommendations(uuid,boolean), public.djm_get_pkb_final_bill(uuid),
  public.djm_submit_pkb_final_bill(uuid,uuid), public.djm_decide_pkb_final_bill(uuid,uuid,uuid,text,jsonb,text,numeric,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text),
  public.djm_defer_pkb_estimate_line(uuid,uuid,uuid,date,text), public.djm_close_deferred_recommendation(uuid,uuid,text,uuid,text),
  public.djm_list_vehicle_deferred_recommendations(uuid,boolean), public.djm_get_pkb_final_bill(uuid),
  public.djm_submit_pkb_final_bill(uuid,uuid), public.djm_decide_pkb_final_bill(uuid,uuid,uuid,text,jsonb,text,numeric,text)
  TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
