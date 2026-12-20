-- KANDIDAT 049 · Status PKB mengikuti data (penawaran, keputusan pelanggan, pengerjaan).
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Jangan dijalankan ke Supabase produksi tanpa rencana baseline dan izin eksplisit.
--
-- Masalah: satu-satunya perpindahan status PKB di backend adalah received -> diagnosing (019). Setelah penawaran,
-- persetujuan, pengerjaan, atau selesai, kolom service_orders.current_status tidak pernah berubah.
--
-- Prinsip:
--  * Hanya MENAMBAH objek (fungsi, trigger, dua RPC). Tidak mengganti fungsi 019-047.
--  * Status diturunkan dari data: pekerjaan semua selesai -> ready_for_pickup; ada yang dimulai -> in_progress;
--    semua item penawaran disetujui -> approved; ada penawaran belum final -> awaiting_customer_approval.
--  * 'completed' dan 'cancelled' tidak pernah diubah di sini ('completed' akan diset oleh alur kasir).
--  * Status yang sudah di-set manual waiting_parts/on_hold/quality_check dipertahankan selama pekerjaan berjalan.
--  * Data lama TIDAK diubah otomatis. Owner menjalankan public.djm_resync_pkb_statuses() sekali bila setuju.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION djm.derive_pkb_status(p_order uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_cur text; v_jobs int; v_done int; v_started int; v_lines int; v_decided int; v_rejected int;
BEGIN
  SELECT current_status INTO v_cur FROM djm.service_orders WHERE id=p_order;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_cur IN ('completed','cancelled') THEN RETURN v_cur; END IF;
  SELECT count(*),count(*) FILTER (WHERE status='completed'),count(*) FILTER (WHERE status IN ('in_progress','completed'))
    INTO v_jobs,v_done,v_started FROM djm.service_jobs WHERE service_order_id=p_order;
  SELECT count(l.id),count(d.id),count(d.id) FILTER (WHERE d.outcome='rejected')
    INTO v_lines,v_decided,v_rejected
  FROM djm.estimate_versions e JOIN djm.estimate_lines l ON l.estimate_id=e.id
  LEFT JOIN djm.pkb_estimate_decisions d ON d.line_id=l.id
  WHERE e.service_order_id=p_order AND e.status NOT IN ('draft','superseded');
  IF v_jobs>0 AND v_done=v_jobs THEN RETURN 'ready_for_pickup'; END IF;
  IF v_started>0 THEN
    RETURN CASE WHEN v_cur IN ('in_progress','waiting_parts','on_hold','quality_check') THEN v_cur ELSE 'in_progress' END;
  END IF;
  IF v_lines>0 AND v_decided=v_lines AND v_rejected=0 THEN RETURN 'approved'; END IF;
  IF v_lines>0 THEN RETURN 'awaiting_customer_approval'; END IF;
  IF v_cur IN ('awaiting_customer_approval','approved','in_progress','waiting_parts','on_hold','quality_check','ready_for_pickup') THEN
    RETURN 'diagnosing';
  END IF;
  RETURN v_cur;
END;
$$;

CREATE FUNCTION djm.sync_pkb_status(p_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_cur text; v_next text;
BEGIN
  SELECT current_status INTO v_cur FROM djm.service_orders WHERE id=p_order FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  v_next:=djm.derive_pkb_status(p_order);
  IF v_next IS NULL OR v_next=v_cur THEN RETURN; END IF;
  UPDATE djm.service_orders SET current_status=v_next WHERE id=p_order;
  INSERT INTO djm.service_status_events(service_order_id,previous_status,next_status,changed_by,occurred_at)
    VALUES(p_order,v_cur,v_next,auth.uid(),clock_timestamp());
END;
$$;

CREATE FUNCTION djm.pkb_status_sync_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_order uuid;
BEGIN
  IF TG_TABLE_NAME='pkb_estimate_decisions' THEN
    SELECT e.service_order_id INTO v_order FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id WHERE l.id=NEW.line_id;
  ELSIF TG_TABLE_NAME='estimate_lines' THEN
    SELECT e.service_order_id INTO v_order FROM djm.estimate_versions e WHERE e.id=NEW.estimate_id;
  ELSE
    v_order:=NEW.service_order_id;
  END IF;
  IF v_order IS NOT NULL THEN PERFORM djm.sync_pkb_status(v_order); END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER pkb_status_sync_estimates AFTER INSERT OR UPDATE OF status ON djm.estimate_versions
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_status_sync_trigger();
CREATE TRIGGER pkb_status_sync_lines AFTER INSERT ON djm.estimate_lines
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_status_sync_trigger();
CREATE TRIGGER pkb_status_sync_decisions AFTER INSERT ON djm.pkb_estimate_decisions
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_status_sync_trigger();
CREATE TRIGGER pkb_status_sync_jobs AFTER INSERT OR UPDATE OF status ON djm.service_jobs
  FOR EACH ROW EXECUTE FUNCTION djm.pkb_status_sync_trigger();

-- Daftar dengan lingkup: 'active' = belum selesai/dibatalkan, 'history' = selesai atau dibatalkan.
CREATE FUNCTION public.djm_list_pkb_scoped(p_scope text,p_query text DEFAULT '',p_limit integer DEFAULT 20,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_result jsonb; v_query text:=pg_catalog.lower(pg_catalog.btrim(p_query));
BEGIN
  PERFORM djm.require_staff();
  IF p_scope NOT IN ('active','history') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset<0 OR v_query IS NULL THEN
    RAISE EXCEPTION 'Filter daftar PKB tidak valid.' USING ERRCODE='22023';
  END IF;
  WITH matched AS (
    SELECT p.* FROM djm.pkb_summaries p
    WHERE ((p_scope='active' AND p.status NOT IN ('completed','cancelled')) OR (p_scope='history' AND p.status IN ('completed','cancelled')))
      AND (v_query='' OR pg_catalog.strpos(pg_catalog.lower(pg_catalog.concat_ws(' ',p.order_number,p.plate,p.customer)),v_query)>0)
  ), page AS (
    SELECT m.* FROM matched m ORDER BY m.checked_in_at DESC,m.id DESC LIMIT p_limit OFFSET p_offset
  )
  SELECT pg_catalog.jsonb_build_object('total',(SELECT pg_catalog.count(*) FROM matched),
    'items',coalesce(pg_catalog.jsonb_agg(p ORDER BY p.checked_in_at DESC,p.id DESC),'[]')) INTO v_result FROM page p;
  RETURN v_result;
END;
$$;

-- Satu kali, hanya Owner: menyamakan status PKB lama dengan datanya. Mengembalikan jumlah PKB yang berubah.
CREATE FUNCTION public.djm_resync_pkb_statuses() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE v_id uuid; v_before text; v_changed int:=0;
BEGIN
  IF djm.require_staff()<>'owner' THEN RAISE EXCEPTION 'Hanya Owner yang dapat menyamakan status PKB.' USING ERRCODE='42501'; END IF;
  FOR v_id,v_before IN SELECT id,current_status FROM djm.service_orders WHERE current_status NOT IN ('completed','cancelled') ORDER BY id LOOP
    PERFORM djm.sync_pkb_status(v_id);
    IF (SELECT current_status FROM djm.service_orders WHERE id=v_id)<>v_before THEN v_changed:=v_changed+1; END IF;
  END LOOP;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES(auth.uid(),'pkb_statuses_resynced','service_order',NULL,jsonb_build_object('changed',v_changed));
  RETURN jsonb_build_object('changed',v_changed);
END;
$$;

REVOKE ALL ON FUNCTION djm.derive_pkb_status(uuid),djm.sync_pkb_status(uuid),djm.pkb_status_sync_trigger() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_list_pkb_scoped(text,text,integer,integer),public.djm_resync_pkb_statuses() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_pkb_scoped(text,text,integer,integer),public.djm_resync_pkb_statuses() TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
