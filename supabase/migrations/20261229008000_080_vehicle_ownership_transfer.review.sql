-- KANDIDAT 080 · Pindah tangan kendaraan dan riwayat servis per kendaraan.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 009, 013, 016, 048, dan 059.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Additive: dua RPC baru, tanpa tabel atau perubahan data.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Pemilik lama ditutup dengan tanggal, tidak dihapus. PKB, kwitansi, dan pembayaran lama tetap atas nama pelanggan asalnya.
CREATE FUNCTION public.djm_transfer_vehicle_ownership(p_vehicle_id uuid,p_expected_version integer,p_customer_id uuid,
  p_identity_confirmed boolean,p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_vehicle djm.vehicles; v_owner djm.vehicle_ownership_history; v_note text:=btrim(p_note);
  v_today date:=(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_customer_id IS NULL OR p_identity_confirmed IS NOT TRUE OR v_note IS NULL OR length(v_note) NOT BETWEEN 1 AND 250 OR v_note ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Pilih pelanggan, cocokkan identitas, dan isi catatan.' USING ERRCODE='22023';
  END IF;
  -- Urutan kunci mengikuti pembuatan PKB: kendaraan, tabel, lalu pelanggan.
  SELECT * INTO v_vehicle FROM djm.vehicles WHERE id=p_vehicle_id AND is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan atau nonaktif.' USING ERRCODE='P0002'; END IF;
  LOCK TABLE djm.vehicle_ownership_history,djm.maintenance_schedules IN ROW EXCLUSIVE MODE;
  SELECT * INTO v_owner FROM djm.vehicle_ownership_history WHERE vehicle_id=p_vehicle_id AND valid_to IS NULL FOR UPDATE;
  -- Kirim ulang setelah berhasil: pelanggan tujuan sudah menjadi pemilik.
  IF v_owner.customer_id=p_customer_id THEN RETURN djm.vehicle_mutation_result(v_vehicle); END IF;
  IF v_vehicle.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Data kendaraan sudah berubah. Muat ulang detail.' USING ERRCODE='40001';
  END IF;
  PERFORM 1 FROM djm.customers WHERE id=p_customer_id AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pelanggan tidak ditemukan atau nonaktif.' USING ERRCODE='23514',DETAIL='transfer_customer'; END IF;
  IF EXISTS (SELECT 1 FROM djm.service_orders s LEFT JOIN djm.vehicle_handovers h ON h.service_order_id=s.id
    WHERE s.vehicle_id=p_vehicle_id AND (s.current_status NOT IN ('completed','cancelled') OR s.vehicle_handover_status='received'
      OR (h.id IS NOT NULL AND h.released_at IS NULL))) THEN
    RAISE EXCEPTION 'Selesaikan PKB dan serah terima kendaraan sebelum pindah tangan.' USING ERRCODE='23514',DETAIL='transfer_active_pkb';
  END IF;

  UPDATE djm.vehicle_ownership_history SET valid_to=greatest(valid_from,v_today) WHERE id=v_owner.id;
  INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from,recorded_by) VALUES(p_vehicle_id,p_customer_id,v_today,auth.uid());
  UPDATE djm.maintenance_schedules SET contact_customer_id=p_customer_id,version=version+1 WHERE vehicle_id=p_vehicle_id;
  UPDATE djm.vehicles SET updated_at=clock_timestamp() WHERE id=p_vehicle_id RETURNING * INTO v_vehicle;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
  VALUES(auth.uid(),'vehicle_ownership_transferred','vehicle',p_vehicle_id,jsonb_build_object('customer_id',v_owner.customer_id),
    jsonb_build_object('customer_id',p_customer_id),jsonb_build_object('note',v_note,'effective_on',v_today,'verified',true));
  RETURN djm.vehicle_mutation_result(v_vehicle);
END;
$$;

-- Untuk dijelaskan ke pemilik baru: servis dan KM tampil; nama, telepon, dan biaya pemilik lama tidak dikirim.
CREATE FUNCTION public.djm_get_vehicle_service_record(p_vehicle_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid;
BEGIN
  PERFORM djm.require_staff();
  IF NOT EXISTS (SELECT 1 FROM djm.vehicles WHERE id=p_vehicle_id) THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT customer_id INTO v_owner FROM djm.vehicle_ownership_history WHERE vehicle_id=p_vehicle_id AND valid_to IS NULL;
  RETURN jsonb_build_object(
    'owners',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'valid_from',valid_from,'valid_to',valid_to)
      ORDER BY valid_to DESC NULLS FIRST,valid_from DESC,created_at DESC),'[]') FROM djm.vehicle_ownership_history WHERE vehicle_id=p_vehicle_id),
    'total',(SELECT count(*) FROM djm.service_orders WHERE vehicle_id=p_vehicle_id AND current_status<>'cancelled'),
    'visits',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'number',s.order_number,'status',s.current_status,'checked_in_at',s.checked_in_at,
        'odometer_km',s.odometer_km,'complaint',nullif(btrim(s.complaint),''),'previous_owner',s.customer_id IS DISTINCT FROM v_owner,
        'jobs',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'description',j.description,'done',j.status='completed') ORDER BY j.created_at,j.id),'[]')
          FROM djm.service_jobs j WHERE j.service_order_id=s.id),
        'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.estimate_line_id,'service',l.item_type IN ('labor','external_service'),
            'description',l.description,'qty',l.actual_qty::text,'unit',l.unit) ORDER BY l.item_type NOT IN ('labor','external_service'),l.description,l.estimate_line_id),'[]')
          FROM djm.pkb_final_bills b JOIN djm.pkb_final_bill_lines l ON l.bill_id=b.id
          WHERE b.service_order_id=s.id AND b.status='approved' AND l.actual_qty>0)) ORDER BY s.checked_in_at DESC,s.id),'[]')
      -- shortcut: 50 kunjungan terakhir, tambahkan halaman berikutnya bila ada kendaraan yang melewatinya.
      FROM (SELECT * FROM djm.service_orders WHERE vehicle_id=p_vehicle_id AND current_status<>'cancelled'
        ORDER BY checked_in_at DESC,id LIMIT 50) s));
END;
$$;

REVOKE ALL ON FUNCTION public.djm_transfer_vehicle_ownership(uuid,integer,uuid,boolean,text),public.djm_get_vehicle_service_record(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_transfer_vehicle_ownership(uuid,integer,uuid,boolean,text),public.djm_get_vehicle_service_record(uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
