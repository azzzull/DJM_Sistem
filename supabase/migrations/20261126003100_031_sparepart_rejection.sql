-- Apply after 030 only with production approval.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.djm_reject_inventory_sparepart(
  p_request_key uuid,p_sparepart_id uuid,p_review_token text,p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'reject_inventory_sparepart';
  v_reason text := nullif(btrim(p_reason,E' \t\n\r'),'');
  v_before djm.spareparts; v_after djm.spareparts; v_hash text; v_result jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF v_reason IS NULL OR length(v_reason)>250 OR v_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Isi alasan penolakan dalam 1 sampai 250 karakter.' USING ERRCODE='DJ038';
  END IF;
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_sparepart_id,p_review_token,v_reason)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  -- Lock the same item and validate the same review snapshot as approval in 028.
  SELECT * INTO v_before FROM djm.spareparts WHERE id=p_sparepart_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sparepart tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before.master_status IS DISTINCT FROM 'pending'
    OR p_review_token IS DISTINCT FROM encode(sha256(convert_to(to_jsonb(v_before)::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'Versi usulan berubah atau sudah diputuskan.' USING ERRCODE='40001';
  END IF;

  UPDATE djm.spareparts SET master_status='rejected',active=false
  WHERE id=p_sparepart_id RETURNING * INTO v_after;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data,metadata)
  VALUES(v_actor,'sparepart_rejected','sparepart',v_after.id,to_jsonb(v_before),to_jsonb(v_after),
    jsonb_build_object('reason',v_reason));
  v_result := jsonb_build_object('id',v_after.id,'sku',v_after.sku,'master_status',v_after.master_status);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_reject_inventory_sparepart(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_reject_inventory_sparepart(uuid,uuid,text,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
