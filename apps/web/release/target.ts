export const target = {
  worker: 'djm-sistem',
  origin: 'https://djm-sistem.work-azzzull.workers.dev',
  supabase: 'https://ymxaebpmxtsecbdrsfrr.supabase.co',
  wrangler: '4.166.0',
} as const

// Edit expectations only after the corresponding contract is verified on this target.
const definitions = {
  VITE_DJM_CUSTOMER_API: ['__DJM_CUSTOMER_API_ENABLED__', true],
  VITE_DJM_CUSTOMER_LIST_API: ['__DJM_CUSTOMER_LIST_ENABLED__', true],
  VITE_DJM_VEHICLE_CATALOG_API: ['__DJM_VEHICLE_CATALOG_API_ENABLED__', true],
  VITE_DJM_VEHICLE_REGISTRY_API: ['__DJM_VEHICLE_REGISTRY_API_ENABLED__', true],
  VITE_DJM_VEHICLE_MANAGEMENT_API: ['__DJM_VEHICLE_MANAGEMENT_API_ENABLED__', true],
  VITE_DJM_MECHANIC_API: ['__DJM_MECHANIC_API_ENABLED__', true],
  VITE_DJM_MECHANIC_REACTIVATION_API: ['__DJM_MECHANIC_REACTIVATION_API_ENABLED__', true],
  VITE_DJM_PKB_API: ['__DJM_PKB_API_ENABLED__', true],
  VITE_DJM_SERVICE_JOBS_API: ['__DJM_SERVICE_JOBS_API_ENABLED__', true],
  VITE_DJM_VEHICLE_OVERNIGHT_API: ['__DJM_VEHICLE_OVERNIGHT_API_ENABLED__', true],
  VITE_DJM_VEHICLE_CUSTODY_FLOW: ['__DJM_VEHICLE_CUSTODY_FLOW_ENABLED__', true],
  VITE_DJM_WORKSHOP_RECORD_API: ['__DJM_WORKSHOP_RECORD_API_ENABLED__', true],
  VITE_DJM_DASHBOARD_KPI_API: ['__DJM_DASHBOARD_KPI_API_ENABLED__', true],
  VITE_DJM_DASHBOARD_RECENT_PKB_API: ['__DJM_DASHBOARD_RECENT_PKB_API_ENABLED__', true],
  VITE_DJM_SPAREPART_WORKFLOW_API: ['__DJM_SPAREPART_WORKFLOW_API_ENABLED__', true],
  VITE_DJM_SPAREPART_EDIT_API: ['__DJM_SPAREPART_EDIT_API_ENABLED__', true],
  VITE_DJM_SPAREPART_REFERENCE_API: ['__DJM_SPAREPART_REFERENCE_API_ENABLED__', true],
  VITE_DJM_SPAREPART_REJECT_API: ['__DJM_SPAREPART_REJECT_API_ENABLED__', true],
  VITE_DJM_RACK_MASTER_API: ['__DJM_RACK_MASTER_API_ENABLED__', true],
  VITE_DJM_SERVICE_PRICELIST_API: ['__DJM_SERVICE_PRICELIST_API_ENABLED__', true],
  VITE_DJM_INVENTORY_STOCK_API: ['__DJM_INVENTORY_STOCK_API_ENABLED__', true],
  VITE_DJM_PROCUREMENT_API: ['__DJM_PROCUREMENT_API_ENABLED__', true],
  VITE_DJM_SPAREPART_VARIANT_API: ['__DJM_SPAREPART_VARIANT_API_ENABLED__', true],
  VITE_DJM_SPAREPART_VARIANT_BATCH_API: ['__DJM_SPAREPART_VARIANT_BATCH_API_ENABLED__', true],
  VITE_DJM_VEHICLE_CONFIGURATION_API: ['__DJM_VEHICLE_CONFIGURATION_API_ENABLED__', true],
  VITE_DJM_PKB_STOCK_ISSUE_API: ['__DJM_PKB_STOCK_ISSUE_API_ENABLED__', true],
  VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API: ['__DJM_REGISTERED_VEHICLE_CONFIGURATION_API_ENABLED__', true],
  VITE_DJM_WORKSHOP_PARTS_API: ['__DJM_WORKSHOP_PARTS_API_ENABLED__', true],
  VITE_DJM_PKB_COMPLETION_API: ['__DJM_PKB_COMPLETION_API_ENABLED__', true],
  VITE_DJM_PHASE_A_API: ['__DJM_PHASE_A_API_ENABLED__', true],
  // Inbox Persetujuan Owner dan permintaan harga memerlukan migration 045. Aktifkan hanya setelah 045 terverifikasi di target.
  VITE_DJM_OWNER_INBOX_API: ['__DJM_OWNER_INBOX_API_ENABLED__', true],
  // Penanda sparepart universal memerlukan migration 046. Aktifkan hanya setelah 046 terverifikasi di target.
  VITE_DJM_SPAREPART_UNIVERSAL_API: ['__DJM_SPAREPART_UNIVERSAL_API_ENABLED__', true],
  // ACC Owner dan diskon penawaran memerlukan migration 047. Aktifkan hanya setelah 047 terverifikasi di target.
  VITE_DJM_QUOTE_OWNER_REVIEW_API: ['__DJM_QUOTE_OWNER_REVIEW_API_ENABLED__', true],
  // Diskon per item, "lain kali", dan tagihan aktual memerlukan migration 048 (di atas 047). Aktifkan hanya setelah 048 terverifikasi.
  VITE_DJM_PKB_FINAL_BILL_API: ['__DJM_PKB_FINAL_BILL_API_ENABLED__', true],
  // Status PKB otomatis dan Riwayat memerlukan migration 049. Aktifkan hanya setelah 049 terverifikasi di target.
  VITE_DJM_PKB_STATUS_SYNC_API: ['__DJM_PKB_STATUS_SYNC_API_ENABLED__', true],
  // Kasir (nota penjualan langsung, pembayaran PKB, kwitansi, serah terima) memerlukan migration 051 (terverifikasi di target 21 Des 2026).
  VITE_DJM_CASHIER_API: ['__DJM_CASHIER_API_ENABLED__', true],
  // Lonceng notifikasi, kotak masuk Owner lengkap, dan push memerlukan migration 053 (terverifikasi di target 21 Des 2026).
  VITE_DJM_NOTIFICATIONS_API: ['__DJM_NOTIFICATIONS_API_ENABLED__', true],
  // Pengadaan disederhanakan (non-stok beli langsung/inden, Menunggu sparepart, tanpa penugasan petugas) memerlukan migration 054 (terverifikasi di target 21 Des 2026).
  VITE_DJM_PROCUREMENT_SIMPLE_API: ['__DJM_PROCUREMENT_SIMPLE_API_ENABLED__', true],
  // Master Sparepart Barang → Varian (seri, satuan/kategori per Barang, nama lengkap di dokumen) memerlukan migration 055 (terverifikasi di target 21 Des 2026).
  VITE_DJM_SPAREPART_PRODUCTS_API: ['__DJM_SPAREPART_PRODUCTS_API_ENABLED__', true],
  // Status pengerjaan per pekerjaan (Menunggu sparepart, Menunggu konfirmasi pelanggan, Ditunda) memerlukan migration 056 (terverifikasi di target 21 Des 2026).
  VITE_DJM_JOB_WORK_STATE_API: ['__DJM_JOB_WORK_STATE_API_ENABLED__', true],
  // Catat Pengecekan per rekomendasi (Master Jasa + komponen), PDF Hasil Pemeriksaan, dan isian awal penawaran memerlukan migration 057 (terverifikasi di target 21 Des 2026).
  VITE_DJM_WORKSHOP_PLAN_API: ['__DJM_WORKSHOP_PLAN_API_ENABLED__', true],
  // Belanja Material (nota belanja Dipesan/Diterima, harga modal rata-rata tertimbang, laporan pembelian) dan notifikasi stok menipis memerlukan migration 058 (terverifikasi di target 21 Des 2026).
  VITE_DJM_MATERIAL_PURCHASE_API: ['__DJM_MATERIAL_PURCHASE_API_ENABLED__', true],
  // Pengingat Ganti Oli, kartu Beranda, dan Laporan Owner memerlukan migration 059. Aktifkan hanya setelah 059 terverifikasi di target.
  VITE_DJM_OIL_REMINDER_API: ['__DJM_OIL_REMINDER_API_ENABLED__', false],
} as const satisfies Record<string, readonly [string, boolean]>

export const productionFlags = Object.fromEntries(Object.entries(definitions).map(([name, [, expected]]) => [name, expected]))

export function resolveFlags(env: Record<string, string | undefined>, strict: boolean, useProductionProfile = false) {
  const flags: Record<string, boolean> = {}
  const errors: string[] = []
  for (const [name, [, expected]] of Object.entries(definitions)) {
    const configured = strict && useProductionProfile ? String(expected) : env[name]
    if (strict ? (configured ?? (expected ? undefined : 'false')) !== String(expected)
      : configured !== undefined && configured !== 'true' && configured !== 'false') {
      errors.push(strict ? `${name} harus ${expected}` : `${name} harus true atau false`)
    }
    flags[name] = configured === 'true'
  }
  if (flags.VITE_DJM_SPAREPART_EDIT_API && !flags.VITE_DJM_SPAREPART_WORKFLOW_API) {
    errors.push('VITE_DJM_SPAREPART_EDIT_API memerlukan VITE_DJM_SPAREPART_WORKFLOW_API=true')
  }
  if (flags.VITE_DJM_SPAREPART_REFERENCE_API && !flags.VITE_DJM_SPAREPART_EDIT_API) {
    errors.push('VITE_DJM_SPAREPART_REFERENCE_API memerlukan VITE_DJM_SPAREPART_EDIT_API=true')
  }
  if (flags.VITE_DJM_SPAREPART_REJECT_API && !flags.VITE_DJM_SPAREPART_EDIT_API) {
    errors.push('VITE_DJM_SPAREPART_REJECT_API memerlukan VITE_DJM_SPAREPART_EDIT_API=true')
  }
  if (flags.VITE_DJM_RACK_MASTER_API && !flags.VITE_DJM_SPAREPART_REFERENCE_API) {
    errors.push('VITE_DJM_RACK_MASTER_API memerlukan VITE_DJM_SPAREPART_REFERENCE_API=true')
  }
  if (flags.VITE_DJM_INVENTORY_STOCK_API && !flags.VITE_DJM_SPAREPART_EDIT_API) {
    errors.push('VITE_DJM_INVENTORY_STOCK_API memerlukan VITE_DJM_SPAREPART_EDIT_API=true')
  }
  if (flags.VITE_DJM_PROCUREMENT_API && !flags.VITE_DJM_INVENTORY_STOCK_API) {
    errors.push('VITE_DJM_PROCUREMENT_API memerlukan VITE_DJM_INVENTORY_STOCK_API=true')
  }
  if (flags.VITE_DJM_SPAREPART_VARIANT_API && !flags.VITE_DJM_SPAREPART_REFERENCE_API) {
    errors.push('VITE_DJM_SPAREPART_VARIANT_API memerlukan VITE_DJM_SPAREPART_REFERENCE_API=true')
  }
  if (flags.VITE_DJM_SPAREPART_VARIANT_BATCH_API && !flags.VITE_DJM_SPAREPART_VARIANT_API) {
    errors.push('VITE_DJM_SPAREPART_VARIANT_BATCH_API memerlukan VITE_DJM_SPAREPART_VARIANT_API=true')
  }
  if (flags.VITE_DJM_VEHICLE_CONFIGURATION_API &&
    (!flags.VITE_DJM_VEHICLE_MANAGEMENT_API || !flags.VITE_DJM_SPAREPART_VARIANT_BATCH_API || !flags.VITE_DJM_VEHICLE_CATALOG_API)) {
    errors.push('VITE_DJM_VEHICLE_CONFIGURATION_API memerlukan katalog, pengelolaan kendaraan, dan simpan batch varian')
  }
  if (flags.VITE_DJM_PKB_STOCK_ISSUE_API && (!flags.VITE_DJM_PKB_API || !flags.VITE_DJM_SERVICE_JOBS_API ||
    !flags.VITE_DJM_SERVICE_PRICELIST_API || !flags.VITE_DJM_INVENTORY_STOCK_API || !flags.VITE_DJM_VEHICLE_CONFIGURATION_API)) {
    errors.push('VITE_DJM_PKB_STOCK_ISSUE_API memerlukan PKB, pekerjaan servis, tarif jasa, stok, dan konfigurasi kendaraan')
  }
  if (flags.VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API &&
    (!flags.VITE_DJM_PKB_STOCK_ISSUE_API || !flags.VITE_DJM_VEHICLE_REGISTRY_API)) {
    errors.push('VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API memerlukan registri kendaraan dan estimasi PKB')
  }
  if (flags.VITE_DJM_WORKSHOP_PARTS_API && (!flags.VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API || !flags.VITE_DJM_PROCUREMENT_API)) {
    errors.push('VITE_DJM_WORKSHOP_PARTS_API memerlukan pengadaan dan konfigurasi kendaraan terdaftar')
  }
  if (flags.VITE_DJM_PKB_COMPLETION_API && !flags.VITE_DJM_WORKSHOP_PARTS_API) {
    errors.push('VITE_DJM_PKB_COMPLETION_API memerlukan VITE_DJM_WORKSHOP_PARTS_API=true')
  }
  if (flags.VITE_DJM_PHASE_A_API && !flags.VITE_DJM_PKB_COMPLETION_API) {
    errors.push('VITE_DJM_PHASE_A_API memerlukan VITE_DJM_PKB_COMPLETION_API=true')
  }
  if (flags.VITE_DJM_OWNER_INBOX_API && !flags.VITE_DJM_PHASE_A_API) {
    errors.push('VITE_DJM_OWNER_INBOX_API memerlukan VITE_DJM_PHASE_A_API=true')
  }
  if (flags.VITE_DJM_QUOTE_OWNER_REVIEW_API && !flags.VITE_DJM_PKB_STOCK_ISSUE_API) {
    errors.push('VITE_DJM_QUOTE_OWNER_REVIEW_API memerlukan VITE_DJM_PKB_STOCK_ISSUE_API=true')
  }
  if (flags.VITE_DJM_PKB_FINAL_BILL_API && (!flags.VITE_DJM_QUOTE_OWNER_REVIEW_API || !flags.VITE_DJM_PHASE_A_API)) {
    errors.push('VITE_DJM_PKB_FINAL_BILL_API memerlukan VITE_DJM_QUOTE_OWNER_REVIEW_API=true dan VITE_DJM_PHASE_A_API=true')
  }
  if (flags.VITE_DJM_CASHIER_API && (!flags.VITE_DJM_PKB_FINAL_BILL_API || !flags.VITE_DJM_PKB_STATUS_SYNC_API)) {
    errors.push('VITE_DJM_CASHIER_API memerlukan VITE_DJM_PKB_FINAL_BILL_API=true dan VITE_DJM_PKB_STATUS_SYNC_API=true')
  }
  if (flags.VITE_DJM_NOTIFICATIONS_API && (!flags.VITE_DJM_CASHIER_API || !flags.VITE_DJM_OWNER_INBOX_API)) {
    errors.push('VITE_DJM_NOTIFICATIONS_API memerlukan VITE_DJM_CASHIER_API=true dan VITE_DJM_OWNER_INBOX_API=true')
  }
  if (flags.VITE_DJM_SPAREPART_PRODUCTS_API && (!flags.VITE_DJM_SPAREPART_VARIANT_BATCH_API || !flags.VITE_DJM_VEHICLE_CONFIGURATION_API || !flags.VITE_DJM_CASHIER_API)) {
    errors.push('VITE_DJM_SPAREPART_PRODUCTS_API memerlukan VITE_DJM_SPAREPART_VARIANT_BATCH_API=true, VITE_DJM_VEHICLE_CONFIGURATION_API=true, dan VITE_DJM_CASHIER_API=true')
  }
  if (flags.VITE_DJM_JOB_WORK_STATE_API && !flags.VITE_DJM_SERVICE_JOBS_API) {
    errors.push('VITE_DJM_JOB_WORK_STATE_API memerlukan VITE_DJM_SERVICE_JOBS_API=true')
  }
  if (flags.VITE_DJM_WORKSHOP_PLAN_API && (!flags.VITE_DJM_WORKSHOP_RECORD_API || !flags.VITE_DJM_SERVICE_PRICELIST_API || !flags.VITE_DJM_SPAREPART_PRODUCTS_API)) {
    errors.push('VITE_DJM_WORKSHOP_PLAN_API memerlukan VITE_DJM_WORKSHOP_RECORD_API=true, VITE_DJM_SERVICE_PRICELIST_API=true, dan VITE_DJM_SPAREPART_PRODUCTS_API=true')
  }
  if (flags.VITE_DJM_MATERIAL_PURCHASE_API && (!flags.VITE_DJM_NOTIFICATIONS_API || !flags.VITE_DJM_SPAREPART_PRODUCTS_API || !flags.VITE_DJM_INVENTORY_STOCK_API)) {
    errors.push('VITE_DJM_MATERIAL_PURCHASE_API memerlukan VITE_DJM_NOTIFICATIONS_API=true, VITE_DJM_SPAREPART_PRODUCTS_API=true, dan VITE_DJM_INVENTORY_STOCK_API=true')
  }
  if (flags.VITE_DJM_OIL_REMINDER_API && !flags.VITE_DJM_MATERIAL_PURCHASE_API) {
    errors.push('VITE_DJM_OIL_REMINDER_API memerlukan VITE_DJM_MATERIAL_PURCHASE_API=true')
  }
  if (flags.VITE_DJM_PROCUREMENT_SIMPLE_API && (!flags.VITE_DJM_NOTIFICATIONS_API || !flags.VITE_DJM_PKB_STATUS_SYNC_API)) {
    errors.push('VITE_DJM_PROCUREMENT_SIMPLE_API memerlukan VITE_DJM_NOTIFICATIONS_API=true dan VITE_DJM_PKB_STATUS_SYNC_API=true')
  }
  if (errors.length) throw new Error(`Periksa konfigurasi fitur DJM: ${errors.join(', ')}.`)
  flags.VITE_DJM_CUSTOMER_LIST_API = Boolean(flags.VITE_DJM_CUSTOMER_API && flags.VITE_DJM_CUSTOMER_LIST_API)
  const define = Object.fromEntries(Object.entries(definitions).map(([name, [constant]]) => [constant, JSON.stringify(flags[name])]))
  return { flags, define }
}
