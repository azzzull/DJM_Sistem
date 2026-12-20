\set ON_ERROR_STOP on
SELECT pg_temp.check(current_setting('djm_test.inv01',true)='fixture'
  AND inet_server_addr() IN ('127.0.0.1'::inet,'::1'::inet),'Gunakan fixture loopback');
\ir ../migrations/20261210004300_043_pkb_completion_stock.sql

BEGIN;
SELECT pg_temp.check(NOT has_function_privilege('anon',
  'public.djm_complete_pkb_job(uuid,uuid,uuid,integer,uuid,text,jsonb)','execute')
  AND NOT has_function_privilege('service_role',
  'public.djm_complete_pkb_job(uuid,uuid,uuid,integer,uuid,text,jsonb)','execute'),'Completion RPC grant leaked');
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('finish_job',public.djm_save_workshop_record(pg_temp.id(10),pg_temp.id(501),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Pekerjaan dengan pemakaian aktual'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.put('finish_quote',pg_temp.quote(502,'finish_job',1,NULL,jsonb_build_array(
  pg_temp.line('labor',23,1,7500),
  pg_temp.line('part',20,4,1000)||'{"fitment_confirmed":true}',
  pg_temp.line('part',21,3,2000)||'{"fitment_confirmed":true}',
  pg_temp.line('part',22,1,3000)||'{"fitment_confirmed":true}'))->>'id');
RESET ROLE;
SELECT pg_temp.put('finish_labor',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('finish_quote') AND item_type='labor'));
SELECT pg_temp.put('finish_a',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('finish_quote') AND sparepart_id=pg_temp.id(20)));
SELECT pg_temp.put('finish_b',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('finish_quote') AND sparepart_id=pg_temp.id(21)));
SELECT pg_temp.put('finish_c',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('finish_quote') AND sparepart_id=pg_temp.id(22)));
SELECT set_config('djm_test.finish_a_revision',(SELECT revision::text FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(20)),true) AS _ \gset
SELECT set_config('djm_test.finish_b_revision',(SELECT revision::text FROM djm.stock_balances WHERE sparepart_id=pg_temp.id(21)),true) AS _ \gset
CREATE TEMP TABLE finish_balances AS SELECT * FROM djm.stock_balances WHERE sparepart_id IN (pg_temp.id(20),pg_temp.id(21));

CREATE FUNCTION pg_temp.complete(v_key integer,qty_a numeric,qty_b numeric,stale boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.djm_complete_pkb_job(pg_temp.id(10),pg_temp.id(v_key),pg_temp.get('finish_job'),4,pg_temp.get('finish_quote'),NULL,
    jsonb_build_array(jsonb_build_object('line_id',pg_temp.get('finish_a'),'qty',qty_a,
      'stock_revision',current_setting('djm_test.finish_a_revision')::bigint+1),
      jsonb_build_object('line_id',pg_temp.get('finish_b'),'qty',qty_b,
        'stock_revision',current_setting('djm_test.finish_b_revision')::bigint+CASE WHEN stale THEN 1 ELSE 0 END),
      jsonb_build_object('line_id',pg_temp.get('finish_c'),'qty',0,'stock_revision',0)))
$$;
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.reject($q$ SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(500),'start',
  pg_temp.get('finish_job'),2,NULL,NULL,NULL) $q$,'23514');
SELECT pg_temp.decision(503,'finish_labor');
SELECT pg_temp.decision(504,'finish_a');
SELECT pg_temp.decision(505,'finish_b');
SELECT pg_temp.decision(517,'finish_c');
SELECT public.djm_save_workshop_task(pg_temp.id(10),pg_temp.id(506),'assign_job',pg_temp.get('finish_job'),2,ARRAY[pg_temp.id(13)],NULL);
SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(507),'start',pg_temp.get('finish_job'),3,NULL,NULL,NULL);
SELECT pg_temp.post(508,'finish_a',1,current_setting('djm_test.finish_a_revision')::integer);
SELECT pg_temp.reject($q$ SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(509),'complete',
  pg_temp.get('finish_job'),4,NULL,NULL,'Selesai') $q$,'DJ085');
SELECT pg_temp.reject($q$ SELECT pg_temp.complete(510,0,2) $q$,'DJ084');
SELECT pg_temp.reject($q$ SELECT pg_temp.complete(510,5,2) $q$,'DJ083');
SELECT pg_temp.reject($q$ SELECT pg_temp.complete(510,3,2,true) $q$,'40001');
RESET ROLE;
SELECT pg_temp.check((SELECT status='in_progress' FROM djm.service_jobs WHERE id=pg_temp.get('finish_job'))
  AND (SELECT count(*)=1 FROM djm.pkb_stock_events WHERE line_id IN (pg_temp.get('finish_a'),pg_temp.get('finish_b'))),
  'Second SKU failure must roll back first stock posting and completion');

SET ROLE authenticated;
SELECT pg_temp.actor(3);
SELECT pg_temp.reject($q$ SELECT pg_temp.complete(510,3,2) $q$,'42501');
SELECT pg_temp.actor(2);
SELECT pg_temp.check(pg_temp.complete(510,3,2) @> '{"status":"completed","version":5}','Valid usage did not complete the job');
SELECT pg_temp.check(pg_temp.complete(510,3,2) @> '{"status":"completed","version":5}','Replay did not return the same completion');
SELECT pg_temp.reject($q$ SELECT pg_temp.complete(510,2,2) $q$,'22023');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*)=2 AND sum(qty)=3 FROM djm.pkb_stock_events WHERE line_id=pg_temp.get('finish_a'))
  AND (SELECT count(*)=1 AND sum(qty)=2 FROM djm.pkb_stock_events WHERE line_id=pg_temp.get('finish_b'))
  AND NOT EXISTS(SELECT 1 FROM djm.pkb_stock_events WHERE line_id=pg_temp.get('finish_c'))
  AND (SELECT bool_and(b.on_hand=f.on_hand-CASE WHEN b.sparepart_id=pg_temp.id(20) THEN 3 ELSE 2 END)
    FROM djm.stock_balances b JOIN finish_balances f USING (sparepart_id))
  AND (SELECT count(*)=1 FROM djm.audit_logs WHERE entity_type='service_job' AND entity_id=pg_temp.get('finish_job')
    AND action='pkb_job_actual_recorded' AND actor_user_id=pg_temp.id(2) AND jsonb_array_length(after_data->'actual')=3),
  'Usage did not deduct only the difference or completion was not auditable');

SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.put('finish_labor_job',public.djm_save_workshop_record(pg_temp.id(10),pg_temp.id(511),'direct_request',NULL,NULL,
  NULL,NULL,ARRAY[]::uuid[],ARRAY['Pekerjaan jasa saja'],ARRAY[]::text[])#>>'{job_ids,0}');
SELECT pg_temp.put('finish_labor_quote',pg_temp.quote(512,'finish_labor_job',1,NULL,jsonb_build_array(pg_temp.line('labor',23,1,7500)))->>'id');
RESET ROLE;
SELECT pg_temp.put('finish_only_labor',(SELECT id::text FROM djm.estimate_lines WHERE estimate_id=pg_temp.get('finish_labor_quote')));
SET ROLE authenticated;
SELECT pg_temp.actor(2);
SELECT pg_temp.decision(513,'finish_only_labor');
SELECT public.djm_save_workshop_task(pg_temp.id(10),pg_temp.id(514),'assign_job',pg_temp.get('finish_labor_job'),2,ARRAY[pg_temp.id(13)],NULL);
SELECT public.djm_save_service_job(pg_temp.id(10),pg_temp.id(515),'start',pg_temp.get('finish_labor_job'),3,NULL,NULL,NULL);
SELECT pg_temp.check(public.djm_complete_pkb_job(pg_temp.id(10),pg_temp.id(516),pg_temp.get('finish_labor_job'),4,
  pg_temp.get('finish_labor_quote'),NULL,'[]') @> '{"status":"completed"}','Labor-only job incorrectly required a stock row');
ROLLBACK;
SELECT 'PASS 043 atomic completion, actual zero, prior issue deduction, rollback, permissions, replay and labor-only completion';
