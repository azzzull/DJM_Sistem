-- Candidate P2-01B for review. Requires baseline 001–004 and customer candidate 009.
BEGIN;

CREATE FUNCTION public.djm_list_customers(
  p_query text DEFAULT '', p_status text DEFAULT 'all', p_sort text DEFAULT 'name_asc',
  p_limit integer DEFAULT 20, p_offset integer DEFAULT 0
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_query text;
  v_phone text;
  v_digits text;
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner', 'admin']);
  IF p_query IS NULL OR pg_catalog.length(p_query) > 100
    OR p_status IS NULL OR p_status NOT IN ('all', 'active', 'inactive')
    OR p_sort IS NULL OR p_sort NOT IN ('name_asc', 'name_desc')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50
    OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Kueri, filter, urutan, atau halaman pelanggan tidak valid' USING ERRCODE = '22023';
  END IF;

  v_query := djm.customer_name_key(p_query);
  IF v_query ~ '^\+?[0-9() .-]+$' THEN
    v_digits := pg_catalog.regexp_replace(v_query, '[^0-9]', '', 'g');
    IF pg_catalog.length(v_digits) < 3 THEN v_digits := NULL; END IF;
    v_phone := COALESCE(djm.customer_phone_key(v_query), v_digits);
  END IF;

  WITH matches AS MATERIALIZED (
    SELECT c.id, c.is_active, djm.customer_name_key(c.name) AS sort_name
    FROM djm.customers c
    WHERE v_query = ''
      OR pg_catalog.strpos(djm.customer_name_key(c.name), v_query) > 0
      OR (v_digits IS NOT NULL AND (
        pg_catalog.strpos(COALESCE(djm.customer_phone_key(c.phone), pg_catalog.regexp_replace(c.phone, '[^0-9]', '', 'g')),
          CASE WHEN djm.customer_phone_key(c.phone) IS NULL THEN v_digits ELSE v_phone END) > 0
        OR pg_catalog.strpos(COALESCE(djm.customer_phone_key(c.whatsapp_phone), pg_catalog.regexp_replace(c.whatsapp_phone, '[^0-9]', '', 'g')),
          CASE WHEN djm.customer_phone_key(c.whatsapp_phone) IS NULL THEN v_digits ELSE v_phone END) > 0
      ))
  ), totals AS (
    SELECT count(*) FILTER (WHERE is_active) AS active_count,
      count(*) FILTER (WHERE NOT is_active) AS inactive_count
    FROM matches
  ), page AS (
    SELECT m.id, m.sort_name
    FROM matches m
    WHERE p_status = 'all' OR m.is_active = (p_status = 'active')
    ORDER BY CASE WHEN p_sort = 'name_asc' THEN m.sort_name END ASC,
      CASE WHEN p_sort = 'name_desc' THEN m.sort_name END DESC, m.id
    LIMIT p_limit OFFSET p_offset
  ), counts AS (
    SELECT o.customer_id, count(*) AS vehicle_count
    FROM page p
    JOIN djm.vehicle_ownership_history o ON o.customer_id = p.id AND o.valid_to IS NULL
    JOIN djm.vehicles v ON v.id = o.vehicle_id AND v.is_active
    GROUP BY o.customer_id
  ), items AS (
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id, 'name', c.name, 'phone', c.phone, 'whatsapp_phone', c.whatsapp_phone,
      'is_active', c.is_active, 'vehicle_count', COALESCE(n.vehicle_count, 0)
    ) ORDER BY CASE WHEN p_sort = 'name_asc' THEN p.sort_name END ASC,
      CASE WHEN p_sort = 'name_desc' THEN p.sort_name END DESC, p.id) AS data
    FROM page p
    JOIN djm.customers c ON c.id = p.id
    LEFT JOIN counts n ON n.customer_id = p.id
  )
  SELECT pg_catalog.jsonb_build_object(
    'items', COALESCE(items.data, '[]'::jsonb),
    'total_count', CASE p_status WHEN 'active' THEN active_count WHEN 'inactive' THEN inactive_count
      ELSE active_count + inactive_count END,
    'active_count', active_count, 'inactive_count', inactive_count
  ) INTO v_result FROM totals CROSS JOIN items;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_list_customers(text,text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_customers(text,text,text,integer,integer) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
