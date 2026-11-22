-- Report counts only. Resolve lifecycle inconsistencies before enabling the revised management API.
SELECT 'active_models_with_inactive_brand' AS issue, pg_catalog.count(*) AS affected
FROM djm.vehicle_models m JOIN djm.vehicle_brands b ON b.id = m.brand_id
WHERE m.is_active AND NOT b.is_active HAVING pg_catalog.count(*) > 0
UNION ALL
SELECT 'active_vehicles_with_inactive_catalog', pg_catalog.count(*)
FROM djm.vehicles v LEFT JOIN djm.vehicle_brands b ON b.id = v.brand_id
LEFT JOIN djm.vehicle_models m ON m.id = v.model_id
WHERE v.is_active AND (b.is_active = false OR m.is_active = false) HAVING pg_catalog.count(*) > 0
UNION ALL
SELECT 'active_reminders_for_inactive_vehicles', pg_catalog.count(*)
FROM djm.maintenance_schedules m JOIN djm.vehicles v ON v.id = m.vehicle_id
WHERE m.reminder_enabled AND NOT v.is_active HAVING pg_catalog.count(*) > 0;
