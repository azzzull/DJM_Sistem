-- Scope: rollback-only synthetic proposal. Never consumes the SKU sequence.
\set ON_ERROR_STOP on
BEGIN READ WRITE;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

DO $$
DECLARE v_rpc regprocedure:='public.djm_reject_inventory_sparepart(uuid,uuid,text,text)'::regprocedure;
  v_owner uuid; v_admin uuid; v_part uuid:=gen_random_uuid();
BEGIN
  IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig))
  THEN RAISE EXCEPTION 'Unexpected rejection RPC privileges'; END IF;
  SELECT user_id INTO v_owner FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1;
  SELECT user_id INTO v_admin FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1;
  IF v_owner IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'Active Owner/Admin required'; END IF;
  INSERT INTO djm.spareparts(id,sku,name,unit,procurement_method,master_status,active)
    VALUES(v_part,'QA031-'||v_part::text,'Uji Pengajuan 031','pcs','stock','pending',false);
  PERFORM djm.apply_stock_delta(v_part,2.5,'opening_stock','spareparts',v_part,'opening-stock:'||v_part::text,v_owner,'Uji rilis 031');
  PERFORM set_config('djm_release.owner',v_owner::text,true);
  PERFORM set_config('djm_release.admin',v_admin::text,true);
  PERFORM set_config('djm_release.part',v_part::text,true);
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.admin'),true) IS NOT NULL;
DO $$
BEGIN
  PERFORM public.djm_reject_inventory_sparepart(gen_random_uuid(),current_setting('djm_release.part')::uuid,'stale','Tidak sah');
  RAISE EXCEPTION 'Admin could reject';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END;
$$;
SELECT set_config('request.jwt.claim.sub',current_setting('djm_release.owner'),true) IS NOT NULL;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
  v_key uuid:=gen_random_uuid(); v_token text; v_receipt jsonb; v_read jsonb;
BEGIN
  v_token:=public.djm_get_inventory_sparepart(v_part)->>'review_token';
  BEGIN
    PERFORM public.djm_reject_inventory_sparepart(v_key,v_part,v_token,'   ');
    RAISE EXCEPTION 'Empty reason accepted';
  EXCEPTION WHEN SQLSTATE 'DJ038' THEN NULL; END;
  v_receipt:=public.djm_reject_inventory_sparepart(v_key,v_part,v_token,'  Ukuran perlu diperiksa  ');
  v_read:=public.djm_get_inventory_sparepart(v_part);
  IF NOT v_receipt @> jsonb_build_object('id',v_part,'sku','QA031-'||v_part::text,'master_status','rejected')
    OR v_receipt IS DISTINCT FROM public.djm_reject_inventory_sparepart(v_key,v_part,v_token,'Ukuran perlu diperiksa')
    OR NOT v_read @> '{"master_status":"rejected","active":false,"available_stock":2.5,"selling_price":null}'
  THEN RAISE EXCEPTION 'Status, identity, retry or stock mismatch'; END IF;
  BEGIN
    PERFORM public.djm_approve_inventory_sparepart(gen_random_uuid(),v_part,v_token,350000);
    RAISE EXCEPTION 'Stale approval superseded rejection';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
END;
$$;
RESET ROLE;
DO $$
DECLARE v_part uuid:=current_setting('djm_release.part')::uuid;
BEGIN
  IF (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=v_part)<>1
    OR NOT EXISTS(SELECT FROM djm.stock_balances WHERE sparepart_id=v_part AND on_hand=2.5 AND revision=1)
    OR (SELECT count(*) FROM djm.audit_logs WHERE action='sparepart_rejected' AND entity_id=v_part)<>1
    OR NOT EXISTS(SELECT FROM djm.audit_logs WHERE action='sparepart_rejected' AND entity_id=v_part
      AND actor_user_id=current_setting('djm_release.owner')::uuid AND metadata->>'reason'='Ukuran perlu diperiksa'
      AND before_data->>'master_status'='pending' AND after_data->>'master_status'='rejected')
  THEN RAISE EXCEPTION 'Rejection audit or stock integrity mismatch'; END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 031 Owner-only rejection, retry and audit, unchanged stock, and stale approval blocked';
