-- Probe terisolasi setelah 024 untuk katalog kosong. Satu baris sintetis, tanpa sequence
-- atau mutasi RPC yang diizinkan. ON_ERROR_STOP menutup koneksi jika assertion gagal.
\set ON_ERROR_STOP on
SELECT gen_random_uuid() AS probe_part_id \gset
BEGIN READ WRITE;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
SELECT set_config('djm_probe.part_id', :'probe_part_id', true) IS NOT NULL AS probe_ready,
  set_config('djm_probe.owner',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='owner' ORDER BY user_id LIMIT 1),true) IS NOT NULL AS owner_ready,
  set_config('djm_probe.admin',(SELECT user_id::text FROM djm.staff_profiles WHERE is_active AND role='admin' ORDER BY user_id LIMIT 1),true) IS NOT NULL AS admin_ready;
INSERT INTO djm.spareparts(id,sku,name,unit_cost,selling_price,price_set_by,price_set_at,procurement_method,master_status,active)
VALUES (:'probe_part_id','TEST-ROLLBACK-'||:'probe_part_id','! INV-01 payload probe',17,43,
  current_setting('djm_probe.owner')::uuid,clock_timestamp(),'stock','active',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  role_name text;
  part_id uuid := current_setting('djm_probe.part_id')::uuid;
  detail jsonb;
  old_item jsonb;
  list_item jsonb;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['admin','owner'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('djm_probe.'||role_name),true);
    IF public.djm_my_profile()->>'role' IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Konteks role tidak sesuai'; END IF;
    detail := public.djm_get_inventory_sparepart(part_id);
    SELECT i INTO old_item FROM jsonb_array_elements(public.djm_list_spareparts(100,0)) i WHERE i->>'id'=part_id::text;
    SELECT i INTO list_item FROM jsonb_array_elements(public.djm_list_inventory_spareparts(100,0)) i WHERE i->>'id'=part_id::text;
    IF (detail->>'selling_price')::numeric IS DISTINCT FROM 43
      OR (old_item->>'selling_price')::numeric IS DISTINCT FROM 43
      OR (list_item->>'selling_price')::numeric IS DISTINCT FROM 43 THEN
      RAISE EXCEPTION 'Harga resmi tidak sesuai';
    END IF;
    IF role_name='admin' THEN
      IF detail ?| ARRAY['unit_cost','margin_amount','recorded_selling_price']
        OR list_item ?| ARRAY['unit_cost','margin_amount','recorded_selling_price']
        OR old_item ? 'unit_cost' THEN
        RAISE EXCEPTION 'Admin menerima data harga internal';
      END IF;
    ELSIF (detail->>'unit_cost')::numeric IS DISTINCT FROM 17
      OR (detail->>'margin_amount')::numeric IS DISTINCT FROM 26
      OR (list_item->>'unit_cost')::numeric IS DISTINCT FROM 17
      OR (list_item->>'margin_amount')::numeric IS DISTINCT FROM 26
      OR (old_item->>'unit_cost')::numeric IS DISTINCT FROM 17 THEN
      RAISE EXCEPTION 'Proyeksi biaya Owner tidak sesuai';
    END IF;
  END LOOP;
END $$;
ROLLBACK;
SELECT NOT EXISTS(SELECT FROM djm.spareparts WHERE id=:'probe_part_id') AS fixture_rolled_back \gset
\if :fixture_rolled_back
SELECT 'PASS proyeksi Owner/Admin pada harga resmi, rollback terverifikasi';
\else
DO $$ BEGIN RAISE EXCEPTION 'Fixture masih tersimpan'; END $$;
\endif
