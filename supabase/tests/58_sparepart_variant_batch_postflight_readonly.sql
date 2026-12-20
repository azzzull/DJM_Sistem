\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15s';
DO $$
DECLARE
  v_rpc regprocedure := 'public.djm_register_sparepart_variants(uuid,text,text,jsonb)'::regprocedure;
  v_role text;
  v_actor uuid;
  v_sample uuid;
  v_detail jsonb;
BEGIN
  IF has_function_privilege('anon',v_rpc,'EXECUTE') OR has_function_privilege('service_role',v_rpc,'EXECUTE')
    OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig)
      AND 'lock_timeout=5s'=ANY(proconfig))
    OR has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_table_privilege('authenticated','djm.spareparts','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','djm.stock_movements','INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Unexpected batch RPC or internal table permission';
  END IF;

  SELECT id INTO v_sample FROM djm.spareparts ORDER BY id LIMIT 1;
  FOREACH v_role IN ARRAY ARRAY['owner','admin'] LOOP
    SELECT user_id INTO STRICT v_actor FROM djm.staff_profiles WHERE role=v_role AND is_active ORDER BY user_id LIMIT 1;
    PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
    SET LOCAL ROLE authenticated;
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM v_role THEN
      RAISE EXCEPTION 'Unexpected live staff profile for %',v_role;
    END IF;
    BEGIN
      PERFORM public.djm_register_sparepart_variants(NULL,NULL,NULL,'[]'::jsonb);
      RAISE EXCEPTION 'Empty batch accepted';
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM IS DISTINCT FROM 'Satu simpan memerlukan 1 sampai 50 varian.' THEN RAISE; END IF;
    END;
    IF v_sample IS NOT NULL THEN
      v_detail:=public.djm_get_inventory_sparepart(v_sample);
      IF v_detail->>'id' IS DISTINCT FROM v_sample::text
        OR (v_role='admin' AND (v_detail ? 'unit_cost' OR v_detail ? 'margin_amount')) THEN
        RAISE EXCEPTION 'Unexpected SKU or cost visibility for %',v_role;
      END IF;
      IF v_role='admin' THEN
        BEGIN
          PERFORM public.djm_get_sparepart_edit(v_sample);
          RAISE EXCEPTION 'Admin can read Owner edit contract';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
      END IF;
    END IF;
    RESET ROLE;
  END LOOP;
END;
$$;
SELECT 'PASS batch RPC ACL and read-only Owner/Admin production probes';
ROLLBACK;
