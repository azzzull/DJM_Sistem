-- Run by a database reviewer. Returns booleans and signatures only, without customer data.
WITH baseline(signature) AS (VALUES
  ('djm.require_staff(text[])'), ('public.djm_my_profile()'),
  ('public.djm_list_customer_vehicles(uuid)'), ('public.djm_list_vehicle_catalog()'),
  ('public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)')
), customer_api(signature) AS (VALUES
  ('public.djm_search_customers(text,integer,integer)'), ('public.djm_get_customer_detail(uuid)'),
  ('public.djm_find_customer_candidates(text,text,text,uuid)'), ('public.djm_create_customer(uuid,text,text,text,text,text)'),
  ('public.djm_update_customer(uuid,integer,text,text,text,text,text)'), ('public.djm_deactivate_customer(uuid,integer,text)')
)
SELECT 'baseline' AS area, signature, to_regprocedure(signature) IS NOT NULL AS present,
  has_function_privilege('anon',to_regprocedure(signature),'EXECUTE') AS anon_execute,
  has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE') AS authenticated_execute
FROM baseline
UNION ALL
SELECT 'customer', signature, to_regprocedure(signature) IS NOT NULL,
  has_function_privilege('anon',to_regprocedure(signature),'EXECUTE'),
  has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE')
FROM customer_api
ORDER BY area, signature;

SELECT
  to_regclass('djm.customers') IS NOT NULL AND to_regclass('djm.command_requests') IS NOT NULL
    AND to_regclass('djm.audit_logs') IS NOT NULL AS customer_tables_present,
  (SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('djm.customers')) AS customers_rls,
  has_schema_privilege('anon',to_regnamespace('djm'),'USAGE') AS anon_djm_usage,
  has_schema_privilege('authenticated',to_regnamespace('djm'),'USAGE') AS authenticated_djm_usage,
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='djm' AND table_name='customers'
    AND column_name='row_version') AS customer_version_installed,
  current_setting('transaction_isolation') AS transaction_isolation,
  current_setting('pgrst.db_schemas',true) AS data_api_schemas_if_set;
