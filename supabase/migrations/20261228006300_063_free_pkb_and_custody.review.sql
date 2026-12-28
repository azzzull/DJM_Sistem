-- KANDIDAT 063 · PKB Rp. 0 dapat ditutup dan penitipan kendaraan sesuai kenyataan.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 026/051/061.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. Tagihan aktual Rp. 0 (garansi/gratis) sah selama ada item yang terpakai. Selebihnya sama dengan 061.
CREATE OR REPLACE FUNCTION public.djm_submit_pkb_final_bill(p_pkb_id uuid, p_request_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='submit_pkb_final_bill';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id)); v_result jsonb;
  v_bill uuid; v_version integer; v_subtotal numeric; v_lines numeric; v_order numeric;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  IF NOT EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status='completed')
    OR EXISTS (SELECT 1 FROM djm.service_jobs WHERE service_order_id=p_pkb_id AND status<>'completed' AND NOT djm.service_job_declined(id)) THEN
    RAISE EXCEPTION 'Semua pekerjaan harus selesai sebelum tagihan aktual diajukan.' USING ERRCODE='23514',DETAIL='jobs_not_completed';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.pkb_final_bills WHERE service_order_id=p_pkb_id AND status IN ('pending','approved')) THEN
    RAISE EXCEPTION 'Tagihan aktual sudah diajukan.' USING ERRCODE='40001';
  END IF;
  SELECT coalesce(sum(amount),0),coalesce(sum(suggested_discount),0) INTO v_subtotal,v_lines FROM djm.pkb_final_bill_source(p_pkb_id);
  IF NOT EXISTS (SELECT 1 FROM djm.pkb_final_bill_source(p_pkb_id)) THEN RAISE EXCEPTION 'Belum ada item disetujui yang terpakai.' USING ERRCODE='23514',DETAIL='bill_empty'; END IF;
  v_order:=least(djm.pkb_final_bill_suggested_order_discount(p_pkb_id),v_subtotal-v_lines);
  SELECT coalesce(max(version_no),0)+1 INTO v_version FROM djm.pkb_final_bills WHERE service_order_id=p_pkb_id;
  INSERT INTO djm.pkb_final_bills(service_order_id,version_no,subtotal,line_discount_amount,discount_type,discount_value,
    order_discount_amount,grand_total,submitted_by)
  VALUES(p_pkb_id,v_version,v_subtotal,v_lines,CASE WHEN v_order>0 THEN 'amount' END,CASE WHEN v_order>0 THEN v_order END,
    v_order,v_subtotal-v_lines-v_order,v_actor) RETURNING id INTO v_bill;
  INSERT INTO djm.pkb_final_bill_lines(bill_id,estimate_line_id,job_id,item_type,description,unit,quoted_qty,actual_qty,
    unit_price,amount,suggested_discount,discount_amount)
  SELECT v_bill,estimate_line_id,job_id,item_type,description,unit,quoted_qty,actual_qty,unit_price,amount,suggested_discount,suggested_discount
  FROM djm.pkb_final_bill_source(p_pkb_id);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,after_data)
  VALUES(v_actor,'pkb_final_bill_submitted','pkb_final_bill',v_bill,
    jsonb_build_object('pkb_id',p_pkb_id,'version',v_version,'subtotal',v_subtotal,'grand_total',v_subtotal-v_lines-v_order));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_bill,'status','pending',
    'version',v_version,'grand_total',v_subtotal-v_lines-v_order));
END;
$function$;

-- 2. Pilihan "E-Toll / E-Money" yang sudah ada di layar diterima server. Selebihnya sama dengan 026.
ALTER TABLE djm.vehicle_overnight_custody_details DROP CONSTRAINT vehicle_overnight_custody_details_items_check;
ALTER TABLE djm.vehicle_overnight_custody_details ADD CONSTRAINT vehicle_overnight_custody_details_items_check
  CHECK (cardinality(items)<=9 AND items <@
    ARRAY['stnk','jack','spare_tire','toolkit','audio','dashcam','mats','accessories','etoll']::text[]);
CREATE OR REPLACE FUNCTION public.djm_save_vehicle_overnight_custody(
  p_pkb_id uuid,p_request_key uuid,p_expected_version integer,p_expected_custody_version integer,
  p_status text,p_actual_at timestamptz,p_expected_at timestamptz,p_notes text,p_condition_note text,
  p_items text[],p_other_items text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_command constant text := 'save_vehicle_overnight_custody';
  v_actor uuid := auth.uid();
  v_event djm.vehicle_custody_events;
  v_plan_version integer;
  v_custody_version integer;
  v_items text[];
  v_notes text := nullif(btrim(p_notes,E' \t\n\r'),'');
  v_condition text := nullif(btrim(p_condition_note,E' \t\n\r'),'');
  v_other text := nullif(btrim(p_other_items,E' \t\n\r'),'');
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  PERFORM 1 FROM djm.staff_profiles WHERE user_id=v_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE='42501'; END IF;
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_expected_version IS NULL OR p_expected_version<0
    OR p_expected_custody_version IS NULL OR p_expected_custody_version<0
    OR p_status IS NULL OR p_status NOT IN ('undecided','overnight','take_home')
    OR p_items IS NULL OR cardinality(p_items)>9 OR coalesce(array_ndims(p_items),1)<>1
    OR NOT (p_items <@ ARRAY['stnk','jack','spare_tire','toolkit','audio','dashcam','mats','accessories','etoll']::text[])
    OR length(v_notes)>1000 OR length(v_condition)>1000 OR length(v_other)>500
    OR (p_status='overnight' AND p_actual_at IS NULL)
    OR (p_status<>'overnight' AND (p_expected_at IS NOT NULL OR v_notes IS NOT NULL OR v_condition IS NOT NULL
      OR v_other IS NOT NULL OR cardinality(p_items)>0))
    OR (p_status='undecided' AND p_actual_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Data penitipan kendaraan tidak valid.' USING ERRCODE='22023', DETAIL='overnight_custody_input_invalid';
  END IF;
  v_items := ARRAY(SELECT DISTINCT item FROM unnest(p_items) item ORDER BY item);
  v_result := djm.workshop_request(v_command,p_request_key,jsonb_build_array(
    p_pkb_id,p_expected_version,p_expected_custody_version,p_status,p_actual_at AT TIME ZONE 'UTC',
    p_expected_at AT TIME ZONE 'UTC',v_notes,v_condition,v_items,v_other));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  LOCK TABLE djm.service_orders IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM djm.service_orders WHERE id=p_pkb_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  SELECT version INTO v_plan_version FROM djm.vehicle_overnight_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  SELECT * INTO v_event FROM djm.vehicle_custody_events WHERE service_order_id=p_pkb_id ORDER BY version DESC LIMIT 1;
  v_custody_version := coalesce(v_event.version,0);
  IF p_expected_version<>coalesce(v_plan_version,0) OR p_expected_custody_version<>v_custody_version THEN
    RAISE EXCEPTION 'Data penitipan kendaraan sudah berubah.' USING ERRCODE='40001', DETAIL='workshop_version_stale';
  END IF;
  IF (p_status='take_home' AND (p_actual_at IS NOT NULL) <> coalesce(v_event.status='left',false))
    OR (p_actual_at IS NOT NULL AND p_actual_at<v_event.actual_at
      AND (p_status='take_home' OR v_event.status='picked_up')) THEN
    RAISE EXCEPTION 'Waktu aktual tidak sesuai dengan keberadaan kendaraan.' USING ERRCODE='22023', DETAIL='overnight_custody_input_invalid';
  END IF;

  IF p_actual_at IS NOT NULL THEN
    v_result := public.djm_record_vehicle_custody(p_pkb_id,gen_random_uuid(),v_custody_version,
      CASE WHEN p_status='overnight' THEN 'left' ELSE 'picked_up' END,p_actual_at,v_notes,p_expected_at);
    v_custody_version := (v_result->>'version')::integer;
    IF p_status='overnight' THEN
      INSERT INTO djm.vehicle_overnight_custody_details(service_order_id,custody_version,items,other_items,condition_note)
      VALUES(p_pkb_id,v_custody_version,v_items,v_other,v_condition);
    END IF;
  END IF;
  v_result := public.djm_save_vehicle_overnight(p_pkb_id,gen_random_uuid(),p_expected_version,v_custody_version,p_status)
    || jsonb_build_object('custody_version',v_custody_version);
  UPDATE djm.command_requests SET result_payload=result_payload || jsonb_build_object('result',v_result),completed_at=clock_timestamp()
    WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- 3. Serah terima mengakhiri penitipan: kendaraan tercatat diambil dan rencana menginap ditutup.
CREATE FUNCTION djm.close_custody_on_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_custody djm.vehicle_custody_events; v_plan djm.vehicle_overnight_events; v_name text; v_at timestamptz:=clock_timestamp();
BEGIN
  SELECT * INTO v_custody FROM djm.vehicle_custody_events WHERE service_order_id=NEW.id ORDER BY version DESC LIMIT 1;
  IF v_custody.status IS DISTINCT FROM 'left' THEN RETURN NULL; END IF;
  SELECT full_name INTO v_name FROM djm.staff_profiles WHERE user_id=auth.uid();
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO djm.vehicle_custody_events(service_order_id,version,status,actual_at,actor_user_id,actor_name,recorded_at)
  VALUES(NEW.id,v_custody.version+1,'picked_up',v_at,auth.uid(),v_name,v_at);
  SELECT * INTO v_plan FROM djm.vehicle_overnight_events WHERE service_order_id=NEW.id ORDER BY version DESC LIMIT 1;
  IF v_plan.status='overnight' THEN
    INSERT INTO djm.vehicle_overnight_events(service_order_id,version,status,custody_version,actor_user_id,actor_name,recorded_at)
    VALUES(NEW.id,v_plan.version+1,'take_home',v_custody.version+1,auth.uid(),v_name,v_at);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION djm.close_custody_on_release() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER close_custody_on_release AFTER UPDATE OF current_status ON djm.service_orders
  FOR EACH ROW WHEN (NEW.current_status='completed' AND OLD.current_status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION djm.close_custody_on_release();

NOTIFY pgrst,'reload schema';
COMMIT;
