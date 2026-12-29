-- KANDIDAT 078 · Margin pada laporan Owner.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 059, 064, dan 067.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Hanya membaca; tidak mengubah tabel atau data.
--
-- Servis masuk saat kwitansi terbit (pekerjaan selesai, tagihan di-ACC, dan lunas); penjualan langsung saat nota dibayar.
-- Margin = harga setelah semua diskon − modal saat barang keluar. Jasa tidak punya modal. Barang yang modalnya tidak tercatat
-- dan jasa pihak luar tidak dihitung sebagai margin; nilainya dilaporkan terpisah (`unknown`).
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION djm.margin_rows(p_from date,p_to date) RETURNS TABLE(day date,kind text,sales numeric,cost numeric)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH bounds AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Jakarta' AS lo,(p_to+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AS hi),
  lines AS (
    SELECT f.id AS doc,l.estimate_line_id AS line,(r.issued_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
      CASE WHEN l.item_type IN ('labor','external_service') THEN 'labor' ELSE 'parts' END AS kind,
      l.amount-l.discount_amount AS net,f.grand_total,
      CASE l.item_type WHEN 'labor' THEN 0
        WHEN 'non_stock' THEN round(l.actual_qty*(SELECT n.unit_cost FROM djm.pkb_non_stock_items n WHERE n.id=e.non_stock_item_id),2)
        -- Rata-rata modal barang yang benar-benar terpakai pada pekerjaan itu; kosong bila ada pengeluaran yang modalnya tidak tercatat.
        WHEN 'part' THEN (SELECT round(l.actual_qty*sum(u.qty*u.cost)/nullif(sum(u.qty),0),2) FROM (
            SELECT s.qty-coalesce((SELECT sum(b.qty) FROM djm.pkb_stock_events b WHERE b.original_issue_id=s.id),0) AS qty,
              coalesce(m.unit_cost,s.unit_cost) AS cost
            FROM djm.estimate_versions v JOIN djm.estimate_lines x ON x.estimate_id=v.id AND x.sparepart_id=e.sparepart_id
            JOIN djm.pkb_stock_events s ON s.line_id=x.id AND s.original_issue_id IS NULL
            LEFT JOIN djm.stock_movements m ON m.id=s.movement_id
            WHERE v.workshop_job_id=l.job_id) u
          WHERE u.qty>0 HAVING count(*)=count(u.cost)) END AS cost
    FROM djm.pkb_receipts r CROSS JOIN bounds JOIN djm.pkb_final_bills f ON f.id=r.bill_id
    JOIN djm.pkb_final_bill_lines l ON l.bill_id=f.id JOIN djm.estimate_lines e ON e.id=l.estimate_line_id
    WHERE r.issued_at>=bounds.lo AND r.issued_at<bounds.hi
    UNION ALL
    SELECT s.id,l.sparepart_id,(s.paid_at AT TIME ZONE 'Asia/Jakarta')::date,'counter',l.amount-l.discount_amount,s.grand_total,
      round(l.qty*(SELECT m.unit_cost FROM djm.stock_movements m WHERE m.source_table='counter_sales' AND m.source_id=s.id
        AND m.sparepart_id=l.sparepart_id AND m.movement_type='cash_sale_out' LIMIT 1),2)
    FROM djm.counter_sales s CROSS JOIN bounds JOIN djm.counter_sale_lines l ON l.sale_id=s.id
    WHERE s.status='paid' AND s.paid_at>=bounds.lo AND s.paid_at<bounds.hi
  ), run AS (
    SELECT *,sum(net) OVER (PARTITION BY doc) AS total,sum(net) OVER (PARTITION BY doc ORDER BY line ROWS UNBOUNDED PRECEDING) AS upto FROM lines
  )
  -- Diskon total dibagi menurut nilai setelah diskon item; pembulatan berjalan membuat jumlah baris tepat sama dengan total dokumen.
  SELECT day,kind,coalesce(round(upto*grand_total/nullif(total,0),2)-round((upto-net)*grand_total/nullif(total,0),2),0),cost FROM run
$$;

CREATE FUNCTION djm.margin_totals(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_object_agg(k.kind,(SELECT jsonb_build_object('sales',coalesce(sum(r.sales) FILTER (WHERE r.cost IS NOT NULL),0)::text,
      'cost',coalesce(sum(r.cost),0)::text,'unknown',coalesce(sum(r.sales) FILTER (WHERE r.cost IS NULL),0)::text)
    FROM djm.margin_rows(p_from,p_to) r WHERE r.kind=k.kind))
  FROM (VALUES ('labor'),('parts'),('counter')) k(kind)
$$;

DO $patch$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('''current'',djm.owner_report_totals(p_from,p_to),''previous'',djm.owner_report_totals(v_before_from,v_before_to),',
     '''current'',djm.owner_report_totals(p_from,p_to)||jsonb_build_object(''margin'',djm.margin_totals(p_from,p_to)),
    ''previous'',djm.owner_report_totals(v_before_from,v_before_to)||jsonb_build_object(''margin'',djm.margin_totals(v_before_from,v_before_to)),'),
    ('''purchases'',coalesce(b.amount,0)::text) ORDER BY g)',
     '''purchases'',coalesce(b.amount,0)::text,''labor_margin'',coalesce(c.labor,0)::text,''parts_margin'',coalesce(c.parts,0)::text,
        ''unknown_cost'',coalesce(c.unknown,0)::text) ORDER BY g)'),
    ('FROM djm.report_purchase_rows(p_from,p_to) GROUP BY 1) b ON b.slot=g)',
     'FROM djm.report_purchase_rows(p_from,p_to) GROUP BY 1) b ON b.slot=g
      LEFT JOIN (SELECT date_trunc(p_unit,day::timestamp) AS slot,sum(sales-cost) FILTER (WHERE kind=''labor'') AS labor,
          sum(sales-cost) FILTER (WHERE kind<>''labor'') AS parts,sum(sales) FILTER (WHERE cost IS NULL) AS unknown
        FROM djm.margin_rows(p_from,p_to) GROUP BY 1) c ON c.slot=g)')
  ) x(lama,baru) LOOP
    v_def:=pg_get_functiondef('public.djm_get_owner_report(date,date,text)'::regprocedure);
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi laporan tidak sesuai: %',v.lama; END IF;
    EXECUTE replace(v_def,v.lama,v.baru);
  END LOOP;
END;
$patch$;

REVOKE ALL ON FUNCTION djm.margin_rows(date,date),djm.margin_totals(date,date) FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
