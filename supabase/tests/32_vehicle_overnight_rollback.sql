-- PKB sintetis hanya di transaksi ini, tanpa mengubah PKB atau histori yang sudah ada.
\set ON_ERROR_STOP on
SELECT gen_random_uuid() AS probe_pkb \gset
BEGIN READ WRITE;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
SELECT set_config('djm_probe.pkb', :'probe_pkb', true) IS NOT NULL AS probe_ready,
  set_config('djm_probe.owner',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),true) IS NOT NULL AS owner_ready,
  set_config('djm_probe.admin',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),true) IS NOT NULL AS admin_ready;
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id)
SELECT :'probe_pkb','TEST-ROLLBACK-'||:'probe_pkb',customer_id,vehicle_id
FROM djm.service_orders ORDER BY id LIMIT 1;
SET LOCAL ROLE authenticated;
DO $$
DECLARE pkb uuid := current_setting('djm_probe.pkb')::uuid;
  req uuid := gen_random_uuid(); result jsonb; saved jsonb;
  dropoff constant timestamptz := '2026-11-23T02:00:00Z';
  pickup constant timestamptz := '2026-11-23T08:00:00Z';
BEGIN
  PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.owner'),true);
  result := public.djm_get_vehicle_overnight(pkb);
  IF result->>'status' IS DISTINCT FROM 'undecided' OR result->'letter' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Rencana awal seharusnya belum dipastikan';
  END IF;
  saved := public.djm_save_vehicle_overnight(pkb,req,0,0,'overnight');
  IF saved IS DISTINCT FROM public.djm_save_vehicle_overnight(pkb,req,0,0,'overnight')
    OR public.djm_get_vehicle_overnight(pkb)->'letter' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Replay berubah atau surat tersedia sebelum titip aktual';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.admin'),true);
  PERFORM public.djm_record_vehicle_custody(pkb,gen_random_uuid(),0,'left',NULL,NULL,NULL);
  IF public.djm_get_vehicle_overnight(pkb)->'letter' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Surat tersedia sebelum waktu titip aktual dicatat';
  END IF;
  PERFORM public.djm_record_vehicle_custody(pkb,gen_random_uuid(),1,'left',dropoff,NULL,NULL);
  result := public.djm_get_vehicle_overnight(pkb);
  IF (result->'letter'->>'actual_at')::timestamptz IS DISTINCT FROM dropoff
    OR nullif(result->'letter'->>'staff','') IS NULL OR result->>'status' IS DISTINCT FROM 'overnight' THEN
    RAISE EXCEPTION 'Isi dan syarat penerbitan surat tidak sesuai';
  END IF;
  BEGIN
    PERFORM public.djm_save_vehicle_overnight(pkb,gen_random_uuid(),1,1,'take_home');
    RAISE EXCEPTION 'Versi titip kedaluwarsa diterima';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  PERFORM public.djm_record_vehicle_custody(pkb,gen_random_uuid(),2,'picked_up',pickup,NULL,NULL);
  result := public.djm_get_vehicle_overnight(pkb);
  IF result->'letter' IS DISTINCT FROM 'null'::jsonb OR result->>'reconfirm' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Pengambilan tidak menutup kelayakan surat';
  END IF;
  PERFORM public.djm_save_vehicle_overnight(pkb,gen_random_uuid(),1,3,'take_home');
  IF public.djm_get_vehicle_overnight(pkb)->>'status' IS DISTINCT FROM 'take_home'
    OR public.djm_get_service_order(pkb)->>'status' IS DISTINCT FROM 'received'
    OR jsonb_array_length(public.djm_get_workshop_context(pkb)->'custody_history')<>3 THEN
    RAISE EXCEPTION 'Rencana mengubah status PKB atau histori aktual';
  END IF;
END $$;
ROLLBACK;
SELECT NOT EXISTS(SELECT FROM djm.service_orders WHERE id=:'probe_pkb')
  AND NOT EXISTS(SELECT FROM djm.vehicle_overnight_events WHERE service_order_id=:'probe_pkb')
  AND NOT EXISTS(SELECT FROM djm.vehicle_custody_events WHERE service_order_id=:'probe_pkb') AS probe_rolled_back \gset
\if :probe_rolled_back
SELECT 'PASS Owner/Admin, eligibility Surat Inap, histori aktual dan rollback';
\else
DO $$ BEGIN RAISE EXCEPTION 'Probe masih tersimpan'; END $$;
\endif
