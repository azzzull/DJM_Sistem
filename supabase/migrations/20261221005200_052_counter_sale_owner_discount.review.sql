-- KANDIDAT 052 · Diskon Owner pada nota penjualan langsung.
-- STATUS: kandidat. Bergantung pada 048 (helper diskon) dan 051 (nota penjualan langsung). Jangan dijalankan ke Supabase
-- produksi tanpa izin eksplisit.
--
-- Permintaan pengguna 21 Desember 2026: saat ACC nota, Owner dapat memberi diskon. Bentuknya sama dengan ACC tagihan
-- aktual 048: diskon per item (nominal, maksimal nilai item) lalu diskon total (persen atau nominal) dari sisa setelah
-- diskon item. Admin tidak dapat memberi diskon (keputusan tetap khusus Owner). Pembayaran memakai total setelah diskon.
-- Aditif: kolom baru bernilai bawaan 0 sehingga nota lama tetap sah; overload keputusan 051 dicabut dari API.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.counter_sale_lines
  ADD COLUMN discount_amount numeric(18,2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT counter_sale_lines_discount_check CHECK (discount_amount >= 0 AND discount_amount <= amount);

ALTER TABLE djm.counter_sales
  ADD COLUMN line_discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (line_discount_amount >= 0),
  ADD COLUMN discount_type text CHECK (discount_type IN ('percent','amount')),
  ADD COLUMN discount_value numeric(18,2) CHECK (discount_value >= 0),
  ADD COLUMN order_discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (order_discount_amount >= 0),
  ADD COLUMN grand_total numeric(18,2) GENERATED ALWAYS AS (subtotal - line_discount_amount - order_discount_amount) STORED,
  ADD CONSTRAINT counter_sales_grand_total_check CHECK (subtotal - line_discount_amount - order_discount_amount >= 0),
  ADD CONSTRAINT counter_sales_discount_pair_check CHECK ((discount_type IS NULL) = (discount_value IS NULL));

-- Uang diterima kini dibandingkan dengan total setelah diskon (051 membandingkan dengan subtotal).
DO $$
DECLARE v_name text;
BEGIN
  SELECT conname INTO STRICT v_name FROM pg_constraint
  WHERE conrelid='djm.counter_sales'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%cash_tendered >= subtotal%';
  EXECUTE format('ALTER TABLE djm.counter_sales DROP CONSTRAINT %I', v_name);
END;
$$;
ALTER TABLE djm.counter_sales ADD CONSTRAINT counter_sales_tendered_check
  CHECK (cash_tendered IS NULL OR (payment_method='cash' AND cash_tendered >= subtotal - line_discount_amount - order_discount_amount));

CREATE OR REPLACE FUNCTION djm.counter_sale_json(p_sale uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id',s.id,'status',s.status,'sale_number',s.sale_number,'buyer_name',s.buyer_name,
    'buyer_phone',s.buyer_phone,'note',s.note,'subtotal',s.subtotal::text,
    'line_discount_amount',s.line_discount_amount::text,'discount_type',s.discount_type,'discount_value',s.discount_value::text,
    'order_discount_amount',s.order_discount_amount::text,'grand_total',s.grand_total::text,'created_at',s.created_at,
    'created_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.created_by),'decided_at',s.decided_at,
    'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.decided_by),'decision_note',s.decision_note,
    'payment_method',s.payment_method,'payment_reference',s.payment_reference,'cash_tendered',s.cash_tendered::text,
    'change',CASE WHEN s.cash_tendered IS NOT NULL THEN (s.cash_tendered-s.grand_total)::text END,'paid_at',s.paid_at,
    'paid_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.paid_by),
    'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_no',l.line_no,'sparepart_id',l.sparepart_id,'sku',l.sku,
      'label',l.description,'unit',l.unit,'qty',l.qty::text,'price',l.unit_price::text,'amount',l.amount::text,
      'discount',l.discount_amount::text,
      'stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=l.sparepart_id),0)::text)
      ORDER BY l.line_no),'[]') FROM djm.counter_sale_lines l WHERE l.sale_id=s.id))
  FROM djm.counter_sales s WHERE s.id=p_sale
$$;

-- Owner: ACC dengan diskon (per item memakai sparepart_id sebagai line_id) mengeluarkan stok sekali; tolak tanpa diskon.
CREATE FUNCTION public.djm_decide_counter_sale(
  p_sale_id uuid, p_request_key uuid, p_outcome text, p_note text,
  p_line_discounts jsonb, p_discount_type text, p_discount_value numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_command text:='decide_counter_sale_v2'; v_done jsonb; v_sale djm.counter_sales%ROWTYPE;
  v_line djm.counter_sale_lines%ROWTYPE; v_note text:=nullif(btrim(p_note),''); v_allowed jsonb;
  v_lines numeric(18,2):=0; v_order numeric(18,2):=0;
BEGIN
  IF v_role<>'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat menyetujui nota.' USING ERRCODE='42501'; END IF;
  v_done:=djm.cashier_replay(v_command,p_request_key,
    md5(jsonb_build_array(p_sale_id,p_outcome,v_note,p_line_discounts,p_discount_type,p_discount_value)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('approved','rejected') OR (p_outcome='rejected' AND v_note IS NULL)
    OR (v_note IS NOT NULL AND length(v_note)>500) THEN
    RAISE EXCEPTION 'Keputusan tidak valid. Penolakan wajib disertai alasan.' USING ERRCODE='22023', DETAIL='decision_invalid';
  END IF;
  SELECT * INTO v_sale FROM djm.counter_sales WHERE id=p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nota tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_sale.status<>'pending' THEN
    RAISE EXCEPTION 'Nota sudah diputuskan.' USING ERRCODE='40001', DETAIL='sale_decided';
  END IF;
  IF p_outcome='approved' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',sparepart_id,'amount',amount)),'[]') INTO v_allowed
      FROM djm.counter_sale_lines WHERE sale_id=p_sale_id;
    BEGIN
      UPDATE djm.counter_sale_lines l SET discount_amount=d.amount
        FROM djm.pkb_line_discount_input(p_line_discounts,v_allowed) d WHERE l.sale_id=p_sale_id AND l.sparepart_id=d.line_id;
      SELECT coalesce(sum(discount_amount),0) INTO v_lines FROM djm.counter_sale_lines WHERE sale_id=p_sale_id;
      v_order:=djm.pkb_order_discount(v_sale.subtotal-v_lines,p_discount_type,p_discount_value);
    EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation THEN
      RAISE EXCEPTION 'Periksa diskon: diskon item maksimal nilai item, diskon total maksimal sisa setelah diskon item.'
        USING ERRCODE='22023', DETAIL='discount_invalid';
    END;
    FOR v_line IN SELECT * FROM djm.counter_sale_lines WHERE sale_id=p_sale_id ORDER BY sparepart_id LOOP
      BEGIN
        PERFORM djm.apply_stock_delta(v_line.sparepart_id,-v_line.qty,'cash_sale_out','counter_sales',p_sale_id,
          'counter-sale:'||p_sale_id||':'||v_line.line_no,auth.uid(),'Nota penjualan langsung');
      EXCEPTION WHEN check_violation THEN
        RAISE EXCEPTION 'Stok % tidak mencukupi untuk menyetujui nota.', v_line.description
          USING ERRCODE='23514', DETAIL='stock_insufficient';
      END;
    END LOOP;
  END IF;
  UPDATE djm.counter_sales SET status=p_outcome, decided_by=auth.uid(), decided_at=clock_timestamp(), decision_note=v_note,
    line_discount_amount=v_lines, order_discount_amount=v_order,
    discount_type=CASE WHEN p_outcome='approved' AND v_order>0 THEN p_discount_type END,
    discount_value=CASE WHEN p_outcome='approved' AND v_order>0 THEN p_discount_value END
    WHERE id=p_sale_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'counter_sale_'||p_outcome,'counter_sale',p_sale_id,jsonb_build_object('subtotal',v_sale.subtotal,
      'line_discount_amount',v_lines,'order_discount_amount',v_order,'grand_total',v_sale.subtotal-v_lines-v_order));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',p_sale_id,'status',p_outcome,
    'grand_total',(v_sale.subtotal-v_lines-v_order)::text));
END;
$$;

-- Pembayaran: uang diterima minimal total setelah diskon.
CREATE OR REPLACE FUNCTION public.djm_pay_counter_sale(
  p_sale_id uuid, p_request_key uuid, p_method text, p_reference text, p_cash_tendered text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_command text:='pay_counter_sale'; v_done jsonb; v_sale djm.counter_sales%ROWTYPE;
  v_ref text; v_tendered numeric(18,2); v_number text;
BEGIN
  v_done:=djm.cashier_replay(v_command,p_request_key,md5(jsonb_build_array(p_sale_id,p_method,p_reference,p_cash_tendered)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  v_ref:=djm.cashier_method(p_method,p_reference);
  SELECT * INTO v_sale FROM djm.counter_sales WHERE id=p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nota tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_sale.status='paid' THEN RAISE EXCEPTION 'Nota sudah lunas.' USING ERRCODE='40001', DETAIL='sale_paid'; END IF;
  IF v_sale.status<>'approved' THEN
    RAISE EXCEPTION 'Nota belum disetujui Owner.' USING ERRCODE='23514', DETAIL='sale_not_approved';
  END IF;
  IF p_cash_tendered IS NOT NULL THEN
    v_tendered:=djm.cashier_amount(p_cash_tendered);
    IF p_method<>'cash' OR v_tendered<v_sale.grand_total THEN
      RAISE EXCEPTION 'Uang diterima kurang dari total.' USING ERRCODE='22023', DETAIL='tendered_invalid';
    END IF;
  END IF;
  v_number:=djm.next_document_number('cash_receipt');
  UPDATE djm.counter_sales SET status='paid', sale_number=v_number, payment_method=p_method, payment_reference=v_ref,
    cash_tendered=v_tendered, paid_by=auth.uid(), paid_at=clock_timestamp() WHERE id=p_sale_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'counter_sale_paid','counter_sale',p_sale_id,
      jsonb_build_object('sale_number',v_number,'method',p_method,'amount',v_sale.grand_total));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',p_sale_id,'status','paid','sale_number',v_number));
END;
$$;

-- Daftar nota: menambah total setelah diskon (nota pending: sama dengan subtotal).
CREATE OR REPLACE FUNCTION public.djm_list_counter_sales(p_status text, p_query text, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_query text:=lower(btrim(p_query)); v_result jsonb;
BEGIN
  IF (p_status IS NOT NULL AND p_status NOT IN ('pending','approved','rejected','paid')) OR v_query IS NULL
    OR length(v_query)>80 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Filter nota tidak valid.' USING ERRCODE='22023';
  END IF;
  WITH matched AS (
    SELECT s.* FROM djm.counter_sales s
    WHERE (p_status IS NULL OR s.status=p_status)
      AND (v_query='' OR strpos(lower(concat_ws(' ',s.sale_number,s.buyer_name,s.buyer_phone)),v_query)>0
        OR EXISTS (SELECT 1 FROM djm.counter_sale_lines l WHERE l.sale_id=s.id
          AND strpos(lower(concat_ws(' ',l.sku,l.description)),v_query)>0))
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'can_decide',v_role='owner',
    'pending',(SELECT count(*) FROM djm.counter_sales WHERE status='pending'),
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'status',m.status,'sale_number',m.sale_number,
      'buyer_name',m.buyer_name,'subtotal',m.subtotal::text,'grand_total',m.grand_total::text,'created_at',m.created_at,
      'lines',(SELECT count(*) FROM djm.counter_sale_lines l WHERE l.sale_id=m.id)) ORDER BY m.created_at DESC,m.id)
      FROM (SELECT * FROM matched ORDER BY created_at DESC,id LIMIT p_limit OFFSET p_offset) m),'[]'::jsonb))
  INTO v_result;
  RETURN v_result;
END;
$$;

-- Satu jalur keputusan Owner: overload 051 tanpa diskon tidak lagi dapat dipanggil dari API.
REVOKE ALL ON FUNCTION public.djm_decide_counter_sale(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_decide_counter_sale(uuid,uuid,text,text,jsonb,text,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_decide_counter_sale(uuid,uuid,text,text,jsonb,text,numeric) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
