-- KANDIDAT 060 · Kunci PKB setelah tagihan aktual di-ACC, pembatalan nota langsung, dan koreksi belanja diterima.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 048/051/052 (tagihan, kasir) dan 058 (belanja).
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Temuan audit 26 Desember 2026 yang diperbaiki:
--  * Setelah tagihan aktual di-ACC, pekerjaan dan stok masih bisa ditambah. Tagihan baru tidak dapat dibuat, sehingga
--    tambahan itu tidak pernah tertagih dan kendaraan dapat diserahkan dengan pekerjaan terbuka.
--  * Retur stok sesudah tagihan di-ACC diterima, tetapi pengembalian dananya ditolak.
--  * Nota langsung yang sudah di-ACC tetapi batal dibayar menahan stok selamanya.
--  * Belanja yang sudah diterima tidak dapat dikoreksi bila salah catat.
--  * RPC lama yang tidak dipakai aplikasi masih dapat dipanggil langsung oleh pengguna yang login.
--
-- Penjagaan dipasang sebagai trigger pada tabel, jadi berlaku untuk semua RPC yang menulis ke sana.
-- Aditif: tidak ada tabel, kolom, atau data yang dihapus. Data lama tidak diubah.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. PKB terkunci setelah tagihan aktual di-ACC ---------------------------------------------------------------------
CREATE FUNCTION djm.block_after_approved_bill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_pkb uuid;
BEGIN
  IF TG_TABLE_NAME='pkb_stock_events' THEN
    SELECT e.service_order_id INTO v_pkb FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
      WHERE l.id=NEW.line_id;
  ELSIF TG_TABLE_NAME='pkb_non_stock_items' THEN
    SELECT service_order_id INTO v_pkb FROM djm.service_jobs WHERE id=NEW.job_id;
  ELSE
    v_pkb:=NEW.service_order_id;
  END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_final_bills WHERE service_order_id=v_pkb AND status='approved') THEN
    RAISE EXCEPTION 'Tagihan aktual sudah disetujui Owner. Pekerjaan dan barang PKB ini tidak dapat diubah lagi; buat PKB baru untuk pekerjaan tambahan.'
      USING ERRCODE='23514', DETAIL='bill_approved';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER approved_bill_blocks_jobs BEFORE INSERT ON djm.service_jobs
  FOR EACH ROW EXECUTE FUNCTION djm.block_after_approved_bill();
-- Mencakup pengeluaran dan retur: keduanya mengubah pemakaian yang sudah ditagih.
CREATE TRIGGER approved_bill_blocks_stock BEFORE INSERT ON djm.pkb_stock_events
  FOR EACH ROW EXECUTE FUNCTION djm.block_after_approved_bill();
CREATE TRIGGER approved_bill_blocks_non_stock BEFORE INSERT ON djm.pkb_non_stock_items
  FOR EACH ROW EXECUTE FUNCTION djm.block_after_approved_bill();
-- Barang yang tidak terpasang (tidak ditagih) tetap boleh dikembalikan ke penjual.
CREATE TRIGGER approved_bill_blocks_non_stock_install BEFORE UPDATE OF state ON djm.pkb_non_stock_items
  FOR EACH ROW WHEN (NEW.state IS DISTINCT FROM OLD.state AND (NEW.state='installed' OR OLD.state='installed'))
  EXECUTE FUNCTION djm.block_after_approved_bill();

-- Kendaraan tidak diserahkan selama ada pekerjaan terbuka. Owner tetap dapat menutup PKB lama yang terlanjur memiliki
-- pekerjaan terbuka setelah tagihannya di-ACC (sebelum 060), agar PKB itu tidak buntu.
CREATE FUNCTION djm.require_jobs_done_before_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=NEW.id AND status<>'completed')
    AND NOT EXISTS (SELECT 1 FROM djm.staff_profiles WHERE user_id=auth.uid() AND is_active AND role='owner') THEN
    RAISE EXCEPTION 'Masih ada pekerjaan yang belum selesai. Selesaikan dulu, atau minta Owner menyerahkan kendaraan.'
      USING ERRCODE='23514', DETAIL='jobs_open';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_jobs_done_before_release BEFORE UPDATE OF current_status ON djm.service_orders
  FOR EACH ROW WHEN (NEW.current_status='completed' AND OLD.current_status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION djm.require_jobs_done_before_release();

-- 2. Owner membatalkan nota langsung yang sudah di-ACC tetapi belum dibayar -------------------------------------------
DO $$
DECLARE v_name text;
BEGIN
  SELECT conname INTO STRICT v_name FROM pg_constraint
  WHERE conrelid='djm.counter_sales'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%''rejected''%''paid''%';
  EXECUTE format('ALTER TABLE djm.counter_sales DROP CONSTRAINT %I', v_name);
END;
$$;
ALTER TABLE djm.counter_sales
  ADD CONSTRAINT counter_sales_status_check CHECK (status IN ('pending','approved','rejected','paid','cancelled')),
  ADD COLUMN cancelled_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancel_note text CHECK (length(cancel_note) BETWEEN 1 AND 500),
  ADD CONSTRAINT counter_sales_cancel_check
    CHECK ((status='cancelled') = (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND cancel_note IS NOT NULL));

ALTER FUNCTION djm.counter_sale_json(uuid) RENAME TO counter_sale_json_052;
CREATE FUNCTION djm.counter_sale_json(p_sale uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT djm.counter_sale_json_052(s.id)||jsonb_build_object('cancelled_at',s.cancelled_at,'cancel_note',s.cancel_note,
    'cancelled_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=s.cancelled_by))
  FROM djm.counter_sales s WHERE s.id=p_sale
$$;

-- Sama dengan 052; hanya filter yang mengenal status 'cancelled'.
CREATE OR REPLACE FUNCTION public.djm_list_counter_sales(p_status text, p_query text, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_query text:=lower(btrim(p_query)); v_result jsonb;
BEGIN
  IF (p_status IS NOT NULL AND p_status NOT IN ('pending','approved','rejected','paid','cancelled')) OR v_query IS NULL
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

CREATE FUNCTION public.djm_cancel_counter_sale(p_sale_id uuid, p_request_key uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_command constant text:='cancel_counter_sale'; v_done jsonb; v_sale djm.counter_sales%ROWTYPE;
  v_line djm.counter_sale_lines%ROWTYPE; v_note text:=nullif(btrim(p_note),'');
BEGIN
  IF djm.require_staff()<>'owner' THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat membatalkan nota.' USING ERRCODE='42501';
  END IF;
  v_done:=djm.cashier_replay(v_command,p_request_key,md5(jsonb_build_array(p_sale_id,v_note)::text));
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF v_note IS NULL OR length(v_note)>500 THEN
    RAISE EXCEPTION 'Isi alasan pembatalan (maksimal 500 karakter).' USING ERRCODE='22023', DETAIL='decision_invalid';
  END IF;
  SELECT * INTO v_sale FROM djm.counter_sales WHERE id=p_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nota tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_sale.status='paid' THEN RAISE EXCEPTION 'Nota sudah lunas.' USING ERRCODE='40001', DETAIL='sale_paid'; END IF;
  IF v_sale.status<>'approved' THEN
    RAISE EXCEPTION 'Hanya nota yang sudah disetujui dan belum dibayar yang dapat dibatalkan.' USING ERRCODE='40001', DETAIL='sale_decided';
  END IF;
  FOR v_line IN SELECT * FROM djm.counter_sale_lines WHERE sale_id=p_sale_id ORDER BY sparepart_id LOOP
    PERFORM djm.apply_stock_delta(v_line.sparepart_id,v_line.qty,'return_in','counter_sales',p_sale_id,
      'counter-sale-cancel:'||p_sale_id||':'||v_line.line_no,auth.uid(),'Pembatalan nota penjualan langsung');
  END LOOP;
  UPDATE djm.counter_sales SET status='cancelled',cancelled_by=auth.uid(),cancelled_at=clock_timestamp(),cancel_note=v_note
    WHERE id=p_sale_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'counter_sale_cancelled','counter_sale',p_sale_id,jsonb_build_object('grand_total',v_sale.grand_total,'note',v_note));
  RETURN djm.cashier_done(v_command,p_request_key,jsonb_build_object('id',p_sale_id,'status','cancelled'));
END;
$$;

-- 3. Owner membatalkan belanja yang sudah diterima --------------------------------------------------------------------
-- Baris yang dibatalkan setelah diterima mempertahankan received_at sebagai jejak.
DO $$
DECLARE v_name text;
BEGIN
  SELECT conname INTO STRICT v_name FROM pg_constraint
  WHERE conrelid='djm.material_purchases'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%received_at IS NOT NULL%';
  EXECUTE format('ALTER TABLE djm.material_purchases DROP CONSTRAINT %I', v_name);
END;
$$;
ALTER TABLE djm.material_purchases ADD CONSTRAINT material_purchases_received_check
  CHECK (CASE status WHEN 'received' THEN received_at IS NOT NULL WHEN 'ordered' THEN received_at IS NULL ELSE true END);

CREATE FUNCTION public.djm_void_material_purchase(p_request_key uuid, p_id uuid, p_version integer, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='void_material_purchase'; v_note text:=nullif(btrim(p_note),'');
  v_hash text:=encode(sha256(convert_to(jsonb_build_array(p_id,p_version,v_note)::text,'UTF8')),'hex');
  v_result jsonb; v_row djm.material_purchases; v_line record; v_stock numeric; v_left numeric; v_cost numeric;
BEGIN
  IF djm.require_staff()<>'owner' THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat membatalkan belanja yang sudah diterima.' USING ERRCODE='42501';
  END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF v_note IS NULL OR length(v_note)>500 THEN
    RAISE EXCEPTION 'Pembatalan memerlukan alasan.' USING ERRCODE='22023', DETAIL='material_input_invalid';
  END IF;
  SELECT * INTO v_row FROM djm.material_purchases WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Belanja tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_row.version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'Belanja sudah berubah. Muat ulang.' USING ERRCODE='40001', DETAIL='material_version_stale';
  END IF;
  IF v_row.status<>'received' THEN
    RAISE EXCEPTION 'Belanja ini belum diterima atau sudah dibatalkan.' USING ERRCODE='23514', DETAIL='material_state_invalid';
  END IF;
  FOR v_line IN SELECT l.*,s.unit_cost AS part_cost,coalesce(s.display_name,s.name) AS part_name
    FROM djm.material_purchase_lines l JOIN djm.spareparts s ON s.id=l.sparepart_id
    WHERE l.purchase_id=p_id ORDER BY l.sparepart_id FOR NO KEY UPDATE OF s
  LOOP
    SELECT coalesce((SELECT on_hand FROM djm.stock_balances WHERE sparepart_id=v_line.sparepart_id FOR UPDATE),0) INTO v_stock;
    v_left:=v_stock-v_line.qty;
    IF v_left<0 THEN
      RAISE EXCEPTION 'Stok % tinggal %; barang belanja ini sudah terpakai sehingga tidak dapat dibatalkan.',
        v_line.part_name,djm.stock_quantity_text(v_stock) USING ERRCODE='23514', DETAIL='stock_insufficient';
    END IF;
    PERFORM djm.apply_stock_delta(v_line.sparepart_id,-v_line.qty,'purchase_return_out','material_purchase_lines',v_line.id,
      'material-void:'||v_line.id,v_actor,'Pembatalan belanja '||v_row.purchase_number);
    -- Modal belum berubah sejak belanja ini: kembalikan modal sebelumnya. Sudah berubah: keluarkan nilai belanja ini dari rata-rata.
    v_cost:=CASE
      WHEN v_line.part_cost IS NOT DISTINCT FROM v_line.cost_after THEN v_line.cost_before
      WHEN v_line.part_cost IS NULL OR v_left=0 THEN v_line.part_cost
      ELSE round((v_stock*v_line.part_cost-v_line.qty*v_line.unit_cost)/v_left,2) END;
    IF v_cost<0 THEN v_cost:=v_line.part_cost; END IF;
    IF v_cost IS DISTINCT FROM v_line.part_cost THEN
      UPDATE djm.spareparts SET unit_cost=v_cost,updated_at=clock_timestamp() WHERE id=v_line.sparepart_id;
      INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
      VALUES(v_actor,'sparepart_cost_reverted','sparepart',v_line.sparepart_id,jsonb_build_object('unit_cost',v_line.part_cost),
        jsonb_build_object('unit_cost',v_cost),jsonb_build_object('material_purchase_id',p_id,'qty',v_line.qty,
          'purchase_cost',v_line.unit_cost,'stock_before',v_stock));
    END IF;
  END LOOP;
  UPDATE djm.material_purchases SET status='cancelled',cancelled_at=clock_timestamp(),cancel_note=v_note,
    version=version+1,updated_at=clock_timestamp() WHERE id=p_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'material_purchase_voided','material_purchase',p_id,jsonb_build_object('note',v_note,'total',v_row.total));
  v_result:=djm.material_purchase_json(p_id);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- 4. Hak akses --------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION djm.block_after_approved_bill(), djm.require_jobs_done_before_release(),
  djm.counter_sale_json(uuid), djm.counter_sale_json_052(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_cancel_counter_sale(uuid,uuid,text), public.djm_void_material_purchase(uuid,uuid,integer,text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_cancel_counter_sale(uuid,uuid,text), public.djm_void_material_purchase(uuid,uuid,integer,text)
  TO authenticated;

-- RPC lama yang tidak dipanggil aplikasi. Fungsinya tetap ada karena sebagian dipakai RPC lain (SECURITY DEFINER).
DO $$
DECLARE v_fn regprocedure;
BEGIN
  FOR v_fn IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN (
    'djm_approve_invoice','djm_approve_stock_opname','djm_due_oil_reminders','djm_list_service_orders','djm_list_spareparts',
    'djm_move_part_rack','djm_owner_daily_summary','djm_resync_pkb_statuses','djm_set_pkb_mechanics',
    'djm_set_pkb_quote_owner_review','djm_record_oil_change','djm_transition_pkb_status') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',v_fn);
  END LOOP;
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
