-- KANDIDAT 051 · Kasir: penjualan langsung (nota tunai), pembayaran PKB (DP/cicil), kwitansi bernomor, serah terima kendaraan.
-- STATUS: kandidat. Bergantung pada 048 (tagihan aktual) dan 049/050 (status PKB). Jangan dijalankan ke Supabase
-- produksi tanpa izin eksplisit.
--
-- Keputusan pengguna 21 Desember 2026:
--  * Nota penjualan langsung SELALU melalui ACC Owner. Stok dicek saat nota disimpan dan baru keluar SEKALI saat Owner
--    menyetujui. Nota ditolak tidak mengubah stok. Nota wajib dibayar lunas sekali bayar; nomor nota terbit saat lunas.
--    Nama dan telepon pembeli opsional. Harga = harga jual master saat nota disimpan (Admin tidak dapat mengubah harga).
--  * Pembayaran PKB boleh DP/cicil sejak PKB dibuat. Pembayaran tidak boleh melebihi sisa tagihan aktual yang sudah di-ACC;
--    sebelum tagihan ada, DP bebas. Lebih bayar diselesaikan dengan pengembalian dana (refund).
--  * Kwitansi PKB bernomor terbit otomatis saat tagihan aktual sudah di-ACC Owner dan pembayaran bersih = total.
--  * Setelah lunas, kasir menanyakan apakah kendaraan langsung diambil. Serah terima mengubah PKB menjadi 'completed'.
--  * Pembatalan nota/retur belum ada pada tahap ini.
-- Tabel bawaan invoices/invoice_lines/cash_sales/payments TIDAK dipakai: fungsi submit bawaannya mengeluarkan stok servis
-- lagi, padahal stok PKB sudah keluar lewat 040/043. Nomor dokumen memakai djm.document_sequences bawaan.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Idempotensi perintah kasir ---------------------------------------------------------------------------------------
CREATE TABLE djm.cashier_commands (
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  command_name text NOT NULL,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (actor_user_id, command_name, request_key)
);

CREATE FUNCTION djm.cashier_replay(p_command text, p_key uuid, p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_row djm.cashier_commands%ROWTYPE;
BEGIN
  IF p_key IS NULL THEN RAISE EXCEPTION 'Kunci permintaan wajib diisi.' USING ERRCODE='22023'; END IF;
  INSERT INTO djm.cashier_commands(actor_user_id,command_name,request_key,fingerprint)
    VALUES (auth.uid(),p_command,p_key,p_fingerprint) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT v_row FROM djm.cashier_commands
    WHERE actor_user_id=auth.uid() AND command_name=p_command AND request_key=p_key FOR UPDATE;
  IF v_row.fingerprint<>p_fingerprint THEN
    RAISE EXCEPTION 'Kunci permintaan sudah dipakai untuk perubahan lain.' USING ERRCODE='22023', DETAIL='request_mismatch';
  END IF;
  RETURN v_row.result;
END;
$$;

CREATE FUNCTION djm.cashier_done(p_command text, p_key uuid, p_result jsonb) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE djm.cashier_commands SET result=p_result
    WHERE actor_user_id=auth.uid() AND command_name=p_command AND request_key=p_key;
  SELECT p_result;
$$;

-- Nomor dokumen: NT-2026-00001 (nota tunai), KW-2026-00001 (kwitansi servis). Tahun mengikuti WIB.
CREATE FUNCTION djm.next_document_number(p_doc_type text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_year integer:=extract(year FROM (clock_timestamp() AT TIME ZONE 'Asia/Jakarta'))::integer; v_next bigint;
BEGIN
  IF p_doc_type NOT IN ('cash_receipt','service_receipt') THEN RAISE EXCEPTION 'Jenis dokumen tidak valid.'; END IF;
  INSERT INTO djm.document_sequences(doc_type,fiscal_year,last_number) VALUES (p_doc_type,v_year,1)
    ON CONFLICT (doc_type,fiscal_year) DO UPDATE SET last_number=djm.document_sequences.last_number+1
    RETURNING last_number INTO v_next;
  RETURN CASE p_doc_type WHEN 'cash_receipt' THEN 'NT' ELSE 'KW' END||'-'||v_year||'-'||lpad(v_next::text,5,'0');
END;
$$;

CREATE FUNCTION djm.cashier_amount(p_value text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF p_value IS NULL OR p_value !~ '^[0-9]{1,15}(\.[0-9]{1,2})?$' OR p_value::numeric<=0 THEN
    RAISE EXCEPTION 'Nominal tidak valid.' USING ERRCODE='22023', DETAIL='amount_invalid';
  END IF;
  RETURN p_value::numeric(18,2);
END;
$$;

CREATE FUNCTION djm.cashier_method(p_method text, p_reference text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF p_method IS NULL OR p_method NOT IN ('cash','transfer','qris','other') THEN
    RAISE EXCEPTION 'Metode pembayaran tidak valid.' USING ERRCODE='22023', DETAIL='method_invalid';
  END IF;
  IF p_reference IS NOT NULL AND length(btrim(p_reference))>80 THEN
    RAISE EXCEPTION 'Referensi pembayaran terlalu panjang.' USING ERRCODE='22023', DETAIL='reference_invalid';
  END IF;
  RETURN nullif(btrim(p_reference),'');
END;
$$;

-- Penjualan langsung ------------------------------------------------------------------------------------------------
CREATE TABLE djm.counter_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paid')),
  buyer_name text CHECK (length(buyer_name) BETWEEN 1 AND 120),
  buyer_phone text CHECK (buyer_phone ~ '^\+?[0-9]{6,15}$'),
  note text CHECK (length(note) BETWEEN 1 AND 500),
  subtotal numeric(18,2) NOT NULL CHECK (subtotal >= 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  decision_note text CHECK (length(decision_note) BETWEEN 1 AND 500),
  sale_number text UNIQUE,
  payment_method text CHECK (payment_method IN ('cash','transfer','qris','other')),
  payment_reference text CHECK (length(payment_reference) BETWEEN 1 AND 80),
  cash_tendered numeric(18,2) CHECK (cash_tendered > 0),
  paid_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  paid_at timestamptz,
  CHECK ((status='pending') = (decided_at IS NULL)),
  CHECK (status<>'rejected' OR decision_note IS NOT NULL),
  CHECK ((status='paid') = (paid_at IS NOT NULL AND sale_number IS NOT NULL AND payment_method IS NOT NULL)),
  CHECK (cash_tendered IS NULL OR (payment_method='cash' AND cash_tendered >= subtotal))
);
CREATE INDEX counter_sales_status_idx ON djm.counter_sales(status, created_at DESC);

CREATE TABLE djm.counter_sale_lines (
  sale_id uuid NOT NULL REFERENCES djm.counter_sales(id) ON DELETE RESTRICT,
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  sku text NOT NULL,
  description text NOT NULL,
  unit text NOT NULL,
  qty numeric(16,3) NOT NULL CHECK (qty > 0),
  unit_price numeric(18,2) NOT NULL CHECK (unit_price >= 0),
  amount numeric(18,2) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (sale_id, line_no),
  UNIQUE (sale_id, sparepart_id)
);

-- Pembayaran dan kwitansi PKB ---------------------------------------------------------------------------------------
CREATE TABLE djm.pkb_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('payment','refund')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','transfer','qris','other')),
  reference text CHECK (length(reference) BETWEEN 1 AND 80),
  note text CHECK (length(note) BETWEEN 1 AND 500),
  received_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pkb_payments_order_idx ON djm.pkb_payments(service_order_id, received_at);

CREATE TABLE djm.pkb_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL UNIQUE REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  bill_id uuid NOT NULL UNIQUE REFERENCES djm.pkb_final_bills(id) ON DELETE RESTRICT,
  receipt_number text NOT NULL UNIQUE,
  grand_total numeric(18,2) NOT NULL CHECK (grand_total >= 0),
  paid_total numeric(18,2) NOT NULL CHECK (paid_total = grand_total),
  bill_snapshot jsonb NOT NULL,
  issued_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE djm.cashier_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.counter_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.counter_sale_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.pkb_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.pkb_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.cashier_commands, djm.counter_sales, djm.counter_sale_lines, djm.pkb_payments, djm.pkb_receipts
  FROM PUBLIC, anon, authenticated;

-- Pencarian sparepart untuk dijual. Hanya master aktif dengan harga jual; tanpa harga modal.
CREATE FUNCTION public.djm_search_sale_spareparts(p_query text, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_query text:=lower(btrim(p_query));
BEGIN
  PERFORM djm.require_staff();
  IF v_query IS NULL OR length(v_query)>80 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Pencarian tidak valid.' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(x.item ORDER BY x.name, x.id) FROM (
    SELECT p.id, p.name, jsonb_build_object('id',p.id,'sku',p.sku,'name',p.name,'brand',b.name,'part_number',p.part_number,
      'unit',p.unit,'price',p.selling_price::text,'stock',coalesce(s.on_hand,0)::text) AS item
    FROM djm.spareparts p LEFT JOIN djm.part_brands b ON b.id=p.brand_id LEFT JOIN djm.stock_balances s ON s.sparepart_id=p.id
    WHERE p.active AND p.selling_price IS NOT NULL
      AND (v_query='' OR strpos(lower(concat_ws(' ',p.sku,p.name,b.name,p.part_number)),v_query)>0)
    ORDER BY p.name, p.id LIMIT p_limit) x),'[]'::jsonb));
END;
$$;

CREATE FUNCTION djm.counter_sale_json(p_sale uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id',s.id,'status',s.status,'sale_number',s.sale_number,'buyer_name',s.buyer_name,
    'buyer_phone',s.buyer_phone,'note',s.note,'subtotal',s.subtotal::text,'created_at',s.created_at,
    'created_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.created_by),'decided_at',s.decided_at,
    'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.decided_by),'decision_note',s.decision_note,
    'payment_method',s.payment_method,'payment_reference',s.payment_reference,'cash_tendered',s.cash_tendered::text,
    'change',CASE WHEN s.cash_tendered IS NOT NULL THEN (s.cash_tendered-s.subtotal)::text END,'paid_at',s.paid_at,
    'paid_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.paid_by),
    'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_no',l.line_no,'sparepart_id',l.sparepart_id,'sku',l.sku,
      'label',l.description,'unit',l.unit,'qty',l.qty::text,'price',l.unit_price::text,'amount',l.amount::text,
      'stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=l.sparepart_id),0)::text)
      ORDER BY l.line_no),'[]') FROM djm.counter_sale_lines l WHERE l.sale_id=s.id))
  FROM djm.counter_sales s WHERE s.id=p_sale
$$;

-- Admin/Owner menyimpan nota. Stok dicek cukup, BELUM dikurangi.
CREATE FUNCTION public.djm_create_counter_sale(
  p_request_key uuid, p_buyer_name text, p_buyer_phone text, p_note text, p_lines jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_command text:='create_counter_sale'; v_done jsonb; v_id uuid; v_line jsonb;
  v_no integer:=0; v_part djm.spareparts%ROWTYPE; v_qty numeric; v_total numeric(18,2):=0; v_stock numeric;
  v_name text:=nullif(btrim(p_buyer_name),''); v_phone text:=nullif(regexp_replace(coalesce(p_buyer_phone,''),'[\s.-]','','g'),'');
  v_note text:=nullif(btrim(p_note),'');
BEGIN
  v_done:=djm.cashier_replay(v_command,p_request_key,md5(jsonb_build_array(v_name,v_phone,v_note,p_lines)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Isi minimal satu barang.' USING ERRCODE='22023', DETAIL='lines_invalid';
  END IF;
  IF v_name IS NOT NULL AND length(v_name)>120 OR v_note IS NOT NULL AND length(v_note)>500 THEN
    RAISE EXCEPTION 'Nama atau catatan terlalu panjang.' USING ERRCODE='22023', DETAIL='buyer_invalid';
  END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^\+?[0-9]{6,15}$' THEN
    RAISE EXCEPTION 'Nomor telepon tidak valid.' USING ERRCODE='22023', DETAIL='phone_invalid';
  END IF;
  INSERT INTO djm.counter_sales(buyer_name,buyer_phone,note,subtotal,created_by)
    VALUES (v_name,v_phone,v_note,0,auth.uid()) RETURNING id INTO v_id;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_no:=v_no+1;
    IF jsonb_typeof(v_line)<>'object' OR v_line->>'qty' IS NULL OR (v_line->>'qty') !~ '^[0-9]{1,10}(\.[0-9]{1,3})?$'
      OR (v_line->>'qty')::numeric<=0 OR v_line->>'sparepart_id' IS NULL
      OR (v_line->>'sparepart_id') !~ '^[0-9a-fA-F-]{36}$' THEN
      RAISE EXCEPTION 'Barang atau jumlah tidak valid.' USING ERRCODE='22023', DETAIL='lines_invalid';
    END IF;
    v_qty:=(v_line->>'qty')::numeric;
    SELECT * INTO v_part FROM djm.spareparts WHERE id=(v_line->>'sparepart_id')::uuid;
    IF NOT FOUND OR NOT v_part.active OR v_part.selling_price IS NULL THEN
      RAISE EXCEPTION 'Sparepart tidak aktif atau belum memiliki harga jual.' USING ERRCODE='23514', DETAIL='part_unavailable';
    END IF;
    SELECT coalesce((SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=v_part.id),0) INTO v_stock;
    IF v_stock < v_qty THEN
      RAISE EXCEPTION 'Stok % tidak mencukupi (tersedia %).', v_part.name, v_stock USING ERRCODE='23514', DETAIL='stock_insufficient';
    END IF;
    BEGIN
      INSERT INTO djm.counter_sale_lines(sale_id,line_no,sparepart_id,sku,description,unit,qty,unit_price,amount)
        VALUES (v_id,v_no,v_part.id,v_part.sku,v_part.name,v_part.unit,v_qty,v_part.selling_price,round(v_qty*v_part.selling_price,2));
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Sparepart yang sama tercantum dua kali.' USING ERRCODE='22023', DETAIL='lines_duplicate';
    END;
    v_total:=v_total+round(v_qty*v_part.selling_price,2);
  END LOOP;
  UPDATE djm.counter_sales SET subtotal=v_total WHERE id=v_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'counter_sale_created','counter_sale',v_id,jsonb_build_object('subtotal',v_total,'lines',v_no));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',v_id,'status','pending'));
END;
$$;

-- Owner: ACC mengeluarkan stok sekali; tolak tidak menyentuh stok.
CREATE FUNCTION public.djm_decide_counter_sale(p_sale_id uuid, p_request_key uuid, p_outcome text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_command text:='decide_counter_sale'; v_done jsonb; v_sale djm.counter_sales%ROWTYPE;
  v_line djm.counter_sale_lines%ROWTYPE; v_note text:=nullif(btrim(p_note),'');
BEGIN
  IF v_role<>'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat menyetujui nota.' USING ERRCODE='42501'; END IF;
  v_done:=djm.cashier_replay(v_command,p_request_key,md5(jsonb_build_array(p_sale_id,p_outcome,v_note)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF p_outcome NOT IN ('approved','rejected') OR (p_outcome='rejected' AND v_note IS NULL)
    OR (v_note IS NOT NULL AND length(v_note)>500) THEN
    RAISE EXCEPTION 'Keputusan tidak valid. Penolakan wajib disertai alasan.' USING ERRCODE='22023', DETAIL='decision_invalid';
  END IF;
  SELECT * INTO v_sale FROM djm.counter_sales WHERE id=p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nota tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_sale.status<>'pending' THEN
    RAISE EXCEPTION 'Nota sudah diputuskan.' USING ERRCODE='40001', DETAIL='sale_decided';
  END IF;
  IF p_outcome='approved' THEN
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
  UPDATE djm.counter_sales SET status=p_outcome, decided_by=auth.uid(), decided_at=clock_timestamp(), decision_note=v_note
    WHERE id=p_sale_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'counter_sale_'||p_outcome,'counter_sale',p_sale_id,jsonb_build_object('subtotal',v_sale.subtotal));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',p_sale_id,'status',p_outcome));
END;
$$;

-- Admin/Owner: pembayaran lunas sekali bayar setelah ACC; nomor nota terbit.
CREATE FUNCTION public.djm_pay_counter_sale(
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
    IF p_method<>'cash' OR v_tendered<v_sale.subtotal THEN
      RAISE EXCEPTION 'Uang diterima kurang dari total.' USING ERRCODE='22023', DETAIL='tendered_invalid';
    END IF;
  END IF;
  v_number:=djm.next_document_number('cash_receipt');
  UPDATE djm.counter_sales SET status='paid', sale_number=v_number, payment_method=p_method, payment_reference=v_ref,
    cash_tendered=v_tendered, paid_by=auth.uid(), paid_at=clock_timestamp() WHERE id=p_sale_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'counter_sale_paid','counter_sale',p_sale_id,
      jsonb_build_object('sale_number',v_number,'method',p_method,'amount',v_sale.subtotal));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',p_sale_id,'status','paid','sale_number',v_number));
END;
$$;

CREATE FUNCTION public.djm_get_counter_sale(p_sale_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_result jsonb;
BEGIN
  v_result:=djm.counter_sale_json(p_sale_id);
  IF v_result IS NULL THEN RAISE EXCEPTION 'Nota tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  RETURN v_result||jsonb_build_object('can_decide',v_role='owner');
END;
$$;

CREATE FUNCTION public.djm_list_counter_sales(p_status text, p_query text, p_limit integer, p_offset integer) RETURNS jsonb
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
      'buyer_name',m.buyer_name,'subtotal',m.subtotal::text,'created_at',m.created_at,
      'lines',(SELECT count(*) FROM djm.counter_sale_lines l WHERE l.sale_id=m.id)) ORDER BY m.created_at DESC,m.id)
      FROM (SELECT * FROM matched ORDER BY created_at DESC,id LIMIT p_limit OFFSET p_offset) m),'[]'::jsonb))
  INTO v_result;
  RETURN v_result;
END;
$$;

-- Kasir PKB ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION djm.pkb_latest_bill(p_pkb uuid) RETURNS djm.pkb_final_bills
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT * FROM djm.pkb_final_bills WHERE service_order_id=p_pkb ORDER BY version_no DESC LIMIT 1
$$;

CREATE FUNCTION djm.pkb_net_paid(p_pkb uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(sum(CASE kind WHEN 'payment' THEN amount ELSE -amount END),0)::numeric(18,2)
  FROM djm.pkb_payments WHERE service_order_id=p_pkb
$$;

-- Terbitkan kwitansi bila tagihan terakhir sudah di-ACC dan pembayaran bersih = total. Mengembalikan id atau NULL.
CREATE FUNCTION djm.pkb_issue_receipt_if_settled(p_pkb uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_bill djm.pkb_final_bills; v_paid numeric(18,2); v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM djm.pkb_receipts WHERE service_order_id=p_pkb) THEN RETURN NULL; END IF;
  v_bill:=djm.pkb_latest_bill(p_pkb);
  IF v_bill.id IS NULL OR v_bill.status<>'approved' THEN RETURN NULL; END IF;
  v_paid:=djm.pkb_net_paid(p_pkb);
  IF v_paid<>v_bill.grand_total THEN RETURN NULL; END IF;
  INSERT INTO djm.pkb_receipts(service_order_id,bill_id,receipt_number,grand_total,paid_total,bill_snapshot,issued_by)
    VALUES (p_pkb,v_bill.id,djm.next_document_number('service_receipt'),v_bill.grand_total,v_paid,
      djm.pkb_final_bill_json(v_bill.id),auth.uid()) RETURNING id INTO v_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'pkb_receipt_issued','service_order',p_pkb,jsonb_build_object('receipt_id',v_id,'total',v_bill.grand_total));
  RETURN v_id;
END;
$$;

CREATE FUNCTION djm.pkb_cashier_json(p_pkb uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_bill djm.pkb_final_bills; v_paid numeric(18,2); v_receipt djm.pkb_receipts%ROWTYPE; v_status text;
BEGIN
  SELECT current_status INTO v_status FROM djm.service_orders WHERE id=p_pkb;
  v_bill:=djm.pkb_latest_bill(p_pkb);
  v_paid:=djm.pkb_net_paid(p_pkb);
  SELECT * INTO v_receipt FROM djm.pkb_receipts WHERE service_order_id=p_pkb;
  RETURN jsonb_build_object(
    'bill',CASE WHEN v_bill.id IS NOT NULL THEN djm.pkb_final_bill_json(v_bill.id) END,
    'net_paid',v_paid::text,
    'balance',CASE WHEN v_bill.status='approved' THEN (v_bill.grand_total-v_paid)::text END,
    'payments',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'amount',p.amount::text,'method',p.method,
      'reference',p.reference,'note',p.note,'received_at',p.received_at,
      'received_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=p.received_by)) ORDER BY p.received_at,p.id),'[]')
      FROM djm.pkb_payments p WHERE p.service_order_id=p_pkb),
    'receipt',CASE WHEN v_receipt.id IS NOT NULL THEN jsonb_build_object('id',v_receipt.id,'number',v_receipt.receipt_number,
      'total',v_receipt.grand_total::text,'issued_at',v_receipt.issued_at,
      'issued_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_receipt.issued_by),'bill',v_receipt.bill_snapshot) END,
    'can_pay',v_status NOT IN ('completed','cancelled') AND v_receipt.id IS NULL,
    'can_release',v_receipt.id IS NOT NULL AND v_status NOT IN ('completed','cancelled'));
END;
$$;

CREATE FUNCTION public.djm_get_pkb_cashier(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT jsonb_build_object('pkb_id',p.id,'order_number',p.order_number,'status',p.status,'customer',p.customer,
    'plate',p.plate,'vehicle',p.vehicle,'checked_in_at',p.checked_in_at) INTO v_result
  FROM djm.pkb_summaries p WHERE p.id=p_pkb_id;
  IF v_result IS NULL THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  RETURN v_result||djm.pkb_cashier_json(p_pkb_id);
END;
$$;

-- Daftar kasir: PKB terbuka yang punya tagihan aktual atau pembayaran, atau siap diambil.
CREATE FUNCTION public.djm_list_cashier_pkbs(p_query text, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_query text:=lower(btrim(p_query)); v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF v_query IS NULL OR length(v_query)>80 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset<0 THEN
    RAISE EXCEPTION 'Filter kasir tidak valid.' USING ERRCODE='22023';
  END IF;
  WITH matched AS (
    SELECT p.*, b.status AS bill_status, b.grand_total, djm.pkb_net_paid(p.id) AS net_paid, r.receipt_number
    FROM djm.pkb_summaries p
    LEFT JOIN LATERAL (SELECT * FROM djm.pkb_final_bills f WHERE f.service_order_id=p.id ORDER BY f.version_no DESC LIMIT 1) b ON true
    LEFT JOIN djm.pkb_receipts r ON r.service_order_id=p.id
    WHERE p.status NOT IN ('completed','cancelled')
      AND (b.id IS NOT NULL OR p.status='ready_for_pickup' OR EXISTS (SELECT 1 FROM djm.pkb_payments x WHERE x.service_order_id=p.id))
      AND (v_query='' OR strpos(lower(concat_ws(' ',p.order_number,p.plate,p.customer)),v_query)>0)
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('pkb_id',m.id,'order_number',m.order_number,'status',m.status,
      'customer',m.customer,'plate',m.plate,'bill_status',m.bill_status,'grand_total',m.grand_total::text,
      'net_paid',m.net_paid::text,'balance',CASE WHEN m.bill_status='approved' THEN (m.grand_total-m.net_paid)::text END,
      'receipt_number',m.receipt_number) ORDER BY m.checked_in_at DESC,m.id)
      FROM (SELECT * FROM matched ORDER BY checked_in_at DESC,id LIMIT p_limit OFFSET p_offset) m),'[]'::jsonb))
  INTO v_result;
  RETURN v_result;
END;
$$;

-- Catat pembayaran/DP atau pengembalian dana. Kwitansi terbit otomatis saat lunas.
CREATE FUNCTION public.djm_record_pkb_payment(
  p_pkb_id uuid, p_request_key uuid, p_kind text, p_amount text, p_method text, p_reference text, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_command text:='record_pkb_payment'; v_done jsonb; v_status text; v_amount numeric(18,2);
  v_ref text; v_note text:=nullif(btrim(p_note),''); v_bill djm.pkb_final_bills; v_paid numeric(18,2); v_id uuid; v_receipt uuid;
BEGIN
  v_done:=djm.cashier_replay(v_command,p_request_key,
    md5(jsonb_build_array(p_pkb_id,p_kind,p_amount,p_method,p_reference,v_note)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('payment','refund') THEN
    RAISE EXCEPTION 'Jenis pembayaran tidak valid.' USING ERRCODE='22023', DETAIL='kind_invalid';
  END IF;
  v_amount:=djm.cashier_amount(p_amount);
  v_ref:=djm.cashier_method(p_method,p_reference);
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;
  SELECT current_status INTO v_status FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'PKB sudah ditutup.' USING ERRCODE='23514', DETAIL='pkb_closed';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_receipts WHERE service_order_id=p_pkb_id) THEN
    RAISE EXCEPTION 'Kwitansi sudah terbit; pembayaran PKB ini sudah lunas.' USING ERRCODE='40001', DETAIL='receipt_issued';
  END IF;
  v_bill:=djm.pkb_latest_bill(p_pkb_id);
  v_paid:=djm.pkb_net_paid(p_pkb_id);
  IF p_kind='payment' AND v_bill.status='approved' AND v_amount>v_bill.grand_total-v_paid THEN
    RAISE EXCEPTION 'Pembayaran melebihi sisa tagihan.' USING ERRCODE='23514', DETAIL='payment_exceeds_balance';
  END IF;
  IF p_kind='refund' AND (v_amount>v_paid OR (v_bill.status='approved' AND v_amount>v_paid-v_bill.grand_total)) THEN
    RAISE EXCEPTION 'Pengembalian dana melebihi kelebihan bayar.' USING ERRCODE='23514', DETAIL='refund_exceeds';
  END IF;
  INSERT INTO djm.pkb_payments(service_order_id,kind,amount,method,reference,note,received_by)
    VALUES (p_pkb_id,p_kind,v_amount,p_method,v_ref,v_note,auth.uid()) RETURNING id INTO v_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'pkb_'||p_kind||'_recorded','service_order',p_pkb_id,
      jsonb_build_object('payment_id',v_id,'amount',v_amount,'method',p_method));
  v_receipt:=djm.pkb_issue_receipt_if_settled(p_pkb_id);
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',v_id,'receipt_id',v_receipt,
    'receipt_number',(SELECT receipt_number FROM djm.pkb_receipts WHERE id=v_receipt)));
END;
$$;

-- Untuk kasus DP sudah sama dengan total saat tagihan di-ACC (tidak ada pembayaran baru yang memicu penerbitan).
CREATE FUNCTION public.djm_issue_pkb_receipt(p_pkb_id uuid, p_request_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_command text:='issue_pkb_receipt'; v_done jsonb; v_status text; v_receipt uuid;
BEGIN
  v_done:=djm.cashier_replay(v_command,p_request_key,md5(p_pkb_id::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT current_status INTO v_status FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_status IN ('completed','cancelled') THEN RAISE EXCEPTION 'PKB sudah ditutup.' USING ERRCODE='23514', DETAIL='pkb_closed'; END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_receipts WHERE service_order_id=p_pkb_id) THEN
    RAISE EXCEPTION 'Kwitansi sudah terbit.' USING ERRCODE='40001', DETAIL='receipt_issued';
  END IF;
  v_receipt:=djm.pkb_issue_receipt_if_settled(p_pkb_id);
  IF v_receipt IS NULL THEN
    RAISE EXCEPTION 'Tagihan belum di-ACC Owner atau pembayaran belum sama dengan total.' USING ERRCODE='23514', DETAIL='not_settled';
  END IF;
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('receipt_id',v_receipt,
    'receipt_number',(SELECT receipt_number FROM djm.pkb_receipts WHERE id=v_receipt)));
END;
$$;

-- Serah terima kendaraan setelah lunas: PKB menjadi 'completed' dan masuk Riwayat Servis.
CREATE FUNCTION public.djm_release_pkb_vehicle(p_pkb_id uuid, p_request_key uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_role text:=djm.require_staff(); v_command text:='release_pkb_vehicle'; v_done jsonb; v_status text;
  v_note text:=nullif(btrim(p_note),''); v_at timestamptz:=clock_timestamp();
BEGIN
  v_done:=djm.cashier_replay(v_command,p_request_key,md5(jsonb_build_array(p_pkb_id,v_note)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF v_note IS NOT NULL AND length(v_note)>500 THEN RAISE EXCEPTION 'Catatan terlalu panjang.' USING ERRCODE='22023'; END IF;
  SELECT current_status INTO v_status FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'Kendaraan sudah diserahkan atau PKB dibatalkan.' USING ERRCODE='40001', DETAIL='pkb_closed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.pkb_receipts WHERE service_order_id=p_pkb_id) THEN
    RAISE EXCEPTION 'Kendaraan dapat diserahkan setelah tagihan lunas dan kwitansi terbit.' USING ERRCODE='23514', DETAIL='not_paid';
  END IF;
  UPDATE djm.service_orders SET current_status='completed', completed_at=v_at,
    vehicle_handover_status=CASE WHEN vehicle_handover_status='received' THEN 'released' ELSE vehicle_handover_status END
    WHERE id=p_pkb_id;
  UPDATE djm.vehicle_handovers SET released_at=v_at, released_by=auth.uid()
    WHERE service_order_id=p_pkb_id AND released_at IS NULL;
  INSERT INTO djm.service_status_events(service_order_id,previous_status,next_status,note,changed_by,occurred_at)
    VALUES (p_pkb_id,v_status,'completed',coalesce(v_note,'Kendaraan diserahkan ke pelanggan'),auth.uid(),v_at);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'pkb_vehicle_released','service_order',p_pkb_id,jsonb_build_object('previous_status',v_status));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('pkb_id',p_pkb_id,'status','completed','released_at',v_at));
END;
$$;

REVOKE ALL ON FUNCTION djm.cashier_replay(text,uuid,text), djm.cashier_done(text,uuid,jsonb), djm.next_document_number(text),
  djm.cashier_amount(text), djm.cashier_method(text,text), djm.counter_sale_json(uuid), djm.pkb_latest_bill(uuid),
  djm.pkb_net_paid(uuid), djm.pkb_issue_receipt_if_settled(uuid), djm.pkb_cashier_json(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.djm_search_sale_spareparts(text,integer), public.djm_create_counter_sale(uuid,text,text,text,jsonb),
  public.djm_decide_counter_sale(uuid,uuid,text,text), public.djm_pay_counter_sale(uuid,uuid,text,text,text),
  public.djm_get_counter_sale(uuid), public.djm_list_counter_sales(text,text,integer,integer),
  public.djm_get_pkb_cashier(uuid), public.djm_list_cashier_pkbs(text,integer,integer),
  public.djm_record_pkb_payment(uuid,uuid,text,text,text,text,text), public.djm_issue_pkb_receipt(uuid,uuid),
  public.djm_release_pkb_vehicle(uuid,uuid,text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_search_sale_spareparts(text,integer), public.djm_create_counter_sale(uuid,text,text,text,jsonb),
  public.djm_decide_counter_sale(uuid,uuid,text,text), public.djm_pay_counter_sale(uuid,uuid,text,text,text),
  public.djm_get_counter_sale(uuid), public.djm_list_counter_sales(text,text,integer,integer),
  public.djm_get_pkb_cashier(uuid), public.djm_list_cashier_pkbs(text,integer,integer),
  public.djm_record_pkb_payment(uuid,uuid,text,text,text,text,text), public.djm_issue_pkb_receipt(uuid,uuid),
  public.djm_release_pkb_vehicle(uuid,uuid,text)
  TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
