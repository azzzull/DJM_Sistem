-- KANDIDAT 068 · PKB ringkas bagian 1: mekanik cukup dipilih sekali dan batas harga barang non-stok.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 027/053/054.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Tidak mengubah data yang sudah ada.
--
--  1. Mekanik pemeriksa di Catat Pengecekan langsung menjadi mekanik pekerjaan baru di PKB itu.
--  2. Barang non-stok: Admin yang mengisi modal dan harga jual minimal modal x 1,2 tidak menunggu ACC Owner; di bawahnya ditolak.
--     Tanpa modal atau harga jual, barang tetap menunggu harga Owner. Owner boleh di bawah batas dengan alasan.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.djm_save_workshop_record(
  p_pkb_id uuid,p_request_key uuid,p_source text,p_inspection_id uuid,p_inspection_version integer,
  p_findings text,p_suspected_components text,p_mechanic_ids uuid[],p_items text[],p_photos text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_actor_name text; v_state text; v_inspection djm.service_inspections;
  v_findings text := nullif(btrim(p_findings,E' \t\n\r'),'');
  v_suspected text := nullif(btrim(p_suspected_components,E' \t\n\r'),'');
  v_ids uuid[]; v_items text[]; v_previous_ids uuid[]; v_mechanics jsonb := '[]'::jsonb;
  v_item text; v_photo text; v_bytes bytea; v_photos bytea[] := ARRAY[]::bytea[];
  v_hashes text[] := ARRAY[]::text[];
  v_job_ids uuid[] := ARRAY[]::uuid[];
  v_step jsonb; v_diagnosis_id uuid; v_record_id uuid; v_job_id uuid; v_result jsonb; v_position integer := 0;
  v_job_mechanics uuid[];
  v_at timestamptz;
BEGIN
  PERFORM djm.require_staff();
  SELECT full_name INTO v_actor_name FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_source IS NULL OR p_source NOT IN ('inspection','direct_request')
    OR p_items IS NULL OR p_photos IS NULL OR p_mechanic_ids IS NULL
    OR cardinality(p_items)>20 OR cardinality(p_photos)>5 OR cardinality(p_mechanic_ids)>20
    OR coalesce(array_ndims(p_items),1)<>1 OR coalesce(array_ndims(p_photos),1)<>1
    OR coalesce(array_ndims(p_mechanic_ids),1)<>1
    OR ((p_inspection_id IS NULL)<>(p_inspection_version IS NULL)) OR coalesce(p_inspection_version,1)<1
    OR length(v_findings)>3000 OR length(v_suspected)>1500
    OR (p_source='inspection' AND (v_findings IS NULL OR cardinality(p_mechanic_ids)=0))
    OR (p_source='direct_request' AND (p_inspection_id IS NOT NULL OR v_findings IS NOT NULL OR v_suspected IS NOT NULL
      OR cardinality(p_mechanic_ids)>0 OR cardinality(p_photos)>0 OR cardinality(p_items)=0)) THEN
    RAISE EXCEPTION 'Data catatan servis tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
  END IF;
  v_ids := ARRAY(SELECT DISTINCT id FROM unnest(p_mechanic_ids) id ORDER BY id);
  v_items := ARRAY(SELECT btrim(item,E' \t\n\r') FROM unnest(p_items) WITH ORDINALITY AS i(item,ord) ORDER BY i.ord);
  IF cardinality(v_ids)<>cardinality(p_mechanic_ids) OR array_position(v_ids,NULL) IS NOT NULL
    OR EXISTS(SELECT FROM unnest(v_items) item WHERE item IS NULL OR length(item) NOT BETWEEN 1 AND 500) THEN
    RAISE EXCEPTION 'Periksa mekanik dan setiap rekomendasi.' USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
  END IF;
  FOREACH v_photo IN ARRAY p_photos LOOP
    IF v_photo IS NULL OR length(v_photo)>349528 OR v_photo !~ '^[A-Za-z0-9+/]+={0,2}$' OR length(v_photo)%4<>0 THEN
      RAISE EXCEPTION 'Foto tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_photo_invalid';
    END IF;
    v_bytes := decode(v_photo,'base64');
    IF octet_length(v_bytes) NOT BETWEEN 64 AND 262144 OR substring(v_bytes FROM 1 FOR 3)<>decode('ffd8ff','hex')
      OR substring(v_bytes FROM octet_length(v_bytes)-1)<>decode('ffd9','hex') THEN
      RAISE EXCEPTION 'Foto JPEG tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_photo_invalid';
    END IF;
    v_photos := array_append(v_photos,v_bytes);
    v_hashes := array_append(v_hashes,encode(sha256(v_bytes),'hex'));
  END LOOP;
  v_result := djm.workshop_request('save_workshop_record',p_request_key,jsonb_build_array(
    p_pkb_id,p_source,p_inspection_id,p_inspection_version,v_findings,v_suspected,v_ids,v_items,v_hashes));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  SELECT current_status INTO v_state FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_state IN ('completed','cancelled') OR (p_source='inspection' AND v_state NOT IN ('received','diagnosing')) THEN
    RAISE EXCEPTION 'Tahap PKB sudah berubah.' USING ERRCODE='23514', DETAIL='workshop_state_invalid';
  END IF;
  IF p_source='inspection' THEN
    SELECT * INTO v_inspection FROM djm.service_inspections WHERE service_order_id=p_pkb_id FOR NO KEY UPDATE;
    IF v_inspection.id IS DISTINCT FROM p_inspection_id OR v_inspection.row_version IS DISTINCT FROM p_inspection_version THEN
      RAISE EXCEPTION 'Data pemeriksaan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
    END IF;
    IF v_inspection.id IS NULL THEN
      v_step := public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'begin_inspection',NULL,NULL,v_ids,NULL);
      v_inspection.id := (v_step->>'task_id')::uuid;
      v_inspection.row_version := (v_step->>'version')::integer;
    ELSE
      v_previous_ids := ARRAY(SELECT mechanic_id FROM djm.workshop_mechanic_links
        WHERE inspection_id=v_inspection.id AND removed_at IS NULL ORDER BY mechanic_id);
      IF v_ids IS DISTINCT FROM v_previous_ids THEN
        v_step := public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'edit_inspectors',
          v_inspection.id,v_inspection.row_version,v_ids,NULL);
        v_inspection.row_version := (v_step->>'version')::integer;
      END IF;
    END IF;
    v_step := public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'record_inspection',
      v_inspection.id,v_inspection.row_version,NULL,v_findings);
    v_diagnosis_id := (v_step->>'diagnosis_id')::uuid;
    v_mechanics := djm.workshop_mechanic_snapshot(v_ids);
  END IF;
  v_at := clock_timestamp();
  INSERT INTO djm.workshop_records(service_order_id,source,diagnosis_id,suspected_components,mechanics,actor_user_id,actor_name,recorded_at)
  VALUES(p_pkb_id,p_source,v_diagnosis_id,v_suspected,v_mechanics,v_actor,v_actor_name,v_at) RETURNING id INTO v_record_id;
  -- 068: pemeriksa menjadi mekanik awal pekerjaan, jadi tidak dipilih ulang saat mulai. Tetap bisa diganti per pekerjaan.
  v_job_mechanics := ARRAY(SELECT l.mechanic_id FROM djm.workshop_mechanic_links l
    JOIN djm.service_inspections i ON i.id=l.inspection_id JOIN djm.mechanics m ON m.id=l.mechanic_id AND m.is_active
    WHERE i.service_order_id=p_pkb_id AND l.removed_at IS NULL ORDER BY l.mechanic_id);
  FOREACH v_item IN ARRAY v_items LOOP
    v_step := public.djm_save_service_job(p_pkb_id,gen_random_uuid(),'create',NULL,NULL,v_item,NULL,NULL);
    v_job_id := (v_step->>'job_id')::uuid;
    v_job_ids := array_append(v_job_ids,v_job_id);
    IF cardinality(v_job_mechanics)>0 THEN
      PERFORM public.djm_save_workshop_task(p_pkb_id,gen_random_uuid(),'assign_job',v_job_id,
        (v_step->>'version')::integer,v_job_mechanics,NULL);
    END IF;
    v_position := v_position+1;
    INSERT INTO djm.workshop_record_items(record_id,position,job_id,original_description) VALUES(v_record_id,v_position,v_job_id,v_item);
  END LOOP;
  v_position := 0;
  FOREACH v_bytes IN ARRAY v_photos LOOP
    v_position := v_position+1;
    INSERT INTO djm.workshop_record_photos(record_id,position,jpeg) VALUES(v_record_id,v_position,v_bytes);
  END LOOP;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data,created_at)
  VALUES(v_actor,'workshop_record_saved','workshop_record',v_record_id,jsonb_build_object(
    'pkb_id',p_pkb_id,'source',p_source,'diagnosis_id',v_diagnosis_id,'job_ids',v_job_ids,'photo_count',cardinality(v_photos)),v_at);
  v_result := jsonb_build_object('pkb_id',p_pkb_id,'record_id',v_record_id,'job_ids',v_job_ids);
  UPDATE djm.command_requests SET result_payload=result_payload || jsonb_build_object('result',v_result),completed_at=clock_timestamp()
    WHERE actor_user_id=v_actor AND command_name='save_workshop_record' AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_save_pkb_non_stock(
  p_pkb_id uuid,p_job_id uuid,p_id uuid,p_version integer,p_key uuid,p_action text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='save_pkb_non_stock';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_id,p_version,p_action,p_data));
  v_result jsonb; v_order djm.service_orders; v_job djm.service_jobs; v_item djm.pkb_non_stock_items;
  v_id uuid; v_role text; v_note text; v_label text; v_unit text; v_qty numeric;
  v_proposed numeric; v_pcost numeric; v_sourcing text; v_eta date; v_install boolean; v_price numeric; v_budget numeric; v_cost numeric; v_refund numeric; v_seller text; v_ref text; v_date date;
  v_today date:=(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  v_role:=djm.require_staff();
  IF p_action IN ('authorize','adjust_budget','adjust_price','adjust_cost') AND v_role<>'owner' THEN RAISE EXCEPTION 'ACC hanya oleh Owner.' USING ERRCODE='42501'; END IF;
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_action IS NULL OR p_action NOT IN ('add','authorize','adjust_budget','adjust_price','adjust_cost','order','buy','install','cancel','return')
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
      -- 054: cara pengadaan, harga beli perkiraan, dan perkiraan datang (pesanan/inden).
      v_sourcing:=coalesce(nullif(btrim(p_data->>'sourcing'),''),'direct');
      v_pcost:=nullif(btrim(coalesce(p_data->>'proposed_cost','')),'')::numeric;
      v_eta:=nullif(btrim(coalesce(p_data->>'eta','')),'')::date;
      IF v_sourcing NOT IN ('direct','order') OR (v_pcost IS NOT NULL AND NOT (v_pcost>=0 AND v_pcost<1e16 AND v_pcost=round(v_pcost,2)
        AND round(v_pcost*v_qty,2)<1e16)) OR (v_eta IS NOT NULL AND (v_sourcing<>'order' OR NOT isfinite(v_eta) OR v_eta<v_today)) THEN
        RAISE EXCEPTION 'Periksa cara pengadaan, harga beli, atau perkiraan datang.' USING ERRCODE='22023';
      END IF;
      IF v_role='owner' THEN
        -- Owner tidak perlu menunggu ACC dirinya sendiri: harga jual wajib.
        IF v_proposed IS NULL OR (v_proposed=0 AND v_note IS NULL) THEN
          RAISE EXCEPTION 'Isi harga jual (dan alasan bila gratis).' USING ERRCODE='22023';
        END IF;
      END IF;
      -- 068: harga jual minimal modal x 1,2. Admin ditolak di bawah batas; Owner boleh dengan alasan.
      IF v_proposed<v_pcost*1.2 AND (v_role<>'owner' OR v_note IS NULL) THEN
        RAISE EXCEPTION 'Harga jual minimal modal x 1,2.' USING ERRCODE='DJ096';
      END IF;
      IF v_role='owner' OR (v_proposed>0 AND v_pcost IS NOT NULL) THEN
        INSERT INTO djm.pkb_non_stock_items(job_id,label,unit,qty,proposed_price,proposed_cost,sourcing,eta,created_by,
          state,selling_price,authorized_at,authorized_by)
          VALUES(p_job_id,v_label,v_unit,v_qty,v_proposed,v_pcost,v_sourcing,v_eta,v_actor,
          'authorized',v_proposed,clock_timestamp(),v_actor) RETURNING id INTO v_id;
      ELSE
        INSERT INTO djm.pkb_non_stock_items(job_id,label,unit,qty,proposed_price,proposed_cost,sourcing,eta,created_by)
          VALUES(p_job_id,v_label,v_unit,v_qty,v_proposed,v_pcost,v_sourcing,v_eta,v_actor) RETURNING id INTO v_id;
      END IF;
    WHEN 'authorize' THEN
      -- 054: batas anggaran opsional (NULL = tanpa batas).
      v_price:=(p_data->>'selling_price')::numeric; v_budget:=nullif(btrim(coalesce(p_data->>'budget','')),'')::numeric;
      IF NOT coalesce(v_price>=0 AND v_price<1e16 AND v_price=round(v_price,2) AND round(v_price*v_item.qty,2)<1e16,false)
        OR (v_budget IS NOT NULL AND NOT (v_budget>=0 AND v_budget<1e16 AND v_budget=round(v_budget,2)))
        OR (v_price=0 AND v_note IS NULL) THEN
        RAISE EXCEPTION 'Isi harga jual dan alasan bila gratis.' USING ERRCODE='22023';
      END IF;
      IF v_price<v_item.proposed_cost*1.2 AND v_note IS NULL THEN
        RAISE EXCEPTION 'Isi alasan harga jual di bawah modal x 1,2.' USING ERRCODE='DJ096';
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
        AND (v_item.budget IS NULL OR round(v_cost*v_item.qty,2)<=v_item.budget),false) THEN
        RAISE EXCEPTION 'Isi harga beli aktual baru dalam batas anggaran dan alasan perubahan.' USING ERRCODE='22023';
      END IF;
      UPDATE djm.pkb_non_stock_items SET unit_cost=v_cost,version=version+1
        WHERE id=p_id AND state IN ('purchased','installed') RETURNING id INTO v_id;
    WHEN 'order', 'buy', 'install' THEN
      IF NOT EXISTS (SELECT 1 FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
        JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
        WHERE l.non_stock_item_id=p_id AND e.workshop_job_id=p_job_id AND e.status IN ('sent','accepted')) THEN
        RAISE EXCEPTION 'Catat ACC pelanggan atas item pada penawaran aktif.' USING ERRCODE='DJ087';
      END IF;
      IF p_action='order' THEN
        -- 054: barang dipesan/inden; PKB menjadi Menunggu sparepart sampai dibeli atau dibatalkan.
        v_seller:=nullif(btrim(p_data->>'seller'),''); v_eta:=nullif(btrim(coalesce(p_data->>'eta','')),'')::date;
        IF length(v_seller)>160 OR (v_eta IS NOT NULL AND (NOT isfinite(v_eta) OR v_eta<v_today)) THEN
          RAISE EXCEPTION 'Periksa penjual atau perkiraan datang.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET ordered_at=clock_timestamp(),ordered_by=v_actor,seller=coalesce(v_seller,seller),
          eta=coalesce(v_eta,eta),version=version+1 WHERE id=p_id AND state='authorized' AND ordered_at IS NULL RETURNING id INTO v_id;
      ELSIF p_action='buy' THEN
        v_install:=coalesce((p_data->>'install')::boolean,false);
        IF v_install AND v_job.status<>'in_progress' THEN
          RAISE EXCEPTION 'Mulai pekerjaan sebelum mencatat pemasangan.' USING ERRCODE='DJ087';
        END IF;
        v_cost:=(p_data->>'unit_cost')::numeric; v_seller:=nullif(btrim(p_data->>'seller'),'');
        v_ref:=nullif(btrim(p_data->>'reference'),''); v_date:=(p_data->>'date')::date;
        IF NOT coalesce(v_cost>=0 AND v_cost<1e16 AND v_cost=round(v_cost,2) AND (v_item.budget IS NULL OR round(v_cost*v_item.qty,2)<=v_item.budget),false)
          OR v_seller IS NULL OR length(v_seller)>160 OR length(v_ref)>100 OR v_date IS NULL
          OR NOT isfinite(v_date) OR v_date>v_today OR v_date<greatest((v_item.authorized_at AT TIME ZONE 'Asia/Jakarta')::date,
            (SELECT (max(a.created_at) AT TIME ZONE 'Asia/Jakarta')::date FROM djm.audit_logs a
             WHERE a.entity_type='pkb_non_stock_item' AND a.entity_id=v_item.id AND a.action='pkb_non_stock_adjust_budget')) THEN
          RAISE EXCEPTION 'Periksa penjual, tanggal dan biaya aktual terhadap ACC Owner.' USING ERRCODE='22023';
        END IF;
        UPDATE djm.pkb_non_stock_items SET state=CASE WHEN v_install THEN 'installed' ELSE 'purchased' END,
          installed_at=CASE WHEN v_install THEN clock_timestamp() END,seller=v_seller,purchase_reference=v_ref,purchase_date=v_date,
          unit_cost=v_cost,version=version+1 WHERE id=p_id AND state='authorized' RETURNING id INTO v_id;
        -- 068: pembelian yang sudah terjadi tetap dicatat; Owner diberi tahu bila modal aktual melewati batas.
        IF v_id IS NOT NULL AND v_role<>'owner' AND v_item.selling_price<v_cost*1.2
          AND (v_item.proposed_cost IS NULL OR v_cost>v_item.proposed_cost) THEN
          PERFORM djm.notify('owner','non_stock_cost','Harga jual non-stok di bawah modal x 1,2',
            concat_ws(' · ',v_item.label,v_order.order_number,'modal '||djm.notify_money(v_cost),'jual '||djm.notify_money(v_item.selling_price)),
            '/servis/'||p_pkb_id,'pkb_non_stock_item',v_id,false);
        END IF;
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

NOTIFY pgrst,'reload schema';
COMMIT;
