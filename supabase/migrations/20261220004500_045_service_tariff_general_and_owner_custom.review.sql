-- 045 · Tarif umum sebagai cadangan, permintaan harga jasa ke Owner, usulan harga non-stok, dan inbox persetujuan Owner.
-- BERKAS TINJAUAN: belum dijalankan ke Supabase mana pun. Wajib preflight, rehearsal, backup, dan persetujuan pengguna.
-- Memperluas Phase A (044) tanpa sistem baru: tabel barang non-stok dan pengadaan yang ada tetap sumber kebenaran;
-- hanya satu tabel baru (permintaan harga jasa) ditambahkan karena belum ada tempat menyimpannya.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF to_regclass('djm.pkb_non_stock_items') IS NULL
    OR to_regprocedure('public.djm_issue_pkb_estimate(uuid,uuid,integer,uuid,uuid,text,uuid,jsonb)') IS NULL
    OR to_regprocedure('public.djm_resolve_service_tariff(uuid,uuid,uuid)') IS NULL
    OR to_regclass('djm.procurement_requests') IS NULL THEN
    RAISE EXCEPTION 'Kandidat 045 memerlukan skema 044 yang sudah direkonsiliasi.';
  END IF;
END;
$$;

ALTER TABLE djm.pkb_non_stock_items
  ADD COLUMN proposed_price numeric(18,2) CHECK (proposed_price>=0),
  ADD COLUMN created_by uuid REFERENCES auth.users(id);

CREATE TABLE djm.pkb_service_price_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  service_id uuid NOT NULL REFERENCES djm.service_catalog(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  suggested_price numeric(18,2) CHECK (suggested_price>=0),
  note text CHECK (note IS NULL OR length(note)<=500),
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES auth.users(id),
  decided_at timestamptz,
  basis text CHECK (basis IN ('general','custom')),
  price numeric(18,2) CHECK (price>=0),
  reason text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  CONSTRAINT price_request_decision_check CHECK (
    (status='pending' AND decided_at IS NULL AND decided_by IS NULL AND price IS NULL AND basis IS NULL AND reason IS NULL)
    OR (status='approved' AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND price IS NOT NULL AND basis IS NOT NULL AND reason IS NOT NULL)
    OR (status='rejected' AND decided_at IS NOT NULL AND decided_by IS NOT NULL AND price IS NULL AND reason IS NOT NULL)
  )
);
CREATE UNIQUE INDEX pkb_service_price_pending ON djm.pkb_service_price_requests(job_id,service_id) WHERE status='pending';
CREATE INDEX pkb_service_price_job ON djm.pkb_service_price_requests(job_id,service_id,requested_at DESC);
ALTER TABLE djm.pkb_service_price_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_service_price_requests FROM PUBLIC,anon,authenticated,service_role;

-- 1. Urutan tarif: Konfigurasi -> Model -> Tarif umum -> Belum tersedia (041 menghapus cadangan tarif umum milik 034).
CREATE OR REPLACE FUNCTION public.djm_resolve_service_tariff(p_service_id uuid, p_model_id uuid, p_configuration_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_version integer; v_general numeric; v_tariff numeric; v_source text;
BEGIN
  PERFORM djm.require_staff();
  IF p_configuration_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM djm.vehicle_configurations WHERE id = p_configuration_id AND model_id = p_model_id
  ) THEN
    RAISE EXCEPTION 'Konfigurasi tidak sesuai dengan model kendaraan.' USING ERRCODE = 'DJ076';
  END IF;
  SELECT pricing_version, general_tariff INTO v_version, v_general FROM djm.service_catalog WHERE id = p_service_id AND is_active;
  IF FOUND THEN
    SELECT t.tariff INTO v_tariff FROM djm.service_configuration_tariffs t
    WHERE t.service_id = p_service_id AND t.configuration_id = p_configuration_id;
    IF FOUND THEN
      v_source := 'CONFIGURATION_SPECIFIC';
    ELSE
      SELECT t.tariff INTO v_tariff FROM djm.service_model_tariffs t WHERE t.service_id = p_service_id AND t.model_id = p_model_id;
      IF FOUND THEN
        v_source := 'MODEL_SPECIFIC';
      ELSIF v_general IS NOT NULL THEN
        v_source := 'GENERAL'; v_tariff := v_general;
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('tariff', v_tariff::text, 'source', coalesce(v_source, 'UNAVAILABLE'),
    'pricing_reference', CASE WHEN v_source IS NOT NULL THEN jsonb_build_object('service_id', p_service_id,
      'model_id', p_model_id, 'configuration_id', p_configuration_id, 'version', v_version) END,
    'message', CASE WHEN v_source IS NULL THEN 'Harga Perlu Ditetapkan Owner' END);
END;
$$;

-- 2. Penawaran: harga jasa dari persetujuan Owner (price_request_id) atau harga custom langsung oleh Owner (custom_price).
CREATE OR REPLACE FUNCTION public.djm_issue_pkb_estimate(
  p_pkb_id uuid,p_job_id uuid,p_expected_job_version integer,p_previous_id uuid,p_request_key uuid,
  p_channel text,p_configuration_id uuid,p_lines jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='issue_pkb_estimate';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_expected_job_version,p_previous_id,p_channel,p_configuration_id,p_lines));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_previous uuid;
  v_vehicle djm.vehicles; v_quote uuid; v_version integer; v_line record; v_row uuid; v_anchor uuid;
  v_service djm.service_catalog; v_part djm.spareparts; v_non_stock djm.pkb_non_stock_items;
  v_fitment text; v_price numeric; v_pricing jsonb;
  v_reference jsonb; v_verified_fit boolean; v_unit text; v_label text; v_total numeric; v_at timestamptz;
  v_custom_reason text; v_request djm.pkb_service_price_requests;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF p_channel IS NULL OR p_channel NOT IN ('whatsapp','phone','in_person','other') OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Kanal dan baris penawaran wajib.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric)
    WHERE kind NOT IN ('labor','part','non_stock') OR kind IS NULL OR ref IS NULL OR qty IS NULL OR qty<=0
      OR qty>=1e13 OR qty<>round(qty,3) OR (kind='labor' AND qty<>1)
      OR expected_price IS NULL OR expected_price<0 OR expected_price>=1e16 OR expected_price<>round(expected_price,2)
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid)
    GROUP BY kind,CASE WHEN kind<>'labor' THEN ref END HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'Periksa item, kuantitas dan harga penawaran.' USING ERRCODE='22023'; END IF;

  v_order:=djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  SELECT id INTO v_previous FROM djm.estimate_versions WHERE workshop_job_id=v_job.id AND status<>'superseded';
  IF v_job.row_version IS DISTINCT FROM p_expected_job_version OR v_previous IS DISTINCT FROM p_previous_id THEN
    RAISE EXCEPTION 'Pekerjaan atau penawaran sudah berubah.' USING ERRCODE='40001';
  END IF;
  IF v_previous IS NULL AND v_job.estimate_line_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pekerjaan sudah memiliki kaitan penawaran historis.' USING ERRCODE='DJ075';
  END IF;

  SELECT * INTO STRICT v_vehicle FROM djm.vehicles WHERE id=v_order.vehicle_id FOR SHARE;
  IF p_configuration_id IS DISTINCT FROM v_vehicle.vehicle_configuration_id THEN
    RAISE EXCEPTION 'Konfigurasi kendaraan berubah. Muat ulang PKB.' USING ERRCODE = 'DJ076';
  END IF;
  PERFORM 1 FROM djm.vehicle_configurations WHERE id = p_configuration_id FOR SHARE;

  IF EXISTS (
    SELECT 1 FROM djm.pkb_issued_quantities(v_job.id) issued
    LEFT JOIN jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric)
      ON x.kind='part' AND x.ref=issued.sparepart_id
    WHERE issued.net_qty>coalesce(x.qty,0)
  ) THEN
    RAISE EXCEPTION 'Retur fisik harus dicatat sebelum mengganti atau mengurangi part yang sudah keluar.' USING ERRCODE='DJ077';
  END IF;

  IF EXISTS (
    SELECT 1 FROM djm.pkb_non_stock_items n WHERE n.job_id=v_job.id AND n.state IN ('purchased','installed')
    AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid)
      WHERE x.kind='non_stock' AND x.ref=n.id)
  ) THEN RAISE EXCEPTION 'Retur ke penjual diperlukan sebelum melepas barang non-stok yang sudah dibeli.' USING ERRCODE='DJ087'; END IF;

  v_at:=clock_timestamp();
  SELECT coalesce(max(version_no),0)+1 INTO v_version FROM djm.estimate_versions WHERE service_order_id=p_pkb_id;
  IF v_previous IS NOT NULL THEN UPDATE djm.estimate_versions SET status='superseded' WHERE id=v_previous; END IF;
  INSERT INTO djm.estimate_versions(service_order_id,version_no,workshop_job_id,vehicle_configuration_id,status,sent_at,sent_channel,created_by)
    VALUES(p_pkb_id,v_version,v_job.id,p_configuration_id,'sent',v_at,p_channel,v_actor) RETURNING id INTO v_quote;

  -- Ordered catalog locks give a consistent price and avoid competing opposite-order reservations.
  FOR v_line IN SELECT * FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric,fitment_confirmed boolean,
    custom_price numeric,custom_reason text,price_request_id uuid)
    ORDER BY kind,ref
  LOOP
    IF (v_line.custom_price IS NOT NULL OR v_line.price_request_id IS NOT NULL) AND v_line.kind<>'labor' THEN
      RAISE EXCEPTION 'Harga khusus hanya untuk jasa.' USING ERRCODE='22023';
    END IF;
    IF v_line.custom_price IS NOT NULL AND v_line.price_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'Pilih satu: harga custom Owner atau persetujuan harga dari Owner.' USING ERRCODE='22023';
    END IF;
    IF v_line.kind='labor' THEN
      SELECT * INTO v_service FROM djm.service_catalog WHERE id=v_line.ref AND is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jasa aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_pricing:=public.djm_resolve_service_tariff(v_service.id,v_vehicle.model_id,v_vehicle.vehicle_configuration_id);
      v_price:=(v_pricing->>'tariff')::numeric;
      v_reference:=CASE WHEN jsonb_typeof(v_pricing->'pricing_reference')='object' THEN v_pricing->'pricing_reference' ELSE '{}'::jsonb END
        ||jsonb_build_object('source',v_pricing->>'source');
      v_unit:='jasa'; v_label:=v_service.name;
      IF v_line.price_request_id IS NOT NULL THEN
        SELECT * INTO v_request FROM djm.pkb_service_price_requests
          WHERE id=v_line.price_request_id AND job_id=v_job.id AND service_id=v_line.ref AND status='approved';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Persetujuan harga Owner tidak ditemukan untuk jasa ini.' USING ERRCODE='DJ089';
        END IF;
        v_price:=v_request.price;
        v_reference:=v_reference||jsonb_build_object('source',CASE v_request.basis WHEN 'general' THEN 'GENERAL' ELSE 'OWNER_CUSTOM' END,
          'official_source',v_pricing->>'source','official_tariff',v_pricing->>'tariff','custom_reason',v_request.reason,
          'custom_by',v_request.decided_by,'custom_at',v_request.decided_at,'price_request_id',v_request.id);
      ELSIF v_line.custom_price IS NOT NULL THEN
        PERFORM djm.require_staff(ARRAY['owner']);
        v_custom_reason:=btrim(coalesce(v_line.custom_reason,''));
        IF v_line.custom_price<0 OR v_line.custom_price>=1e16 OR v_line.custom_price<>round(v_line.custom_price,2)
          OR char_length(v_custom_reason) NOT BETWEEN 3 AND 500 THEN
          RAISE EXCEPTION 'Harga custom dan alasan Owner wajib diisi.' USING ERRCODE='22023';
        END IF;
        v_price:=v_line.custom_price;
        v_reference:=v_reference||jsonb_build_object('source','OWNER_CUSTOM','official_source',v_pricing->>'source',
          'official_tariff',v_pricing->>'tariff','custom_reason',v_custom_reason,'custom_by',v_actor,'custom_at',v_at);
      END IF;
    ELSIF v_line.kind='non_stock' THEN
      SELECT * INTO v_non_stock FROM djm.pkb_non_stock_items WHERE id=v_line.ref AND job_id=v_job.id
        AND state IN ('authorized','purchased','installed') FOR SHARE;
      IF NOT FOUND OR v_line.qty IS DISTINCT FROM v_non_stock.qty THEN
        RAISE EXCEPTION 'Pilih barang non-stok pada pekerjaan ini dengan jumlah yang disetujui Owner.' USING ERRCODE='DJ087';
      END IF;
      v_price:=v_non_stock.selling_price; v_unit:=v_non_stock.unit; v_label:=v_non_stock.label;
      v_reference:=jsonb_build_object('authorized_by',v_non_stock.authorized_by,'authorized_at',v_non_stock.authorized_at);
    ELSE
      SELECT * INTO v_part FROM djm.spareparts WHERE id=v_line.ref AND active AND master_status='active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'SKU aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_price:=CASE WHEN v_part.price_set_at IS NOT NULL THEN v_part.selling_price END;
      v_fitment:=djm.check_pkb_part_compatibility(v_part.id,v_vehicle);
      v_verified_fit:=v_fitment='verified';
      IF NOT v_verified_fit AND v_line.fitment_confirmed IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Konfirmasi kecocokan SKU ini pada PKB.' USING ERRCODE='DJ079';
      END IF;
      v_reference:=jsonb_build_object('sku',v_part.sku,'part_number',v_part.part_number,
        'brand',(SELECT name FROM djm.part_brands WHERE id=v_part.brand_id),'pricing_version',v_part.price_version,
        'verified_fit',v_verified_fit);
      IF NOT v_verified_fit THEN
        v_reference:=v_reference||jsonb_build_object('pkb_fitment_confirmation',
          djm.pkb_fitment_vehicle_scope(v_vehicle)||jsonb_build_object('actor_id',v_actor,'at',v_at));
      END IF;
      v_unit:=v_part.unit; v_label:=v_part.name;
    END IF;
    IF v_price IS NULL THEN RAISE EXCEPTION 'Harga perlu ditetapkan Owner.' USING ERRCODE='DJ070'; END IF;
    IF v_price IS DISTINCT FROM v_line.expected_price THEN RAISE EXCEPTION 'Harga resmi berubah.' USING ERRCODE='40001'; END IF;
    INSERT INTO djm.estimate_lines(estimate_id,item_type,description,sparepart_id,service_catalog_id,qty,unit_price,quoted_unit,quoted_reference,non_stock_item_id)
    VALUES(v_quote,v_line.kind,v_label,CASE WHEN v_line.kind='part' THEN v_line.ref END,
      CASE WHEN v_line.kind='labor' THEN v_line.ref END,v_line.qty,v_price,v_unit,v_reference,CASE WHEN v_line.kind='non_stock' THEN v_line.ref END) RETURNING id INTO v_row;
    v_anchor:=coalesce(v_anchor,v_row);
  END LOOP;

  SELECT sum(line_total) INTO v_total FROM djm.estimate_lines WHERE estimate_id=v_quote;
  UPDATE djm.estimate_versions SET total_estimate=v_total WHERE id=v_quote;
  UPDATE djm.service_jobs SET estimate_line_id=v_anchor,row_version=row_version+1 WHERE id=v_job.id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_estimate_issued','estimate',v_quote,jsonb_build_object('pkb_id',p_pkb_id,'job_id',p_job_id,
    'previous_id',v_previous,'version',v_version,'channel',p_channel,'vehicle_configuration_id',p_configuration_id,'total',v_total,
    'owner_custom_lines',(SELECT count(*) FROM jsonb_to_recordset(p_lines) x(custom_price numeric,price_request_id uuid)
      WHERE custom_price IS NOT NULL OR price_request_id IS NOT NULL)));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_quote,'version',v_version));
END;
$$;

-- 3b. Barang non-stok: usulan harga awal dari Admin; Owner dapat mengubah harga jual dan harga beli aktual dengan alasan.
CREATE OR REPLACE FUNCTION public.djm_save_pkb_non_stock(
  p_pkb_id uuid,p_job_id uuid,p_id uuid,p_version integer,p_key uuid,p_action text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='save_pkb_non_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_id,p_version,p_action,p_data));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_item djm.pkb_non_stock_items;
  v_id uuid; v_role text; v_note text; v_label text; v_unit text; v_qty numeric;
  v_proposed numeric; v_price numeric; v_budget numeric; v_cost numeric; v_refund numeric; v_seller text; v_ref text; v_date date;
  v_today date:=(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  v_role:=djm.require_staff();
  IF p_action IN ('authorize','adjust_budget','adjust_price','adjust_cost') AND v_role<>'owner' THEN RAISE EXCEPTION 'ACC hanya oleh Owner.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_action IS NULL OR p_action NOT IN ('add','authorize','adjust_budget','adjust_price','adjust_cost','buy','install','cancel','return')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR (p_action='add')<>(p_id IS NULL AND p_version IS NULL)
    OR (p_id IS NULL)<>(p_version IS NULL) THEN
    RAISE EXCEPTION 'Data barang non-stok tidak valid.' USING ERRCODE='22023';
  END IF;
  v_order:=djm.pkb_lock_order(p_pkb_id,p_action IN ('cancel','return'));
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_item FROM djm.pkb_non_stock_items WHERE id=p_id AND job_id=p_job_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Barang non-stok tidak ditemukan pada pekerjaan ini.' USING ERRCODE='P0002'; END IF;
    IF v_item.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Barang non-stok sudah berubah.' USING ERRCODE='40001'; END IF;
  END IF;
  v_note:=nullif(btrim(p_data->>'note'),'');
  IF length(v_note)>500 THEN RAISE EXCEPTION 'Catatan maksimal 500 karakter.' USING ERRCODE='22023'; END IF;

  CASE p_action
    WHEN 'add' THEN
      IF v_job.estimate_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM djm.estimate_versions WHERE workshop_job_id=p_job_id) THEN
        RAISE EXCEPTION 'Pekerjaan memakai penawaran historis.' USING ERRCODE='DJ075';
      END IF;
      v_label:=nullif(btrim(p_data->>'label'),''); v_unit:=nullif(btrim(p_data->>'unit'),''); v_qty:=(p_data->>'qty')::numeric;
      IF v_label IS NULL OR length(v_label)>160 OR v_unit IS NULL OR length(v_unit)>24
        OR NOT coalesce(v_qty>0 AND v_qty<1e13 AND v_qty=round(v_qty,3),false) THEN
        RAISE EXCEPTION 'Isi nama, satuan dan jumlah barang.' USING ERRCODE='22023';
      END IF;
      v_proposed:=nullif(btrim(coalesce(p_data->>'proposed_price','')),'')::numeric;
      IF v_proposed IS NOT NULL AND NOT (v_proposed>=0 AND v_proposed<1e16 AND v_proposed=round(v_proposed,2)
        AND round(v_proposed*v_qty,2)<1e16) THEN
        RAISE EXCEPTION 'Usulan harga tidak valid.' USING ERRCODE='22023';
      END IF;
      INSERT INTO djm.pkb_non_stock_items(job_id,label,unit,qty,proposed_price,created_by)
        VALUES(p_job_id,v_label,v_unit,v_qty,v_proposed,v_actor) RETURNING id INTO v_id;
    WHEN 'authorize' THEN
      v_price:=(p_data->>'selling_price')::numeric; v_budget:=(p_data->>'budget')::numeric;
      IF NOT coalesce(v_price>=0 AND v_price<1e16 AND v_price=round(v_price,2) AND round(v_price*v_item.qty,2)<1e16
        AND v_budget>=0 AND v_budget<1e16 AND v_budget=round(v_budget,2),false) OR (v_price=0 AND v_note IS NULL) THEN
        RAISE EXCEPTION 'Isi harga jual, batas anggaran dan alasan bila gratis.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET state='authorized',selling_price=v_price,budget=v_budget,authorized_at=clock_timestamp(),
        authorized_by=v_actor,version=version+1 WHERE id=p_id AND state='proposed' RETURNING id INTO v_id;
    WHEN 'adjust_budget' THEN
      v_budget:=(p_data->>'budget')::numeric;
      IF v_note IS NULL OR NOT coalesce(v_budget>=0 AND v_budget<1e16 AND v_budget=round(v_budget,2),false) THEN
        RAISE EXCEPTION 'Isi batas anggaran baru dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET budget=v_budget,version=version+1
        WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
    WHEN 'adjust_price' THEN
      v_price:=(p_data->>'selling_price')::numeric;
      IF v_note IS NULL OR NOT coalesce(v_price>=0 AND v_price<1e16 AND v_price=round(v_price,2)
        AND round(v_price*v_item.qty,2)<1e16,false) THEN
        RAISE EXCEPTION 'Isi harga jual baru dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET selling_price=v_price,version=version+1
        WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
    WHEN 'adjust_cost' THEN
      v_cost:=(p_data->>'unit_cost')::numeric;
      IF v_note IS NULL OR NOT coalesce(v_cost>=0 AND v_cost<1e16 AND v_cost=round(v_cost,2)
        AND round(v_cost*v_item.qty,2)<=v_item.budget,false) THEN
        RAISE EXCEPTION 'Isi harga beli aktual baru dalam batas anggaran dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET unit_cost=v_cost,version=version+1
        WHERE id=p_id AND state IN ('purchased','installed') RETURNING id INTO v_id;
    WHEN 'buy', 'install' THEN
      IF NOT EXISTS (SELECT 1 FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
        JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
        WHERE l.non_stock_item_id=p_id AND e.workshop_job_id=p_job_id AND e.status IN ('sent','accepted')) THEN
        RAISE EXCEPTION 'Catat ACC pelanggan atas item pada penawaran aktif.' USING ERRCODE='DJ087';
      END IF;
      IF p_action='buy' THEN
        v_cost:=(p_data->>'unit_cost')::numeric; v_seller:=nullif(btrim(p_data->>'seller'),'');
        v_ref:=nullif(btrim(p_data->>'reference'),''); v_date:=(p_data->>'date')::date;
        IF NOT coalesce(v_cost>=0 AND v_cost<1e16 AND v_cost=round(v_cost,2) AND round(v_cost*v_item.qty,2)<=v_item.budget,false)
          OR v_seller IS NULL OR length(v_seller)>160 OR length(v_ref)>100 OR v_date IS NULL
          OR NOT isfinite(v_date) OR v_date>v_today OR v_date<greatest((v_item.authorized_at AT TIME ZONE 'Asia/Jakarta')::date,
            (SELECT (max(a.created_at) AT TIME ZONE 'Asia/Jakarta')::date FROM djm.audit_logs a
             WHERE a.entity_type='pkb_non_stock_item' AND a.entity_id=v_item.id AND a.action='pkb_non_stock_adjust_budget')) THEN
          RAISE EXCEPTION 'Periksa penjual, tanggal dan biaya aktual terhadap ACC Owner.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET state='purchased',seller=v_seller,purchase_reference=v_ref,purchase_date=v_date,
          unit_cost=v_cost,version=version+1 WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
      ELSE
        UPDATE djm.pkb_non_stock_items SET state='installed',installed_at=clock_timestamp(),version=version+1
          WHERE id=p_id AND state='purchased' AND v_job.status='in_progress' RETURNING id INTO v_id;
      END IF;
    WHEN 'cancel', 'return' THEN
      IF v_note IS NULL THEN RAISE EXCEPTION 'Isi alasan pembatalan atau retur.' USING ERRCODE='22023'; END IF;
      IF p_action='cancel' THEN
        UPDATE djm.pkb_non_stock_items SET state='cancelled',version=version+1
          WHERE id=p_id AND state IN ('proposed','authorized') RETURNING id INTO v_id;
      ELSE
        v_refund:=(p_data->>'refund')::numeric;
        IF NOT coalesce(v_refund>=0 AND v_refund=round(v_refund,2) AND v_refund<=round(v_item.qty*v_item.unit_cost,2),false) THEN
          RAISE EXCEPTION 'Isi pengembalian dana sesuai biaya beli aktual.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET state='returned',refund=v_refund,version=version+1
          WHERE id=p_id AND state IN ('purchased','installed') RETURNING id INTO v_id;
      END IF;
  END CASE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Aksi tidak berlaku pada status barang ini.' USING ERRCODE='DJ087'; END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  SELECT v_actor,'pkb_non_stock_'||p_action,'pkb_non_stock_item',v_id,
    CASE WHEN p_id IS NOT NULL THEN to_jsonb(v_item) END,to_jsonb(n)||jsonb_build_object('pkb_id',v_order.id,'note',v_note)
  FROM djm.pkb_non_stock_items n WHERE n.id=v_id;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_key,v_hash,jsonb_build_object('id',v_id));
END;
$$;

-- 3c. Pembacaan estimasi: asal harga dan alasan custom hanya untuk layar internal, plus usulan harga dan permintaan harga.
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
        'proposed_price',n.proposed_price::text,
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
        'returns',coalesce(ret.events,'[]'::jsonb)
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

-- 3. Admin meminta harga jasa; Owner memutuskan. Pemohon tidak dapat memutuskan permintaannya sendiri.
CREATE FUNCTION public.djm_request_service_price(
  p_pkb_id uuid,p_job_id uuid,p_service_id uuid,p_key uuid,p_suggested numeric,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='request_service_price';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_service_id,p_suggested,p_note));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_id uuid; v_note text:=nullif(btrim(p_note),'');
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF length(v_note)>500 OR (p_suggested IS NOT NULL AND NOT (p_suggested>=0 AND p_suggested<1e16 AND p_suggested=round(p_suggested,2))) THEN
    RAISE EXCEPTION 'Periksa usulan harga dan catatan.' USING ERRCODE='22023';
  END IF;
  v_order:=djm.pkb_lock_order(p_pkb_id);
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=p_job_id AND service_order_id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pekerjaan tidak ditemukan pada PKB ini.' USING ERRCODE='P0002'; END IF;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.service_catalog WHERE id=p_service_id AND is_active) THEN
    RAISE EXCEPTION 'Jasa aktif tidak ditemukan.' USING ERRCODE='P0002';
  END IF;
  SELECT id INTO v_id FROM djm.pkb_service_price_requests WHERE job_id=p_job_id AND service_id=p_service_id AND status='pending';
  IF v_id IS NULL THEN
    INSERT INTO djm.pkb_service_price_requests(job_id,service_id,suggested_price,note,requested_by)
      VALUES(p_job_id,p_service_id,p_suggested,v_note,v_actor) RETURNING id INTO v_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
    VALUES(v_actor,'pkb_service_price_requested','pkb_service_price_request',v_id,
      jsonb_build_object('pkb_id',p_pkb_id,'job_id',p_job_id,'service_id',p_service_id,'suggested_price',p_suggested,'note',v_note));
  END IF;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_key,v_hash,jsonb_build_object('id',v_id));
END;
$$;

CREATE FUNCTION public.djm_decide_service_price_request(
  p_request_id uuid,p_key uuid,p_decision text,p_basis text,p_price numeric,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='decide_service_price_request';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_request_id,p_decision,p_basis,p_price,p_reason));
  v_result jsonb; v_request djm.pkb_service_price_requests; v_job djm.service_jobs; v_reason text:=btrim(coalesce(p_reason,''));
  v_price numeric;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve','reject') OR char_length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Isi keputusan dan alasan Owner.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_request FROM djm.pkb_service_price_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Permintaan harga tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_request.status<>'pending' THEN RAISE EXCEPTION 'Permintaan harga sudah diputuskan.' USING ERRCODE='40001'; END IF;
  IF v_request.requested_by=v_actor THEN
    RAISE EXCEPTION 'Pemohon tidak dapat memutuskan permintaannya sendiri.' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_job FROM djm.service_jobs WHERE id=v_request.job_id FOR SHARE;
  IF v_job.status='completed' THEN RAISE EXCEPTION 'Pekerjaan sudah selesai.' USING ERRCODE='DJ074'; END IF;
  IF p_decision='approve' THEN
    IF p_basis IS NULL OR p_basis NOT IN ('general','custom') THEN
      RAISE EXCEPTION 'Pilih tarif umum atau harga custom.' USING ERRCODE='22023';
    END IF;
    IF p_basis='general' THEN
      SELECT general_tariff INTO v_price FROM djm.service_catalog WHERE id=v_request.service_id AND is_active;
      IF v_price IS NULL THEN RAISE EXCEPTION 'Tarif umum jasa ini belum ditetapkan.' USING ERRCODE='DJ070'; END IF;
    ELSE
      v_price:=p_price;
      IF NOT coalesce(v_price>=0 AND v_price<1e16 AND v_price=round(v_price,2),false) THEN
        RAISE EXCEPTION 'Isi harga custom dengan benar.' USING ERRCODE='22023';
      END IF;
    END IF;
    UPDATE djm.pkb_service_price_requests SET status='approved',decided_by=v_actor,decided_at=clock_timestamp(),
      basis=p_basis,price=v_price,reason=v_reason WHERE id=p_request_id;
  ELSE
    UPDATE djm.pkb_service_price_requests SET status='rejected',decided_by=v_actor,decided_at=clock_timestamp(),reason=v_reason
      WHERE id=p_request_id;
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
  SELECT v_actor,'pkb_service_price_'||CASE WHEN p_decision='approve' THEN 'approved' ELSE 'rejected' END,
    'pkb_service_price_request',r.id,to_jsonb(v_request),to_jsonb(r) FROM djm.pkb_service_price_requests r WHERE r.id=p_request_id;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_key,v_hash,jsonb_build_object('id',p_request_id));
END;
$$;

-- 4. Inbox Owner: satu daftar untuk semua yang menunggu keputusan. Hanya membaca tabel yang sudah ada.
CREATE FUNCTION djm.owner_inbox_procurements() RETURNS TABLE(id uuid,number text,reason text,requester text,created_at timestamptz)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT r.id,'PR-'||r.request_number,v.reason,s.full_name,r.created_at
  FROM djm.procurement_requests r JOIN djm.procurement_versions v ON (v.request_id,v.version)=(r.id,r.current_version)
  JOIN djm.staff_profiles s ON s.user_id=r.created_by LEFT JOIN djm.purchases p ON p.procurement_request_id=r.id
  WHERE djm.procurement_status(v.status,p.id)='pending'
$$;

CREATE FUNCTION public.djm_owner_inbox_count() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT count(*) FROM djm.owner_inbox_procurements())::integer
    + (SELECT count(*) FROM djm.pkb_service_price_requests pr JOIN djm.service_jobs j ON j.id=pr.job_id
       WHERE pr.status='pending' AND j.status<>'completed')::integer
    + (SELECT count(*) FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id
       JOIN djm.service_orders o ON o.id=j.service_order_id
       WHERE n.state='proposed' AND j.status<>'completed' AND o.current_status NOT IN ('completed','cancelled'))::integer;
END;
$$;

CREATE FUNCTION public.djm_owner_inbox() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN jsonb_build_object(
    'price_requests',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.requested_at,q.id) FROM (
      SELECT pr.id,o.id AS pkb_id,o.order_number AS pkb_number,j.id AS job_id,j.description AS job,pr.service_id,s.name AS service,
        s.general_tariff::text AS general_tariff,pr.suggested_price::text AS suggested_price,pr.note,rq.full_name AS requester,
        pr.requested_at,public.djm_resolve_service_tariff(s.id,v.model_id,v.vehicle_configuration_id) AS official
      FROM djm.pkb_service_price_requests pr JOIN djm.service_jobs j ON j.id=pr.job_id
      JOIN djm.service_orders o ON o.id=j.service_order_id JOIN djm.vehicles v ON v.id=o.vehicle_id
      JOIN djm.service_catalog s ON s.id=pr.service_id JOIN djm.staff_profiles rq ON rq.user_id=pr.requested_by
      WHERE pr.status='pending' AND j.status<>'completed' ORDER BY pr.requested_at,pr.id LIMIT 100) q),'[]'::jsonb),
    'non_stock',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.id) FROM (
      SELECT n.id,n.label,n.qty::text AS qty,n.unit,n.proposed_price::text AS proposed_price,n.created_at,n.version,
        o.id AS pkb_id,o.order_number AS pkb_number,j.id AS job_id,j.description AS job,creator.full_name AS requester
      FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id JOIN djm.service_orders o ON o.id=j.service_order_id
      LEFT JOIN djm.staff_profiles creator ON creator.user_id=n.created_by
      WHERE n.state='proposed' AND j.status<>'completed' AND o.current_status NOT IN ('completed','cancelled')
      ORDER BY n.created_at,n.id LIMIT 100) q),'[]'::jsonb),
    'procurements',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.id) FROM (
      SELECT * FROM djm.owner_inbox_procurements() ORDER BY created_at,id LIMIT 100) q),'[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.djm_request_service_price(uuid,uuid,uuid,uuid,numeric,text),
  public.djm_decide_service_price_request(uuid,uuid,text,text,numeric,text),
  public.djm_owner_inbox_count(),public.djm_owner_inbox(),djm.owner_inbox_procurements()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_request_service_price(uuid,uuid,uuid,uuid,numeric,text),
  public.djm_decide_service_price_request(uuid,uuid,text,text,numeric,text),
  public.djm_owner_inbox_count(),public.djm_owner_inbox() TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
