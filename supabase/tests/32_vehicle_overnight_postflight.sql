-- Cek katalog dan role setelah 025. Tidak menampilkan identitas atau data pelanggan.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$
DECLARE rel constant regclass := 'djm.vehicle_overnight_events'::regclass;
  client text; signature regprocedure;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=rel)
    OR EXISTS(SELECT FROM pg_policy WHERE polrelid=rel)
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid=rel AND tgname='vehicle_overnight_events_immutable' AND tgenabled='O') THEN
    RAISE EXCEPTION 'Batas histori atau RLS rencana menginap tidak sesuai';
  END IF;
  FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(client,'djm','USAGE') OR has_any_column_privilege(client,rel,'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_table_privilege(client,rel,'DELETE,TRUNCATE,TRIGGER') THEN
      RAISE EXCEPTION 'Akses langsung ke rencana menginap tersedia untuk klien';
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
    'public.djm_get_vehicle_overnight(uuid)'::regprocedure,
    'public.djm_save_vehicle_overnight(uuid,uuid,integer,integer,text)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE') OR NOT has_function_privilege('authenticated',signature,'EXECUTE')
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=signature AND prosecdef AND 'search_path=""'=ANY(proconfig)) THEN
      RAISE EXCEPTION 'Batas RPC rencana menginap tidak sesuai';
    END IF;
  END LOOP;
END $$;

SELECT set_config('djm_probe.owner',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),true) IS NOT NULL AS owner_ready,
  set_config('djm_probe.admin',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),true) IS NOT NULL AS admin_ready,
  set_config('djm_probe.pkb',(SELECT id::text FROM djm.service_orders ORDER BY id LIMIT 1),true) IS NOT NULL AS pkb_ready;
SET LOCAL ROLE authenticated;
DO $$
DECLARE role_name text; plan jsonb; pkb jsonb; customer jsonb;
  pkb_id uuid := current_setting('djm_probe.pkb')::uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
  BEGIN
    PERFORM public.djm_get_vehicle_overnight(pkb_id);
    RAISE EXCEPTION 'Profil nonstaf dapat membaca rencana';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.djm_save_vehicle_overnight(pkb_id,gen_random_uuid(),0,0,'overnight');
    RAISE EXCEPTION 'Profil nonstaf dapat menyimpan rencana';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOREACH role_name IN ARRAY ARRAY['owner','admin'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Konteks staf tidak tersedia'; END IF;
    plan := public.djm_get_vehicle_overnight(pkb_id);
    pkb := public.djm_get_service_order(pkb_id);
    customer := public.djm_get_customer_detail((pkb->>'customer_id')::uuid);
    IF plan->>'pkb_id' IS DISTINCT FROM pkb_id::text
      OR NOT coalesce(plan->>'status' IN ('undecided','overnight','take_home'),false)
      OR NOT (plan ? 'letter' AND plan ? 'custody_version' AND plan ? 'reconfirm')
      OR pkb->>'id' IS DISTINCT FROM pkb_id::text OR nullif(pkb->>'order_number','') IS NULL
      OR NOT (pkb ? 'plate' AND pkb ? 'vehicle' AND pkb ? 'entrusted_items')
      OR customer->>'id' IS DISTINCT FROM pkb->>'customer_id' THEN
      RAISE EXCEPTION 'Kontrak rencana atau sumber data surat tidak sesuai';
    END IF;
  END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS batas API 025 dan kontrak sumber data Surat Inap';
