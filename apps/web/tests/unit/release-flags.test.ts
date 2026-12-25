import assert from 'node:assert/strict'
import { test } from 'node:test'
import { productionFlags, resolveFlags } from '../../release/target.ts'

const approved = Object.fromEntries(Object.entries(productionFlags).map(([name, value]) => [name, String(value)]))

test('Workers Builds memakai profil produksi dari repo saat variabel flag hilang atau usang', () => {
  const stale = { VITE_DJM_PHASE_A_API: 'false', VITE_DJM_OWNER_INBOX_API: 'false',
    VITE_DJM_SPAREPART_UNIVERSAL_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false' }
  assert.deepEqual(resolveFlags(stale, true, true).flags, productionFlags)
  assert.throws(() => resolveFlags(stale, true), /QUOTE_OWNER_REVIEW_API harus true/)
  assert.equal(resolveFlags({ VITE_DJM_SPAREPART_UNIVERSAL_API: 'true' }, false, true).flags.VITE_DJM_SPAREPART_UNIVERSAL_API, true)
})

test('produksi mewajibkan Phase A 044 setelah postflight SQL', () => {
  const { VITE_DJM_PHASE_A_API, ...baseline } = approved
  assert.equal(VITE_DJM_PHASE_A_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_PHASE_A_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(baseline, true), /PHASE_A_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_PKB_COMPLETION_API: 'false' }, false), /PHASE_A_API memerlukan/)
})

test('produksi mewajibkan penyelesaian PKB 043 setelah postflight', () => {
  assert.equal(resolveFlags(approved, true).flags.VITE_DJM_PKB_COMPLETION_API, true)
  const { VITE_DJM_PKB_COMPLETION_API, ...baseline } = approved
  assert.equal(VITE_DJM_PKB_COMPLETION_API, 'true')
  for (const env of [baseline, { ...approved, VITE_DJM_PKB_COMPLETION_API: 'false' }]) {
    assert.throws(() => resolveFlags(env, true), /PKB_COMPLETION_API harus true/)
  }
  assert.equal(resolveFlags({ ...baseline, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_PHASE_A_API: 'false' }, false).flags.VITE_DJM_PKB_COMPLETION_API, false)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_WORKSHOP_PARTS_API: 'false' }, false), /PKB_COMPLETION_API memerlukan/)
})

test('produksi mewajibkan alur bengkel 042 setelah postflight', () => {
  assert.equal(resolveFlags(approved, true).define.__DJM_WORKSHOP_PARTS_API_ENABLED__, 'true')
  const { VITE_DJM_WORKSHOP_PARTS_API, ...baseline } = approved
  assert.equal(VITE_DJM_WORKSHOP_PARTS_API, 'true')
  for (const env of [baseline, { ...approved, VITE_DJM_WORKSHOP_PARTS_API: 'false' }]) {
    assert.throws(() => resolveFlags(env, true), /WORKSHOP_PARTS_API harus true/)
  }
  assert.equal(resolveFlags({ ...baseline, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_PKB_COMPLETION_API: 'false', VITE_DJM_PHASE_A_API: 'false' }, false)
    .define.__DJM_WORKSHOP_PARTS_API_ENABLED__, 'false')
  for (const dependency of ['VITE_DJM_PROCUREMENT_API', 'VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API']) {
    assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', [dependency]: 'false' }, false), /WORKSHOP_PARTS_API memerlukan/)
  }
})

test('produksi mewajibkan 041 setelah postflight registri dan estimasi PKB', () => {
  const { VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API, ...baseline } = approved
  assert.equal(VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_REGISTERED_VEHICLE_CONFIGURATION_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(baseline, true), /REGISTERED_VEHICLE_CONFIGURATION_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API: 'false' }, true),
    /REGISTERED_VEHICLE_CONFIGURATION_API harus true/)
  assert.equal(resolveFlags({ ...baseline, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_WORKSHOP_PARTS_API: 'false', VITE_DJM_PKB_COMPLETION_API: 'false',
    VITE_DJM_PHASE_A_API: 'false' }, false)
    .define.__DJM_REGISTERED_VEHICLE_CONFIGURATION_API_ENABLED__, 'false')
  for (const dependency of ['VITE_DJM_VEHICLE_REGISTRY_API', 'VITE_DJM_PKB_STOCK_ISSUE_API']) {
    assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', [dependency]: 'false' }, false), /REGISTERED_VEHICLE_CONFIGURATION_API memerlukan/)
  }
})

test('produksi mewajibkan pengeluaran stok PKB 040 beserta dependensinya', () => {
  const { VITE_DJM_PKB_STOCK_ISSUE_API, ...baseline } = approved
  assert.equal(VITE_DJM_PKB_STOCK_ISSUE_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_PKB_STOCK_ISSUE_API_ENABLED__, 'true')
  for (const env of [baseline, { ...approved, VITE_DJM_PKB_STOCK_ISSUE_API: 'false' }]) {
    assert.throws(() => resolveFlags(env, true), /PKB_STOCK_ISSUE_API harus true/)
  }
  assert.equal(resolveFlags({ ...baseline, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API: 'false', VITE_DJM_WORKSHOP_PARTS_API: 'false',
    VITE_DJM_PKB_COMPLETION_API: 'false', VITE_DJM_PHASE_A_API: 'false' }, false)
    .flags.VITE_DJM_PKB_STOCK_ISSUE_API, false)
  for (const dependency of ['VITE_DJM_PKB_API', 'VITE_DJM_SERVICE_JOBS_API', 'VITE_DJM_SERVICE_PRICELIST_API',
    'VITE_DJM_INVENTORY_STOCK_API', 'VITE_DJM_VEHICLE_CONFIGURATION_API']) {
    assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', [dependency]: 'false' }, false), /PKB_STOCK_ISSUE_API memerlukan/)
  }
})

test('produksi mewajibkan konfigurasi kendaraan 039 yang sudah diverifikasi', () => {
  const { VITE_DJM_VEHICLE_CONFIGURATION_API, ...baseline } = approved
  assert.equal(VITE_DJM_VEHICLE_CONFIGURATION_API, 'true')
  assert.throws(() => resolveFlags(baseline, true), /VEHICLE_CONFIGURATION_API harus true/)
  assert.equal(resolveFlags(approved, true).define.__DJM_VEHICLE_CONFIGURATION_API_ENABLED__, 'true')
  assert.equal(resolveFlags({ ...baseline, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_PKB_STOCK_ISSUE_API: 'false', VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API: 'false',
    VITE_DJM_WORKSHOP_PARTS_API: 'false', VITE_DJM_PKB_COMPLETION_API: 'false', VITE_DJM_PHASE_A_API: 'false' }, false)
    .define.__DJM_VEHICLE_CONFIGURATION_API_ENABLED__, 'false')
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false', VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false', VITE_DJM_VEHICLE_MANAGEMENT_API: 'false' }, false),
    /VEHICLE_CONFIGURATION_API memerlukan/)
})

test('produksi mewajibkan batch varian 038 yang sudah diverifikasi', () => {
  const { VITE_DJM_SPAREPART_VARIANT_BATCH_API, ...withoutBatch } = approved
  assert.equal(VITE_DJM_SPAREPART_VARIANT_BATCH_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_SPAREPART_VARIANT_BATCH_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(withoutBatch, true), /SPAREPART_VARIANT_BATCH_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_SPAREPART_VARIANT_BATCH_API: 'false' }, true),
    /SPAREPART_VARIANT_BATCH_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_SPAREPART_VARIANT_BATCH_API: 'true' }, false),
    /memerlukan VITE_DJM_SPAREPART_VARIANT_API/)
})

test('produksi mewajibkan identitas varian 037 yang sudah diverifikasi', () => {
  const { VITE_DJM_SPAREPART_VARIANT_API, ...withoutVariant } = approved
  assert.equal(VITE_DJM_SPAREPART_VARIANT_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_SPAREPART_VARIANT_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(withoutVariant, true), /SPAREPART_VARIANT_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_SPAREPART_VARIANT_API: 'false' }, true), /SPAREPART_VARIANT_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_SPAREPART_VARIANT_API: 'true' }, false), /memerlukan VITE_DJM_SPAREPART_REFERENCE_API/)
})

test('produksi mewajibkan Pengadaan 036 yang sudah terverifikasi', () => {
  const { VITE_DJM_PROCUREMENT_API, ...baseline } = approved
  assert.equal(VITE_DJM_PROCUREMENT_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_PROCUREMENT_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(baseline, true), /PROCUREMENT_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_PROCUREMENT_API: 'false' }, true), /PROCUREMENT_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_PROCUREMENT_API: 'true' }, false), /memerlukan VITE_DJM_INVENTORY_STOCK_API/)
  assert.equal(resolveFlags({ ...baseline, VITE_DJM_PROCUREMENT_API: 'true' }, false).flags.VITE_DJM_PROCUREMENT_API, true)
})

test('produksi mewajibkan Stok Barang 035 dan fixture memerlukan Edit Sparepart', () => {
  const { VITE_DJM_INVENTORY_STOCK_API, ...withoutStock } = approved
  assert.equal(VITE_DJM_INVENTORY_STOCK_API, 'true')
  assert.equal(resolveFlags(approved, true).flags.VITE_DJM_INVENTORY_STOCK_API, true)
  assert.throws(() => resolveFlags(withoutStock, true), /INVENTORY_STOCK_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_INVENTORY_STOCK_API: 'false' }, true), /INVENTORY_STOCK_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_INVENTORY_STOCK_API: 'true' }, false), /memerlukan VITE_DJM_SPAREPART_EDIT_API/)
})

test('produksi mewajibkan kontrak Master Jasa 034 yang sudah terverifikasi', () => {
  const { VITE_DJM_SERVICE_PRICELIST_API, ...current } = approved
  assert.equal(VITE_DJM_SERVICE_PRICELIST_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_SERVICE_PRICELIST_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(current, true), /SERVICE_PRICELIST_API harus true/)
  assert.throws(() => resolveFlags({ ...current, VITE_DJM_SERVICE_PRICELIST_API: 'false' }, true), /SERVICE_PRICELIST_API harus true/)
  assert.equal(resolveFlags({ VITE_DJM_SERVICE_PRICELIST_API: 'true' }, false).define.__DJM_SERVICE_PRICELIST_API_ENABLED__, 'true')
})

test('produksi menolak flag wajib yang hilang, beda nilai, atau salah format', () => {
  const { VITE_DJM_SPAREPART_WORKFLOW_API, ...missing } = approved
  assert.equal(VITE_DJM_SPAREPART_WORKFLOW_API, 'true')
  for (const env of [missing, { ...approved, VITE_DJM_SPAREPART_WORKFLOW_API: 'false' }, { ...approved, VITE_DJM_SPAREPART_WORKFLOW_API: 'TRUE' }]) {
    assert.throws(() => resolveFlags(env, true), /VITE_DJM_SPAREPART_WORKFLOW_API harus true/)
  }
  const validated = resolveFlags(approved, true)
  assert.deepEqual(validated.flags, productionFlags)
  assert.equal(validated.define.__DJM_SPAREPART_WORKFLOW_API_ENABLED__, 'true')
})

test('target lain memakai fitur eksplisit dan mempertahankan dependensi daftar pelanggan', () => {
  const fixture = resolveFlags({ VITE_DJM_CUSTOMER_LIST_API: 'true', VITE_DJM_SPAREPART_WORKFLOW_API: 'false' }, false)
  assert.equal(fixture.flags.VITE_DJM_SPAREPART_WORKFLOW_API, false)
  assert.equal(fixture.flags.VITE_DJM_CUSTOMER_LIST_API, false)
  assert.throws(() => resolveFlags({ VITE_DJM_PKB_API: 'yes' }, false), /true atau false/)
})

test('produksi mewajibkan Edit 029 dan fixture memerlukan alur Sparepart 028', () => {
  const { VITE_DJM_SPAREPART_EDIT_API, ...withoutEdit } = approved
  assert.equal(VITE_DJM_SPAREPART_EDIT_API, 'true')
  assert.equal(resolveFlags(approved, true).define.__DJM_SPAREPART_EDIT_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags(withoutEdit, true), /EDIT_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_SPAREPART_EDIT_API: 'false' }, true), /EDIT_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_SPAREPART_EDIT_API: 'true' }, false), /memerlukan VITE_DJM_SPAREPART_WORKFLOW_API/)
  assert.equal(resolveFlags({ VITE_DJM_SPAREPART_EDIT_API: 'true', VITE_DJM_SPAREPART_WORKFLOW_API: 'true' }, false)
    .define.__DJM_SPAREPART_EDIT_API_ENABLED__, 'true')
})

test('produksi mewajibkan referensi 030 dan fixture memerlukan Edit Sparepart', () => {
  const { VITE_DJM_SPAREPART_REFERENCE_API, ...withoutReference } = approved
  assert.equal(VITE_DJM_SPAREPART_REFERENCE_API, 'true')
  assert.equal(resolveFlags(approved, true).flags.VITE_DJM_SPAREPART_REFERENCE_API, true)
  assert.throws(() => resolveFlags(withoutReference, true), /REFERENCE_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_SPAREPART_REFERENCE_API: 'false' }, true), /REFERENCE_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_SPAREPART_REFERENCE_API: 'true' }, false), /memerlukan VITE_DJM_SPAREPART_EDIT_API/)
})

test('produksi mewajibkan penolakan 031 dan fixture memerlukan Edit Sparepart', () => {
  const { VITE_DJM_SPAREPART_REJECT_API, ...withoutReject } = approved
  assert.equal(VITE_DJM_SPAREPART_REJECT_API, 'true')
  assert.equal(resolveFlags(approved, true).flags.VITE_DJM_SPAREPART_REJECT_API, true)
  assert.throws(() => resolveFlags(withoutReject, true), /REJECT_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_SPAREPART_REJECT_API: 'false' }, true), /REJECT_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_SPAREPART_REJECT_API: 'true' }, false), /memerlukan VITE_DJM_SPAREPART_EDIT_API/)
})

test('produksi mewajibkan Master Rak 032 dan fixture memerlukan referensi 030', () => {
  const { VITE_DJM_RACK_MASTER_API, ...withoutRack } = approved
  assert.equal(VITE_DJM_RACK_MASTER_API, 'true')
  assert.equal(resolveFlags(approved, true).flags.VITE_DJM_RACK_MASTER_API, true)
  assert.throws(() => resolveFlags(withoutRack, true), /RACK_MASTER_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_RACK_MASTER_API: 'false' }, true), /RACK_MASTER_API harus true/)
  assert.throws(() => resolveFlags({ VITE_DJM_RACK_MASTER_API: 'true' }, false), /memerlukan VITE_DJM_SPAREPART_REFERENCE_API/)
})

test('inbox Owner (045) menyala di produksi setelah migrasi terverifikasi dan memerlukan Phase A', () => {
  assert.equal(productionFlags.VITE_DJM_OWNER_INBOX_API, true)
  assert.equal(productionFlags.VITE_DJM_QUOTE_OWNER_REVIEW_API, true)
  assert.equal(resolveFlags(approved, true).define.__DJM_OWNER_INBOX_API_ENABLED__, 'true')
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OWNER_INBOX_API: 'false' }, true), /OWNER_INBOX_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_PHASE_A_API: 'false', VITE_DJM_PKB_COMPLETION_API: 'false', VITE_DJM_OWNER_INBOX_API: 'true' }, false), /OWNER_INBOX_API memerlukan/)
})

test('tagihan aktual (048) dan status PKB (049) menyala di produksi; tagihan memerlukan ACC Owner 047', () => {
  assert.equal(productionFlags.VITE_DJM_PKB_FINAL_BILL_API, true)
  assert.equal(productionFlags.VITE_DJM_PKB_STATUS_SYNC_API, true)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_PKB_FINAL_BILL_API: 'false', VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false' }, true), /PKB_FINAL_BILL_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_QUOTE_OWNER_REVIEW_API: 'false', VITE_DJM_PKB_FINAL_BILL_API: 'true' }, false), /PKB_FINAL_BILL_API memerlukan/)
  assert.equal(resolveFlags({ ...approved, VITE_DJM_QUOTE_OWNER_REVIEW_API: 'true', VITE_DJM_PKB_FINAL_BILL_API: 'true' }, false)
    .define.__DJM_PKB_FINAL_BILL_API_ENABLED__, 'true')
})

test('kasir (051) aktif di produksi dan memerlukan tagihan aktual 048 serta status 049', () => {
  assert.equal(productionFlags.VITE_DJM_CASHIER_API, true)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_CASHIER_API: 'false', VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false' }, true), /CASHIER_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_CASHIER_API: 'true', VITE_DJM_PKB_STATUS_SYNC_API: 'false' }, false), /CASHIER_API memerlukan/)
  assert.equal(resolveFlags({ ...approved, VITE_DJM_CASHIER_API: 'true' }, false).define.__DJM_CASHIER_API_ENABLED__, 'true')
})

test('notifikasi (053) aktif di produksi dan memerlukan kasir 051 serta inbox 045', () => {
  assert.equal(productionFlags.VITE_DJM_NOTIFICATIONS_API, true)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_NOTIFICATIONS_API: 'false', VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false' }, true), /NOTIFICATIONS_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_NOTIFICATIONS_API: 'true', VITE_DJM_OWNER_INBOX_API: 'false' }, false), /NOTIFICATIONS_API memerlukan/)
  assert.equal(resolveFlags(approved, true).define.__DJM_NOTIFICATIONS_API_ENABLED__, 'true')
})

test('pengadaan sederhana (054) aktif di produksi dan memerlukan notifikasi 053 serta status PKB 049', () => {
  assert.equal(productionFlags.VITE_DJM_PROCUREMENT_SIMPLE_API, true)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_PROCUREMENT_SIMPLE_API: 'false', VITE_DJM_SPAREPART_PRODUCTS_API: 'false', VITE_DJM_JOB_WORK_STATE_API: 'false', VITE_DJM_MATERIAL_PURCHASE_API: 'false', VITE_DJM_OIL_REMINDER_API: 'false', VITE_DJM_WORKSHOP_PLAN_API: 'false' }, true), /PROCUREMENT_SIMPLE_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_NOTIFICATIONS_API: 'false' }, false), /PROCUREMENT_SIMPLE_API memerlukan/)
  assert.equal(resolveFlags(approved, true).define.__DJM_PROCUREMENT_SIMPLE_API_ENABLED__, 'true')
})

test('pengingat oli dan laporan (059) aktif di produksi dan memerlukan belanja material 058', () => {
  assert.equal(productionFlags.VITE_DJM_OIL_REMINDER_API, true)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_OIL_REMINDER_API: 'false' }, true), /OIL_REMINDER_API harus true/)
  assert.throws(() => resolveFlags({ ...approved, VITE_DJM_MATERIAL_PURCHASE_API: 'false' }, false), /OIL_REMINDER_API memerlukan/)
  assert.equal(resolveFlags(approved, true).define.__DJM_OIL_REMINDER_API_ENABLED__, 'true')
})
