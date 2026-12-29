-- KANDIDAT 075 · Diskon yang disetujui Admin tidak boleh membuat harga di bawah modal.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 074.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Hanya berlaku untuk keputusan Admin; Owner tetap bebas. Setiap sparepart tidak boleh turun di bawah modalnya, dan diskon
-- total tidak boleh melebihi seluruh selisih harga jual dengan modal (jasa tidak punya modal). Barang yang modalnya belum
-- diisi, atau harga jualnya sudah di bawah modal, tidak bisa didiskon Admin. Persetujuan tanpa diskon tetap jalan.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION djm.guard_admin_discount() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_room numeric; v_bad boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM djm.staff_profiles WHERE user_id=NEW.decided_by AND role='admin') THEN RETURN NULL; END IF;
  WITH l AS (
    SELECT amount,discount_amount AS discount,qty*(SELECT unit_cost FROM djm.spareparts p WHERE p.id=sparepart_id) AS cost
    FROM djm.counter_sale_lines WHERE TG_TABLE_NAME='counter_sales' AND sale_id=NEW.id
    UNION ALL
    SELECT b.amount,b.discount_amount,CASE WHEN e.item_type='labor' THEN 0 ELSE b.actual_qty*coalesce(
      (SELECT unit_cost FROM djm.spareparts p WHERE p.id=e.sparepart_id),
      (SELECT coalesce(n.unit_cost,n.proposed_cost) FROM djm.pkb_non_stock_items n WHERE n.id=e.non_stock_item_id)) END
    FROM djm.pkb_final_bill_lines b JOIN djm.estimate_lines e ON e.id=b.estimate_line_id
    WHERE TG_TABLE_NAME='pkb_final_bills' AND b.bill_id=NEW.id
    UNION ALL
    SELECT e.line_total,coalesce((SELECT d.amount FROM djm.pkb_quote_review_line_discounts d WHERE d.review_id=NEW.id AND d.line_id=e.id),0),
      CASE WHEN e.item_type='labor' THEN 0 ELSE e.qty*coalesce(
      (SELECT unit_cost FROM djm.spareparts p WHERE p.id=e.sparepart_id),
      (SELECT coalesce(n.unit_cost,n.proposed_cost) FROM djm.pkb_non_stock_items n WHERE n.id=e.non_stock_item_id)) END
    FROM djm.pkb_quote_review_items i JOIN djm.estimate_lines e ON e.estimate_id=i.estimate_id
    WHERE TG_TABLE_NAME='pkb_quote_reviews' AND i.review_id=NEW.id
  ), r AS (SELECT discount,greatest(amount-coalesce(cost,amount),0) AS room FROM l)
  SELECT coalesce(sum(room),0),coalesce(bool_or(discount>room),false) INTO v_room,v_bad FROM r;
  IF v_bad OR NEW.subtotal-NEW.grand_total>v_room THEN
    RAISE EXCEPTION 'Diskon Admin membuat harga di bawah modal.' USING ERRCODE='DJ098',DETAIL='below_cost';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION djm.guard_admin_discount() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER guard_admin_discount AFTER UPDATE ON djm.counter_sales FOR EACH ROW
  WHEN (OLD.status='pending' AND NEW.status='approved') EXECUTE FUNCTION djm.guard_admin_discount();
CREATE TRIGGER guard_admin_discount AFTER UPDATE ON djm.pkb_final_bills FOR EACH ROW
  WHEN (OLD.status='pending' AND NEW.status='approved') EXECUTE FUNCTION djm.guard_admin_discount();
CREATE TRIGGER guard_admin_discount AFTER UPDATE ON djm.pkb_quote_reviews FOR EACH ROW
  WHEN (OLD.status='pending' AND NEW.status='approved') EXECUTE FUNCTION djm.guard_admin_discount();

COMMIT;
