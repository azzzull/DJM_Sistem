-- KANDIDAT 074 · Pengaturan Owner: selesaikan tagihan tanpa ACC Owner.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 052, 053, 060, 062, 071.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Nilai awal mati, jadi perilaku tidak berubah sampai Owner menyalakan.
--
-- Saat menyala, Admin boleh memutuskan penawaran, tagihan aktual, dan nota langsung beserta diskonnya. Setiap keputusan Admin
-- tercatat atas namanya dan Owner diberi tahu. Pembatalan nota/PKB, harga Master, dan laporan tetap khusus Owner.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE djm.workshop_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  skip_owner_approval boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO djm.workshop_settings DEFAULT VALUES;
ALTER TABLE djm.workshop_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.workshop_settings FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION djm.can_approve(p_role text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_role='owner' OR (p_role='admin' AND (SELECT skip_owner_approval FROM djm.workshop_settings))
$$;

CREATE FUNCTION public.djm_get_workshop_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT jsonb_build_object('skip_owner_approval',skip_owner_approval) FROM djm.workshop_settings);
END;
$$;

CREATE FUNCTION public.djm_set_owner_approval_skip(p_on boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_before boolean;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF p_on IS NULL THEN RAISE EXCEPTION 'Nilai wajib diisi.' USING ERRCODE='22023'; END IF;
  SELECT skip_owner_approval INTO v_before FROM djm.workshop_settings FOR UPDATE;
  IF v_before<>p_on THEN
    UPDATE djm.workshop_settings SET skip_owner_approval=p_on,updated_by=auth.uid(),updated_at=clock_timestamp();
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,before_data,after_data)
    VALUES(auth.uid(),'owner_approval_skip_setting','workshop_settings',jsonb_build_object('skip_owner_approval',v_before),
      jsonb_build_object('skip_owner_approval',p_on));
  END IF;
  RETURN jsonb_build_object('skip_owner_approval',p_on);
END;
$$;

-- Hanya syarat perannya yang diganti; isi fungsi lain tetap. Berhenti bila teks yang dicari tidak ada tepat satu kali.
DO $patch$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.djm_decide_pkb_final_bill(uuid,uuid,uuid,text,jsonb,text,numeric,text)','djm.require_staff() <> ''owner''','NOT djm.can_approve(djm.require_staff())'),
    ('public.djm_decide_pkb_quote_review(uuid,uuid,uuid,text,jsonb,text,numeric,text,uuid[])','djm.require_staff() <> ''owner''','NOT djm.can_approve(djm.require_staff())'),
    ('public.djm_decide_counter_sale(uuid,uuid,text,text,jsonb,text,numeric)','v_role<>''owner''','NOT djm.can_approve(v_role)'),
    ('public.djm_submit_pkb_quote_review(uuid,uuid,uuid[])','v_role=''owner''','djm.can_approve(v_role)'),
    ('public.djm_get_pkb_final_bill(uuid)','v_role=''owner''','djm.can_approve(v_role)'),
    ('public.djm_get_pkb_quote_review(uuid)','v_role=''owner''','djm.can_approve(v_role)'),
    ('public.djm_get_counter_sale(uuid)','v_role=''owner''','djm.can_approve(v_role)'),
    ('public.djm_list_counter_sales(text,text,integer,integer)','v_role=''owner''','djm.can_approve(v_role)')
  ) x(fn,lama,baru) LOOP
    v_def:=pg_get_functiondef(v.fn::regprocedure);
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi % tidak sesuai.',v.fn; END IF;
    EXECUTE replace(v_def,v.lama,v.baru);
  END LOOP;
END;
$patch$;

-- Pemberitahuan: permintaan ACC tidak dikirim saat mode menyala, dan keputusan Admin dikabarkan ke Owner.
CREATE FUNCTION djm.notify_admin_decision(p_kind text,p_title text,p_label text,p_total numeric,p_discount numeric,p_note text,p_link text,p_entity text,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM djm.staff_profiles WHERE user_id=auth.uid() AND role='admin') THEN RETURN false; END IF;
  PERFORM djm.notify('owner',p_kind,p_title,concat_ws(' · ',p_label,djm.notify_money(p_total),
    CASE WHEN p_discount>0 THEN 'diskon '||djm.notify_money(p_discount) END,p_note),p_link,p_entity,p_id,false);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION djm.notify_quote_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_label text:=djm.notify_pkb_label(NEW.service_order_id); v_link text:='/servis/'||NEW.service_order_id; v_total numeric;
BEGIN
  IF NEW.status='pending' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    IF djm.can_approve('admin') THEN RETURN NULL; END IF;
    SELECT grand_total INTO v_total FROM djm.pkb_quote_reviews WHERE id=NEW.id;
    PERFORM djm.notify('owner','quote_review','Penawaran menunggu ACC',concat_ws(' · ',v_label,djm.notify_money(v_total)),
      v_link,'pkb_quote_review',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','returned') THEN
    PERFORM djm.notify_resolve('pkb_quote_review',NEW.id);
    IF djm.notify_admin_decision('quote_review_by_admin',CASE NEW.status WHEN 'approved' THEN 'Penawaran disetujui Admin tanpa ACC' ELSE 'Penawaran dikembalikan Admin' END,
      v_label,NEW.grand_total,NEW.discount_amount,NEW.decision_note,v_link,'pkb_quote_review',NEW.id) THEN RETURN NULL; END IF;
    PERFORM djm.notify('admin','quote_review_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Penawaran disetujui Owner' ELSE 'Penawaran dikembalikan Owner' END,
      concat_ws(' · ',v_label,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.grand_total) ELSE NEW.decision_note END),
      v_link,'pkb_quote_review',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION djm.notify_final_bill() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_label text:=djm.notify_pkb_label(NEW.service_order_id); v_link text:='/servis/'||NEW.service_order_id;
BEGIN
  IF NEW.status='pending' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
    IF djm.can_approve('admin') THEN RETURN NULL; END IF;
    PERFORM djm.notify('owner','final_bill','Tagihan aktual menunggu ACC',concat_ws(' · ',v_label,djm.notify_money(NEW.grand_total)),
      v_link,'pkb_final_bill',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','returned') THEN
    PERFORM djm.notify_resolve('pkb_final_bill',NEW.id);
    IF djm.notify_admin_decision('final_bill_by_admin',CASE NEW.status WHEN 'approved' THEN 'Tagihan diselesaikan Admin tanpa ACC' ELSE 'Tagihan dikembalikan Admin' END,
      v_label,NEW.grand_total,NEW.line_discount_amount+NEW.order_discount_amount,NEW.decision_note,v_link,'pkb_final_bill',NEW.id) THEN RETURN NULL; END IF;
    PERFORM djm.notify('admin','final_bill_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Tagihan disetujui Owner' ELSE 'Tagihan dikembalikan Owner' END,
      concat_ws(' · ',v_label,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.grand_total) ELSE NEW.decision_note END),
      v_link,'pkb_final_bill',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION djm.notify_counter_sale() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_link text:='/kasir?tab=nota&id='||NEW.id; v_buyer text:=coalesce(NEW.buyer_name,'Pembeli umum'); v_subtotal numeric;
BEGIN
  IF TG_OP='INSERT' AND NEW.status='pending' THEN
    IF djm.can_approve('admin') THEN RETURN NULL; END IF;
    SELECT subtotal INTO v_subtotal FROM djm.counter_sales WHERE id=NEW.id;
    PERFORM djm.notify('owner','counter_sale','Nota penjualan menunggu ACC',concat_ws(' · ',v_buyer,djm.notify_money(v_subtotal)),
      v_link,'counter_sale',NEW.id,true);
  ELSIF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status IN ('approved','rejected') THEN
    PERFORM djm.notify_resolve('counter_sale',NEW.id);
    IF djm.notify_admin_decision('counter_sale_by_admin',CASE NEW.status WHEN 'approved' THEN 'Nota disetujui Admin tanpa ACC' ELSE 'Nota ditolak Admin' END,
      v_buyer,NEW.grand_total,NEW.line_discount_amount+NEW.order_discount_amount,NEW.decision_note,v_link,'counter_sale',NEW.id) THEN RETURN NULL; END IF;
    PERFORM djm.notify('admin','counter_sale_'||NEW.status,
      CASE NEW.status WHEN 'approved' THEN 'Nota disetujui Owner, siap dibayar' ELSE 'Nota ditolak Owner' END,
      concat_ws(' · ',v_buyer,CASE WHEN NEW.status='approved' THEN djm.notify_money(NEW.grand_total) ELSE NEW.decision_note END),
      v_link,'counter_sale',NEW.id,false);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION djm.can_approve(text),djm.notify_admin_decision(text,text,text,numeric,numeric,text,text,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.djm_get_workshop_settings(),public.djm_set_owner_approval_skip(boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_get_workshop_settings(),public.djm_set_owner_approval_skip(boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
