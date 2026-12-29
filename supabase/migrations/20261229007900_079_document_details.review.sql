-- KANDIDAT 079 · Rekening, telepon bengkel, KM, dan telepon pelanggan untuk dokumen.
-- STATUS: kandidat. Belum diterapkan ke database mana pun. Bergantung pada 031, 051, dan 074.
-- Jangan dijalankan ke Supabase produksi tanpa izin eksplisit. Additive: dua kolom baru, kosong sampai Owner mengisinya.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE djm.workshop_settings ADD COLUMN phone text CHECK (length(phone)<=60), ADD COLUMN payment_info text CHECK (length(payment_info)<=500);

CREATE OR REPLACE FUNCTION public.djm_get_workshop_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT jsonb_build_object('skip_owner_approval',skip_owner_approval,'phone',phone,'payment_info',payment_info) FROM djm.workshop_settings);
END;
$$;

CREATE FUNCTION public.djm_set_workshop_document_details(p_phone text,p_payment_info text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_before djm.workshop_settings; v_phone text:=nullif(btrim(p_phone),''); v_info text:=nullif(btrim(p_payment_info,E' \n\r\t'),'');
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  IF length(v_phone)>60 OR length(v_info)>500 THEN RAISE EXCEPTION 'Telepon maksimal 60 dan rekening 500 karakter.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_before FROM djm.workshop_settings FOR UPDATE;
  IF (v_before.phone,v_before.payment_info) IS DISTINCT FROM (v_phone,v_info) THEN
    UPDATE djm.workshop_settings SET phone=v_phone,payment_info=v_info,updated_by=auth.uid(),updated_at=clock_timestamp() WHERE singleton;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,before_data,after_data)
    VALUES(auth.uid(),'workshop_document_details','workshop_settings',jsonb_build_object('phone',v_before.phone,'payment_info',v_before.payment_info),
      jsonb_build_object('phone',v_phone,'payment_info',v_info));
  END IF;
  RETURN public.djm_get_workshop_settings();
END;
$$;

DO $patch$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.djm_get_service_order(uuid)','''odometer_km'', s.odometer_km,',
     '''odometer_km'', s.odometer_km, ''customer_phone'', (SELECT coalesce(nullif(btrim(c.whatsapp_phone),''''),nullif(btrim(c.phone),'''')) FROM djm.customers c WHERE c.id=s.customer_id),'),
    ('public.djm_get_pkb_cashier(uuid)','''checked_in_at'',p.checked_in_at) INTO v_result',
     '''checked_in_at'',p.checked_in_at)||(SELECT jsonb_build_object(''odometer_km'',s.odometer_km,''customer_phone'',coalesce(nullif(btrim(c.whatsapp_phone),''''),nullif(btrim(c.phone),'''')))
    FROM djm.service_orders s JOIN djm.customers c ON c.id=s.customer_id WHERE s.id=p.id) INTO v_result')
  ) x(fungsi,lama,baru) LOOP
    v_def:=pg_get_functiondef(v.fungsi::regprocedure);
    IF (length(v_def)-length(replace(v_def,v.lama,'')))/length(v.lama)<>1 THEN RAISE EXCEPTION 'Isi % tidak sesuai',v.fungsi; END IF;
    EXECUTE replace(v_def,v.lama,v.baru);
  END LOOP;
END;
$patch$;

REVOKE ALL ON FUNCTION public.djm_set_workshop_document_details(text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.djm_set_workshop_document_details(text,text) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
