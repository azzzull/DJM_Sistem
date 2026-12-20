\set ON_ERROR_STOP on
\ir ../migrations/20261126003100_031_sparepart_rejection.sql

BEGIN;
INSERT INTO djm.spareparts(id,sku,name,unit,procurement_method,master_status,active) VALUES
  (pg_temp.inv_id(520),'REJECT-031','Pengajuan ditolak','pcs','stock','pending',false),
  (pg_temp.inv_id(521),'APPROVE-031','Pengajuan disetujui','pcs','stock','pending',false),
  (pg_temp.inv_id(522),'AUDIT-031','Pengajuan dengan audit gagal','pcs','stock','pending',false),
  (pg_temp.inv_id(523),'DRAFT-031','Draft biasa','pcs','stock','draft',false);
SELECT djm.apply_stock_delta(pg_temp.inv_id(520),5,'opening_stock','spareparts',pg_temp.inv_id(520),
  'opening-stock:fixture-reject-031',pg_temp.inv_id(1));

CREATE FUNCTION pg_temp.fail_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action='sparepart_rejected' AND NEW.entity_id=pg_temp.inv_id(522) THEN
    RAISE EXCEPTION 'Fixture audit failure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER fixture_fail_reject BEFORE INSERT ON djm.audit_logs
FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_reject_audit();

DO $$
DECLARE f regprocedure:='public.djm_reject_inventory_sparepart(uuid,uuid,text,text)'::regprocedure;
BEGIN
  IF has_function_privilege('anon',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=f AND prosecdef AND 'search_path=""'=ANY(proconfig))
  THEN RAISE EXCEPTION 'Unexpected reject RPC grants'; END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(2)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),''token'',''Tidak sah'')','42501');
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(3)::text,true);
SELECT pg_temp.expect_inv_error('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),''token'',''Tidak sah'')','42501');
SELECT set_config('request.jwt.claim.sub',pg_temp.inv_id(1)::text,true);

DO $$
DECLARE t text; r jsonb; d jsonb;
BEGIN
  d:=public.djm_get_inventory_sparepart(pg_temp.inv_id(520));
  t:=d->>'review_token';
  PERFORM pg_temp.expect_inv_error('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),''stale'',''Alasan valid'')','40001');
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),%L,%L)',
    t,E' \n\t'),'DJ038');
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),%L,repeat(''a'',251))',t),'DJ038');
  r:=public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),t,'   Periksa ukuran  ');
  IF NOT r @> jsonb_build_object('id',pg_temp.inv_id(520),'sku','REJECT-031','master_status','rejected')
    OR r IS DISTINCT FROM public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),t,'Periksa ukuran')
    OR NOT public.djm_get_inventory_sparepart(pg_temp.inv_id(520)) @>
      '{"master_status":"rejected","active":false,"available_stock":5,"selling_price":null}' THEN
    RAISE EXCEPTION 'Reject receipt, stock or status mismatch';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(530),pg_temp.inv_id(520),%L,''Alasan diganti'')',t),'22023');
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(531),pg_temp.inv_id(520),%L,''Pengajuan sudah diputuskan'')',t),'40001');
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_approve_inventory_sparepart(pg_temp.inv_id(531),pg_temp.inv_id(520),%L,100)',t),'40001');

  t:=public.djm_get_inventory_sparepart(pg_temp.inv_id(521))->>'review_token';
  PERFORM public.djm_approve_inventory_sparepart(pg_temp.inv_id(532),pg_temp.inv_id(521),t,100);
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(533),pg_temp.inv_id(521),%L,''Persetujuan lebih dulu'')',t),'40001');

  d:=public.djm_get_inventory_sparepart(pg_temp.inv_id(522));
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(534),pg_temp.inv_id(522),%L,''Audit wajib'')',d->>'review_token'),'23514');
  IF public.djm_get_inventory_sparepart(pg_temp.inv_id(522)) IS DISTINCT FROM d THEN
    RAISE EXCEPTION 'Failed audit did not roll back status';
  END IF;
  t:=public.djm_get_inventory_sparepart(pg_temp.inv_id(523))->>'review_token';
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_reject_inventory_sparepart(pg_temp.inv_id(535),pg_temp.inv_id(523),%L,''Draft belum diajukan'')',t),'40001');
END;
$$;

RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM djm.spareparts WHERE sku='REJECT-031')<>1
    OR (SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=pg_temp.inv_id(520))<>1
    OR NOT EXISTS(SELECT FROM djm.stock_balances WHERE sparepart_id=pg_temp.inv_id(520) AND on_hand=5 AND revision=1)
    OR (SELECT count(*) FROM djm.audit_logs WHERE action='sparepart_rejected')<>1
    OR NOT EXISTS(SELECT FROM djm.audit_logs WHERE action='sparepart_rejected' AND entity_id=pg_temp.inv_id(520)
      AND actor_user_id=pg_temp.inv_id(1) AND metadata->>'reason'='Periksa ukuran'
      AND before_data->>'master_status'='pending' AND after_data->>'master_status'='rejected')
    OR EXISTS(SELECT FROM djm.command_requests WHERE request_key IN (pg_temp.inv_id(531),pg_temp.inv_id(533),pg_temp.inv_id(534),pg_temp.inv_id(535))) THEN
    RAISE EXCEPTION 'Reject changed stock, duplicated business data or lost audit integrity';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'PASS 031 Owner rejection, audit rollback, roles, stable identity, conflict with approval and stock integrity';
