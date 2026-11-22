-- Catalog only. Run the same statement on the trusted fixture and the target in read-only mode.
-- Emits fingerprints and effective API privileges. No application rows or function bodies are returned.
WITH rel AS (
  SELECT c.*, n.nspname
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'djm' AND c.relkind IN ('r','p','v','m','S','f')
), fn AS (
  SELECT p.*, n.nspname,
    n.nspname || '.' || p.proname || '(' || pg_catalog.oidvectortypes(p.proargtypes) || ')' AS signature,
    CASE
      WHEN n.nspname = 'public' AND p.proname = 'djm_list_customers' THEN '010'
      WHEN n.nspname = 'public' AND p.proname IN (
        'djm_search_customers','djm_get_customer_detail','djm_find_customer_candidates',
        'djm_create_customer','djm_update_customer','djm_deactivate_customer'
      ) OR n.nspname = 'djm' AND p.proname IN (
        'bump_customer_version','require_active_reminder_contact','customer_phone_key',
        'customer_name_key','clean_customer','customer_detail'
      ) THEN '009'
      ELSE 'baseline'
    END AS stage
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'djm' OR (n.nspname = 'public' AND p.proname LIKE 'djm\_%' ESCAPE '\')
), acl AS (
  SELECT 'schema' AS kind, nspname::text AS name,
    COALESCE(nspacl, pg_catalog.acldefault('n', nspowner)) AS entries
  FROM pg_catalog.pg_namespace WHERE nspname = 'djm'
  UNION ALL
  SELECT 'relation', relname,
    COALESCE(relacl, pg_catalog.acldefault(CASE WHEN relkind = 'S' THEN 'S' ELSE 'r' END::"char", relowner))
  FROM rel
  UNION ALL
  SELECT 'function_' || stage, signature, COALESCE(proacl, pg_catalog.acldefault('f', proowner))
  FROM fn
), manifest(kind, name, fingerprint) AS (
  SELECT 'schema', nspname::text, pg_catalog.md5(pg_catalog.pg_get_userbyid(nspowner))
  FROM pg_catalog.pg_namespace WHERE nspname = 'djm'
  UNION ALL
  SELECT 'relation', relname, pg_catalog.md5(jsonb_build_array(
    relkind, relpersistence, relrowsecurity, relforcerowsecurity,
    pg_catalog.pg_get_userbyid(relowner), relreplident, reloptions,
    CASE WHEN relkind IN ('v','m') THEN pg_catalog.pg_get_viewdef(oid) END
  )::text) FROM rel
  UNION ALL
  SELECT 'column', r.relname || '.' || a.attname, pg_catalog.md5(jsonb_build_array(
    pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnum, a.attnotnull, a.attidentity, a.attgenerated,
    a.attcollation::regcollation::text, pg_catalog.pg_get_expr(d.adbin, d.adrelid)
  )::text)
  FROM rel r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = r.oid AND d.adnum = a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'constraint', r.relname || '.' || c.conname, pg_catalog.md5(jsonb_build_array(
    pg_catalog.pg_get_constraintdef(c.oid), c.convalidated, c.condeferrable, c.condeferred
  )::text)
  FROM rel r JOIN pg_catalog.pg_constraint c ON c.conrelid = r.oid
  UNION ALL
  SELECT 'index', r.relname || '.' || i.relname, pg_catalog.md5(jsonb_build_array(
    pg_catalog.pg_get_indexdef(i.oid), x.indisvalid, x.indisready
  )::text)
  FROM rel r JOIN pg_catalog.pg_index x ON x.indrelid = r.oid
  JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
  UNION ALL
  SELECT 'trigger', r.relname || '.' || t.tgname, pg_catalog.md5(jsonb_build_array(
    pg_catalog.pg_get_triggerdef(t.oid), t.tgenabled
  )::text)
  FROM rel r JOIN pg_catalog.pg_trigger t ON t.tgrelid = r.oid WHERE NOT t.tgisinternal
  UNION ALL
  SELECT 'policy', r.relname || '.' || p.polname, pg_catalog.md5(jsonb_build_array(
    p.polcmd, p.polpermissive,
    ARRAY(SELECT CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x)::text END
          FROM unnest(p.polroles) x ORDER BY 1),
    pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
  )::text)
  FROM rel r JOIN pg_catalog.pg_policy p ON p.polrelid = r.oid
  UNION ALL
  SELECT 'sequence', r.relname, pg_catalog.md5(jsonb_build_array(
    pg_catalog.format_type(s.seqtypid, NULL), s.seqstart, s.seqincrement, s.seqmax, s.seqmin, s.seqcache, s.seqcycle
  )::text) FROM rel r JOIN pg_catalog.pg_sequence s ON s.seqrelid = r.oid
  UNION ALL
  SELECT 'function_' || stage, signature, pg_catalog.md5(jsonb_build_array(
    replace(pg_catalog.pg_get_functiondef(oid), E'\r\n', E'\n'), pg_catalog.pg_get_userbyid(proowner)
  )::text) FROM fn WHERE prokind <> 'a'
  UNION ALL
  SELECT 'acl_' || a.kind, a.name, pg_catalog.md5(COALESCE((
    SELECT string_agg(item, '|' ORDER BY item)
    FROM (
      SELECT concat_ws(':', g.grantor_name, g.grantee_name, g.privilege_type, g.is_grantable) AS item
      FROM pg_catalog.aclexplode(a.entries) e
      CROSS JOIN LATERAL (SELECT
        pg_catalog.pg_get_userbyid(e.grantor) AS grantor_name,
        CASE WHEN e.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(e.grantee)::text END AS grantee_name,
        e.privilege_type, e.is_grantable
      ) g
    ) AS direct_grants
  ), '')) FROM acl a
  UNION ALL
  SELECT 'effective_schema', v.role, jsonb_build_array(nspname,
    pg_catalog.has_schema_privilege(v.role, n.oid,'USAGE'),
    pg_catalog.has_schema_privilege(v.role, n.oid,'CREATE'))::text
  FROM pg_catalog.pg_namespace n CROSS JOIN (VALUES ('anon'),('authenticated')) v(role)
  WHERE n.nspname = 'djm'
  UNION ALL
  SELECT 'effective_relation', r.relname || ':' || v.role, pg_catalog.md5((
    SELECT string_agg(p || ':' || CASE WHEN r.relkind = 'S'
      THEN pg_catalog.has_sequence_privilege(v.role,r.oid,p)
      ELSE pg_catalog.has_table_privilege(v.role,r.oid,p) END::text, ',' ORDER BY p)
    FROM unnest(CASE WHEN r.relkind = 'S' THEN ARRAY['USAGE','SELECT','UPDATE']
      ELSE ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] END) p
  )) FROM rel r CROSS JOIN (VALUES ('anon'),('authenticated')) v(role)
  UNION ALL
  SELECT 'effective_execute_' || stage, signature || ':' || v.role,
    pg_catalog.has_function_privilege(v.role, fn.oid, 'EXECUTE')::text
  FROM fn CROSS JOIN (VALUES ('anon'),('authenticated')) v(role)
)
SELECT kind, name, fingerprint FROM manifest ORDER BY kind, name;
