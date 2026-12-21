-- KANDIDAT 053 · Notifikasi terpusat, kotak masuk Owner lengkap, dan antrean push notification.
-- STATUS: kandidat. Bergantung pada 044–052. Jangan dijalankan ke Supabase produksi tanpa izin eksplisit.
--
-- Permintaan pengguna 21 Desember 2026:
--  * Owner diberi tahu setiap ada yang perlu dikonfirmasi: ACC penawaran, ACC tagihan aktual, nota penjualan langsung,
--    pengadaan, barang non-stok, permintaan harga jasa, dan sparepart baru. Klik notifikasi membuka halaman masing-masing.
--  * Admin diberi tahu saat Owner memutuskan hal tersebut (disetujui, ditolak, atau dikembalikan).
--  * Notifikasi masuk ke push notification perangkat (Web Push).
-- Notifikasi dibuat oleh trigger pada tabel sumber sehingga RPC yang ada tidak diubah. Push dikirim oleh Edge Function
-- `push-dispatch` yang dipanggil lewat pg_net setelah transaksi COMMIT; kegagalan push tidak pernah menggagalkan transaksi.
-- Kunci VAPID dibuat oleh Edge Function dan hanya disimpan di schema djm (tidak lewat klien).
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF to_regprocedure('public.djm_decide_counter_sale(uuid,uuid,text,text,jsonb,text,numeric)') IS NULL
    OR to_regclass('djm.pkb_final_bills') IS NULL OR to_regclass('djm.pkb_service_price_requests') IS NULL THEN
    RAISE EXCEPTION 'Kandidat 053 memerlukan migration 045–052.';
  END IF;
  -- pg_net tersedia di Supabase; database lokal uji tidak memilikinya dan cukup menyimpan antrean.
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='pg_net') THEN
    CREATE EXTENSION IF NOT EXISTS pg_net;
  END IF;
END;
$$;

-- Tabel -----------------------------------------------------------------------------------------------------------
CREATE TABLE djm.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_role text NOT NULL CHECK (recipient_role IN ('owner','admin')),
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
  link text NOT NULL CHECK (link ~ '^/[A-Za-z0-9/_?=&.-]*$' AND length(link) <= 200),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action_required boolean NOT NULL DEFAULT false,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (action_required OR resolved_at IS NULL)
);
CREATE INDEX notifications_role_idx ON djm.notifications(recipient_role, created_at DESC);
CREATE INDEX notifications_entity_idx ON djm.notifications(entity_type, entity_id) WHERE resolved_at IS NULL AND action_required;

CREATE TABLE djm.notification_reads (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  notification_id uuid NOT NULL REFERENCES djm.notifications(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, notification_id)
);

CREATE TABLE djm.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (endpoint ~ '^https://' AND length(endpoint) <= 1000),
  p256dh text NOT NULL CHECK (p256dh ~ '^[A-Za-z0-9_-]{80,100}=*$'),
  auth_secret text NOT NULL CHECK (auth_secret ~ '^[A-Za-z0-9_-]{16,30}=*$'),
  user_agent text CHECK (length(user_agent) <= 300),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_success_at timestamptz,
  failure_count integer NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_user_idx ON djm.push_subscriptions(user_id);

CREATE TABLE djm.push_deliveries (
  notification_id uuid NOT NULL REFERENCES djm.notifications(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES djm.push_subscriptions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','gone')),
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  last_error text CHECK (length(last_error) <= 300),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (notification_id, subscription_id)
);
CREATE INDEX push_deliveries_open_idx ON djm.push_deliveries(updated_at) WHERE status IN ('pending','sending','failed');

-- Satu baris konfigurasi push. Kunci privat VAPID hanya dibaca Edge Function (service_role).
CREATE TABLE djm.push_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  vapid_public text CHECK (vapid_public ~ '^[A-Za-z0-9_-]{80,100}$'),
  vapid_private text CHECK (vapid_private ~ '^[A-Za-z0-9_-]{40,50}$'),
  vapid_subject text NOT NULL DEFAULT 'https://djm-sistem.work-azzzull.workers.dev' CHECK (vapid_subject ~ '^(https://|mailto:)'),
  dispatch_url text CHECK (dispatch_url ~ '^https://[a-z0-9.-]+/functions/v1/push-dispatch$'),
  CHECK ((vapid_public IS NULL) = (vapid_private IS NULL))
);
INSERT INTO djm.push_config(id) VALUES (true);

ALTER TABLE djm.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.push_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.push_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.notifications, djm.notification_reads, djm.push_subscriptions, djm.push_deliveries, djm.push_config
  FROM PUBLIC, anon, authenticated;

-- Pembuat notifikasi ----------------------------------------------------------------------------------------------
-- Dipanggil trigger. Penerima = semua staf aktif dengan peran itu kecuali pelaku. pg_net hanya mengantre permintaan;
-- permintaan dikirim setelah COMMIT, sehingga transaksi yang batal tidak memicu push.
CREATE FUNCTION djm.notify(
  p_role text, p_kind text, p_title text, p_body text, p_link text, p_entity_type text, p_entity_id uuid, p_action boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_actor uuid:=auth.uid(); v_url text; v_queued integer;
BEGIN
  INSERT INTO djm.notifications(recipient_role,kind,title,body,link,entity_type,entity_id,actor_user_id,action_required)
  VALUES (p_role,p_kind,left(p_title,120),left(coalesce(nullif(btrim(p_body),''),'-'),300),p_link,p_entity_type,p_entity_id,v_actor,p_action)
  RETURNING id INTO v_id;
  INSERT INTO djm.push_deliveries(notification_id,subscription_id)
  SELECT v_id,s.id FROM djm.push_subscriptions s JOIN djm.staff_profiles p ON p.user_id=s.user_id
  WHERE p.role=p_role AND p.is_active AND s.user_id IS DISTINCT FROM v_actor AND s.failure_count<10;
  GET DIAGNOSTICS v_queued=ROW_COUNT;
  SELECT dispatch_url INTO v_url FROM djm.push_config;
  IF v_queued>0 AND v_url IS NOT NULL AND to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT net.http_post(url:=$1, body:=$2, headers:=$3, timeout_milliseconds:=10000)'
        USING v_url, '{}'::jsonb, '{"Content-Type":"application/json"}'::jsonb;
    EXCEPTION WHEN OTHERS THEN
      NULL; -- Antrean tetap tersimpan; pengiriman berikutnya akan mengambilnya.
    END;
  END IF;
END;
$$;

-- Tandai notifikasi "perlu tindakan" untuk entitas ini selesai (Owner sudah memutuskan).
CREATE FUNCTION djm.notify_resolve(p_entity_type text, p_entity_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE djm.notifications SET resolved_at=clock_timestamp()
  WHERE entity_type=p_entity_type AND entity_id=p_entity_id AND action_required AND resolved_at IS NULL
$$;

CREATE FUNCTION djm.notify_money(p_value numeric) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT 'Rp. '||replace(to_char(trunc(p_value),'FM999G999G999G999G990'),',','.')
    ||CASE WHEN p_value<>trunc(p_value) THEN ','||rtrim(to_char(abs(p_value-trunc(p_value))*100,'FM00'),'0') ELSE '' END
$$;

CREATE FUNCTION djm.notify_pkb_label(p_pkb uuid) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT concat_ws(' · ',s.order_number,s.customer,s.plate) FROM djm.pkb_summaries s WHERE s.id=p_pkb
$$;

-- Trigger per sumber ----------------------------------------------------------------------------------------------
-- Ditunda sampai akhir transaksi (lihat trigger): total penawaran dibaca ulang setelah item dan diskon tersimpan.
CREATE FUNCTION djm.notify_quote_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_label text:=djm.notify_pkb_label(NEW.service_order_id); v_link text:='/servis/'||NEW.service_order_id; v_total numeric;
BEGIN
  IF NEW.status='pending' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    SELECT grand_total INTO v_total FROM djm.pkb_quote_reviews WHERE id=NEW.id;
    PERFORM djm.notify('owner','quote_review','Penawaran menunggu ACC',concat_ws(' · ',v_label,djm.notify_money(v_total)),
      v_link,'pkb_quote_review',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','returned') THEN
    PERFORM djm.notify_resolve('pkb_quote_review',NEW.id);
    PERFORM djm.notify('admin','quote_review_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Penawaran disetujui Owner' ELSE 'Penawaran dikembalikan Owner' END,
      concat_ws(' · ',v_label,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.grand_total) ELSE NEW.decision_note END),
      v_link,'pkb_quote_review',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION djm.notify_final_bill() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_label text:=djm.notify_pkb_label(NEW.service_order_id); v_link text:='/servis/'||NEW.service_order_id;
BEGIN
  IF NEW.status='pending' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    PERFORM djm.notify('owner','final_bill','Tagihan aktual menunggu ACC',concat_ws(' · ',v_label,djm.notify_money(NEW.grand_total)),
      v_link,'pkb_final_bill',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','returned') THEN
    PERFORM djm.notify_resolve('pkb_final_bill',NEW.id);
    PERFORM djm.notify('admin','final_bill_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Tagihan disetujui Owner' ELSE 'Tagihan dikembalikan Owner' END,
      concat_ws(' · ',v_label,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.grand_total) ELSE NEW.decision_note END),
      v_link,'pkb_final_bill',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

-- Trigger nota ditunda sampai akhir transaksi: header nota dibuat sebelum baris barang, sehingga subtotal dibaca ulang.
CREATE FUNCTION djm.notify_counter_sale() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_link text:='/kasir?tab=nota&id='||NEW.id; v_buyer text:=coalesce(NEW.buyer_name,'Pembeli umum'); v_subtotal numeric;
BEGIN
  IF TG_OP='INSERT' AND NEW.status='pending' THEN
    SELECT subtotal INTO v_subtotal FROM djm.counter_sales WHERE id=NEW.id;
    PERFORM djm.notify('owner','counter_sale','Nota penjualan menunggu ACC',concat_ws(' · ',v_buyer,djm.notify_money(v_subtotal)),
      v_link,'counter_sale',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','rejected') THEN
    PERFORM djm.notify_resolve('counter_sale',NEW.id);
    PERFORM djm.notify('admin','counter_sale_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Nota disetujui Owner, siap dibayar' ELSE 'Nota ditolak Owner' END,
      concat_ws(' · ',v_buyer,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.grand_total) ELSE NEW.decision_note END),
      v_link,'counter_sale',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION djm.notify_procurement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_number text; v_link text:='/pengadaan/'||NEW.request_id;
BEGIN
  SELECT 'PR-'||request_number INTO v_number FROM djm.procurement_requests WHERE id=NEW.request_id;
  IF NEW.status='pending' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    PERFORM djm.notify('owner','procurement','Pengadaan menunggu ACC',
      concat_ws(' · ',v_number,left(NEW.reason,120),djm.notify_money(NEW.estimated_amount)),v_link,'procurement_request',NEW.request_id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','rejected') THEN
    PERFORM djm.notify_resolve('procurement_request',NEW.request_id);
    PERFORM djm.notify('admin','procurement_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Pengadaan disetujui Owner' ELSE 'Pengadaan ditolak Owner' END,
      concat_ws(' · ',v_number,CASE WHEN NEW.status='approved' THEN 'Anggaran '||djm.notify_money(NEW.budget) ELSE NEW.decision_note END),
      v_link,'procurement_request',NEW.request_id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION djm.notify_non_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_pkb uuid; v_label text;
BEGIN
  SELECT service_order_id INTO v_pkb FROM djm.service_jobs WHERE id=NEW.job_id;
  v_label:=djm.notify_pkb_label(v_pkb);
  IF NEW.state='proposed' AND (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM 'proposed') THEN
    PERFORM djm.notify('owner','non_stock','Barang non-stok perlu ACC',concat_ws(' · ',NEW.label,v_label),
      '/persetujuan','pkb_non_stock_item',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.state='proposed' AND NEW.state IN ('authorized','cancelled') THEN
    PERFORM djm.notify_resolve('pkb_non_stock_item',NEW.id);
    PERFORM djm.notify('admin','non_stock_'||NEW.state,
      CASE NEW.state WHEN 'authorized' THEN 'Barang non-stok disetujui Owner' ELSE 'Barang non-stok dibatalkan' END,
      concat_ws(' · ',NEW.label,v_label,CASE WHEN NEW.state='authorized' THEN djm.notify_money(NEW.selling_price) END),
      '/servis/'||v_pkb,'pkb_non_stock_item',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION djm.notify_price_request() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_pkb uuid; v_label text; v_service text;
BEGIN
  SELECT service_order_id INTO v_pkb FROM djm.service_jobs WHERE id=NEW.job_id;
  SELECT name INTO v_service FROM djm.service_catalog WHERE id=NEW.service_id;
  v_label:=djm.notify_pkb_label(v_pkb);
  IF TG_OP='INSERT' AND NEW.status='pending' THEN
    PERFORM djm.notify('owner','price_request','Harga jasa perlu ditetapkan',concat_ws(' · ',v_service,v_label),
      '/persetujuan','pkb_service_price_request',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','rejected') THEN
    PERFORM djm.notify_resolve('pkb_service_price_request',NEW.id);
    PERFORM djm.notify('admin','price_request_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Harga jasa ditetapkan Owner' ELSE 'Permintaan harga jasa ditolak' END,
      concat_ws(' · ',v_service,v_label,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.price) ELSE NEW.reason END),
      '/servis/'||v_pkb,'pkb_service_price_request',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION djm.notify_sparepart() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_link text:='/lainnya/master-data/sparepart/'||NEW.id; v_label text:=concat_ws(' · ',NEW.sku,NEW.name);
BEGIN
  IF NEW.master_status='pending' AND (TG_OP='INSERT' OR OLD.master_status IS DISTINCT FROM 'pending') THEN
    PERFORM djm.notify('owner','sparepart','Sparepart baru menunggu persetujuan',v_label,v_link,'sparepart',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.master_status='pending' AND NEW.master_status IN ('active','rejected') THEN
    PERFORM djm.notify_resolve('sparepart',NEW.id);
    PERFORM djm.notify('admin','sparepart_'||NEW.master_status,
      CASE NEW.master_status WHEN 'active' THEN 'Sparepart disetujui Owner' ELSE 'Sparepart ditolak Owner' END,
      v_label,v_link,'sparepart',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER notify_quote_review AFTER INSERT OR UPDATE OF status ON djm.pkb_quote_reviews
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION djm.notify_quote_review();
CREATE TRIGGER notify_final_bill AFTER INSERT OR UPDATE OF status ON djm.pkb_final_bills
  FOR EACH ROW EXECUTE FUNCTION djm.notify_final_bill();
CREATE CONSTRAINT TRIGGER notify_counter_sale AFTER INSERT OR UPDATE OF status ON djm.counter_sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION djm.notify_counter_sale();
CREATE TRIGGER notify_procurement AFTER INSERT OR UPDATE OF status ON djm.procurement_versions
  FOR EACH ROW EXECUTE FUNCTION djm.notify_procurement();
CREATE TRIGGER notify_non_stock AFTER INSERT OR UPDATE OF state ON djm.pkb_non_stock_items
  FOR EACH ROW EXECUTE FUNCTION djm.notify_non_stock();
CREATE TRIGGER notify_price_request AFTER INSERT OR UPDATE OF status ON djm.pkb_service_price_requests
  FOR EACH ROW EXECUTE FUNCTION djm.notify_price_request();
CREATE TRIGGER notify_sparepart AFTER INSERT OR UPDATE OF master_status ON djm.spareparts
  FOR EACH ROW EXECUTE FUNCTION djm.notify_sparepart();

-- Item yang SUDAH menunggu sebelum 053 masuk sebagai notifikasi Owner (tanpa push), agar lonceng langsung lengkap.
INSERT INTO djm.notifications(recipient_role,kind,title,body,link,entity_type,entity_id,action_required,created_at)
SELECT 'owner','quote_review','Penawaran menunggu ACC',concat_ws(' · ',djm.notify_pkb_label(r.service_order_id),djm.notify_money(r.grand_total)),
  '/servis/'||r.service_order_id,'pkb_quote_review',r.id,true,r.submitted_at FROM djm.pkb_quote_reviews r WHERE r.status='pending'
UNION ALL
SELECT 'owner','final_bill','Tagihan aktual menunggu ACC',concat_ws(' · ',djm.notify_pkb_label(b.service_order_id),djm.notify_money(b.grand_total)),
  '/servis/'||b.service_order_id,'pkb_final_bill',b.id,true,b.submitted_at FROM djm.pkb_final_bills b WHERE b.status='pending'
UNION ALL
SELECT 'owner','counter_sale','Nota penjualan menunggu ACC',concat_ws(' · ',coalesce(s.buyer_name,'Pembeli umum'),djm.notify_money(s.subtotal)),
  '/kasir?tab=nota&id='||s.id,'counter_sale',s.id,true,s.created_at FROM djm.counter_sales s WHERE s.status='pending'
UNION ALL
SELECT 'owner','procurement','Pengadaan menunggu ACC',concat_ws(' · ',q.number,left(q.reason,120)),
  '/pengadaan/'||q.id,'procurement_request',q.id,true,q.created_at FROM djm.owner_inbox_procurements() q
UNION ALL
SELECT 'owner','non_stock','Barang non-stok perlu ACC',concat_ws(' · ',n.label,djm.notify_pkb_label(j.service_order_id)),
  '/persetujuan','pkb_non_stock_item',n.id,true,n.created_at
FROM djm.pkb_non_stock_items n JOIN djm.service_jobs j ON j.id=n.job_id WHERE n.state='proposed'
UNION ALL
SELECT 'owner','price_request','Harga jasa perlu ditetapkan',concat_ws(' · ',c.name,djm.notify_pkb_label(j.service_order_id)),
  '/persetujuan','pkb_service_price_request',p.id,true,p.requested_at
FROM djm.pkb_service_price_requests p JOIN djm.service_jobs j ON j.id=p.job_id JOIN djm.service_catalog c ON c.id=p.service_id
WHERE p.status='pending'
UNION ALL
SELECT 'owner','sparepart','Sparepart baru menunggu persetujuan',concat_ws(' · ',sp.sku,sp.name),
  '/lainnya/master-data/sparepart/'||sp.id,'sparepart',sp.id,true,sp.updated_at FROM djm.spareparts sp WHERE sp.master_status='pending';

-- RPC staf --------------------------------------------------------------------------------------------------------
CREATE FUNCTION public.djm_list_notifications(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_user uuid:=auth.uid();
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Batas tidak valid.' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object(
    'unread',(SELECT count(*) FROM djm.notifications n WHERE n.recipient_role=v_role AND n.actor_user_id IS DISTINCT FROM v_user
      AND n.resolved_at IS NULL AND n.created_at>clock_timestamp()-interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM djm.notification_reads r WHERE r.user_id=v_user AND r.notification_id=n.id)),
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'title',x.title,'body',x.body,'link',x.link,
      'created_at',x.created_at,'action_required',x.action_required,'resolved',x.resolved_at IS NOT NULL,'read',x.read)
      ORDER BY x.created_at DESC,x.id) FROM (
        SELECT n.*,EXISTS (SELECT 1 FROM djm.notification_reads r WHERE r.user_id=v_user AND r.notification_id=n.id) AS read
        FROM djm.notifications n WHERE n.recipient_role=v_role AND n.actor_user_id IS DISTINCT FROM v_user
        ORDER BY n.created_at DESC,n.id LIMIT p_limit) x),'[]'::jsonb));
END;
$$;

CREATE FUNCTION public.djm_notification_unread_count() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_user uuid:=auth.uid();
BEGIN
  RETURN (SELECT count(*) FROM djm.notifications n WHERE n.recipient_role=v_role AND n.actor_user_id IS DISTINCT FROM v_user
    AND n.resolved_at IS NULL AND n.created_at>clock_timestamp()-interval '30 days'
    AND NOT EXISTS (SELECT 1 FROM djm.notification_reads r WHERE r.user_id=v_user AND r.notification_id=n.id))::integer;
END;
$$;

-- p_ids NULL = tandai semua notifikasi peran ini sudah dibaca.
CREATE FUNCTION public.djm_mark_notifications_read(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_user uuid:=auth.uid(); v_count integer;
BEGIN
  IF p_ids IS NOT NULL AND cardinality(p_ids)>200 THEN RAISE EXCEPTION 'Terlalu banyak notifikasi.' USING ERRCODE='22023'; END IF;
  INSERT INTO djm.notification_reads(user_id,notification_id)
  SELECT v_user,n.id FROM djm.notifications n
  WHERE n.recipient_role=v_role AND (p_ids IS NULL OR n.id=ANY(p_ids))
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE FUNCTION public.djm_push_public_key() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT vapid_public FROM djm.push_config);
END;
$$;

CREATE FUNCTION public.djm_save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_id uuid;
BEGIN
  IF p_endpoint IS NULL OR p_endpoint !~ '^https://' OR length(p_endpoint)>1000 OR p_p256dh IS NULL OR p_p256dh !~ '^[A-Za-z0-9_-]{80,100}=*$'
    OR p_auth IS NULL OR p_auth !~ '^[A-Za-z0-9_-]{16,30}=*$' THEN
    RAISE EXCEPTION 'Langganan push tidak valid.' USING ERRCODE='22023', DETAIL='subscription_invalid';
  END IF;
  -- Endpoint milik perangkat: bila perangkat berganti akun, langganan pindah ke pengguna yang sedang masuk.
  INSERT INTO djm.push_subscriptions(user_id,endpoint,p256dh,auth_secret,user_agent)
  VALUES (auth.uid(),p_endpoint,p_p256dh,p_auth,left(p_user_agent,300))
  ON CONFLICT (endpoint) DO UPDATE SET user_id=EXCLUDED.user_id,p256dh=EXCLUDED.p256dh,auth_secret=EXCLUDED.auth_secret,
    user_agent=EXCLUDED.user_agent,failure_count=0
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id',v_id);
END;
$$;

CREATE FUNCTION public.djm_delete_push_subscription(p_endpoint text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text:=djm.require_staff(); v_count integer;
BEGIN
  DELETE FROM djm.push_subscriptions WHERE endpoint=p_endpoint AND user_id=auth.uid();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$$;

-- RPC Edge Function (service_role saja) ----------------------------------------------------------------------------
CREATE FUNCTION public.djm_push_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('public',vapid_public,'private',vapid_private,'subject',vapid_subject) FROM djm.push_config
$$;

-- Kunci dibuat sekali; panggilan berikutnya tidak menimpa dan mengembalikan kunci yang tersimpan.
CREATE FUNCTION public.djm_push_init_vapid(p_public text, p_private text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE djm.push_config SET vapid_public=p_public,vapid_private=p_private WHERE vapid_public IS NULL;
  SELECT public.djm_push_config();
$$;

-- Ambil antrean (pending, atau gagal/tersangkut dengan percobaan < 5) dan tandai sedang dikirim.
CREATE FUNCTION public.djm_push_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_result jsonb;
BEGIN
  WITH picked AS (
    SELECT d.notification_id,d.subscription_id FROM djm.push_deliveries d
    JOIN djm.notifications n ON n.id=d.notification_id
    WHERE d.attempts<5 AND n.created_at>clock_timestamp()-interval '1 day'
      AND (d.status='pending' OR (d.status IN ('failed','sending') AND d.updated_at<clock_timestamp()-interval '1 minute'))
    ORDER BY d.updated_at LIMIT least(greatest(coalesce(p_limit,50),1),200)
    FOR UPDATE OF d SKIP LOCKED
  ), claimed AS (
    UPDATE djm.push_deliveries d SET status='sending',attempts=d.attempts+1,claimed_at=clock_timestamp(),updated_at=clock_timestamp()
    FROM picked p WHERE (d.notification_id,d.subscription_id)=(p.notification_id,p.subscription_id)
    RETURNING d.notification_id,d.subscription_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('notification_id',n.id,'subscription_id',s.id,'endpoint',s.endpoint,
    'p256dh',s.p256dh,'auth',s.auth_secret,'title',n.title,'body',n.body,'link',n.link,'tag',n.entity_type||':'||n.entity_id)),'[]'::jsonb)
  INTO v_result
  FROM claimed c JOIN djm.notifications n ON n.id=c.notification_id JOIN djm.push_subscriptions s ON s.id=c.subscription_id;
  RETURN v_result;
END;
$$;

-- Hasil kirim: [{notification_id, subscription_id, ok, gone, error}]. "gone" (404/410) menghapus langganan.
CREATE FUNCTION public.djm_push_report(p_results jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_row record; v_count integer:=0;
BEGIN
  IF jsonb_typeof(p_results)<>'array' THEN RAISE EXCEPTION 'Hasil tidak valid.' USING ERRCODE='22023'; END IF;
  FOR v_row IN SELECT * FROM jsonb_to_recordset(p_results) AS x(notification_id uuid,subscription_id uuid,ok boolean,gone boolean,error text) LOOP
    IF v_row.gone THEN
      DELETE FROM djm.push_subscriptions WHERE id=v_row.subscription_id;
    ELSIF v_row.ok THEN
      UPDATE djm.push_deliveries SET status='sent',last_error=NULL,updated_at=clock_timestamp()
        WHERE notification_id=v_row.notification_id AND subscription_id=v_row.subscription_id;
      UPDATE djm.push_subscriptions SET last_success_at=clock_timestamp(),failure_count=0 WHERE id=v_row.subscription_id;
    ELSE
      UPDATE djm.push_deliveries SET status='failed',last_error=left(v_row.error,300),updated_at=clock_timestamp()
        WHERE notification_id=v_row.notification_id AND subscription_id=v_row.subscription_id;
      UPDATE djm.push_subscriptions SET failure_count=failure_count+1 WHERE id=v_row.subscription_id;
    END IF;
    v_count:=v_count+1;
  END LOOP;
  RETURN v_count;
END;
$$;

-- Kotak masuk Owner: tambah penawaran, tagihan aktual, nota penjualan, dan sparepart yang menunggu ------------------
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
    + (SELECT count(*) FROM djm.spareparts WHERE master_status='pending')::integer;
END;
$$;

-- Ringkasan item yang keputusannya dibuat di halaman masing-masing (penawaran, tagihan, nota, sparepart).
CREATE FUNCTION public.djm_owner_inbox_links() RETURNS jsonb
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
    ORDER BY 7,1 LIMIT 200) q),'[]'::jsonb);
END;
$$;

-- Hak akses -------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION djm.notify(text,text,text,text,text,text,uuid,boolean), djm.notify_resolve(text,uuid),
  djm.notify_money(numeric), djm.notify_pkb_label(uuid), djm.notify_quote_review(), djm.notify_final_bill(),
  djm.notify_counter_sale(), djm.notify_procurement(), djm.notify_non_stock(), djm.notify_price_request(), djm.notify_sparepart()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.djm_list_notifications(integer), public.djm_notification_unread_count(),
  public.djm_mark_notifications_read(uuid[]), public.djm_push_public_key(), public.djm_save_push_subscription(text,text,text,text),
  public.djm_delete_push_subscription(text), public.djm_owner_inbox_links(), public.djm_push_config(),
  public.djm_push_init_vapid(text,text), public.djm_push_claim(integer), public.djm_push_report(jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_notifications(integer), public.djm_notification_unread_count(),
  public.djm_mark_notifications_read(uuid[]), public.djm_push_public_key(), public.djm_save_push_subscription(text,text,text,text),
  public.djm_delete_push_subscription(text), public.djm_owner_inbox_links() TO authenticated;
GRANT EXECUTE ON FUNCTION public.djm_push_config(), public.djm_push_init_vapid(text,text), public.djm_push_claim(integer),
  public.djm_push_report(jsonb) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
