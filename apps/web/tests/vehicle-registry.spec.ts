import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const path = '/lainnya/master-data/kendaraan'
const customerId = '01200000-0000-4000-a000-000000000010'
const otherCustomerId = '01200000-0000-4000-a000-000000000011'
const brandId = '01200000-0000-4000-a000-000000000020'
const modelId = '01200000-0000-4000-a000-000000000030'
const idAt = (n: number) => `01200000-0000-4000-a000-${String(n + 100).padStart(12, '0')}`
const vehicleId = idAt(1)
const catalog = [{ id: brandId, name: 'Hyundai', models: [{ id: modelId, name: 'Trajet' }] }]
const clear = { classification: 'clear', items: [], total_matches: 0, has_more: false }
const row = { vehicle_id: vehicleId, plate: 'B 1200 QA', brand: 'Hyundai', model: 'Trajet',
  year: 2022, is_active: true, owner_name: 'Pelanggan QA' }
const history = { total: 1, items: [{ id: idAt(80), identifier: 'B 1200 QA', valid_from: '2026-11-22', valid_to: null }] }
const detail = { ...row, chassis_number: 'QAVIN012', chassis_verified: true, engine_number: 'QAENG012',
  row_version: 1, brand_id: brandId, model_id: modelId,
  color: 'Biru', owner_since: '2026-11-22', last_odometer_km: 18000, plate_history: history,
  engine_history: { ...history, items: [{ ...history.items[0], identifier: 'QAENG012' }] } }
const candidate = { vehicle_id: vehicleId, plate: row.plate, brand: row.brand, model: row.model,
  ownership: 'same_customer', is_active: true, matched_by: ['chassis'], chassis_suffix: 'N012', engine_suffix: 'G012',
  verified_chassis: true, plate_differs: false, chassis_differs: false, engine_differs: false,
  matched_historical_plate: false, matched_historical_engine: false }
const customers = [
  { id: customerId, name: 'Pelanggan QA', phone: null, is_active: true },
  { id: otherCustomerId, name: 'Pelanggan Lain', phone: null, is_active: true },
]

function customerResponse(rpc: string, args: Record<string, unknown>) {
  if (rpc === 'djm_search_customers') {
    return { status: 200, json: { items: customers.filter(({ name }) => name.toLowerCase().includes(String(args.p_query).toLowerCase())) } }
  }
  const customer = customers.find(({ id }) => id === args.p_customer_id)
  return customer ? { status: 200, json: { ...customer, whatsapp_phone: null, address: null, note: null, row_version: 1 } }
    : { status: 400, json: { code: 'P0002', message: 'Tidak ditemukan' } }
}

async function keyboardChoose(field: Locator, term: string) {
  await field.fill(term)
  await expect(field).toHaveAttribute('aria-expanded', 'true')
  await field.press('ArrowDown')
  await field.press('Enter')
}

async function openPkb(page: Page) {
  await login(page, accounts.admin, '/servis/baru')
  await keyboardChoose(page.getByRole('combobox', { name: 'Cari pelanggan' }), 'Pelanggan QA')
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  return page.getByRole('dialog', { name: 'Tambah Kendaraan' })
}

async function enterPlate(dialog: Locator) {
  await dialog.getByRole('textbox', { name: 'Plat Nomer' }).fill(row.plate)
}

async function chooseCatalog(dialog: Locator) {
  await keyboardChoose(dialog.getByRole('combobox', { name: 'Merek kendaraan' }), 'Hyundai')
  await keyboardChoose(dialog.getByRole('combobox', { name: 'Model kendaraan' }), 'Trajet')
}

const widths = [320, 360, 375, 390, 430, 768, 1024, 1440]
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => [document.documentElement, document.body, document.querySelector('.shell')!]
    .every((el) => el.scrollWidth <= el.clientWidth))).toBe(true)
}

test('daftar kendaraan memakai pagination, pencarian, filter dan urutan server; detail menampilkan identitas dan histori', async ({ page, context }, info) => {
  const rows = Array.from({ length: 22 }, (_, index) => ({ ...row, vehicle_id: idAt(index + 1),
    plate: index ? `B ${1200 + index} QA` : row.plate, is_active: index !== 21,
    owner_name: index === 1 ? 'W'.repeat(120) : row.owner_name }))
  await stubSupabase(context, { vehicleRegistry(rpc, args, account) {
    expect(account.role).toBe('owner')
    if (rpc === 'djm_get_vehicle_detail') {
      expect(args.p_vehicle_id).toBe(vehicleId)
      return { status: 200, json: detail }
    }
    expect(rpc).toBe('djm_list_vehicles')
    const { p_query, p_sort, p_status, p_limit, p_offset } = args as {
      p_query: string; p_sort: string; p_status: string; p_limit: number; p_offset: number
    }
    expect(p_limit).toBe(20)
    const matching = rows.filter((entry) => (p_status === 'all' || (p_status === 'active') === entry.is_active) &&
      (!p_query || (p_query === 'QAVIN012' && entry.vehicle_id === vehicleId)))
    if (p_sort === 'plate_desc') matching.reverse()
    return { status: 200, json: { items: matching.slice(p_offset, p_offset + p_limit), total: matching.length } }
  } })
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, accounts.owner, '/lainnya/master-data')
  await page.locator('#konten').getByRole('link', { name: /^Kendaraan\b/ }).click()
  const table = page.getByRole('table', { name: 'Daftar kendaraan' })
  await expect(table.getByRole('row')).toHaveCount(21)
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    if (width < 768) await expect(page.getByRole('list', { name: 'Daftar kendaraan' })).toBeVisible()
    await noOverflow(page)
    if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath(`registry-${width}.png`) })
  }
  await page.getByRole('button', { name: 'Halaman berikutnya' }).click()
  await expect(table.getByRole('row')).toHaveCount(3)
  await expect(page.getByRole('status').filter({ hasText: '21–22 dari 22' })).toBeVisible()
  const sorting = page.getByRole('combobox', { name: 'Urutkan kendaraan' })
  await sorting.click()
  await page.getByRole('option', { name: 'Plat Z–A' }).click()
  await expect(table.getByRole('rowheader').first()).toHaveText('B 1221 QA')
  await page.getByRole('combobox', { name: 'Status kendaraan' }).click()
  await page.getByRole('option', { name: 'Aktif', exact: true }).click()
  await expect(table.getByRole('rowheader').first()).toHaveText('B 1220 QA')
  await page.getByRole('searchbox', { name: 'Cari kendaraan' }).fill('QAVIN012')
  await page.getByRole('link', { name: 'Lihat detail B 1200 QA' }).click()
  await expect(page).toHaveURL(`${path}/${vehicleId}`)
  const identity = page.getByRole('region', { name: 'Identitas kendaraan' })
  await expect(identity).toContainText('QAVIN012')
  await expect(identity).toContainText('QAENG012')
  await expect(identity).toContainText('Biru')
  await expect(page.getByRole('region', { name: 'Kepemilikan' })).toContainText('Pelanggan QA')
  const engineHistory = page.getByRole('region', { name: 'Riwayat nomor mesin' })
  await expect(engineHistory.getByText('QAENG012').first()).toBeVisible()
  const historyTable = engineHistory.getByRole('table')
  await historyTable.getByRole('row').last().hover()
  expect(await historyTable.evaluate((table) => {
    const frame = table.parentElement!
    const bounds = frame.getBoundingClientRect()
    const corner = document.elementFromPoint(bounds.left + 1, bounds.bottom - 1)
    return !table.contains(corner) && parseFloat(getComputedStyle(frame).borderBottomLeftRadius) > 0
  })).toBe(true)
  await expect(page.getByRole('button', { name: 'Edit Informasi Umum' })).toBeVisible()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await noOverflow(page)
    if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath(`vehicle-detail-${width}.png`) })
  }
  await page.getByRole('link', { name: 'Daftar Kendaraan' }).click()
  await expect(page.getByRole('searchbox', { name: 'Cari kendaraan' })).toHaveValue('QAVIN012')
})

test('Admin mendaftarkan kendaraan dari Master Data dengan verifikasi nomor rangka dan akses keyboard', async ({ page, context }, info) => {
  let writes = 0
  await stubSupabase(context, {
    customer(rpc, args) {
      if (rpc === 'djm_search_customers') return customerResponse(rpc, args)
      expect(rpc).toBe('djm_get_customer_detail')
      expect(args.p_customer_id).toBe(customerId)
      return { status: 200, json: { ...customers[0], phone: '+62215550123', whatsapp_phone: '+6281234567890',
        address: 'Jakarta', note: null, row_version: 1 } }
    },
    catalog: () => ({ status: 200, json: catalog }),
    vehicleRegistry(rpc, args, account) {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_list_vehicles') return { status: 200, json: { items: [], total: 0 } }
      if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: detail }
      if (rpc === 'djm_find_vehicle_candidates') {
        expect(args).toMatchObject({ p_customer_id: customerId, p_chassis: 'QAVIN012' })
        return { status: 200, json: clear }
      }
      expect(rpc).toBe('djm_register_vehicle_checked')
      expect(args).toMatchObject({ p_customer_id: customerId, p_brand_id: brandId, p_model_id: modelId,
        p_plate: row.plate, p_identity_confirmed: true, p_year: 2022, p_color: 'Biru' })
      writes += 1
      return { status: 200, json: { status: 'registered', customer_id: customerId, vehicle_id: vehicleId } }
    } })
  await page.setViewportSize({ width: 320, height: 780 })
  await login(page, accounts.admin, path)
  const launch = page.getByRole('button', { name: 'Tambah Kendaraan' })
  await launch.focus()
  await launch.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  const customer = dialog.getByRole('combobox', { name: 'Cari pelanggan' })
  await expect(customer).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(launch).toBeFocused()
  await launch.press('Enter')
  await keyboardChoose(customer, 'Pelanggan QA')
  await expect(dialog.getByRole('textbox', { name: 'Plat Nomer' })).toBeFocused()
  const profile = dialog.locator('.customer-profile')
  for (const text of ['Pelanggan QA', '+62215550123', '+6281234567890', 'Jakarta']) {
    await expect(profile).toContainText(text)
  }
  const plateToggle = dialog.getByRole('button', { name: 'Kendaraan tidak memiliki plat?' })
  await plateToggle.hover()
  await expect(plateToggle).toHaveCSS('text-decoration-line', 'none')
  await plateToggle.click()
  const restorePlate = dialog.getByRole('button', { name: 'Gunakan Nomor Polisi' })
  await expect(restorePlate).toHaveCSS('text-decoration-line', 'none')
  await restorePlate.click()
  await dialog.getByRole('textbox', { name: 'Nomor rangka' }).fill('QA-VIN-012')
  await enterPlate(dialog)
  await chooseCatalog(dialog)
  await dialog.getByRole('textbox', { name: 'Tahun' }).fill('2022')
  await dialog.getByRole('textbox', { name: 'Warna' }).fill('Biru')
  const save = dialog.getByRole('button', { name: 'Simpan kendaraan' })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Konfirmasi nomor rangka')
  await dialog.getByRole('checkbox', { name: /Saya telah mencocokkan/ }).check()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 })
    await noOverflow(page)
    expect(await dialog.locator('.dialog-panel').evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true)
    if (width === 320 || width === 1440) await page.screenshot({ path: info.outputPath(`vehicle-form-${width}.png`) })
  }
  const brandBox = await dialog.getByRole('combobox', { name: 'Merek kendaraan' }).boundingBox()
  const modelBox = await dialog.getByRole('combobox', { name: 'Model kendaraan' }).boundingBox()
  expect(brandBox).not.toBeNull()
  expect(modelBox?.y).toBe(brandBox?.y)
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await save.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Kendaraan berhasil didaftarkan.' })).toBeVisible()
  expect(writes).toBe(1)
})

test('detail pelanggan memakai konteks tetap dan memuat ulang kendaraan setelah registrasi', async ({ page, context }, info) => {
  let registered = false
  const reads: string[] = []
  const customerPath = `/lainnya/master-data/pelanggan/${customerId}`
  await stubSupabase(context, {
    customer(rpc, args) {
      expect(rpc).toBe('djm_get_customer_detail')
      expect(args.p_customer_id).toBe(customerId)
      return customerResponse(rpc, args)
    },
    catalog: () => ({ status: 200, json: catalog }),
    vehicles(id) {
      reads.push(id)
      return { status: 200, json: registered ? [row] : [] }
    },
    vehicleRegistry(rpc, args, account) {
      expect(account.role).toBe('admin')
      expect(args.p_customer_id).toBe(customerId)
      if (rpc === 'djm_find_vehicle_candidates') {
        expect(args.p_plate).toBe('B1200QA')
        return { status: 200, json: clear }
      }
      expect(rpc).toBe('djm_register_vehicle_checked')
      expect(args).toMatchObject({ p_plate: row.plate, p_brand_id: brandId, p_model_id: modelId })
      registered = true
      return { status: 200, json: { status: 'registered', customer_id: customerId, vehicle_id: vehicleId } }
    },
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await login(page, accounts.admin, customerPath)
  const vehicles = page.getByRole('region', { name: 'Kendaraan aktif' })
  await expect(vehicles.getByText('Tidak ada kendaraan aktif')).toBeVisible()
  const launch = vehicles.getByRole('button', { name: 'Tambah Kendaraan' })
  await launch.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await expect(dialog.getByRole('textbox', { name: 'Plat Nomer' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(launch).toBeFocused()
  await launch.press('Enter')
  await expect(dialog).toContainText('Pelanggan terpilih Pelanggan QA')
  await expect(dialog.getByRole('combobox', { name: 'Cari pelanggan' })).toHaveCount(0)
  await enterPlate(dialog)
  await chooseCatalog(dialog)
  await expect(dialog.getByRole('button', { name: '+ Tambah Merek Baru' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '+ Tambah Model Baru' })).toBeVisible()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 })
    await noOverflow(page)
    expect(await dialog.locator('.dialog-panel').evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true)
    if (width === 320 || width === 1440) await page.screenshot({ path: info.outputPath(`detail-pelanggan-kendaraan-${width}.png`) })
  }
  await dialog.getByRole('button', { name: 'Simpan kendaraan' }).press('Enter')
  await expect(dialog).toBeHidden()
  await expect(vehicles.getByRole('status').filter({ hasText: 'Kendaraan berhasil ditambahkan.' })).toBeVisible()
  await expect(vehicles.getByRole('list', { name: 'Kendaraan aktif' })).toContainText(row.plate)
  await expect(page).toHaveURL(customerPath)
  expect(reads).toEqual([customerId, customerId])
})

test('PKB memakai request key yang sama saat retry dan memilih UUID setelah refresh', async ({ page, context }) => {
  let key: unknown
  let completed = false
  let unblock = () => {}
  const gate = new Promise<void>((resolve) => { unblock = resolve })
  await stubSupabase(context, { customer: customerResponse, catalog: () => ({ status: 200, json: catalog }),
    async vehicles(id) {
      expect(id).toBe(customerId)
      if (!completed) return { status: 200, json: [] }
      await gate
      return { status: 200, json: [row] }
    },
    vehicleRegistry(rpc, args) {
      if (rpc === 'djm_get_vehicle_detail') {
        expect(args.p_vehicle_id).toBe(vehicleId)
        return { status: 200, json: detail }
      }
      expect(args.p_customer_id).toBe(customerId)
      if (rpc === 'djm_find_vehicle_candidates') return { status: 200, json: clear }
      expect(rpc).toBe('djm_register_vehicle_checked')
      if (!key) {
        key = args.p_request_key
        return { status: 503, json: { code: 'XX000' } }
      }
      expect(args.p_request_key).toBe(key)
      completed = true
      return { status: 200, json: { status: 'registered', customer_id: customerId, vehicle_id: vehicleId } }
    } })
  await login(page, accounts.admin, '/servis/baru')
  await keyboardChoose(page.getByRole('combobox', { name: 'Cari pelanggan' }), 'Pelanggan QA')
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await enterPlate(dialog)
  await chooseCatalog(dialog)
  const save = dialog.getByRole('button', { name: 'Simpan kendaraan' })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
  await save.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Memuat kendaraan pelanggan…')).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
  unblock()
  await expect(page.getByRole('radio', { name: 'Hyundai Trajet · B 1200 QA' })).toBeChecked()
  await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
  await expect(page.getByLabel('Kilometer masuk')).toBeVisible()
})

test('hasil bermasalah gagal tertutup, konflik server mengunci simpan, dan UUID existing bisa dipilih', async ({ page, context }) => {
  // Ditentukan per tahap, bukan per panggilan, karena form juga memeriksa saat identitas diketik.
  let phase = 1
  let writes = 0
  const foreign = { ...candidate, ownership: 'other_customer', is_active: false, engine_differs: true,
    matched_historical_engine: true, matched_by: ['engine'] }
  await stubSupabase(context, { customer: customerResponse, catalog: () => ({ status: 200, json: catalog }),
    vehicles: () => ({ status: 200, json: [row] }),
    vehicleRegistry(rpc) {
      if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: detail }
      if (rpc === 'djm_register_vehicle_checked') {
        writes += 1
        return { status: 200, json: { status: 'conflict', candidates: {
          classification: 'conflicting', items: [foreign], has_more: false, total_matches: 1,
        } } }
      }
      expect(rpc).toBe('djm_find_vehicle_candidates')
      if (phase === 1) return { status: 200, json: { ...clear, has_more: true } }
      if (phase === 2) return { status: 200, json: {
        classification: 'multiple', total_matches: 21, has_more: true,
        items: Array.from({ length: 20 }, (_, index) => ({ ...foreign, vehicle_id: idAt(index + 3) })),
      } }
      if (phase === 3) return { status: 200, json: clear }
      return { status: 200, json: { classification: 'exact', total_matches: 1, has_more: false, items: [candidate] } }
    } })
  const dialog = await openPkb(page)
  await enterPlate(dialog)
  await chooseCatalog(dialog)
  const save = dialog.getByRole('button', { name: 'Simpan kendaraan' })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Pemeriksaan kendaraan gagal')
  expect(writes).toBe(0)
  phase = 2
  await save.click()
  await expect(dialog.getByText('Menampilkan 20 dari 21 kandidat.', { exact: false })).toBeVisible()
  await expect(save).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Kembali ke Form' }).click()
  await dialog.getByRole('textbox', { name: 'Plat Nomer' }).fill('B 1209 QA')
  phase = 3
  await save.click()
  await expect(dialog.getByText('Identitas bertentangan')).toBeVisible()
  await expect(dialog.getByText('Kendaraan terdaftar dengan kepemilikan berbeda.')).toBeVisible()
  await expect(dialog.getByText(/Kendaraan nonaktif/)).toBeVisible()
  await expect(dialog.getByText('Nomor mesin ditemukan dalam riwayat kendaraan.')).toBeVisible()
  await expect(save).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Kembali ke Form' }).click()
  await dialog.getByRole('textbox', { name: 'Plat Nomer' }).fill(row.plate)
  phase = 4
  await save.click()
  await dialog.getByRole('button', { name: 'Gunakan kendaraan ini' }).click()
  await expect(page.getByRole('radio', { name: 'Hyundai Trajet · B 1200 QA' })).toBeChecked()
  expect(writes).toBe(1)
})

test('refresh kendaraan lama dibatalkan jika pelanggan berubah setelah registrasi', async ({ page, context }) => {
  let registered = false
  let unblock = () => {}
  const gate = new Promise<void>((resolve) => { unblock = resolve })
  await stubSupabase(context, { customer: customerResponse, catalog: () => ({ status: 200, json: catalog }),
    async vehicles(id) {
      if (!registered || id === otherCustomerId) return { status: 200, json: [] }
      await gate
      return { status: 200, json: [row] }
    },
    vehicleRegistry(rpc) {
      if (rpc === 'djm_find_vehicle_candidates') return { status: 200, json: clear }
      registered = true
      return { status: 200, json: { status: 'registered', customer_id: customerId, vehicle_id: vehicleId } }
    } })
  const dialog = await openPkb(page)
  await enterPlate(dialog)
  await chooseCatalog(dialog)
  const refresh = page.waitForRequest((request) => request.url().endsWith('/rpc/djm_list_customer_vehicles'))
  await dialog.getByRole('button', { name: 'Simpan kendaraan' }).click()
  const request = await refresh
  const cancelled = page.waitForEvent('requestfailed', (failed) => failed === request)
  await page.getByRole('button', { name: 'Ganti Pelanggan' }).click()
  await keyboardChoose(page.getByRole('combobox', { name: 'Cari pelanggan' }), 'Pelanggan Lain')
  await cancelled
  unblock()
  await expect(page.getByText('Pelanggan ini belum memiliki kendaraan terdaftar')).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
})

test('Admin mengedit informasi umum dan melengkapi VIN dengan versi terbaru', async ({ page, context }) => {
  let record = { ...detail, chassis_number: null as string | null, chassis_verified: false }
  await stubSupabase(context, { catalog: () => ({ status: 200, json: catalog }),
    vehicleRegistry(rpc, args, account) {
      expect(account.role).toBe('admin')
      expect(args.p_vehicle_id).toBe(vehicleId)
      if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: record }
      expect(args.p_expected_version).toBe(record.row_version)
      if (rpc === 'djm_update_vehicle_details') {
        expect(args).toMatchObject({ p_brand_id: brandId, p_model_id: modelId, p_year: 2024, p_color: 'Hitam' })
        record = { ...record, year: 2024, color: 'Hitam', row_version: 2 }
      } else {
        expect(rpc).toBe('djm_update_vehicle_identity')
        expect(args).toMatchObject({ p_plate: row.plate, p_chassis: 'VIN BARU', p_engine: detail.engine_number,
          p_identity_confirmed: true, p_reason: 'Lengkapi dari kendaraan' })
        record = { ...record, chassis_number: 'VIN BARU', chassis_verified: true, row_version: 3 }
      }
      return { status: 200, json: { row_version: record.row_version, vehicle_id: vehicleId, is_active: true } }
    } })
  await login(page, accounts.admin, `${path}/${vehicleId}`)
  await page.getByRole('button', { name: 'Edit Informasi Umum' }).click()
  const general = page.getByRole('dialog', { name: 'Edit Informasi Umum' })
  await general.getByRole('textbox', { name: 'Tahun' }).fill('2024')
  await general.getByRole('textbox', { name: 'Warna' }).fill('Hitam')
  await general.getByRole('button', { name: 'Simpan Perubahan' }).click()
  await expect(page.getByRole('region', { name: 'Identitas kendaraan' })).toContainText('Hitam')
  await page.getByRole('button', { name: 'Edit Identitas' }).click()
  const identity = page.getByRole('dialog', { name: 'Edit Identitas Kendaraan' })
  await identity.getByRole('textbox', { name: 'Nomor rangka' }).fill('VIN BARU')
  await identity.getByRole('textbox', { name: 'Alasan perubahan' }).fill('Lengkapi dari kendaraan')
  await identity.getByRole('checkbox').check()
  await identity.getByRole('button', { name: 'Simpan Perubahan' }).click()
  await expect(page.getByRole('region', { name: 'Identitas kendaraan' })).toContainText('VIN BARU')
  await page.getByRole('button', { name: 'Edit Identitas' }).click()
  await expect(identity.getByRole('textbox', { name: 'Nomor rangka' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Nonaktifkan Kendaraan' })).toHaveCount(0)
})

test('Owner melihat penolakan dependensi lalu konfirmasi kendaraan nonaktif dari server', async ({ page, context }) => {
  let attempts = 0
  await stubSupabase(context, { vehicleRegistry(rpc, args, account) {
    expect(account.role).toBe('owner')
    if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: { ...detail, is_active: attempts < 2, row_version: attempts < 2 ? 1 : 2 } }
    expect(rpc).toBe('djm_deactivate_vehicle')
    expect(args).toEqual({ p_vehicle_id: vehicleId, p_expected_version: 1, p_reason: 'Tidak beroperasi' })
    if (++attempts === 1) return { status: 409, json: { code: '23514' } }
    return { status: 200, json: { row_version: 2, vehicle_id: vehicleId, is_active: false } }
  } })
  await page.setViewportSize({ width: 320, height: 780 })
  await login(page, accounts.owner, `${path}/${vehicleId}`)
  await page.getByRole('button', { name: 'Nonaktifkan Kendaraan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nonaktifkan Kendaraan' })
  await dialog.getByRole('textbox', { name: 'Alasan penonaktifan' }).fill('Tidak beroperasi')
  const save = dialog.getByRole('button', { name: 'Nonaktifkan Kendaraan' })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Selesaikan PKB')
  await noOverflow(page)
  await save.click()
  await expect(page.getByText('Nonaktif', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Daftar Kendaraan' })).toHaveAttribute('href', path)
})

test('Admin memindahkan kepemilikan dari detail; riwayat servis pemilik lama tetap tampil tanpa data pribadi', async ({ page, context }, info) => {
  let owner = customers[0]!
  let version = 1
  const calls: Record<string, unknown>[] = []
  await stubSupabase(context, { customer: customerResponse, vehicleRegistry(rpc, args) {
    if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: { ...detail, owner_name: owner.name, row_version: version } }
    expect(rpc).toBe('djm_transfer_vehicle_ownership')
    calls.push(args)
    if (calls.length === 1) return { status: 400, json: { code: '23514', message: 'aktif', details: 'transfer_active_pkb' } }
    owner = customers[1]!
    version = 2
    return { status: 200, json: { vehicle_id: vehicleId, row_version: 2, is_active: true } }
  } })
  await context.route('**/rpc/djm_get_vehicle_service_record', (route) => route.fulfill({ json: { total: 2,
    owners: [{ id: idAt(60), valid_from: '2026-12-29', valid_to: null }, { id: idAt(61), valid_from: '2026-01-02', valid_to: '2026-12-29' }],
    visits: [
      { id: idAt(70), number: 'PKB-2026-00070', status: 'in_progress', checked_in_at: '2026-12-29T03:00:00Z', odometer_km: null, complaint: null, previous_owner: version === 1 ? false : true,
        jobs: [{ id: idAt(71), description: 'Ganti kampas rem', done: false }], items: [] },
      { id: idAt(72), number: 'PKB-2026-00010', status: 'completed', checked_in_at: '2026-03-01T03:00:00Z', odometer_km: 45200, complaint: 'Rem bunyi', previous_owner: true,
        jobs: [{ id: idAt(73), description: 'Servis berkala', done: true }],
        items: [{ id: idAt(74), service: true, description: 'Jasa ganti oli', qty: '1', unit: null }, { id: idAt(75), service: false, description: 'Oli mesin', qty: '3.500', unit: 'liter' }] },
    ] } }))
  await login(page, accounts.admin, `${path}/${vehicleId}`)
  const record = page.getByRole('region', { name: 'Riwayat servis' })
  await expect(record.getByText('Oli mesin · 3,5 liter')).toBeVisible()
  await expect(record.getByText('45.200 km')).toBeVisible()
  await expect(record.getByText('Ganti kampas rem (belum selesai)')).toBeVisible()
  await expect(record).not.toContainText('Pelanggan QA')
  await expect(record).not.toContainText('Rp.')
  await page.getByRole('region', { name: 'Kepemilikan' }).getByRole('button', { name: 'Pindah Tangan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Pindah Tangan' })
  await keyboardChoose(dialog.getByRole('combobox', { name: 'Cari pelanggan' }), 'Pelanggan Lain')
  await expect(dialog.getByText('QAVIN012')).toBeVisible()
  const move = dialog.getByRole('button', { name: 'Pindahkan Kendaraan' })
  await dialog.getByRole('textbox', { name: 'Alasan pindah tangan' }).fill('Dibeli dari pemilik lama')
  await move.click()
  await expect(dialog.getByRole('alert')).toContainText('Cocokkan identitas')
  expect(calls).toHaveLength(0)
  await dialog.getByRole('checkbox').check()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await noOverflow(page)
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    if (width === 390) await page.screenshot({ path: info.outputPath('transfer-390.png') })
  }
  await move.click()
  await expect(dialog.getByRole('alert')).toContainText('PKB yang belum selesai')
  await move.click()
  await expect(page.getByText('Kendaraan sekarang milik Pelanggan Lain.')).toBeVisible()
  expect(calls.at(-1)).toEqual({ p_vehicle_id: vehicleId, p_expected_version: 1, p_customer_id: otherCustomerId, p_identity_confirmed: true, p_note: 'Dibeli dari pemilik lama' })
  await expect(page.getByRole('region', { name: 'Kepemilikan' })).toContainText('Pelanggan Lain')
  await page.setViewportSize({ width: 390, height: 844 })
  await record.screenshot({ path: info.outputPath('record-390.png') })
})

test('PKB: kendaraan milik pelanggan lain dipindahkan lalu langsung terpilih', async ({ page, context }) => {
  let moved = false
  await stubSupabase(context, { customer: customerResponse, catalog: () => ({ status: 200, json: catalog }),
    vehicles: () => ({ status: 200, json: moved ? [row] : [] }),
    vehicleRegistry(rpc, args) {
      if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: { ...detail, chassis_number: null, chassis_verified: false } }
      if (rpc === 'djm_find_vehicle_candidates') return { status: 200, json: { classification: 'potential', total_matches: 1, has_more: false,
        items: [{ ...candidate, ownership: 'other_customer', matched_by: ['plate'], verified_chassis: false }] } }
      expect(rpc).toBe('djm_transfer_vehicle_ownership')
      expect(args).toMatchObject({ p_vehicle_id: vehicleId, p_customer_id: customerId })
      moved = true
      return { status: 200, json: { vehicle_id: vehicleId, row_version: 2, is_active: true } }
    } })
  const dialog = await openPkb(page)
  await enterPlate(dialog)
  await chooseCatalog(dialog)
  await dialog.getByRole('button', { name: 'Simpan kendaraan' }).click()
  await dialog.getByRole('button', { name: 'Pindah Tangan' }).click()
  await expect(dialog.getByText(/Nomor rangka belum tercatat/)).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Alasan pindah tangan' }).fill('Dibeli dari pemilik lama')
  await dialog.getByRole('checkbox', { name: /sudah saya cocokkan/ }).check()
  await dialog.getByRole('button', { name: 'Pindahkan Kendaraan' }).click()
  await expect(page.getByRole('radio', { name: 'Hyundai Trajet · B 1200 QA' })).toBeChecked()
  await expect(dialog).toHaveCount(0)
})

test('PKB: nomor rangka yang sudah tercatat langsung menampilkan riwayat dan opsi pindah tangan tanpa Simpan', async ({ page, context }, info) => {
  let moved = false
  const checked: unknown[] = []
  await stubSupabase(context, { customer: customerResponse, catalog: () => ({ status: 200, json: catalog }),
    vehicles: () => ({ status: 200, json: moved ? [row] : [] }),
    vehicleRegistry(rpc, args) {
      if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: { ...detail, owner_name: 'Budi' } }
      if (rpc === 'djm_find_vehicle_candidates') {
        checked.push(args.p_chassis)
        return { status: 200, json: args.p_chassis === 'QAVIN012' ? { classification: 'exact', total_matches: 1, has_more: false,
          items: [{ ...candidate, ownership: 'other_customer' }] } : clear }
      }
      expect(rpc).toBe('djm_transfer_vehicle_ownership')
      moved = true
      return { status: 200, json: { vehicle_id: vehicleId, row_version: 2, is_active: true } }
    } })
  await context.route('**/rpc/djm_get_vehicle_service_record', (route) => route.fulfill({ json: { total: 1,
    owners: [{ id: idAt(60), valid_from: '2026-06-01', valid_to: null }, { id: idAt(61), valid_from: '2026-01-02', valid_to: '2026-06-01' }],
    visits: [{ id: idAt(72), number: 'PKB-2026-00010', status: 'completed', checked_in_at: '2026-03-01T03:00:00Z', odometer_km: 45200,
      complaint: 'Rem bunyi', previous_owner: true, jobs: [{ id: idAt(73), description: 'Ganti kampas rem', done: true }], items: [] }] } }))
  const dialog = await openPkb(page)
  const chassis = dialog.getByRole('textbox', { name: 'Nomor rangka / VIN' })
  await chassis.fill('QAVIN01')
  await expect.poll(() => checked).toContain('QAVIN01')
  await expect(dialog.getByText('Kendaraan sudah tercatat')).toHaveCount(0)
  await chassis.fill('qavin012')
  await expect(dialog.getByText('B 1200 QA · Hyundai Trajet · Nomor rangka sama · Milik Budi (pemilik lama)')).toBeVisible()
  await dialog.getByRole('button', { name: 'Lihat Riwayat & Kepemilikan' }).click()
  await expect(dialog.getByText('Milik Budi (pemilik lama)', { exact: true })).toBeVisible()
  const record = dialog.getByRole('region', { name: 'Riwayat kendaraan' })
  await expect(record.getByText(/Pemilik sebelumnya · .*2026 – /)).toBeVisible()
  await expect(record.getByText('Ganti kampas rem')).toBeVisible()
  // Tautan ke PKB lama akan membuang isian yang belum disimpan.
  await expect(record.getByRole('link')).toHaveCount(0)
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await noOverflow(page)
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    if (width === 390) await page.screenshot({ path: info.outputPath('candidate-390.png') })
  }
  await dialog.getByRole('button', { name: 'Kembali ke Form' }).click()
  await expect(chassis).toHaveValue('QAVIN012')
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    if (width === 390) await page.screenshot({ path: info.outputPath('notice-390.png') })
  }
  await dialog.getByRole('button', { name: 'Pindah Tangan' }).click()
  await expect(dialog.getByRole('definition').filter({ hasText: 'Budi (pemilik lama)' })).toBeVisible()
  await expect(dialog.getByRole('definition').filter({ hasText: 'Pelanggan QA (pemilik baru)' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('transfer-names.png') })
  await dialog.getByRole('textbox', { name: 'Alasan pindah tangan' }).fill('Dibeli dari pemilik lama')
  await dialog.getByRole('checkbox', { name: /sudah saya cocokkan/ }).check()
  await dialog.getByRole('button', { name: 'Pindahkan Kendaraan' }).click()
  await expect(page.getByRole('radio', { name: 'Hyundai Trajet · B 1200 QA' })).toBeChecked()
})

test('PKB: pindah tangan sekaligus ganti plat; plat yang gagal bisa dilewati tanpa mengulang perpindahan', async ({ page, context }) => {
  let version = 1
  const identity: Record<string, unknown>[] = []
  await stubSupabase(context, { customer: customerResponse, catalog: () => ({ status: 200, json: catalog }),
    vehicles: () => ({ status: 200, json: version > 1 ? [row] : [] }),
    vehicleRegistry(rpc, args) {
      if (rpc === 'djm_get_vehicle_detail') return { status: 200, json: detail }
      if (rpc === 'djm_find_vehicle_candidates') return { status: 200, json: { classification: 'conflicting', total_matches: 1, has_more: false,
        items: [{ ...candidate, ownership: 'unknown', matched_by: ['chassis'], plate_differs: true }] } }
      if (rpc === 'djm_update_vehicle_identity') { identity.push(args); return { status: 409, json: { code: '23505' } } }
      expect(rpc).toBe('djm_transfer_vehicle_ownership')
      version = 2
      return { status: 200, json: { vehicle_id: vehicleId, row_version: 2, is_active: true } }
    } })
  const dialog = await openPkb(page)
  await dialog.getByRole('textbox', { name: 'Nomor rangka / VIN' }).fill('QAVIN012')
  await dialog.getByRole('textbox', { name: /plat/i }).fill('D 77 BARU')
  await expect(dialog.getByText(/Pemilik belum tercatat/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Lihat Riwayat & Kepemilikan' }).click()
  await expect(dialog.getByText('Plat berbeda, cek pindah tangan')).toBeVisible()
  await dialog.getByRole('button', { name: 'Pindah Tangan' }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Sekalian ganti plat B 1200 QA menjadi D 77 BARU' })).toBeChecked()
  await dialog.getByRole('textbox', { name: 'Alasan pindah tangan' }).fill('Dibeli dari pemilik lama')
  await dialog.getByRole('checkbox', { name: /sudah saya cocokkan/ }).check()
  await dialog.getByRole('button', { name: 'Pindahkan Kendaraan' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Kendaraan sudah dipindahkan, tetapi plat belum berubah. Plat baru sudah tercatat pada kendaraan lain.')
  expect(identity[0]).toMatchObject({ p_vehicle_id: vehicleId, p_expected_version: 2, p_plate: 'D 77 BARU', p_chassis: detail.chassis_number,
    p_engine: detail.engine_number, p_identity_confirmed: true, p_reason: 'Dibeli dari pemilik lama' })
  await dialog.getByRole('button', { name: 'Lanjut Tanpa Ganti Plat' }).click()
  await expect(page.getByRole('radio', { name: 'Hyundai Trajet · B 1200 QA' })).toBeChecked()
})
