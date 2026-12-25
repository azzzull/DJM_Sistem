import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const ok = (json: object | null) => ({ status: 200, json })
const id = (number: number) => '05900000-0000-4000-a000-' + String(number).padStart(12, '0')
const long = 'Perbaikan kaki-kaki depan kiri dan kanan ' + 'W'.repeat(60)
const at = '2026-12-25T03:00:00Z'

/** Isi yang melebihi lebar layar. Hanya bingkai tabel yang boleh bergeser ke samping di dalamnya. */
function sideways(page: Page) {
  return page.evaluate(() => {
    const found = [document.documentElement, ...document.querySelectorAll('.shell, .auth-screen, dialog[open], .dialog-panel, .dialog-scroll-body')]
      .filter((element) => element.scrollWidth > element.clientWidth).map((element) => 'melebar: ' + (element.className || element.tagName))
    for (const element of document.querySelectorAll('main *, dialog[open] *')) {
      const { width, left, right } = element.getBoundingClientRect()
      const frame = element.closest('.management-table-frame')
      if (width > 1 && !frame && !element.closest('.sr-only') && (left < -1 || right > innerWidth + 1)) found.push('keluar layar: ' + element.className)
      if (!frame && /auto|scroll/.test(getComputedStyle(element).overflowX) && element.scrollWidth > element.clientWidth + 1
        && !element.matches('input, textarea')) found.push('bergeser: ' + element.className)
    }
    return found
  })
}

async function expectFits(page: Page) {
  for (const width of [320, 360, 390, 430, 700]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await sideways(page), `lebar ${width}`).toEqual([])
    // Gestur geser ke samping tidak memindahkan halaman.
    await page.mouse.move(width / 2, 400)
    await page.mouse.wheel(300, 0)
    expect(await page.evaluate(() => [window.scrollX, document.querySelector('.shell')!.scrollLeft])).toEqual([0, 0])
  }
}

for (const path of ['/', '/servis', '/servis/baru', '/servis/riwayat', '/stok', '/kasir', '/lainnya', '/lainnya/pengaturan', '/belanja', '/belanja/baru', '/pengingat-oli',
  '/pengadaan', '/lainnya/master-data', '/lainnya/master-data/pelanggan', '/lainnya/master-data/kendaraan', '/lainnya/master-data/sparepart',
  '/lainnya/master-data/jasa-servis', '/lainnya/master-data/rak', '/lainnya/master-data/mekanik']) {
  test(`halaman tidak bergeser ke samping di HP: ${path}`, async ({ page }) => {
    const empty = () => ok([])
    await stubSupabase(page.context(), { inventory: empty, servicePricelist: empty, pkb: empty, customer: empty, vehicleRegistry: empty,
      catalogManagement: empty, materialPurchase: empty, procurement: empty, mechanics: empty, cashier: () => ok({ total: 0, items: [] }) })
    await page.setViewportSize({ width: 390, height: 780 })
    await login(page, accounts.admin, path)
    await expect(page.locator('main h1')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expectFits(page)
  })
}

test('penawaran dengan nama pekerjaan, jasa, dan barang sangat panjang tetap selebar layar', async ({ page, context }) => {
  test.skip(process.env.DJM_E2E_PKB_STOCK_ISSUE !== 'true' || process.env.DJM_E2E_PHASE_A !== 'true', 'Aktifkan fixture penawaran PKB.')
  const jobs = [1, 2, 3].map((number) => ({ id: id(number), description: `${number} ${long}` }))
  const item = { id: id(20), label: long, qty: '1.000', unit: 'pcs', version: 2, state: 'authorized', selling_price: '9999999999.00', budget: null,
    refund: null, unit_cost: null, seller: null, purchase_date: null, purchase_reference: null, audit: [], sourcing: 'direct', proposed_cost: null,
    eta: null, ordered_at: null }
  await stubSupabase(context, {
    inventory: () => ok([]),
    servicePricelist: (rpc) => ok(rpc === 'djm_list_service_catalog'
      ? [{ id: id(30), code: 'JAS-900', name: long, category: null, active: true, general_tariff: '9999999999.00', model_count: 0 }]
      : { tariff: '9999999999.00', source: 'GENERAL' }),
    pkb(rpc) {
      const base = { pkb_id: id(10) }
      if (rpc === 'djm_get_service_order') return ok({ id: id(10), order_number: 'PKB-QA-059', status: 'diagnosing', checked_in_at: at, customer: long,
        vehicle: 'Model Uji', plate: 'B 059 QA', complaint: long, note: long, handover_requested: false, odometer_km: 41000, entrusted_items: [],
        created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ ...base, mechanics: [], custody: null, custody_history: [], custody_has_more: false,
        legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ ...base, status: 'undecided', version: 0, custody: null, custody_version: 0,
        reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ ...base, can_write: true, has_more: false, linked_job_ids: jobs.map((job) => job.id),
        records_has_more: false, records: [], items: jobs.map((job) => ({ ...job, status: 'planned', version: 1, description_editable: true,
          start_block: 'approval_required', created_at: at, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] })) })
      if (rpc === 'djm_get_pkb_estimation') return ok({ ...base, model_id: null, year: null, vehicle_id: id(26), brand_id: null, configuration: null,
        can_write: true, jobs: jobs.map((job, index) => ({ ...job, status: 'planned', version: 1, work_approved: false, legacy_quote: false,
          mechanics: [], quotes: [], issues: [], non_stock_items: index ? [] : [item] })) })
      return ok(null)
    },
  })
  await page.setViewportSize({ width: 390, height: 780 })
  await login(page, accounts.admin, `/servis/${id(10)}`)
  const open = page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first()
  await expect(open).toBeVisible()
  await expectFits(page)
  await open.click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await offer.getByRole('button', { name: /^Pilih Perbaikan/ }).click()
  await expect(offer.getByRole('status').filter({ hasText: 'Total estimasi' })).toContainText('Rp.')
  await expectFits(page)
  if (process.env.DJM_SHOT) {
    await page.setViewportSize({ width: 320, height: 2400 })
    await page.screenshot({ path: process.env.DJM_SHOT + '/penawaran-panjang-320.png' })
  }
  await offer.getByRole('tab', { name: 'Non-stok' }).click()
  await expectFits(page)
})
