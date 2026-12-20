-- Selesaikan pekerjaan dan catat selisih pemakaian dalam satu transaksi.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.djm_complete_pkb_job(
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
    SELECT l.id,a.qty,a.stock_revision,a.fitment_confirmed,coalesce(issued.net_qty,0) AS posted
    FROM jsonb_to_recordset(p_actual) AS a(line_id uuid,qty numeric,stock_revision bigint,fitment_confirmed boolean)
    JOIN djm.estimate_lines l ON l.id=a.line_id
    LEFT JOIN djm.pkb_issued_quantities(v_job.id) issued ON issued.sparepart_id=l.sparepart_id
    ORDER BY l.sparepart_id
  LOOP
    IF v_line.qty>v_line.posted THEN
      PERFORM public.djm_post_pkb_stock(p_pkb_id,v_line.id,NULL,gen_random_uuid(),
        v_line.qty-v_line.posted,v_line.stock_revision,NULL,v_line.fitment_confirmed);
    END IF;
  END LOOP;

  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_job_actual_recorded','service_job',p_job_id,jsonb_build_object(
    'pkb_id',p_pkb_id,'estimate_id',v_quote,'job_version',p_expected_version+1,'actual',p_actual));
  v_result:=public.djm_save_service_job(p_pkb_id,gen_random_uuid(),'complete',p_job_id,p_expected_version,NULL,NULL,v_note);
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,v_result);
END;
$$;

CREATE FUNCTION djm.require_pkb_actual_before_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id AND l.item_type='part'
    JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
    LEFT JOIN djm.pkb_issued_quantities(OLD.id) issued ON issued.sparepart_id=l.sparepart_id
    WHERE e.workshop_job_id=OLD.id AND e.status IN ('sent','accepted') AND coalesce(issued.net_qty,0)<l.qty
    AND NOT EXISTS (
      SELECT 1 FROM djm.audit_logs a WHERE a.entity_type='service_job' AND a.entity_id=OLD.id
        AND a.actor_user_id=auth.uid() AND a.action='pkb_job_actual_recorded'
        AND a.after_data @> jsonb_build_object('job_version',NEW.row_version,'estimate_id',e.id)
    )
  ) THEN
    RAISE EXCEPTION 'Gunakan formulir selesai untuk mencatat pemakaian aktual.' USING ERRCODE='DJ085';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_pkb_actual_before_complete BEFORE UPDATE OF status ON djm.service_jobs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status='completed')
  EXECUTE FUNCTION djm.require_pkb_actual_before_complete();

REVOKE ALL ON FUNCTION djm.require_pkb_actual_before_complete(),
  public.djm_complete_pkb_job(uuid,uuid,uuid,integer,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_complete_pkb_job(uuid,uuid,uuid,integer,uuid,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
