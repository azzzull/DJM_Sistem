\set ON_ERROR_STOP on
DO $$
BEGIN
  IF current_setting('djm_test.inv01',true) IS DISTINCT FROM 'fixture'
    OR NOT coalesce(inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),false) THEN
    RAISE EXCEPTION 'Workshop record tests require a dedicated loopback fixture';
  END IF;
END $$;
\ir ../migrations/20261125002700_027_unified_workshop_record.sql
BEGIN;
CREATE FUNCTION pg_temp.workshop_jpeg() RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q=='::text $$;

INSERT INTO djm.mechanics(id,name,is_active) VALUES
  (pg_temp.inv_id(80),'A mekanik',true),(pg_temp.inv_id(81),'B mekanik',true),(pg_temp.inv_id(82),'Mekanik nonaktif',false);
INSERT INTO djm.vehicles(id,current_plate) VALUES(pg_temp.inv_id(84),'B 2501 AB');
INSERT INTO djm.service_orders(id,order_number,customer_id,vehicle_id)
VALUES(pg_temp.inv_id(85),'PKB-REC027',pg_temp.inv_id(10),pg_temp.inv_id(84));
INSERT INTO djm.diagnoses(id,service_order_id,findings,recorded_by)
VALUES(pg_temp.inv_id(86),pg_temp.inv_id(12),'Catatan sebelum 027',pg_temp.inv_id(1));

CREATE FUNCTION pg_temp.fail_last_workshop_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('djm_test.fail_workshop_record',true)='on' AND NEW.position=2 THEN
    RAISE EXCEPTION 'Test failure after diagnosis and second job' USING ERRCODE='P9999';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER test_atomic_027 BEFORE INSERT ON djm.workshop_record_items
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_last_workshop_item();

DO $$
DECLARE relation regclass; signature regprocedure;
BEGIN
  FOREACH relation IN ARRAY ARRAY['djm.workshop_records'::regclass,'djm.workshop_record_items'::regclass,
      'djm.workshop_record_photos'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=relation) OR EXISTS(SELECT FROM pg_policy WHERE polrelid=relation)
      OR has_any_column_privilege('authenticated',relation,'SELECT,INSERT,UPDATE')
      OR has_any_column_privilege('anon',relation,'SELECT,INSERT,UPDATE')
      OR has_table_privilege('authenticated',relation,'DELETE,TRUNCATE')
      OR has_table_privilege('anon',relation,'DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'Workshop table ACL or RLS mismatch: %',relation;
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY[
      'public.djm_save_workshop_record(uuid,uuid,text,uuid,integer,text,text,uuid[],text[],text[])'::regprocedure,
      'public.djm_list_workshop_records(uuid,integer,integer)'::regprocedure,'public.djm_get_workshop_photo(uuid,uuid)'::regprocedure] LOOP
    IF NOT has_function_privilege('authenticated',signature,'EXECUTE') OR has_function_privilege('anon',signature,'EXECUTE')
      OR NOT (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid=signature) THEN
      RAISE EXCEPTION 'Workshop function ACL mismatch: %',signature;
    END IF;
  END LOOP;
END $$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_workshop_records(NULL,0,0)','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_workshop_photo(NULL,NULL)','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_workshop_record(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)','42501');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000003';
SELECT pg_temp.expect_inv_error('SELECT public.djm_get_workshop_photo(NULL,NULL)','42501');
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000004';
SELECT pg_temp.expect_inv_error('SELECT public.djm_list_workshop_records(NULL,0,0)','42501');
SELECT pg_temp.expect_inv_error('SELECT public.djm_save_workshop_record(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)','42501');
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000002';
DO $$
DECLARE pkb uuid := pg_temp.inv_id(12); direct_pkb uuid := pg_temp.inv_id(85); result jsonb;
  saved jsonb; entry jsonb; photo uuid; jpg text := pg_temp.workshop_jpeg();
  mechanics uuid[] := ARRAY[pg_temp.inv_id(80),pg_temp.inv_id(81)];
  items text[] := ARRAY['Ganti long tie rod kanan','Ganti bushing stabilizer kiri'];
BEGIN
  result := public.djm_list_workshop_records(pkb,0,0);
  IF result->'records'->0->>'source' IS DISTINCT FROM 'legacy'
    OR result->'records'->0->>'findings' IS DISTINCT FROM 'Catatan sebelum 027' THEN
    RAISE EXCEPTION 'Historical diagnosis was hidden';
  END IF;
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_workshop_record(pg_temp.inv_id(12),pg_temp.inv_id(90),''inspection'',NULL,NULL,''Temuan'',NULL,
      ARRAY[pg_temp.inv_id(82)],ARRAY[]::text[],ARRAY[]::text[])','23514');
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_workshop_record(pg_temp.inv_id(12),pg_temp.inv_id(90),''inspection'',NULL,NULL,''Temuan'',NULL,
      ARRAY[pg_temp.inv_id(80)],ARRAY[]::text[],ARRAY[''invalid''])','22023');
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_workshop_record(pg_temp.inv_id(85),pg_temp.inv_id(91),''direct_request'',NULL,NULL,''Temuan palsu'',NULL,
      ARRAY[]::uuid[],ARRAY[''Servis''],ARRAY[]::text[])','22023');
  PERFORM set_config('djm_test.fail_workshop_record','on',true);
  BEGIN
    PERFORM public.djm_save_workshop_record(pkb,pg_temp.inv_id(90),'inspection',NULL,NULL,'Roda kanan longgar',
      'Tie rod aus',mechanics,items,ARRAY[jpg,jpg]);
    RAISE EXCEPTION 'Synthetic failure bypassed';
  EXCEPTION WHEN SQLSTATE 'P9999' THEN NULL; END;
  result := public.djm_list_workshop_records(pkb,0,0);
  IF jsonb_array_length(result->'records')<>1 OR jsonb_array_length(result->'items')<>0
    OR public.djm_get_service_order(pkb)->>'status' IS DISTINCT FROM 'received'
    OR public.djm_get_workshop_context(pkb)->'inspection' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Partial workshop save survived rollback';
  END IF;
  PERFORM set_config('djm_test.fail_workshop_record','off',true);
  saved := public.djm_save_workshop_record(pkb,pg_temp.inv_id(90),'inspection',NULL,NULL,'Roda kanan longgar',
    'Tie rod aus',mechanics,items,ARRAY[jpg,jpg]);
  IF saved IS DISTINCT FROM public.djm_save_workshop_record(pkb,pg_temp.inv_id(90),'inspection',NULL,NULL,'Roda kanan longgar',
      'Tie rod aus',ARRAY[mechanics[2],mechanics[1]],items,ARRAY[jpg,jpg]) THEN
    RAISE EXCEPTION 'Retry changed record or recommendation IDs';
  END IF;
  PERFORM pg_temp.expect_inv_error(
    'SELECT public.djm_save_workshop_record(pg_temp.inv_id(12),pg_temp.inv_id(92),''inspection'',NULL,NULL,''Temuan'',NULL,
      ARRAY[pg_temp.inv_id(80)],ARRAY[]::text[],ARRAY[]::text[])','40001');
  result := public.djm_list_workshop_records(pkb,0,0);
  entry := result->'records'->0;
  IF jsonb_array_length(result->'records')<>2 OR jsonb_array_length(result->'items')<>2
    OR jsonb_array_length(result->'linked_job_ids')<>2 OR result::text LIKE '%'||jpg||'%'
    OR entry->>'actor_name' IS DISTINCT FROM 'Admin fixture' OR entry->>'source' IS DISTINCT FROM 'inspection'
    OR entry->>'suspected_components' IS DISTINCT FROM 'Tie rod aus' OR entry->>'findings' IS DISTINCT FROM 'Roda kanan longgar'
    OR jsonb_array_length(entry->'photos')<>2 OR entry->'photos'->0=entry->'photos'->1 OR jsonb_array_length(entry->'mechanics')<>2
    OR entry->'items'->0->>'id' IS DISTINCT FROM saved->'job_ids'->>0
    OR entry->'items'->1->>'id' IS DISTINCT FROM saved->'job_ids'->>1
    OR entry->'items'->0->>'description' IS DISTINCT FROM items[1]
    OR entry->'items'->1->>'description' IS DISTINCT FROM items[2]
    OR entry->'items'->0->>'needs_estimate' IS DISTINCT FROM 'true'
    OR result->'items'->0->>'start_block' IS DISTINCT FROM 'approval_required' THEN
    RAISE EXCEPTION 'Record projections, recommendation identity or metadata mismatch';
  END IF;
  photo := (entry->'photos'->>0)::uuid;
  IF public.djm_get_workshop_photo(pkb,photo)->>'jpeg' IS DISTINCT FROM jpg
    OR public.djm_get_workshop_photo(pkb,(entry->'photos'->>1)::uuid)->>'jpeg' IS DISTINCT FROM jpg THEN
    RAISE EXCEPTION 'Authorized photo bytes changed';
  END IF;
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_get_workshop_photo(%L,%L)',direct_pkb,photo),'P0002');
  PERFORM pg_temp.expect_inv_error(format('SELECT public.djm_save_service_job(%L,pg_temp.inv_id(93),%L,%L,1,NULL,NULL,NULL)',
      pkb,'start',entry->'items'->0->>'id'),'23514');
END $$;
SET LOCAL request.jwt.claim.sub='02400000-0000-4000-a000-000000000001';
DO $$
DECLARE pkb uuid := pg_temp.inv_id(85); entry jsonb;
BEGIN
  PERFORM public.djm_save_workshop_record(pkb,pg_temp.inv_id(91),'direct_request',NULL,NULL,NULL,NULL,
    ARRAY[]::uuid[],ARRAY['Ganti shock absorber belakang'],ARRAY[]::text[]);
  entry := public.djm_list_workshop_records(pkb,0,0)->'records'->0;
  IF entry->>'source' IS DISTINCT FROM 'direct_request' OR entry->>'actor_name' IS DISTINCT FROM 'Owner fixture'
    OR entry->'mechanics' IS DISTINCT FROM '[]'::jsonb OR entry->'findings' IS DISTINCT FROM 'null'::jsonb
    OR entry->'photos' IS DISTINCT FROM '[]'::jsonb OR entry->'items'->0->>'description' IS DISTINCT FROM 'Ganti shock absorber belakang'
    OR public.djm_get_service_order(pkb)->>'status' IS DISTINCT FROM 'received'
    OR public.djm_get_workshop_context(pkb)->'inspection' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Direct request created an inspection or advanced service status';
  END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM djm.audit_logs WHERE action='workshop_record_saved')<>2
    OR (SELECT count(*) FROM djm.workshop_records WHERE source='inspection' AND actor_user_id=pg_temp.inv_id(2))<>1
    OR (SELECT count(*) FROM djm.workshop_record_photos)<>2
    OR (SELECT count(*) FROM djm.workshop_record_items)<>3
    OR EXISTS (SELECT FROM djm.service_jobs WHERE status<>'planned' OR estimate_line_id IS NOT NULL)
    OR EXISTS (SELECT FROM djm.stock_movements) THEN
    RAISE EXCEPTION 'Audit, idempotency, approval or stock side effects mismatch';
  END IF;
END $$;
SELECT pg_temp.expect_inv_error('UPDATE djm.workshop_record_photos SET jpeg=jpeg','55000');
ROLLBACK;
SELECT 'PASS record atomic, retry, mechanics, multi-photo, direct request, audit and FR-04 027';
