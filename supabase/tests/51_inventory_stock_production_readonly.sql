-- Jalankan dengan supabase db query --read-only. Keluarkan hitungan dan status saja.
WITH ledger AS (
  SELECT sparepart_id,sum(qty_delta) AS net_balance FROM djm.stock_movements GROUP BY sparepart_id
)
SELECT (SELECT count(*) FROM djm.spareparts) AS spareparts,
  (SELECT count(*) FROM djm.spareparts p JOIN djm.rack_locations r ON r.id=p.rack_id) AS spareparts_with_rack,
  (SELECT count(*) FROM djm.stock_balances b FULL JOIN ledger l USING (sparepart_id)
    WHERE coalesce(l.net_balance,0) IS DISTINCT FROM coalesce(b.on_hand,0)) AS ledger_balance_differences,
  (SELECT count(*) FROM djm.stock_movements WHERE movement_type='opening_stock') AS opening_movements,
  (SELECT count(*) FROM djm.stock_movements) AS movements,
  (SELECT count(*) FROM djm.purchases WHERE status='draft' AND purchase_kind='restock') AS draft_restock,
  (SELECT count(*) FROM djm.invoices i WHERE i.status='draft' AND EXISTS (
    SELECT 1 FROM djm.invoice_lines l WHERE l.invoice_id=i.id AND l.sparepart_id IS NOT NULL)) AS draft_invoice_with_parts,
  has_function_privilege('authenticated','public.djm_post_purchase(uuid)','EXECUTE') AS purchase_client_execute,
  has_function_privilege('authenticated','public.djm_submit_invoice(uuid)','EXECUTE') AS invoice_client_execute,
  (SELECT strpos(prosrc,'purchase_in')>0 FROM pg_proc WHERE oid='public.djm_post_purchase(uuid)'::regprocedure) AS purchase_posts_stock,
  (SELECT strpos(prosrc,'service_out')>0 FROM pg_proc WHERE oid='public.djm_submit_invoice(uuid)'::regprocedure) AS invoice_posts_stock,
  to_regprocedure('public.djm_get_inventory_stock(uuid,timestamp with time zone,uuid)') IS NOT NULL AS candidate_read_present,
  to_regprocedure('public.djm_record_inventory_opname(uuid,uuid,bigint,text,numeric,text)') IS NOT NULL AS candidate_write_present;
