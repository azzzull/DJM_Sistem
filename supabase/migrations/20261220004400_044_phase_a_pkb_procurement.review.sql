-- Phase A. Review only. Requires the reconciled 043 schema.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF to_regprocedure('public.djm_complete_pkb_job(uuid,uuid,uuid,integer,uuid,text,jsonb)') IS NULL
    OR to_regprocedure('public.djm_post_pkb_stock(uuid,uuid,uuid,uuid,numeric,bigint,text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'Kandidat Phase A memerlukan skema 042 dan 043 yang sudah direkonsiliasi.';
  END IF;
END;
$$;

CREATE FUNCTION djm.pkb_part_compatibility(p_part uuid,p_vehicle djm.vehicles) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH scope AS (
    SELECT id FROM djm.vehicle_configurations WHERE id=p_vehicle.vehicle_configuration_id AND active
  ), configured AS (
    SELECT c.id,c.model_id,f.verified FROM djm.sparepart_vehicle_configurations f
    JOIN djm.vehicle_configurations c ON c.id=f.configuration_id AND c.active
    WHERE f.sparepart_id=p_part
  ), legacy AS (
    SELECT f.* FROM djm.sparepart_vehicle_models f
    JOIN djm.vehicle_models m ON m.id=f.vehicle_model_id AND m.is_active
    JOIN djm.vehicle_brands b ON b.id=m.brand_id AND b.is_active
    WHERE f.sparepart_id=p_part AND f.verified
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM djm.spareparts p WHERE p.id=p_part
      AND btrim(p.category) ~* '^(oli|fluida|pelumas|coolant|minyak rem|minyak transmisi|cairan)([[:space:]&/(-]|$)'
      AND (nullif(btrim(p.specification),'') IS NULL OR NOT EXISTS (
        SELECT 1 FROM configured JOIN scope USING(id) WHERE verified))) THEN 'fluid_unverified'
    WHEN EXISTS (SELECT 1 FROM configured JOIN scope USING(id) WHERE verified) THEN 'verified'
    WHEN EXISTS (SELECT 1 FROM configured WHERE id=(SELECT id FROM scope)
      OR (NOT EXISTS (SELECT 1 FROM scope) AND model_id=p_vehicle.model_id)) THEN 'unknown'
    WHEN EXISTS (SELECT 1 FROM scope) AND EXISTS (SELECT 1 FROM configured WHERE verified) THEN 'incompatible'
    WHEN p_vehicle.model_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM legacy
      WHERE vehicle_model_id=p_vehicle.model_id AND (p_vehicle.production_year IS NULL
        OR p_vehicle.production_year BETWEEN coalesce(year_from,1900) AND coalesce(year_to,2200)))
      AND (EXISTS (SELECT 1 FROM configured WHERE verified) OR EXISTS (SELECT 1 FROM legacy)) THEN 'incompatible'
    ELSE 'unknown'
  END
$$;

CREATE FUNCTION djm.check_pkb_part_compatibility(p_part uuid,p_vehicle djm.vehicles) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE v_fitment text:=djm.pkb_part_compatibility(p_part,p_vehicle);
BEGIN
  IF v_fitment='incompatible' THEN RAISE EXCEPTION 'SKU tidak cocok untuk kendaraan ini.' USING ERRCODE='DJ086'; END IF;
  IF v_fitment='fluid_unverified' THEN RAISE EXCEPTION 'Spesifikasi fluida harus terverifikasi.' USING ERRCODE='DJ088'; END IF;
  RETURN v_fitment;
END;
$$;

CREATE FUNCTION djm.require_compatible_pkb_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_vehicle djm.vehicles; v_part uuid;
BEGIN
  SELECT v.* INTO STRICT v_vehicle FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
  JOIN djm.service_orders o ON o.id=e.service_order_id JOIN djm.vehicles v ON v.id=o.vehicle_id
  WHERE l.id=NEW.line_id FOR SHARE OF v;
  SELECT sparepart_id INTO STRICT v_part FROM djm.estimate_lines WHERE id=NEW.line_id;
  PERFORM 1 FROM djm.spareparts WHERE id=v_part FOR SHARE;
  PERFORM djm.check_pkb_part_compatibility(v_part,v_vehicle);
  RETURN NEW;
END;
$$;
CREATE TRIGGER pkb_stock_requires_compatibility BEFORE INSERT ON djm.pkb_stock_events
  FOR EACH ROW WHEN (NEW.original_issue_id IS NULL) EXECUTE FUNCTION djm.require_compatible_pkb_stock();

CREATE TABLE djm.pkb_non_stock_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 160),
  unit text NOT NULL CHECK (length(unit) BETWEEN 1 AND 24),
  qty numeric(16,3) NOT NULL CHECK (qty>0),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','authorized','purchased','installed','cancelled','returned')),
  selling_price numeric(18,2) CHECK (selling_price>=0),
  budget numeric(18,2) CHECK (budget>=0),
  authorized_at timestamptz,
  authorized_by uuid REFERENCES auth.users(id),
  seller text,
  purchase_reference text,
  purchase_date date,
  unit_cost numeric(18,2) CHECK (unit_cost>=0),
  installed_at timestamptz,
  refund numeric(18,2) CHECK (refund>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pkb_non_stock_job ON djm.pkb_non_stock_items(job_id);
ALTER TABLE djm.pkb_non_stock_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.pkb_non_stock_items FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE djm.estimate_lines DROP CONSTRAINT estimate_lines_item_type_check,
  ADD COLUMN non_stock_item_id uuid REFERENCES djm.pkb_non_stock_items(id) ON DELETE RESTRICT,
  ADD CONSTRAINT estimate_lines_item_type_check CHECK (item_type IN ('part','labor','external_service','non_stock')),
  ADD CONSTRAINT estimate_lines_non_stock_reference CHECK ((item_type='non_stock')=(non_stock_item_id IS NOT NULL)
    AND (non_stock_item_id IS NULL OR (sparepart_id IS NULL AND service_catalog_id IS NULL)));
CREATE UNIQUE INDEX estimate_non_stock_unique ON djm.estimate_lines(estimate_id,non_stock_item_id) WHERE non_stock_item_id IS NOT NULL;

CREATE OR REPLACE FUNCTION djm.require_approval_fitment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_line djm.estimate_lines; v_vehicle djm.vehicles;
BEGIN
  IF NEW.outcome<>'approved' THEN RETURN NEW; END IF;
  SELECT * INTO STRICT v_line FROM djm.estimate_lines WHERE id=NEW.line_id;
  IF v_line.non_stock_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM djm.pkb_non_stock_items
    WHERE id=v_line.non_stock_item_id AND state IN ('authorized','purchased','installed')) THEN
    RAISE EXCEPTION 'Barang non-stok sudah dibatalkan atau diretur.' USING ERRCODE='DJ087';
  END IF;
  IF v_line.sparepart_id IS NULL THEN RETURN NEW; END IF;
  SELECT v.* INTO STRICT v_vehicle FROM djm.estimate_versions e JOIN djm.service_orders o ON o.id=e.service_order_id
    JOIN djm.vehicles v ON v.id=o.vehicle_id WHERE e.id=v_line.estimate_id FOR SHARE OF v;
  PERFORM 1 FROM djm.spareparts WHERE id=v_line.sparepart_id FOR SHARE;
  PERFORM djm.check_pkb_part_compatibility(v_line.sparepart_id,v_vehicle);
  IF NOT djm.pkb_part_fitment_confirmed(v_line,v_vehicle) THEN
    RAISE EXCEPTION 'Kecocokan SKU perlu dikonfirmasi dalam revisi penawaran.' USING ERRCODE='DJ079';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.djm_save_pkb_non_stock(
  p_pkb_id uuid,p_job_id uuid,p_id uuid,p_version integer,p_key uuid,p_action text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='save_pkb_non_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_id,p_version,p_action,p_data));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_item djm.pkb_non_stock_items;
  v_id uuid; v_role text; v_note text; v_label text; v_unit text; v_qty numeric;
  v_price numeric; v_budget numeric; v_cost numeric; v_refund numeric; v_seller text; v_ref text; v_date date;
  v_today date:=(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  v_role:=djm.require_staff();
  IF p_action IN ('authorize','adjust_budget') AND v_role<>'owner' THEN RAISE EXCEPTION 'ACC hanya oleh Owner.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_action IS NULL OR p_action NOT IN ('add','authorize','adjust_budget','buy','install','cancel','return')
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
      INSERT INTO djm.pkb_non_stock_items(job_id,label,unit,qty) VALUES(p_job_id,v_label,v_unit,v_qty) RETURNING id INTO v_id;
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

CREATE FUNCTION djm.require_pkb_non_stock_before_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n WHERE n.job_id=OLD.id AND n.state='purchased')
    OR EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n WHERE n.job_id=OLD.id AND n.state='installed' AND NOT EXISTS (
      SELECT 1 FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
      JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
      WHERE l.non_stock_item_id=n.id AND e.status IN ('sent','accepted')))
    OR EXISTS (SELECT 1 FROM djm.pkb_non_stock_items n
      JOIN djm.estimate_lines l ON l.non_stock_item_id=n.id JOIN djm.estimate_versions e ON e.id=l.estimate_id
      JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
      WHERE n.job_id=OLD.id AND n.state='authorized' AND e.status IN ('sent','accepted')) THEN
    RAISE EXCEPTION 'Selesaikan pemasangan, pembatalan atau retur barang non-stok.' USING ERRCODE='DJ087';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pkb_non_stock_before_complete BEFORE UPDATE OF status ON djm.service_jobs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status='completed')
  EXECUTE FUNCTION djm.require_pkb_non_stock_before_complete();

CREATE VIEW djm.pkb_non_stock_invoice_ready AS
  SELECT o.id AS service_order_id,n.id AS non_stock_item_id,l.id AS estimate_line_id,l.description,l.qty,
    l.quoted_unit AS unit,l.unit_price,l.line_total,n.unit_cost,n.installed_at
  FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id JOIN djm.service_orders o ON o.id=j.service_order_id
  JOIN djm.estimate_lines l ON l.non_stock_item_id=n.id JOIN djm.estimate_versions e ON e.id=l.estimate_id AND e.workshop_job_id=j.id
  JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
  WHERE n.state='installed' AND j.status='completed' AND e.status IN ('sent','accepted') AND o.current_status<>'cancelled';
REVOKE ALL ON djm.pkb_non_stock_invoice_ready FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION djm.pkb_part_compatibility(uuid,djm.vehicles),djm.check_pkb_part_compatibility(uuid,djm.vehicles),djm.require_compatible_pkb_stock(),
  djm.require_pkb_non_stock_before_complete(),public.djm_save_pkb_non_stock(uuid,uuid,uuid,integer,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_save_pkb_non_stock(uuid,uuid,uuid,integer,uuid,text,jsonb) TO authenticated;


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
  FOR v_line IN SELECT * FROM jsonb_to_recordset(p_lines) x(kind text,ref uuid,qty numeric,expected_price numeric,fitment_confirmed boolean)
    ORDER BY kind,ref
  LOOP
    IF v_line.kind='labor' THEN
      SELECT * INTO v_service FROM djm.service_catalog WHERE id=v_line.ref AND is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jasa aktif tidak ditemukan.' USING ERRCODE='P0002'; END IF;
      v_pricing:=public.djm_resolve_service_tariff(v_service.id,v_vehicle.model_id,v_vehicle.vehicle_configuration_id);
      v_price:=(v_pricing->>'tariff')::numeric;
      v_reference:=v_pricing->'pricing_reference'||jsonb_build_object('source',v_pricing->>'source');
      v_unit:='jasa'; v_label:=v_service.name;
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
    'previous_id',v_previous,'version',v_version,'channel',p_channel,'vehicle_configuration_id',p_configuration_id,'total',v_total));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_quote,'version',v_version));
END;
$$;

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
        'audit',(SELECT jsonb_agg(jsonb_build_object('action',a.action,'at',a.created_at,'actor',staff.full_name,
          'note',a.after_data->>'note') ORDER BY a.created_at,a.id)
          FROM djm.audit_logs a LEFT JOIN djm.staff_profiles staff ON staff.user_id=a.actor_user_id
          WHERE a.entity_type='pkb_non_stock_item' AND a.entity_id=n.id)
        ) ORDER BY n.created_at,n.id) FROM djm.pkb_non_stock_items n
        LEFT JOIN djm.staff_profiles owner ON owner.user_id=n.authorized_by WHERE n.job_id=j.id),'[]'::jsonb),
      'quotes',coalesce(q.quotes,'[]'::jsonb),'issues',coalesce(i.issues,'[]'::jsonb)
    ) ORDER BY j.created_at,j.id)
    FROM djm.service_jobs j
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',e.id,'version',e.version_no,'status',e.status,
        'sent_at',e.sent_at,'channel',e.sent_channel,'total',e.total_estimate::text,
        'configuration_id',e.vehicle_configuration_id,'lines',(
          SELECT jsonb_agg(jsonb_build_object('id',l.id,'kind',l.item_type,'reference_id',coalesce(l.sparepart_id,l.service_catalog_id,l.non_stock_item_id),
            'label',l.description,'qty',l.qty::text,'unit',l.quoted_unit,'price',l.unit_price::text,'amount',l.line_total::text,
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

CREATE OR REPLACE FUNCTION public.djm_save_procurement_request(
  p_key uuid,p_id uuid,p_expected_version integer,p_supplier uuid,p_pkb_number text,p_reason text,
  p_note text,p_estimate numeric,p_items jsonb,p_authorization jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_actor uuid := auth.uid();
  v_command constant text := 'save_procurement_request';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_id,p_expected_version,p_supplier,p_pkb_number,
    p_reason,p_note,p_estimate,p_items,p_authorization)::text,'UTF8')),'hex');
  v_result jsonb;
  v_id uuid;
  v_version integer := 1;
  v_request djm.procurement_requests;
  v_previous djm.procurement_versions;
  v_supplier text;
  v_pkb uuid;
BEGIN
  IF p_authorization IS NOT NULL AND NOT v_owner THEN
    RAISE EXCEPTION 'ACC hanya dapat dicatat oleh Owner.' USING ERRCODE='42501';
  END IF;
  v_result := djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  IF nullif(btrim(p_reason),'') IS NULL OR length(p_reason)>500 OR length(coalesce(p_note,''))>1000
    OR (p_estimate IS NOT NULL AND (NOT (p_estimate>=0 AND p_estimate<10000000000000000) OR p_estimate<>round(p_estimate,2)))
    OR (p_id IS NULL)<>(p_expected_version IS NULL)
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Pengajuan pembelian belum valid.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS x(sparepart_id uuid,qty numeric,unit text)
    LEFT JOIN djm.spareparts s ON s.id=x.sparepart_id
    WHERE s.id IS NULL OR coalesce(s.master_status,'active')<>'active' OR NOT s.active OR x.unit IS DISTINCT FROM s.unit
      OR x.qty IS NULL OR NOT (x.qty>0 AND x.qty<10000000000000) OR x.qty<>round(x.qty,3)
  ) OR (SELECT count(DISTINCT x.sparepart_id) FROM jsonb_to_recordset(p_items) AS x(sparepart_id uuid))<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Pilih 1–50 sparepart aktif yang berbeda dengan jumlah dan satuan yang valid.' USING ERRCODE='22023';
  END IF;
  IF p_supplier IS NOT NULL THEN
    SELECT name INTO v_supplier FROM djm.suppliers WHERE id=p_supplier AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Supplier aktif tidak ditemukan.' USING ERRCODE='22023'; END IF;
  END IF;
  IF nullif(btrim(p_pkb_number),'') IS NOT NULL THEN
    SELECT id INTO v_pkb FROM djm.service_orders WHERE order_number=btrim(p_pkb_number);
    IF NOT FOUND THEN RAISE EXCEPTION 'Nomor PKB tidak ditemukan.' USING ERRCODE='22023'; END IF;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO djm.procurement_requests(created_by) VALUES(v_actor) RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_request FROM djm.procurement_requests WHERE id=p_id FOR UPDATE;
    SELECT * INTO v_previous FROM djm.procurement_versions
      WHERE request_id=v_request.id AND version=v_request.current_version;
    IF v_request.id IS NULL OR NOT (v_owner OR v_request.created_by=v_actor OR v_previous.submitted_by=v_actor
      OR v_previous.buyer_id IS NOT DISTINCT FROM v_actor) THEN
      RAISE EXCEPTION 'Pengajuan ini tidak dapat diubah.' USING ERRCODE='42501';
    END IF;
    IF v_request.current_version<>p_expected_version OR EXISTS (SELECT 1 FROM djm.purchases WHERE procurement_request_id=p_id) THEN
      RAISE EXCEPTION 'Versi pengadaan berubah atau pembelian sudah dicatat.' USING ERRCODE='DJ051';
    END IF;
    v_id := v_request.id;
    v_version := v_request.current_version+1;
    UPDATE djm.procurement_requests SET current_version=v_version WHERE id=v_id;
  END IF;
  INSERT INTO djm.procurement_versions(request_id,version,supplier_id,supplier_name,service_order_id,reason,note,estimated_amount,submitted_by)
  VALUES(v_id,v_version,p_supplier,v_supplier,v_pkb,btrim(p_reason),nullif(btrim(p_note),''),p_estimate,v_actor);
  INSERT INTO djm.procurement_items(request_id,version,sparepart_id,name,sku,unit,qty)
  SELECT v_id,v_version,s.id,s.name,s.sku,s.unit,x.qty
  FROM jsonb_to_recordset(p_items) AS x(sparepart_id uuid,qty numeric,unit text)
  JOIN djm.spareparts s ON s.id=x.sparepart_id
  WHERE coalesce(s.master_status,'active')='active' AND s.active AND x.unit=s.unit;
  IF (SELECT count(*) FROM djm.procurement_items WHERE request_id=v_id AND version=v_version)<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Katalog berubah saat pengajuan disimpan.' USING ERRCODE='DJ051';
  END IF;
  IF p_authorization IS NOT NULL THEN
    PERFORM djm.procurement_decide(v_id,v_version,v_actor,true,(p_authorization->>'budget')::numeric,
      (p_authorization->>'buyer_id')::uuid,(p_authorization->>'receiver_id')::uuid,p_authorization->>'note');
  END IF;
  RETURN djm.procurement_finish(v_actor,v_command,p_key,v_hash,v_id,
    CASE WHEN v_version=1 THEN 'procurement_requested' ELSE 'procurement_revised' END);
END;
$$;

NOTIFY pgrst,'reload schema';
COMMIT;
