\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';

DO $$
DECLARE
  v_rpc regprocedure;
  v_client text;
BEGIN
  IF has_schema_privilege('anon','djm','USAGE') OR has_schema_privilege('authenticated','djm','USAGE')
    OR has_table_privilege('authenticated','djm.procurement_requests','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','djm.goods_receipt_lines','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','djm.purchases','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','djm.procurement_progress','SELECT') THEN
    RAISE EXCEPTION 'Unexpected internal procurement grants';
  END IF;

  FOR v_client IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
    IF has_function_privilege(v_client,'public.djm_post_purchase(uuid)','EXECUTE')
      OR has_function_privilege(v_client,'public.djm_submit_invoice(uuid)','EXECUTE') THEN
      RAISE EXCEPTION 'Legacy stock writer remains callable by %',v_client;
    END IF;
  END LOOP;

  FOREACH v_rpc IN ARRAY ARRAY[
    'public.djm_save_procurement_request(uuid,uuid,integer,uuid,text,text,text,numeric,jsonb,jsonb)'::regprocedure,
    'public.djm_decide_procurement(uuid,uuid,integer,boolean,numeric,uuid,uuid,text)'::regprocedure,
    'public.djm_record_procurement_purchase(uuid,uuid,integer,uuid,date,text,text,text,text,text,jsonb)'::regprocedure,
    'public.djm_receive_procurement_goods(uuid,uuid,uuid,integer,jsonb,text)'::regprocedure,
    'public.djm_list_procurements(integer)'::regprocedure,
    'public.djm_list_procurement_staff()'::regprocedure,
    'public.djm_get_procurement(uuid)'::regprocedure,
    'public.djm_get_procurement_evidence(uuid)'::regprocedure,
    'public.djm_get_inventory_stock(uuid,timestamptz,uuid)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',v_rpc,'EXECUTE') OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
      OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=v_rpc AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Unexpected RPC security for %',v_rpc;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM djm.stock_balances b
    FULL JOIN (SELECT sparepart_id,sum(qty_delta) AS total FROM djm.stock_movements GROUP BY sparepart_id) m USING (sparepart_id)
    WHERE coalesce(b.on_hand,0) IS DISTINCT FROM coalesce(m.total,0)
  ) OR EXISTS (
    SELECT 1 FROM djm.goods_receipt_lines l
    JOIN djm.goods_receipts r ON r.id=l.receipt_id
    JOIN djm.purchase_lines pl ON pl.id=l.purchase_line_id
    LEFT JOIN djm.stock_movements m ON m.source_table='goods_receipt_lines' AND m.source_id=l.id
    GROUP BY l.id,pl.sparepart_id,r.received_by
    HAVING count(m.id)<>1 OR bool_or(m.movement_type<>'purchase_in' OR m.sparepart_id<>pl.sparepart_id
      OR m.qty_delta<>l.qty OR m.actor_user_id IS DISTINCT FROM r.received_by)
  ) OR EXISTS (
    SELECT 1 FROM djm.stock_movements m
    WHERE (m.source_table='goods_receipt_lines' AND NOT EXISTS (SELECT FROM djm.goods_receipt_lines g WHERE g.id=m.source_id))
      OR (m.source_table='purchase_lines' AND EXISTS (
        SELECT FROM djm.purchase_lines l WHERE l.id=m.source_id AND l.procurement_item_id IS NOT NULL))
  ) OR EXISTS (SELECT 1 FROM djm.procurement_progress WHERE outstanding<0) THEN
    RAISE EXCEPTION 'Receipt, stock lineage, outstanding quantity or stock totals differ';
  END IF;
END;
$$;

SELECT (SELECT count(*) FROM djm.procurement_requests) AS requests,
  (SELECT count(*) FROM djm.purchases WHERE procurement_request_id IS NOT NULL) AS recorded_purchases,
  (SELECT count(*) FROM djm.goods_receipts) AS receipts,
  (SELECT count(*) FROM djm.stock_movements WHERE source_table='goods_receipt_lines') AS receipt_movements,
  (SELECT count(*) FROM djm.stock_movements WHERE source_table IN ('purchase_lines','invoice_lines')) AS legacy_movements;
ROLLBACK;

