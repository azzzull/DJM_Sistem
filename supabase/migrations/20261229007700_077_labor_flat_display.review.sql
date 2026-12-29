-- KANDIDAT 077 · Tanda harga borongan jasa untuk dokumen pelanggan.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 074.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Nominalnya tetap diskon per baris jasa. Tanda ini hanya membuat dokumen menulis nama jasa tanpa harga masing-masing
-- dan satu harga keseluruhan. Penawaran dan tagihan lama tidak berubah (false).
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.pkb_quote_reviews ADD COLUMN labor_flat boolean NOT NULL DEFAULT false;
ALTER TABLE djm.pkb_final_bills ADD COLUMN labor_flat boolean NOT NULL DEFAULT false;

-- Tanda ditulis selagi masih menunggu, lalu fungsi keputusan yang ada memeriksa semuanya. Penolakan membatalkan keduanya,
-- dan pengulangan permintaan tidak mengubah keputusan yang sudah tersimpan.
CREATE FUNCTION public.djm_decide_pkb_quote_review(p_pkb_id uuid,p_review_id uuid,p_request_key uuid,p_outcome text,p_line_discounts jsonb,
  p_discount_type text,p_discount_value numeric,p_note text,p_estimate_ids uuid[],p_labor_flat boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
BEGIN
  PERFORM djm.require_staff();
  PERFORM djm.pkb_lock_order(p_pkb_id);
  UPDATE djm.pkb_quote_reviews SET labor_flat=coalesce(p_labor_flat,false)
  WHERE id=p_review_id AND service_order_id=p_pkb_id AND status='pending' AND p_outcome='approved';
  RETURN public.djm_decide_pkb_quote_review(p_pkb_id,p_review_id,p_request_key,p_outcome,p_line_discounts,p_discount_type,p_discount_value,p_note,p_estimate_ids);
END;
$$;

CREATE FUNCTION public.djm_decide_pkb_final_bill(p_pkb_id uuid,p_bill_id uuid,p_request_key uuid,p_outcome text,p_line_discounts jsonb,
  p_discount_type text,p_discount_value numeric,p_note text,p_labor_flat boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
BEGIN
  PERFORM djm.require_staff();
  PERFORM djm.pkb_lock_order(p_pkb_id);
  UPDATE djm.pkb_final_bills SET labor_flat=coalesce(p_labor_flat,false)
  WHERE id=p_bill_id AND service_order_id=p_pkb_id AND status='pending' AND p_outcome='approved';
  RETURN public.djm_decide_pkb_final_bill(p_pkb_id,p_bill_id,p_request_key,p_outcome,p_line_discounts,p_discount_type,p_discount_value,p_note);
END;
$$;

DO $patch$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.djm_get_pkb_quote_review(uuid)','''note'',r.decision_note,','''note'',r.decision_note,''labor_flat'',r.labor_flat,'),
    ('djm.pkb_final_bill_json(uuid)','''note'',b.decision_note,','''note'',b.decision_note,''labor_flat'',b.labor_flat,')
  ) x(fn,lama,baru) LOOP
    v_def:=pg_get_functiondef(v.fn::regprocedure);
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi % tidak sesuai.',v.fn; END IF;
    EXECUTE replace(v_def,v.lama,v.baru);
  END LOOP;
END;
$patch$;

REVOKE ALL ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text,uuid[],boolean),
  public.djm_decide_pkb_final_bill(uuid,uuid,uuid,text,jsonb,text,numeric,text,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text,uuid[],boolean),
  public.djm_decide_pkb_final_bill(uuid,uuid,uuid,text,jsonb,text,numeric,text,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
