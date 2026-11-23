BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.djm_get_dashboard_pkb_kpis() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role text := djm.require_staff();
  v_day date := (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_start timestamptz := v_day::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_end timestamptz := (v_day + 1)::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_result jsonb;
BEGIN
  IF v_role = 'owner' THEN
    SELECT pg_catalog.jsonb_build_object('role', v_role, 'active', pg_catalog.count(*))
    INTO v_result
    FROM djm.service_orders s
    WHERE s.current_status NOT IN ('completed', 'cancelled');
  ELSE
    SELECT pg_catalog.jsonb_build_object(
      'role', v_role,
      'checked_in_today', pg_catalog.count(*) FILTER (WHERE s.current_status <> 'cancelled'
        AND s.checked_in_at >= v_start AND s.checked_in_at < v_end),
      'in_progress', pg_catalog.count(*) FILTER (WHERE s.current_status = 'in_progress'),
      'awaiting_customer_approval', pg_catalog.count(*) FILTER (WHERE s.current_status = 'awaiting_customer_approval')
    )
    INTO v_result
    FROM djm.service_orders s;
  END IF;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_get_dashboard_pkb_kpis() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_get_dashboard_pkb_kpis() TO authenticated;

CREATE FUNCTION public.djm_list_recent_pkb() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();

  WITH recent AS (
    SELECT o.id, o.created_at
    FROM djm.service_orders o
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT 5
  )
  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb)
  INTO v_result
  FROM recent r
  JOIN djm.pkb_summaries s ON s.id = r.id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.djm_list_recent_pkb() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djm_list_recent_pkb() TO authenticated;

COMMIT;
