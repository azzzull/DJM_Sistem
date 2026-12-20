-- Kandidat 038 setelah 037. Jalankan pada fixture sampai disetujui untuk produksi.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.djm_register_sparepart_variants(
  p_request_key uuid,p_name text,p_category text,p_variants jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'register_sparepart_variants';
  v_hash text;
  v_result jsonb;
  v_items jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_entry jsonb;
  v_row record;
  v_key text;
  v_position integer;
BEGIN
  PERFORM djm.require_staff();
  IF jsonb_typeof(p_variants) IS DISTINCT FROM 'array' OR jsonb_array_length(p_variants) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Satu simpan memerlukan 1 sampai 50 varian.' USING ERRCODE='22023';
  END IF;
  v_hash := encode(sha256(convert_to(jsonb_build_array(p_name,p_category,p_variants)::text,'UTF8')),'hex');
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  -- Every inner command and its audit/stock changes share the enclosing RPC transaction.
  FOR v_entry,v_position IN
    SELECT x.value,x.position FROM jsonb_array_elements(p_variants) WITH ORDINALITY AS x(value,position)
    ORDER BY x.position
  LOOP
    BEGIN
      SELECT x.* INTO STRICT v_row FROM jsonb_to_record(v_entry) AS x(
        brand_id uuid,part_number text,specification text,unit text,procurement_method text,rack_id uuid,
        supplier_ids uuid[],model_ids uuid[],fitments jsonb,unit_cost numeric,selling_price numeric,
        confirm_free boolean,opening_stock numeric,opening_verified boolean);
      v_key := djm.sparepart_variant_key(v_row.brand_id,v_row.part_number,v_row.specification);
      IF v_key IS NULL OR v_row.part_number !~ '[^[:space:]]' THEN
        RAISE EXCEPTION 'Merek dan nomor part wajib diisi.' USING ERRCODE='DJ060';
      END IF;
      IF v_key=ANY(v_seen) THEN
        RAISE EXCEPTION 'Varian sparepart yang sama dimasukkan lebih dari sekali.' USING ERRCODE='23505';
      END IF;
      v_seen := array_append(v_seen,v_key);
      v_result := public.djm_register_sparepart_variant(gen_random_uuid(),p_name,v_row.unit,v_row.procurement_method,
        v_row.brand_id,v_row.part_number,p_category,v_row.rack_id,v_row.supplier_ids,v_row.model_ids,
        v_row.specification,v_row.fitments,v_row.unit_cost,v_row.selling_price,coalesce(v_row.confirm_free,false),
        v_row.opening_stock,coalesce(v_row.opening_verified,false));
      v_items := v_items||jsonb_build_array(v_result);
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR SQLSTATE 'DJ060' THEN
      RAISE EXCEPTION USING MESSAGE=SQLERRM, ERRCODE=SQLSTATE, DETAIL='variant_index='||v_position;
    END;
  END LOOP;

  v_result := jsonb_build_object('items',v_items);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_register_sparepart_variants(uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.djm_register_sparepart_variants(uuid,text,text,jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
