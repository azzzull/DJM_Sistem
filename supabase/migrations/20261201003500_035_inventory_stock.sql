-- INV-STOCK-01. Kandidat review setelah baseline 034.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.djm_get_inventory_stock(
  p_sparepart_id uuid, p_before_at timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_part djm.spareparts;
  v_balance djm.stock_balances;
  v_history jsonb;
  v_more boolean;
BEGIN
  IF (p_before_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Posisi riwayat stok tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_balance FROM djm.stock_balances WHERE sparepart_id=v_part.id;

  WITH batch AS (
    SELECT m.id,m.movement_type,m.qty_delta,m.balance_before,m.balance_after,m.source_table,m.source_id,
      m.note,m.actor_user_id,m.created_at
    FROM djm.stock_movements m
    WHERE m.sparepart_id=v_part.id
      AND (p_before_at IS NULL OR (m.created_at,m.id)<(p_before_at,p_before_id))
    ORDER BY m.created_at DESC,m.id DESC
    LIMIT 31
  ), page AS (
    SELECT * FROM batch ORDER BY created_at DESC,id DESC LIMIT 30
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.id,'type',m.movement_type,'delta',m.qty_delta::text,'balance_before',m.balance_before::text,
      'balance_after',m.balance_after::text,'source_table',m.source_table,'source_id',m.source_id,
      'source_number',coalesce(o.opname_number,p.purchase_number,i.invoice_number),
      'reason',m.note,'actor',s.full_name,'created_at',m.created_at
    ) ORDER BY m.created_at DESC,m.id DESC),'[]'::jsonb), (SELECT count(*)>30 FROM batch)
  INTO v_history,v_more
  FROM page m
  LEFT JOIN djm.staff_profiles s ON s.user_id=m.actor_user_id
  LEFT JOIN djm.stock_opname_lines ol ON m.source_table='stock_opname_lines' AND ol.id=m.source_id
  LEFT JOIN djm.stock_opnames o ON o.id=ol.opname_id
  LEFT JOIN djm.purchase_lines pl ON m.source_table='purchase_lines' AND pl.id=m.source_id
  LEFT JOIN djm.purchases p ON p.id=pl.purchase_id
  LEFT JOIN djm.invoice_lines il ON m.source_table='invoice_lines' AND il.id=m.source_id
  LEFT JOIN djm.invoices i ON i.id=il.invoice_id;

  RETURN djm.inventory_catalog_fields(v_part) || jsonb_build_object(
    'id',v_part.id,'name',v_part.name,'sku',v_part.sku,'unit',v_part.unit,'category',v_part.category,
    'physical_stock',coalesce(v_balance.on_hand,0)::text,
    'opname_revision',CASE WHEN v_owner AND v_part.unit ~ '[^[:space:]]'
      AND NOT djm.sparepart_opening_eligible(v_part.id,v_balance.on_hand)
      THEN v_balance.revision::text END,
    'movements',v_history,'has_more',v_more);
END;
$$;

CREATE FUNCTION public.djm_record_inventory_opname(
  p_request_key uuid, p_sparepart_id uuid, p_stock_revision bigint, p_expected_unit text,
  p_counted_stock numeric, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'record_inventory_opname';
  v_reason text := nullif(regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g'),'');
  v_part djm.spareparts;
  v_balance djm.stock_balances;
  v_hash text;
  v_result jsonb;
  v_opname uuid;
  v_line uuid;
  v_movement uuid;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_sparepart_id IS NULL OR p_stock_revision IS NULL OR p_stock_revision<0
    OR p_expected_unit IS NULL OR p_expected_unit !~ '[^[:space:]]' OR v_reason IS NULL OR length(v_reason)>500
    OR p_counted_stock IS NULL OR NOT (p_counted_stock>=0 AND p_counted_stock<10000000000000)
    OR p_counted_stock<>round(p_counted_stock,3) THEN
    RAISE EXCEPTION 'Hitungan fisik atau alasan opname tidak valid.' USING ERRCODE='22023';
  END IF;
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_sparepart_id,p_stock_revision,p_expected_unit,
    trim_scale(p_counted_stock),v_reason)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  -- Serialize Master changes while letting another ledger writer check its sparepart FK.
  SELECT * INTO v_part FROM djm.spareparts WHERE id=p_sparepart_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_balance FROM djm.stock_balances WHERE sparepart_id=v_part.id FOR UPDATE;
  IF p_stock_revision IS DISTINCT FROM coalesce(v_balance.revision,0) OR p_expected_unit IS DISTINCT FROM v_part.unit THEN
    RAISE EXCEPTION 'Stok atau satuan berubah. Hitung ulang stok.' USING ERRCODE='DJ041';
  END IF;
  IF v_balance.sparepart_id IS NULL OR djm.sparepart_opening_eligible(v_part.id,v_balance.on_hand) THEN
    RAISE EXCEPTION 'Stok awal dicatat melalui Master Sparepart.' USING ERRCODE='DJ042';
  END IF;

  v_opname := gen_random_uuid();
  INSERT INTO djm.stock_opnames(id,opname_number,rack_id,status,submitted_by,submitted_at)
  VALUES(v_opname,'OPN-'||v_opname::text,v_part.rack_id,'submitted',v_actor,clock_timestamp());
  INSERT INTO djm.stock_opname_lines(opname_id,sparepart_id,snapshot_qty,balance_revision,physical_qty)
  VALUES(v_opname,v_part.id,v_balance.on_hand,v_balance.revision,p_counted_stock)
  RETURNING id INTO v_line;
  PERFORM public.djm_approve_stock_opname(v_opname,v_reason);
  SELECT id INTO v_movement FROM djm.stock_movements WHERE idempotency_key='opname:'||v_line::text;
  v_result := jsonb_build_object('id',v_part.id,'opname_id',v_opname,'movement_id',v_movement);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),
    completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_get_inventory_stock(uuid,timestamptz,uuid),
  public.djm_record_inventory_opname(uuid,uuid,bigint,text,numeric,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_get_inventory_stock(uuid,timestamptz,uuid),
  public.djm_record_inventory_opname(uuid,uuid,bigint,text,numeric,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
