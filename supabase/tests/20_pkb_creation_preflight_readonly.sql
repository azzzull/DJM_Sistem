-- Run before promotion/deployment. The SQL reads only catalog, ACL and counts.
SELECT
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.djm_get_vehicle_detail(uuid)')),
    'latest_oil_change') > 0 AS oil_014,
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.djm_get_vehicle_detail(uuid)')),
    'next_oil_reminder') > 0 AS reminder_014,
  pg_catalog.to_regprocedure('public.djm_list_mechanics(text,text,integer,integer)') IS NOT NULL AS mechanics_015,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'djm.mechanic_assignments'::regclass
      AND tgname = 'djm_active_mechanic_assignment' AND tgenabled IN ('O','A')
  ) AS mechanic_guard_015,
  NOT pg_catalog.has_schema_privilege('authenticated','djm','USAGE') AS internal_closed,
  NOT pg_catalog.has_table_privilege('authenticated','djm.service_orders','INSERT,UPDATE,DELETE') AS client_write_denied,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pgcrypto'
      AND pg_catalog.to_regprocedure(pg_catalog.format('%I.gen_random_bytes(integer)', n.nspname)) IS NOT NULL
  ) AS crypto_available,
  pg_catalog.to_regprocedure('public.djm_create_service_order(uuid,uuid,uuid,timestamptz,integer,text,text,boolean,uuid[],text[])') IS NULL
    AND pg_catalog.to_regprocedure('public.djm_get_service_order(uuid)') IS NULL
    AND pg_catalog.to_regprocedure('public.djm_list_pkb(text,text,integer,integer)') IS NULL
    AND pg_catalog.to_regclass('djm.pkb_number_seq') IS NULL
    AND pg_catalog.to_regprocedure('djm.generate_pkb_number()') IS NULL
    AND pg_catalog.to_regclass('djm.pkb_summaries') IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'djm.service_orders'::regclass
        AND tgname IN ('protect_service_order_number', 'retain_service_order_numbers')
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = 'djm.service_orders'::regclass AND NOT attisdropped
        AND attname IN ('handover_requested','entrusted_items')
    ) AS candidate_absent,
  (SELECT pg_catalog.count(*) FROM djm.service_orders WHERE order_number ~ '^PKB-[A-HJ-NP-Z2-9]{8}$') AS matching_format_count;
