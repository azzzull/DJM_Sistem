-- KANDIDAT 071 · Jasa di luar Master diketik langsung di PKB.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 058, 064, 066.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Additive: jasa yang sudah ada tetap 'active', tarif tidak berubah.
--
-- Jasa manual langsung bisa ditawarkan dan ditagih di PKB asalnya, tetapi belum menjadi bagian Master Jasa.
-- Owner memutuskan: masuk Master ('active') atau tetap khusus PKB itu ('pkb_only'). Keduanya tidak menghentikan pekerjaan.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.service_catalog
  ADD COLUMN master_status text NOT NULL DEFAULT 'active' CHECK (master_status IN ('active','pending','pkb_only')),
  ADD COLUMN origin_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  ADD COLUMN proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN proposed_at timestamptz,
  ADD CONSTRAINT service_catalog_origin_check CHECK (master_status='active' OR origin_order_id IS NOT NULL);
CREATE UNIQUE INDEX service_catalog_pkb_name_key ON djm.service_catalog(origin_order_id,lower(name)) WHERE master_status<>'active';

CREATE OR REPLACE FUNCTION djm.service_catalog_summary(p_service djm.service_catalog) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id', p_service.id, 'code', p_service.code, 'name', p_service.name,
    'category', p_service.category, 'active', p_service.is_active, 'general_tariff', p_service.general_tariff::text,
    'model_count', (SELECT count(*) FROM djm.service_model_tariffs WHERE service_id = p_service.id),
    'master_status', p_service.master_status)
$$;

-- Master Jasa hanya memuat jasa resmi; jasa manual dibaca per PKB lewat djm_list_pkb_services.
CREATE OR REPLACE FUNCTION public.djm_list_service_catalog() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner boolean := djm.require_staff() = 'owner';
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(djm.service_catalog_summary(s) ORDER BY lower(s.name), s.code), '[]'::jsonb)
    FROM djm.service_catalog s WHERE s.master_status='active' AND (v_owner OR s.is_active));
END;
$$;

CREATE FUNCTION public.djm_list_pkb_services(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(djm.service_catalog_summary(s) ORDER BY lower(s.name), s.code), '[]'::jsonb)
    FROM djm.service_catalog s WHERE s.origin_order_id=p_pkb_id AND s.master_status<>'active' AND s.is_active);
END;
$$;

-- Nama yang sama di PKB yang sama = mengganti harga, supaya salah ketik bisa dibetulkan sebelum penawaran.
CREATE FUNCTION public.djm_save_pkb_service(p_pkb_id uuid,p_key uuid,p_name text,p_price numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='save_pkb_service';
  v_name text:=nullif(regexp_replace(btrim(coalesce(p_name,'')),'\s+',' ','g'),'');
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_pkb_id,v_name,p_price));
  v_result jsonb; v_before djm.service_catalog; v_service djm.service_catalog;
BEGIN
  PERFORM djm.require_staff();
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF v_name IS NULL OR length(v_name)>120 OR v_name ~ '[[:cntrl:]]'
    OR NOT coalesce(p_price>0 AND p_price<1e16 AND p_price=round(p_price,2),false) THEN
    RAISE EXCEPTION 'Isi nama dan harga jasa.' USING ERRCODE='22023';
  END IF;
  PERFORM djm.pkb_lock_order(p_pkb_id);
  IF EXISTS (SELECT 1 FROM djm.service_catalog WHERE master_status='active' AND is_active AND lower(btrim(name))=lower(v_name)) THEN
    RAISE EXCEPTION 'Jasa ini sudah ada di Master Jasa.' USING ERRCODE='23505';
  END IF;
  SELECT * INTO v_before FROM djm.service_catalog
    WHERE origin_order_id=p_pkb_id AND master_status<>'active' AND lower(name)=lower(v_name) FOR UPDATE;
  IF FOUND THEN
    UPDATE djm.service_catalog SET general_tariff=p_price,general_confirmed_free=false,is_active=true,pricing_version=pricing_version+1
      WHERE id=v_before.id RETURNING * INTO v_service;
  ELSE
    INSERT INTO djm.service_catalog(name,is_active,general_tariff,general_confirmed_free,master_status,origin_order_id,proposed_by,proposed_at)
      VALUES(v_name,true,p_price,false,'pending',p_pkb_id,v_actor,clock_timestamp()) RETURNING * INTO v_service;
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES(v_actor,CASE WHEN v_before.id IS NULL THEN 'pkb_service_added' ELSE 'pkb_service_price_changed' END,'service_catalog',v_service.id,
      CASE WHEN v_before.id IS NOT NULL THEN to_jsonb(v_before) END,to_jsonb(v_service));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_key,v_hash,djm.service_catalog_summary(v_service));
END;
$$;

CREATE FUNCTION public.djm_review_pkb_service(p_service_id uuid,p_key uuid,p_expected_version integer,p_accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_command constant text:='review_pkb_service';
  v_hash text:=djm.pkb_command_hash(jsonb_build_array(p_service_id,p_expected_version,p_accept));
  v_result jsonb; v_before djm.service_catalog; v_service djm.service_catalog;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_result:=djm.inventory_command_replay(v_actor,v_command,p_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;
  IF p_accept IS NULL THEN RAISE EXCEPTION 'Pilih keputusan.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_before FROM djm.service_catalog WHERE id=p_service_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Jasa tidak ditemukan.' USING ERRCODE='P0002'; END IF;
  IF v_before.master_status<>'pending' OR v_before.pricing_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Jasa sudah berubah atau sudah diputuskan.' USING ERRCODE='40001';
  END IF;
  IF p_accept AND EXISTS (SELECT 1 FROM djm.service_catalog
    WHERE master_status='active' AND is_active AND lower(btrim(name))=lower(btrim(v_before.name))) THEN
    RAISE EXCEPTION 'Nama jasa ini sudah ada di Master Jasa.' USING ERRCODE='23505';
  END IF;
  UPDATE djm.service_catalog SET master_status=CASE WHEN p_accept THEN 'active' ELSE 'pkb_only' END,pricing_version=pricing_version+1
    WHERE id=p_service_id RETURNING * INTO v_service;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES(v_actor,CASE WHEN p_accept THEN 'pkb_service_added_to_master' ELSE 'pkb_service_kept_to_pkb' END,'service_catalog',
      p_service_id,to_jsonb(v_before),to_jsonb(v_service));
  RETURN djm.pkb_command_complete(v_actor,v_command,p_key,v_hash,djm.service_catalog_summary(v_service));
END;
$$;

-- Jasa manual hanya boleh dipakai PKB asalnya, dari jalur mana pun.
CREATE FUNCTION djm.check_pkb_service_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_row jsonb:=to_jsonb(NEW); v_order uuid;
BEGIN
  v_order:=CASE WHEN v_row ? 'estimate_id' THEN (SELECT service_order_id FROM djm.estimate_versions WHERE id=(v_row->>'estimate_id')::uuid)
    ELSE (SELECT service_order_id FROM djm.service_jobs WHERE id=(v_row->>'job_id')::uuid) END;
  IF EXISTS (SELECT 1 FROM djm.service_catalog WHERE id=coalesce(v_row->>'service_catalog_id',v_row->>'service_id')::uuid
    AND master_status<>'active' AND origin_order_id IS DISTINCT FROM v_order) THEN
    RAISE EXCEPTION 'Jasa ini hanya berlaku untuk PKB asalnya.' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pkb_service_scope BEFORE INSERT ON djm.estimate_lines FOR EACH ROW
  WHEN (NEW.service_catalog_id IS NOT NULL) EXECUTE FUNCTION djm.check_pkb_service_scope();
CREATE TRIGGER pkb_service_scope BEFORE INSERT ON djm.workshop_job_plans FOR EACH ROW EXECUTE FUNCTION djm.check_pkb_service_scope();
CREATE TRIGGER pkb_service_scope BEFORE INSERT ON djm.pkb_service_price_requests FOR EACH ROW EXECUTE FUNCTION djm.check_pkb_service_scope();

CREATE FUNCTION djm.notify_pkb_service() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM djm.notify('owner','pkb_service','Jasa baru dari PKB perlu dikonfirmasi',
      concat_ws(' · ',NEW.name,djm.notify_pkb_label(NEW.origin_order_id),djm.notify_money(NEW.general_tariff)),
      '/lainnya/master-data/jasa-servis/'||NEW.id,'service_catalog',NEW.id,true);
  ELSE
    PERFORM djm.notify_resolve('service_catalog',NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER notify_pkb_service_new AFTER INSERT ON djm.service_catalog FOR EACH ROW
  WHEN (NEW.master_status='pending') EXECUTE FUNCTION djm.notify_pkb_service();
CREATE TRIGGER notify_pkb_service_done AFTER UPDATE ON djm.service_catalog FOR EACH ROW
  WHEN (OLD.master_status='pending' AND NEW.master_status<>'pending') EXECUTE FUNCTION djm.notify_pkb_service();

CREATE OR REPLACE FUNCTION public.djm_owner_inbox_count() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN (SELECT count(*) FROM djm.owner_inbox_procurements())::integer
    + (SELECT count(*) FROM djm.pkb_service_price_requests pr JOIN djm.service_jobs j ON j.id=pr.job_id
       WHERE pr.status='pending' AND j.status<>'completed')::integer
    + (SELECT count(*) FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id
       JOIN djm.service_orders o ON o.id=j.service_order_id
       WHERE n.state='proposed' AND j.status<>'completed' AND o.current_status NOT IN ('completed','cancelled'))::integer
    + (SELECT count(*) FROM djm.pkb_quote_reviews WHERE status='pending')::integer
    + (SELECT count(*) FROM djm.pkb_final_bills WHERE status='pending')::integer
    + (SELECT count(*) FROM djm.counter_sales WHERE status='pending')::integer
    + (SELECT count(*) FROM djm.spareparts WHERE master_status='pending')::integer
    + (SELECT count(*) FROM djm.service_catalog WHERE master_status='pending')::integer;
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_owner_inbox_links() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.id) FROM (
    SELECT r.id,'quote_review' AS kind,'Penawaran menunggu ACC' AS title,djm.notify_pkb_label(r.service_order_id) AS subject,
      r.grand_total::text AS amount,'/servis/'||r.service_order_id AS link,r.submitted_at AS created_at
    FROM djm.pkb_quote_reviews r WHERE r.status='pending'
    UNION ALL
    SELECT b.id,'final_bill','Tagihan aktual menunggu ACC',djm.notify_pkb_label(b.service_order_id),b.grand_total::text,
      '/servis/'||b.service_order_id,b.submitted_at FROM djm.pkb_final_bills b WHERE b.status='pending'
    UNION ALL
    SELECT s.id,'counter_sale','Nota penjualan menunggu ACC',coalesce(s.buyer_name,'Pembeli umum'),s.subtotal::text,
      '/kasir?tab=nota&id='||s.id,s.created_at FROM djm.counter_sales s WHERE s.status='pending'
    UNION ALL
    SELECT sp.id,'sparepart','Sparepart baru menunggu persetujuan',concat_ws(' · ',sp.sku,sp.name),NULL,
      '/lainnya/master-data/sparepart/'||sp.id,sp.updated_at FROM djm.spareparts sp WHERE sp.master_status='pending'
    UNION ALL
    SELECT sc.id,'pkb_service','Jasa baru dari PKB',concat_ws(' · ',sc.name,djm.notify_pkb_label(sc.origin_order_id)),sc.general_tariff::text,
      '/lainnya/master-data/jasa-servis/'||sc.id,sc.proposed_at FROM djm.service_catalog sc WHERE sc.master_status='pending'
    ORDER BY 7,1 LIMIT 200) q),'[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION djm.check_pkb_service_scope(),djm.notify_pkb_service() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_list_pkb_services(uuid),public.djm_save_pkb_service(uuid,uuid,text,numeric),
  public.djm_review_pkb_service(uuid,uuid,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_list_pkb_services(uuid),public.djm_save_pkb_service(uuid,uuid,text,numeric),
  public.djm_review_pkb_service(uuid,uuid,integer,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
