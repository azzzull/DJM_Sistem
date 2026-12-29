-- KANDIDAT 072 · Tambahan jasa/sparepart yang disetujui pelanggan secara lisan saat PKB berjalan.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 048, 053, 060, 068, 071.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Additive: penawaran dan keputusan yang sudah ada tidak berubah.
--
-- Hanya untuk pekerjaan baru di PKB yang sudah punya pekerjaan disetujui pelanggan. Tidak menunggu ACC Owner;
-- Owner diberi tahu dan tetap meng-ACC tagihan aktual. Item, jam, admin, dan kanal tersimpan di keputusan per baris.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.estimate_versions ADD COLUMN verbal_approver text CHECK (length(verbal_approver) BETWEEN 2 AND 120);

CREATE OR REPLACE FUNCTION djm.require_pkb_quote_owner_review() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_settings djm.pkb_quote_review_settings; v_created timestamptz; v_verbal text;
BEGIN
  SELECT * INTO v_settings FROM djm.pkb_quote_review_settings;
  IF NOT v_settings.required THEN RETURN NEW; END IF;
  SELECT e.created_at,e.verbal_approver INTO v_created,v_verbal FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id
  WHERE l.id=NEW.line_id;
  -- 072: kolom ini hanya diisi djm_issue_pkb_verbal_quote.
  IF v_verbal IS NOT NULL OR v_created IS NULL OR v_created < v_settings.enabled_at THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM djm.estimate_lines l JOIN djm.pkb_quote_review_items i ON i.estimate_id=l.estimate_id
    JOIN djm.pkb_quote_reviews r ON r.id=i.review_id
    WHERE l.id=NEW.line_id AND r.status='approved'
  ) THEN
    RAISE EXCEPTION 'Penawaran harus disetujui Owner sebelum keputusan pelanggan dicatat.' USING ERRCODE='DJ090';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.djm_issue_pkb_verbal_quote(p_pkb_id uuid,p_job_id uuid,p_expected_job_version integer,p_request_key uuid,
  p_approver text,p_channel text,p_configuration_id uuid,p_lines jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='issue_pkb_verbal_quote'; v_role text:=djm.require_staff();
  v_approver text:=nullif(btrim(p_approver),'');
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,p_job_id,p_expected_job_version,p_approver,p_channel,p_configuration_id,p_lines));
  v_result jsonb; v_quote uuid; v_line uuid;
BEGIN
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF v_approver IS NULL OR length(v_approver) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Isi nama yang menyetujui (2 sampai 120 karakter).' USING ERRCODE='22023';
  END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  -- Pekerjaan pertama tetap lewat alur penawaran biasa; tambahan lisan bukan jalan pintas untuk seluruh PKB.
  IF NOT EXISTS (SELECT 1 FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
    JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id AND d.outcome='approved'
    WHERE e.service_order_id=p_pkb_id AND e.workshop_job_id<>p_job_id AND e.status<>'superseded' AND e.verbal_approver IS NULL) THEN
    RAISE EXCEPTION 'Tambahan lisan hanya untuk PKB yang sudah punya pekerjaan disetujui pelanggan.' USING ERRCODE='DJ097';
  END IF;
  IF EXISTS (SELECT 1 FROM djm.estimate_versions WHERE workshop_job_id=p_job_id) THEN
    RAISE EXCEPTION 'Pekerjaan ini sudah punya penawaran. Tambahkan pekerjaan baru.' USING ERRCODE='DJ097';
  END IF;
  v_quote:=(public.djm_issue_pkb_estimate(p_pkb_id,p_job_id,p_expected_job_version,NULL,gen_random_uuid(),p_channel,
    p_configuration_id,p_lines)->>'id')::uuid;
  UPDATE djm.estimate_versions SET verbal_approver=v_approver WHERE id=v_quote;
  FOR v_line IN SELECT id FROM djm.estimate_lines WHERE estimate_id=v_quote ORDER BY id LOOP
    PERFORM public.djm_record_pkb_estimate_decision(p_pkb_id,v_line,gen_random_uuid(),'approved',p_channel,clock_timestamp(),
      'Disetujui lisan oleh '||v_approver);
  END LOOP;
  IF v_role<>'owner' THEN
    PERFORM djm.notify('owner','verbal_addition','Tambahan disetujui pelanggan secara lisan',
      (SELECT concat_ws(' · ',djm.notify_pkb_label(p_pkb_id),j.description,djm.notify_money(e.total_estimate),'oleh '||v_approver)
       FROM djm.estimate_versions e JOIN djm.service_jobs j ON j.id=e.workshop_job_id WHERE e.id=v_quote),
      '/servis/'||p_pkb_id,'estimate',v_quote,false);
  END IF;
  RETURN djm.pkb_command_complete(v_actor,v_command,p_request_key,v_hash,jsonb_build_object('id',v_quote));
END;
$$;

REVOKE ALL ON FUNCTION public.djm_issue_pkb_verbal_quote(uuid,uuid,integer,uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_issue_pkb_verbal_quote(uuid,uuid,integer,uuid,text,text,uuid,jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
