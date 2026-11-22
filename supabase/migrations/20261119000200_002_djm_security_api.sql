-- DIANT JAYA MOTOR - Security Boundary & Read API v1.0
-- All operational tables live in NON-EXPOSED djm schema, without client grants.
-- The public schema exposes ONLY reviewed RPCs. Run after 001.
BEGIN;

-- Defense in depth: RLS deny-by-default even if a future grant is accidentally made.
DO $$
DECLARE rec record;
BEGIN
  FOR rec IN
    SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'djm'
  LOOP
    EXECUTE format('ALTER TABLE djm.%I ENABLE ROW LEVEL SECURITY', rec.tablename);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA djm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA djm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA djm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA djm FROM PUBLIC, anon, authenticated;

-- Privileged internal helper. Only other trusted functions may invoke it.
CREATE FUNCTION djm.require_staff(p_allowed_roles text[] DEFAULT ARRAY['owner','admin'])
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_role text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Login diperlukan.' USING ERRCODE = '42501';
  END IF;
  SELECT s.role INTO v_role
  FROM djm.staff_profiles s
  WHERE s.user_id = (SELECT auth.uid()) AND s.is_active;
  IF v_role IS NULL OR NOT v_role = ANY(p_allowed_roles) THEN
    RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END; $$;
REVOKE ALL ON FUNCTION djm.require_staff(text[]) FROM PUBLIC, anon, authenticated;

-- Authenticated users can only learn their own role / capabilities.
CREATE FUNCTION public.djm_my_profile()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_profile jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.jsonb_build_object(
    'user_id', s.user_id, 'full_name', s.full_name, 'role', s.role,
    'is_active', s.is_active
  ) INTO v_profile
  FROM djm.staff_profiles s WHERE s.user_id = (SELECT auth.uid());
  RETURN v_profile;
END; $$;
REVOKE ALL ON FUNCTION public.djm_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_my_profile() TO authenticated;

-- Operasional: read-only list for cards/tables. Details via reviewed RPCs later.
CREATE FUNCTION public.djm_list_service_orders(p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Pagination tidak valid';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(t.payload ORDER BY t.checked_in_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT o.checked_in_at,
    pg_catalog.jsonb_build_object(
      'id',o.id,'number',o.order_number,'status',o.current_status,
      'handover_status',o.vehicle_handover_status,
      'vehicle_id',v.id,'plate',v.current_plate,
      'vehicle',pg_catalog.concat_ws(' ',v.make,v.model),
      'customer_id',c.id,'customer',c.name,
      'checked_in_at',o.checked_in_at
    ) AS payload
    FROM djm.service_orders o
    JOIN djm.vehicles v ON v.id=o.vehicle_id
    JOIN djm.customers c ON c.id=o.customer_id
    ORDER BY o.checked_in_at DESC, o.id DESC
    LIMIT p_limit OFFSET p_offset
  ) t;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_service_orders(integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_list_service_orders(integer,integer) TO authenticated;

CREATE FUNCTION public.djm_list_spareparts(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Pagination tidak valid';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(t.payload ORDER BY t.name), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT p.name,
       pg_catalog.jsonb_build_object(
         'id',p.id,'sku',p.sku,'name',p.name,'unit',p.unit,
         'selling_price',p.selling_price, 'unit_cost',p.unit_cost,
         'rack_code',r.code,'on_hand',COALESCE(b.on_hand,0),
         'minimum_stock',p.minimum_stock,'active',p.active
       ) payload
    FROM djm.spareparts p
    LEFT JOIN djm.stock_balances b ON b.sparepart_id=p.id
    LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
    ORDER BY p.name, p.id
    LIMIT p_limit OFFSET p_offset
  ) t;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_spareparts(integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_list_spareparts(integer,integer) TO authenticated;

-- Owner financial summary deliberately separated from admin operations.
CREATE FUNCTION public.djm_owner_daily_summary(p_day date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_day date; v_sales numeric(18,2); v_cash numeric(18,2);
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_day := COALESCE(p_day,(now() AT TIME ZONE 'Asia/Jakarta')::date);
  SELECT COALESCE(sum(i.grand_total),0) INTO v_sales FROM djm.invoices i
    WHERE (i.issued_at AT TIME ZONE 'Asia/Jakarta')::date=v_day
      AND i.status='issued';
  SELECT COALESCE(sum(p.amount),0) INTO v_cash FROM djm.payments p
    WHERE p.payment_date=v_day AND p.reversed_at IS NULL AND p.reversal_of IS NULL;
  RETURN pg_catalog.jsonb_build_object(
     'business_day',v_day,
     'issued_sales',v_sales,
     'cash_received',v_cash,
     'definition','Penjualan diterbitkan dan uang diterima adalah metrik berbeda');
END; $$;
REVOKE ALL ON FUNCTION public.djm_owner_daily_summary(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_owner_daily_summary(date) TO authenticated;

-- No anonymous access to any of the above RPCs; no client direct access to djm.
COMMIT;
