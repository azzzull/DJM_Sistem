-- Report aggregate collisions only. Reuse of closed history is expected and excluded.
WITH identifiers AS (
  SELECT 'chassis' AS kind, pg_catalog.upper(pg_catalog.regexp_replace(chassis_number, '[^[:alnum:]]', '', 'g')) AS key
  FROM djm.vehicles WHERE chassis_number IS NOT NULL
  UNION ALL
  SELECT 'active_plate', pg_catalog.upper(pg_catalog.regexp_replace(current_plate, '[^[:alnum:]]', '', 'g'))
  FROM djm.vehicles WHERE is_active AND current_plate IS NOT NULL
  UNION ALL
  SELECT 'active_engine', pg_catalog.upper(pg_catalog.regexp_replace(current_engine_number, '[^[:alnum:]]', '', 'g'))
  FROM djm.vehicles WHERE is_active AND current_engine_number IS NOT NULL
), collisions AS (
  SELECT kind, key FROM identifiers WHERE key <> '' GROUP BY kind, key HAVING pg_catalog.count(*) > 1
)
SELECT kind AS issue, pg_catalog.count(*) AS affected_groups FROM collisions GROUP BY kind
UNION ALL
SELECT 'open_plate_history_mismatch', pg_catalog.count(*)
FROM djm.vehicle_plate_history h JOIN djm.vehicles v ON v.id = h.vehicle_id
WHERE h.valid_to IS NULL AND pg_catalog.upper(pg_catalog.regexp_replace(h.plate_number, '[^[:alnum:]]', '', 'g'))
  IS DISTINCT FROM pg_catalog.upper(pg_catalog.regexp_replace(v.current_plate, '[^[:alnum:]]', '', 'g'))
HAVING pg_catalog.count(*) > 0
UNION ALL
SELECT 'open_engine_history_mismatch', pg_catalog.count(*)
FROM djm.vehicle_engine_history h JOIN djm.vehicles v ON v.id = h.vehicle_id
WHERE h.valid_to IS NULL AND pg_catalog.upper(pg_catalog.regexp_replace(h.engine_number, '[^[:alnum:]]', '', 'g'))
  IS DISTINCT FROM pg_catalog.upper(pg_catalog.regexp_replace(v.current_engine_number, '[^[:alnum:]]', '', 'g'))
HAVING pg_catalog.count(*) > 0
ORDER BY 1;
