-- KANDIDAT 067 · Stok fisik diisi atau dilewati saat pekerjaan PKB diselesaikan.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 043/054/059/064.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Tidak mengubah stok, mutasi, atau pemakaian yang sudah ada.
--
--  1. Hanya bila stok kurang dari jumlah terpakai: isi stok fisik sebelum dipakai (tercatat sebagai opname dari PKB), atau lewati.
--  2. Yang dilewati tetap ditagih tanpa mutasi stok, sehingga stok tidak pernah minus dan opname berikutnya tidak memotong dua kali.
--  3. Owner melihat pemakaian yang belum diopname dan stok fisik yang diisi dari PKB.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.pkb_stock_events ALTER COLUMN movement_id DROP NOT NULL;
ALTER TABLE djm.pkb_stock_events ADD COLUMN unit_cost numeric(18,2) CHECK (unit_cost>=0);
COMMENT ON COLUMN djm.pkb_stock_events.movement_id IS 'NULL: belum diopname; barang terpakai atau kembali tanpa mengubah stok.';
COMMENT ON COLUMN djm.pkb_stock_events.unit_cost IS 'Modal per satuan saat dipakai, hanya untuk pemakaian tanpa mutasi. Yang lain ada di stock_movements.unit_cost.';
ALTER TABLE djm.stock_opnames ADD COLUMN service_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT;
CREATE INDEX stock_opnames_service_order ON djm.stock_opnames(service_order_id) WHERE service_order_id IS NOT NULL;
CREATE INDEX pkb_stock_events_uncounted ON djm.pkb_stock_events(recorded_at DESC) WHERE movement_id IS NULL;

CREATE FUNCTION djm.part_counted_since(p_part uuid,p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM djm.stock_opname_lines l JOIN djm.stock_opnames o ON o.id=l.opname_id
      WHERE l.sparepart_id=p_part AND o.status='approved' AND o.decided_at>p_at)
    OR EXISTS (SELECT 1 FROM djm.stock_movements WHERE sparepart_id=p_part AND movement_type='opening_stock' AND created_at>p_at)
$$;

-- Mengembalikan revisi stok terbaru. p_needed: jumlah yang segera keluar; hitungan harus mencakupnya.
CREATE FUNCTION djm.count_stock_from_pkb(p_pkb uuid,p_part uuid,p_revision bigint,p_counted numeric,p_needed numeric) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_balance djm.stock_balances; v_opname uuid:=gen_random_uuid(); v_line uuid;
  v_note text:=(SELECT 'Stok fisik diisi dari '||order_number FROM djm.service_orders WHERE id=p_pkb);
BEGIN
  PERFORM djm.require_staff();
  IF NOT (p_counted>=0 AND p_counted<1e13) OR p_counted<>round(p_counted,3) THEN
    RAISE EXCEPTION 'Stok fisik tidak valid.' USING ERRCODE='22023';
  END IF;
  INSERT INTO djm.stock_balances(sparepart_id,on_hand) VALUES(p_part,0) ON CONFLICT (sparepart_id) DO NOTHING;
  SELECT * INTO STRICT v_balance FROM djm.stock_balances WHERE sparepart_id=p_part FOR UPDATE;
  -- Stok yang sudah cukup hanya boleh dikoreksi Owner lewat Stok Opname.
  IF v_balance.revision<>p_revision OR v_balance.on_hand>=p_needed THEN
    RAISE EXCEPTION 'Stok berubah sejak dibuka.' USING ERRCODE='40001';
  END IF;
  IF p_counted<p_needed THEN
    RAISE EXCEPTION 'Stok fisik sebelum dipakai kurang dari jumlah terpakai.' USING ERRCODE='DJ073';
  END IF;
  INSERT INTO djm.stock_opnames(id,opname_number,rack_id,status,submitted_by,submitted_at,decided_by,decided_at,decision_note,service_order_id)
  VALUES(v_opname,'OPN-'||v_opname,(SELECT rack_id FROM djm.spareparts WHERE id=p_part),'approved',v_actor,clock_timestamp(),
    v_actor,clock_timestamp(),v_note,p_pkb);
  INSERT INTO djm.stock_opname_lines(opname_id,sparepart_id,snapshot_qty,balance_revision,physical_qty)
  VALUES(v_opname,p_part,v_balance.on_hand,v_balance.revision,p_counted) RETURNING id INTO v_line;
  PERFORM djm.apply_stock_delta(p_part,p_counted-v_balance.on_hand,'opname_adjustment','stock_opname_lines',v_line,
    'opname:'||v_line,v_actor,v_note);
  RETURN (SELECT revision FROM djm.stock_balances WHERE sparepart_id=p_part);
END;
$$;

-- Isi 042, ditambah p_uncounted.
CREATE FUNCTION djm.post_pkb_stock(
  p_pkb_id uuid,p_line_id uuid,p_original_issue_id uuid,p_request_key uuid,
  p_quantity numeric,p_stock_revision bigint,p_note text,p_fitment_confirmed boolean,p_uncounted boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='post_pkb_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_line_id,p_original_issue_id,trim_scale(p_quantity),p_stock_revision,p_note)
    || CASE WHEN p_fitment_confirmed IS TRUE THEN '[true]'::jsonb ELSE '[]'::jsonb END
    || CASE WHEN p_uncounted IS TRUE THEN '["uncounted"]'::jsonb ELSE '[]'::jsonb END);
  v_result jsonb; v_quote djm.estimate_versions; v_line djm.estimate_lines; v_job djm.service_jobs;
  v_original djm.pkb_stock_events; v_available numeric; v_revision bigint; v_limit numeric;
  v_id uuid:=gen_random_uuid(); v_move uuid; v_note text:=nullif(btrim(p_note),'');
  v_vehicle djm.vehicles; v_needs_fitment boolean:=false;
  v_return boolean:=p_original_issue_id IS NOT NULL; v_no_move boolean:=coalesce(p_uncounted,false);
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_quantity IS NULL OR p_quantity<=0 OR p_quantity>=1e13 OR p_quantity<>round(p_quantity,3) OR
    p_stock_revision IS NULL OR p_stock_revision<0 OR length(v_note)>500 OR (v_return AND v_note IS NULL) THEN
    RAISE EXCEPTION 'Periksa kuantitas aktual, revisi stok, dan catatan retur.' USING ERRCODE='22023';
  END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id,v_return);
  SELECT l.* INTO v_line FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
  WHERE l.id=p_line_id AND l.item_type='part' AND l.sparepart_id IS NOT NULL
    AND e.service_order_id=p_pkb_id AND e.workshop_job_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item sparepart tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT v_quote FROM djm.estimate_versions WHERE id=v_line.estimate_id;
  SELECT * INTO STRICT v_job FROM djm.service_jobs WHERE id=v_quote.workshop_job_id AND service_order_id=p_pkb_id;
  IF v_return THEN
    SELECT * INTO v_original FROM djm.pkb_stock_events WHERE id=p_original_issue_id AND line_id=v_line.id AND original_issue_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pengeluaran asal tidak ditemukan.' USING ERRCODE='P0002'; END IF;
    SELECT v_original.qty-coalesce(sum(qty),0) INTO v_limit FROM djm.pkb_stock_events WHERE original_issue_id=v_original.id;
  ELSE
    IF v_job.status='completed' OR v_quote.status NOT IN ('accepted','sent')
      OR djm.pkb_work_approval(p_pkb_id,v_job.id,v_job.estimate_line_id) IS NULL
      OR NOT EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions WHERE line_id=v_line.id AND outcome='approved') THEN
      RAISE EXCEPTION 'Item dan pekerjaan harus disetujui pelanggan.' USING ERRCODE='DJ071';
    END IF;
    PERFORM 1 FROM djm.spareparts WHERE id=v_line.sparepart_id AND unit=v_line.quoted_unit FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Satuan SKU tidak lagi cocok dengan versi penawaran.' USING ERRCODE='DJ073'; END IF;
    IF EXISTS (SELECT 1 FROM djm.invoices i JOIN djm.invoice_lines l ON l.invoice_id=i.id
      JOIN djm.stock_movements m ON m.source_table='invoice_lines' AND m.source_id=l.id
      WHERE i.service_order_id=p_pkb_id AND m.sparepart_id=v_line.sparepart_id AND m.movement_type='service_out') THEN
      RAISE EXCEPTION 'SKU ini sudah memiliki pengeluaran historis dari tagihan PKB.' USING ERRCODE='DJ078';
    END IF;
    SELECT v.* INTO STRICT v_vehicle FROM djm.service_orders s
      JOIN djm.vehicles v ON v.id=s.vehicle_id WHERE s.id=p_pkb_id FOR SHARE OF v;
    v_needs_fitment:=NOT djm.pkb_part_fitment_confirmed(v_line,v_vehicle);
    IF v_needs_fitment AND p_fitment_confirmed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Konfirmasi kecocokan SKU sebelum barang keluar.' USING ERRCODE='DJ079';
    END IF;
    v_limit:=v_line.qty-coalesce((SELECT net_qty FROM djm.pkb_issued_quantities(v_job.id)
      WHERE sparepart_id=v_line.sparepart_id),0);
  END IF;
  IF p_quantity>v_limit THEN RAISE EXCEPTION 'Kuantitas melebihi sisa yang diizinkan.' USING ERRCODE='DJ072'; END IF;
  SELECT on_hand,revision INTO v_available,v_revision FROM djm.stock_balances WHERE sparepart_id=v_line.sparepart_id FOR UPDATE;
  IF coalesce(v_revision,0)<>p_stock_revision THEN RAISE EXCEPTION 'Stok berubah sejak dibuka.' USING ERRCODE='40001'; END IF;
  IF v_return THEN
    -- Barang yang keluar tanpa potong stok ikut terhitung di opname berikutnya. Setelah opname itu, retur menambah stok seperti biasa.
    v_no_move:=v_original.movement_id IS NULL AND NOT djm.part_counted_since(v_line.sparepart_id,v_original.recorded_at);
  ELSIF v_no_move THEN
    IF p_quantity<=coalesce(v_available,0) THEN RAISE EXCEPTION 'Stok sudah mencukupi.' USING ERRCODE='40001'; END IF;
    IF p_quantity<>trunc(p_quantity) AND EXISTS (SELECT 1 FROM djm.spareparts WHERE id=v_line.sparepart_id AND djm.is_packaged_oil(category)) THEN
      RAISE EXCEPTION 'Jumlah oli kemasan harus bilangan bulat.' USING ERRCODE='DJ080';
    END IF;
  ELSIF p_quantity>coalesce(v_available,0) THEN
    RAISE EXCEPTION 'Stok fisik tidak mencukupi.' USING ERRCODE='DJ073';
  END IF;

  IF NOT v_no_move THEN
    v_move:=djm.apply_stock_delta(v_line.sparepart_id,CASE WHEN v_return THEN p_quantity ELSE -p_quantity END,
    CASE WHEN v_return THEN 'return_in' ELSE 'service_out' END,'pkb_stock_events',v_id,'pkb-stock:'||v_id,v_actor,v_note);
  END IF;
  INSERT INTO djm.pkb_stock_events(id,line_id,original_issue_id,movement_id,unit_cost,qty,recorded_by,recorded_at,note,mechanics)
  VALUES(v_id,v_line.id,p_original_issue_id,v_move,
    CASE WHEN v_no_move AND NOT v_return THEN (SELECT unit_cost FROM djm.spareparts WHERE id=v_line.sparepart_id) END,p_quantity,v_actor,clock_timestamp(),v_note,
    CASE WHEN v_job.task_mechanics_defined THEN djm.workshop_mechanic_snapshot(djm.workshop_job_mechanic_ids(v_job.id))
      ELSE coalesce((SELECT jsonb_build_array(jsonb_build_object('id',m.id,'name',m.name))
        FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id=a.mechanic_id WHERE a.id=v_job.mechanic_assignment_id),'[]') END);
  IF v_needs_fitment THEN
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'pkb_issue_fitment_confirmed','pkb_stock_event',v_id,jsonb_build_object(
      'pkb_id',p_pkb_id,'line_id',p_line_id,'sparepart_id',v_line.sparepart_id)||djm.pkb_fitment_vehicle_scope(v_vehicle));
  END IF;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_id,'movement_id',v_move));
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_post_pkb_stock(
  p_pkb_id uuid,p_line_id uuid,p_original_issue_id uuid,p_request_key uuid,
  p_quantity numeric,p_stock_revision bigint,p_note text,p_fitment_confirmed boolean
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
  SELECT djm.post_pkb_stock(p_pkb_id,p_line_id,p_original_issue_id,p_request_key,p_quantity,p_stock_revision,p_note,p_fitment_confirmed,false)
$$;

-- Isi 043, ditambah counted dan uncounted per sparepart.
CREATE OR REPLACE FUNCTION public.djm_complete_pkb_job(
  p_pkb_id uuid,p_request_key uuid,p_job_id uuid,p_expected_version integer,
  p_estimate_id uuid,p_note text,p_actual jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_command constant text:='complete_pkb_job';
  v_note text:=coalesce(nullif(btrim(p_note),''),'Pekerjaan diselesaikan.');
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_expected_version,p_estimate_id,v_note,p_actual));
  v_job djm.service_jobs;
  v_quote uuid;
  v_result jsonb;
  v_line record;
  v_rows integer;
  v_revision bigint;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_expected_version IS NULL OR p_expected_version<1 OR length(v_note)>3000
    OR jsonb_typeof(p_actual) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Periksa data penyelesaian dan jumlah aktual.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_actual)>50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_actual) j WHERE jsonb_typeof(j)<>'object'
  ) THEN
    RAISE EXCEPTION 'Daftar pemakaian aktual tidak valid.' USING ERRCODE='22023';
  END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status<>'in_progress' OR v_job.row_version<>p_expected_version THEN
    RAISE EXCEPTION 'Pekerjaan sudah berubah.' USING ERRCODE='40001';
  END IF;
  SELECT id INTO v_quote FROM djm.estimate_versions
    WHERE workshop_job_id=v_job.id AND service_order_id=p_pkb_id AND status<>'superseded'
    ORDER BY version_no DESC LIMIT 1;
  IF v_quote IS DISTINCT FROM p_estimate_id THEN
    RAISE EXCEPTION 'Versi penawaran sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF v_quote IS NOT NULL AND djm.pkb_work_approval(p_pkb_id,v_job.id,v_job.estimate_line_id) IS NULL THEN
    RAISE EXCEPTION 'Persetujuan pelanggan belum tercatat.' USING ERRCODE='23514',DETAIL='job_approval_required';
  END IF;

  SELECT count(*) INTO v_rows FROM djm.estimate_lines l
    JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
    WHERE l.estimate_id=v_quote AND l.item_type='part';
  IF v_rows<>jsonb_array_length(p_actual) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_actual) AS a(line_id uuid,qty numeric,stock_revision bigint)
    LEFT JOIN djm.estimate_lines l ON l.id=a.line_id AND l.estimate_id=v_quote AND l.item_type='part'
    LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
    WHERE d.id IS NULL OR a.qty IS NULL OR a.qty<0 OR a.qty>l.qty OR a.qty<>round(a.qty,3)
      OR a.stock_revision IS NULL OR a.stock_revision<0
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_actual) AS a(line_id uuid) GROUP BY a.line_id HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'Tinjau jumlah untuk setiap SKU yang disetujui.' USING ERRCODE='DJ083';
  END IF;
  IF EXISTS (
    SELECT 1 FROM djm.pkb_issued_quantities(v_job.id) issued
    WHERE issued.net_qty>0 AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_actual) AS a(line_id uuid,qty numeric)
      JOIN djm.estimate_lines l ON l.id=a.line_id WHERE l.sparepart_id=issued.sparepart_id AND a.qty>=issued.net_qty
    )
  ) THEN
    RAISE EXCEPTION 'Catat retur fisik untuk barang yang sudah keluar dan tidak dipakai.' USING ERRCODE='DJ084';
  END IF;

  FOR v_line IN
    SELECT l.id,a.qty,a.stock_revision,a.fitment_confirmed,a.counted,coalesce(a.uncounted,false) AS uncounted,
      l.sparepart_id,coalesce(issued.net_qty,0) AS posted
    FROM jsonb_to_recordset(p_actual) AS a(line_id uuid,qty numeric,stock_revision bigint,fitment_confirmed boolean,counted numeric,uncounted boolean)
    JOIN djm.estimate_lines l ON l.id=a.line_id
    LEFT JOIN djm.pkb_issued_quantities(v_job.id) issued ON issued.sparepart_id=l.sparepart_id
    ORDER BY l.sparepart_id
  LOOP
    IF v_line.qty>v_line.posted THEN
      v_revision:=v_line.stock_revision;
      IF v_line.counted IS NOT NULL THEN
        IF v_line.uncounted THEN RAISE EXCEPTION 'Pilih isi stok fisik atau lewati.' USING ERRCODE='22023'; END IF;
        v_revision:=djm.count_stock_from_pkb(p_pkb_id,v_line.sparepart_id,v_revision,v_line.counted,v_line.qty-v_line.posted);
      END IF;
      PERFORM djm.post_pkb_stock(p_pkb_id,v_line.id,NULL,gen_random_uuid(),
        v_line.qty-v_line.posted,v_revision,NULL,v_line.fitment_confirmed,v_line.uncounted);
    END IF;
  END LOOP;

  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_job_actual_recorded','service_job',p_job_id,jsonb_build_object(
    'pkb_id',p_pkb_id,'estimate_id',v_quote,'job_version',p_expected_version+1,'actual',p_actual));
  v_result:=public.djm_save_service_job(p_pkb_id,gen_random_uuid(),'complete',p_job_id,p_expected_version,NULL,NULL,v_note);
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,v_result);
END;
$$;

-- Isi 054, ditambah tanda uncounted di pengeluaran.
CREATE OR REPLACE FUNCTION public.djm_get_pkb_estimation(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order djm.service_orders; v_vehicle djm.vehicles;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO v_order FROM djm.service_orders WHERE id=p_pkb_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id;

  RETURN jsonb_build_object('pkb_id',p_pkb_id,'vehicle_id',v_order.vehicle_id,'brand_id',v_vehicle.brand_id,
    'model_id',v_vehicle.model_id,'year',v_vehicle.production_year,
    'configuration',djm.registered_vehicle_configuration(v_vehicle.vehicle_configuration_id),
    'can_write',v_order.current_status NOT IN ('completed','cancelled'),'jobs',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',j.id,'description',j.description,'status',j.status,'version',j.row_version,
      'legacy_quote',j.estimate_line_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id),
      'work_approved',djm.pkb_work_approval(p_pkb_id,j.id,j.estimate_line_id) IS NOT NULL,
      'mechanics',CASE WHEN j.task_mechanics_defined THEN djm.workshop_mechanic_snapshot(djm.workshop_job_mechanic_ids(j.id))
        ELSE coalesce((SELECT jsonb_build_array(jsonb_build_object('id',m.id,'name',m.name))
          FROM djm.mechanic_assignments a JOIN djm.mechanics m ON m.id=a.mechanic_id WHERE a.id=j.mechanic_assignment_id),'[]') END,
      'non_stock_items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',n.id,'label',n.label,'unit',n.unit,'qty',n.qty::text,
        'version',n.version,'state',n.state,'selling_price',n.selling_price::text,'budget',n.budget::text,
        'seller',n.seller,'purchase_reference',n.purchase_reference,'purchase_date',n.purchase_date,
        'unit_cost',n.unit_cost::text,'installed_at',n.installed_at,'refund',n.refund::text,
        'authorized_by',owner.full_name,'authorized_at',n.authorized_at,
        'proposed_price',n.proposed_price::text,'proposed_cost',n.proposed_cost::text,'sourcing',n.sourcing,
        'ordered_at',n.ordered_at,'eta',n.eta,
        'audit',(SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.created_at,'actor',staff.full_name,
          'note',a.after_data->>'note') ORDER BY a.created_at,a.id)
          FROM djm.audit_logs a LEFT JOIN djm.staff_profiles staff ON staff.user_id=a.actor_user_id
          WHERE a.entity_type='pkb_non_stock_item' AND a.entity_id=n.id)
        ) ORDER BY n.created_at,n.id) FROM djm.pkb_non_stock_items n
        LEFT JOIN djm.staff_profiles owner ON owner.user_id=n.authorized_by WHERE n.job_id=j.id),'[]'::jsonb),
      'quotes',coalesce(q.quotes,'[]'::jsonb),'issues',coalesce(i.issues,'[]'::jsonb),
      'price_requests',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pr.id,'service_id',pr.service_id,'status',pr.status,
        'suggested_price',pr.suggested_price::text,'note',pr.note,'price',pr.price::text,'basis',pr.basis,'reason',pr.reason,
        'requester',rq.full_name,'decided_by',dq.full_name,'requested_at',pr.requested_at,'decided_at',pr.decided_at)
        ORDER BY pr.requested_at DESC,pr.id)
        FROM djm.pkb_service_price_requests pr JOIN djm.staff_profiles rq ON rq.user_id=pr.requested_by
        LEFT JOIN djm.staff_profiles dq ON dq.user_id=pr.decided_by WHERE pr.job_id=j.id),'[]'::jsonb)
    ) ORDER BY j.created_at,j.id)
    FROM djm.service_jobs j
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',e.id,'version',e.version_no,'status',e.status,
        'sent_at',e.sent_at,'channel',e.sent_channel,'total',e.total_estimate::text,
        'configuration_id',e.vehicle_configuration_id,'lines',(
          SELECT jsonb_agg(jsonb_build_object('id',l.id,'kind',l.item_type,'reference_id',coalesce(l.sparepart_id,l.service_catalog_id,l.non_stock_item_id),
            'label',l.description,'qty',l.qty::text,'unit',l.quoted_unit,'price',l.unit_price::text,'amount',l.line_total::text,
            'price_source',l.quoted_reference->>'source','price_reason',l.quoted_reference->>'custom_reason',
            'sku',l.quoted_reference->>'sku','brand',l.quoted_reference->>'brand','part_number',l.quoted_reference->>'part_number',
            'verified_fit',coalesce((l.quoted_reference->>'verified_fit')::boolean,false)
              AND (e.status='superseded' OR djm.sparepart_fits_configuration(l.sparepart_id,e.vehicle_configuration_id)),
            'context_fitment_confirmed',l.quoted_reference ? 'pkb_fitment_confirmation',
            'requires_issue_fitment',l.sparepart_id IS NOT NULL AND NOT djm.pkb_part_fitment_confirmed(l,v_vehicle),
            'whole_quantity',djm.is_packaged_oil(p.category),
            'decision',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('outcome',d.outcome,'channel',d.channel,
              'confirmed_at',d.confirmed_at,'evidence_reference',d.evidence_reference,'actor',staff.full_name) END,
            'stock',CASE WHEN e.status<>'superseded' AND l.sparepart_id IS NOT NULL THEN
              jsonb_build_object('physical',coalesce(b.on_hand,0)::text,'available',coalesce(b.on_hand,0)::text,
                'revision',coalesce(b.revision,0)::text,'rack',concat_ws(' · ',r.code,nullif(btrim(r.description),'')),
                'issued',coalesce(net.net_qty,0)::text,'remaining',greatest(0,l.qty-coalesce(net.net_qty,0))::text)
            END
          ) ORDER BY l.item_type,l.description,l.id)
          FROM djm.estimate_lines l
          LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
          LEFT JOIN djm.staff_profiles staff ON staff.user_id=d.recorded_by
          LEFT JOIN djm.stock_balances b ON b.sparepart_id=l.sparepart_id
          LEFT JOIN djm.spareparts p ON p.id=l.sparepart_id
          LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
          LEFT JOIN djm.pkb_issued_quantities(j.id) net ON net.sparepart_id=l.sparepart_id
          WHERE l.estimate_id=e.id
        )) ORDER BY e.version_no DESC) quotes
      FROM djm.estimate_versions e WHERE e.workshop_job_id=j.id
    ) q ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'sku',l.quoted_reference->>'sku',
        'label',l.description,'unit',l.quoted_unit,'whole_quantity',djm.is_packaged_oil(p.category),'qty',s.qty::text,'at',s.recorded_at,'actor',staff.full_name,
        'stock_revision',coalesce(b.revision,0)::text,'returnable',(s.qty-coalesce(ret.qty,0))::text,
        'returns',coalesce(ret.events,'[]'::jsonb),'uncounted',s.movement_id IS NULL
      ) ORDER BY s.recorded_at DESC,s.id) issues
      FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
      JOIN djm.pkb_stock_events s ON s.line_id=l.id AND s.original_issue_id IS NULL
      LEFT JOIN djm.staff_profiles staff ON staff.user_id=s.recorded_by
      LEFT JOIN djm.spareparts p ON p.id=l.sparepart_id
      LEFT JOIN djm.stock_balances b ON b.sparepart_id=l.sparepart_id
      LEFT JOIN LATERAL (
        SELECT sum(z.qty) qty,jsonb_agg(jsonb_build_object('id',z.id,'qty',z.qty::text,'at',z.recorded_at,'note',z.note,
          'actor',person.full_name) ORDER BY z.recorded_at,z.id) events
        FROM djm.pkb_stock_events z LEFT JOIN djm.staff_profiles person ON person.user_id=z.recorded_by WHERE z.original_issue_id=s.id
      ) ret ON true
      WHERE e.workshop_job_id=j.id
    ) i ON true
    WHERE j.service_order_id=p_pkb_id
  ),'[]'::jsonb));
END;
$$;

-- Isi 059, ditambah pemakaian tanpa mutasi.
CREATE OR REPLACE FUNCTION public.djm_get_owner_report(p_from date, p_to date, p_unit text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_length integer:=p_to-p_from+1; v_lo timestamptz; v_hi timestamptz; v_before_from date; v_before_to date;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_from IS NULL OR p_to IS NULL OR p_unit IS NULL OR p_unit NOT IN ('day','month') OR p_from<'2000-01-01' OR p_from>p_to
    OR v_length>(CASE p_unit WHEN 'day' THEN 92 ELSE 366 END) THEN
    RAISE EXCEPTION 'Periode laporan tidak valid.' USING ERRCODE='22023';
  END IF;
  v_lo:=p_from::timestamp AT TIME ZONE 'Asia/Jakarta'; v_hi:=(p_to+1)::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_before_from:=CASE p_unit WHEN 'day' THEN p_from-v_length ELSE (p_from-interval '1 year')::date END;
  v_before_to:=CASE p_unit WHEN 'day' THEN p_from-1 ELSE (p_to-interval '1 year')::date END;
  RETURN jsonb_build_object('from',p_from,'to',p_to,'unit',p_unit,'previous_from',v_before_from,'previous_to',v_before_to,
    'current',djm.owner_report_totals(p_from,p_to),'previous',djm.owner_report_totals(v_before_from,v_before_to),
    'series',(SELECT jsonb_agg(jsonb_build_object('date',g::date,'sales',coalesce(r.sales,0)::text,'cash',coalesce(r.cash,0)::text,
        'purchases',coalesce(b.amount,0)::text) ORDER BY g)
      FROM generate_series(date_trunc(p_unit,p_from::timestamp),p_to::timestamp,('1 '||p_unit)::interval) g
      LEFT JOIN (SELECT date_trunc(p_unit,day::timestamp) AS slot,sum(sales) AS sales,sum(cash) AS cash
        FROM djm.revenue_rows(p_from,p_to) GROUP BY 1) r ON r.slot=g
      LEFT JOIN (SELECT date_trunc(p_unit,day::timestamp) AS slot,sum(amount) AS amount
        FROM djm.report_purchase_rows(p_from,p_to) GROUP BY 1) b ON b.slot=g),
    -- Jasa pada pekerjaan yang selesai di periode ini.
    'services',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',q.name,'count',q.n) ORDER BY q.n DESC,q.name),'[]'::jsonb) FROM (
      SELECT s.name,count(DISTINCT j.id) AS n FROM djm.service_jobs j
      JOIN djm.estimate_lines a ON a.id=j.estimate_line_id JOIN djm.estimate_versions e ON e.id=a.estimate_id
      JOIN djm.estimate_lines l ON l.estimate_id=e.id AND l.item_type='labor' AND (l.id=a.id OR e.workshop_job_id=j.id)
      JOIN djm.service_catalog s ON s.id=l.service_catalog_id
      WHERE j.status='completed' AND j.completed_at>=v_lo AND j.completed_at<v_hi AND (e.workshop_job_id IS NULL
        OR EXISTS (SELECT 1 FROM djm.pkb_estimate_decisions d WHERE d.line_id=l.id AND d.outcome='approved'))
      GROUP BY s.id,s.name ORDER BY n DESC,s.name LIMIT 500) q),
    -- Barang keluar untuk servis dan nota, dikurangi retur. Pemakaian PKB yang belum diopname tidak punya mutasi, jadi dihitung terpisah.
    'parts',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',q.name,'unit',q.unit,'qty',trim_scale(q.qty)::text)
        ORDER BY q.qty DESC,q.name),'[]'::jsonb) FROM (
      SELECT coalesce(p.display_name,p.name) AS name,p.unit,-sum(m.qty_delta) AS qty
      FROM (
        SELECT sparepart_id,qty_delta FROM djm.stock_movements
        WHERE movement_type IN ('service_out','cash_sale_out','return_in') AND created_at>=v_lo AND created_at<v_hi
        UNION ALL
        SELECT l.sparepart_id,CASE WHEN s.original_issue_id IS NULL THEN -s.qty ELSE s.qty END
        FROM djm.pkb_stock_events s JOIN djm.estimate_lines l ON l.id=s.line_id
        WHERE s.movement_id IS NULL AND s.recorded_at>=v_lo AND s.recorded_at<v_hi
      ) m JOIN djm.spareparts p ON p.id=m.sparepart_id
      GROUP BY p.id HAVING -sum(m.qty_delta)>0 ORDER BY qty DESC,name LIMIT 500) q));
END;
$$;

-- shortcut: 100 catatan terbaru per kelompok, tambah halaman bila Owner perlu melihat lebih lama.
CREATE FUNCTION public.djm_list_pkb_stock_reviews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN jsonb_build_object(
    'uncounted',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.at DESC,q.id),'[]'::jsonb) FROM (
      SELECT s.id,p.id AS sparepart_id,p.sku,coalesce(p.display_name,p.name) AS name,p.unit,
        (s.qty-coalesce(r.qty,0))::text AS qty,o.id AS pkb_id,o.order_number AS pkb_number,s.recorded_at AS at,
        (SELECT full_name FROM djm.staff_profiles WHERE user_id=s.recorded_by) AS actor
      FROM djm.pkb_stock_events s JOIN djm.estimate_lines l ON l.id=s.line_id JOIN djm.estimate_versions e ON e.id=l.estimate_id
      JOIN djm.service_orders o ON o.id=e.service_order_id JOIN djm.spareparts p ON p.id=l.sparepart_id
      LEFT JOIN LATERAL (SELECT sum(qty) AS qty FROM djm.pkb_stock_events WHERE original_issue_id=s.id) r ON true
      WHERE s.movement_id IS NULL AND s.original_issue_id IS NULL AND s.qty>coalesce(r.qty,0)
        AND NOT djm.part_counted_since(p.id,s.recorded_at)
      ORDER BY s.recorded_at DESC,s.id LIMIT 100) q),
    'counted',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.at DESC,q.id),'[]'::jsonb) FROM (
      SELECT l.id,p.id AS sparepart_id,p.sku,coalesce(p.display_name,p.name) AS name,p.unit,
        l.snapshot_qty::text AS before,l.physical_qty::text AS counted,o.id AS pkb_id,o.order_number AS pkb_number,n.decided_at AS at,
        (SELECT full_name FROM djm.staff_profiles WHERE user_id=n.decided_by) AS actor
      FROM djm.stock_opnames n JOIN djm.stock_opname_lines l ON l.opname_id=n.id
      JOIN djm.service_orders o ON o.id=n.service_order_id JOIN djm.spareparts p ON p.id=l.sparepart_id
      ORDER BY n.decided_at DESC,l.id LIMIT 100) q));
END;
$$;

REVOKE ALL ON FUNCTION djm.part_counted_since(uuid,timestamptz),djm.count_stock_from_pkb(uuid,uuid,bigint,numeric,numeric),
  djm.post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_list_pkb_stock_reviews() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_pkb_stock_reviews() TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
