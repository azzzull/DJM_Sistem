import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'
import type { VehicleCandidate } from '../src/features/pkb/vehicleRegistration'

const customerA = '7f64c85c-d92e-4a93-9b41-5cdc849ad001'
const customerB = '7f64c85c-d92e-4a93-9b41-5cdc849ad002'
const catalog = [
  { id: 'hyundai', name: 'Hyundai', models: [{ id: 'trajet', name: 'Trajet' }, { id: 'avega', name: 'Avega' }] },
  { id: 'kia', name: 'Kia', models: [{ id: 'rio', name: 'Rio' }, { id: 'carnival', name: 'Carnival' }] },
]
const vehiclesA = [
  { vehicle_id: 'a1', brand: 'Hyundai', model: 'Trajet', plate: 'B 1010 QA' },
  { vehicle_id: 'a2', brand: 'Kia', model: 'Carnival', plate: 'B 2020 QA' },
]
const vehiclesB = [{ vehicle_id: 'b1', brand: 'Kia', model: 'Rio', plate: 'B 3030 QA' }]

async function openFixture(page: Page, withCandidates = false) {
  await login(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'Halo, Admin' })).toBeVisible()
  await page.goto(withCandidates ? '/tests/fixtures/pkb.html#candidate-fixture' : '/tests/fixtures/pkb.html')
  await expect(page.getByRole('heading', { name: 'Buat PKB' })).toBeVisible()
}

async function choose(page: Page, trigger: Locator, name: string) {
  await trigger.click()
  await page.getByRole('listbox').getByRole('option', { name, exact: true }).click()
}

async function findCustomers(page: Page) {
  const combo = page.getByRole('combobox', { name: 'Cari pelanggan' })
  await combo.fill('Pelanggan')
  return combo
}

test('rute Servis membuka PKB dengan pencarian aktif dan submit terkunci', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.admin, '/servis')
  await page.getByRole('link', { name: 'Buat PKB' }).click()
  await expect(page).toHaveURL(/\/servis\/baru$/)
  await expect(page.getByRole('combobox', { name: 'Cari pelanggan' })).toBeEnabled()
  await expect(page.getByText('Pilih pelanggan terlebih dahulu.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Simpan PKB' })).toBeDisabled()
})

test('kendaraan hanya berasal dari pelanggan terpilih dan pilihan direset saat berganti pelanggan', async ({ page, context }) => {
  const calls: string[] = []
  const duplicateKeys: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Encountered two children with the same key')) {
      duplicateKeys.push(message.text())
    }
  })
  const ids = ['f5426795-8c0d-440c-9fad-c0adb1000010', 'f5426795-8c0d-440c-9fad-c0adb1000020']
  await stubSupabase(context, {
    vehicles(id) {
      calls.push(id)
      return { status: 200, json: id === customerA ? vehiclesA.map((vehicle, index) => ({ ...vehicle, vehicle_id: ids[index] })) : vehiclesB }
    },
    vehicleRegistry(rpc, args) {
      expect(rpc).toBe('djm_get_vehicle_detail')
      const index = ids.indexOf(String(args.p_vehicle_id))
      expect(index).not.toBe(-1)
      return { status: 200, json: {
        ...vehiclesA[index], vehicle_id: ids[index], year: 2020, color: 'Hitam', last_odometer_km: 10000,
        owner_name: null, owner_since: null, is_active: true, chassis_number: null, chassis_verified: false, engine_number: null,
        plate_history: { items: [], total: 0 }, engine_history: { items: [], total: 0 },
        latest_oil_change: index === 0 ? { actual_date: '2026-10-12', source: 'djm' } : null,
        next_oil_reminder: index === 0 ? '2027-04-15' : null,
      } }
    },
  })
  await openFixture(page)
  expect(calls).toEqual([])
  const addCustomerSize = await page.getByRole('button', { name: 'Tambah Pelanggan', exact: true })
    .evaluate((button) => getComputedStyle(button).fontSize)
  await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill('Tidak cocok')
  await expect(page.getByText('Pelanggan tidak ditemukan')).toBeVisible()
  const customers = await findCustomers(page)
  await choose(page, customers, 'Pelanggan A · 0000001234')
  await expect(page.getByRole('heading', { name: 'Kendaraan', exact: true })).toBeFocused()
  const vehicles = page.getByRole('radio')
  await expect(page.getByRole('button', { name: 'Tambah Kendaraan', exact: true })).toHaveCSS('font-size', addCustomerSize)
  await expect(vehicles).toHaveCount(2)
  const first = page.getByRole('radio', { name: 'Hyundai Trajet · B 1010 QA' })
  await first.check()
  await expect(first).toBeChecked()
  await expect(page.getByText('12 Oktober 2026')).toBeVisible()
  await expect(page.getByText('15 April 2027')).toBeVisible()
  await expect(page.getByText('Servis DJM')).toBeVisible()
  await expect(page.getByText('10.000 km')).toBeVisible()
  await first.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Kia Carnival · B 2020 QA' })).toBeChecked()
  await expect(page.getByText('Belum ada catatan ganti oli')).toBeVisible()
  await expect(page.getByText('Pengingat oli berikutnya')).toHaveCount(0)
  await expect(page.getByText('12 Oktober 2026')).toHaveCount(0)
  await expect(customers).toHaveCount(0)
  await page.getByRole('button', { name: 'Ganti Pelanggan' }).click()
  await expect(customers).toBeFocused()
  await customers.fill('Pelanggan B')
  await choose(page, customers, 'Pelanggan B · ID …849ad002')
  await expect(vehicles).toHaveCount(1)
  await expect(page.getByRole('radio', { name: 'Kia Rio · B 3030 QA' })).not.toBeChecked()
  await expect(page.getByRole('heading', { name: 'Detail kendaraan terpilih' })).toHaveCount(0)
  expect(calls).toEqual([customerA, customerB])
  expect(duplicateKeys).toEqual([])
})

test('respons lama diabaikan, kegagalan daftar bisa dicoba ulang, dan daftar kosong ditampilkan', async ({ page, context }) => {
  let release = () => {}
  const pending = new Promise<void>((resolve) => { release = resolve })
  let attemptsB = 0
  await stubSupabase(context, { async vehicles(id) {
    if (id === customerA) {
      await pending
      return { status: 200, json: vehiclesA }
    }
    attemptsB += 1
    return attemptsB === 1
      ? { status: 500, json: { code: 'XX000', message: 'Fixture error' } }
      : { status: 200, json: [] }
  } })
  await openFixture(page)
  const customers = await findCustomers(page)
  const started = page.waitForRequest((request) => request.url().endsWith('/rpc/djm_list_customer_vehicles'))
  await choose(page, customers, 'Pelanggan A · 0000001234')
  const requestA = await started
  const cancelled = page.waitForEvent('requestfailed', (request) => request === requestA)
  await expect(page.getByText('Memuat kendaraan pelanggan…')).toBeVisible()
  await expect(customers).toHaveCount(0)
  await page.getByRole('button', { name: 'Ganti Pelanggan' }).click()
  await expect(customers).toBeFocused()
  await customers.fill('Pelanggan B')
  await choose(page, customers, 'Pelanggan B · ID …849ad002')
  await cancelled
  await expect(page.getByRole('alert')).toContainText('Kendaraan gagal dimuat')
  await page.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(page.getByText('Pelanggan ini belum memiliki kendaraan terdaftar')).toBeVisible()
  release()
  await expect(page.getByRole('radio')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Tambah Kendaraan' })).toBeEnabled()
})

test('dialog mengunci pelanggan, memisahkan katalog merek, dan memblokir registrasi', async ({ page, context }) => {
  const catalogEnabled = process.env.DJM_E2E_VEHICLE_CATALOG !== 'false'
  await page.clock.install()
  let catalogCalls = 0
  const writes: string[] = []
  page.on('request', (request) => {
    if (/\/rpc\/(djm_register_vehicle|djm_create_service_order)(?:\?|$)/.test(request.url())) writes.push(request.url())
  })
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: [] }),
    catalog: () => {
      catalogCalls += 1
      return catalogCalls === 1 ? { status: 500, json: { code: 'XX000', message: 'Fixture error' } } : { status: 200, json: catalog }
    },
  })
  await openFixture(page)
  await choose(page, await findCustomers(page), 'Pelanggan A · 0000001234')
  const add = page.getByRole('button', { name: 'Tambah Kendaraan' })
  await add.click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await expect(dialog).toContainText('Pelanggan terpilih Pelanggan A')
  await expect(dialog).toContainText('•••• 1234')
  await expect(dialog).not.toContainText('0000001234')
  await expect(dialog.getByRole('alert')).toContainText('Katalog gagal dimuat')
  await dialog.getByRole('button', { name: 'Coba lagi' }).click()
  const brand = dialog.getByRole('combobox', { name: 'Merek kendaraan' })
  const model = dialog.getByRole('combobox', { name: 'Model kendaraan' })
  const addBrand = dialog.getByRole('button', { name: '+ Tambah Merek Baru', exact: true })
  const addModel = dialog.getByRole('button', { name: '+ Tambah Model Baru', exact: true })
  await expect(addBrand).toBeVisible()
  await expect(addBrand).toHaveJSProperty('disabled', !catalogEnabled)
  await expect(addModel).toBeVisible()
  await expect(addModel).toBeDisabled()
  await expect(dialog.getByText('Penambahan merek dan model belum tersedia.')).toHaveCount(catalogEnabled ? 0 : 1)
  await choose(page, brand, 'Hyundai')
  await model.click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Trajet', 'Avega', 'Model belum diketahui'])
  await page.getByRole('option', { name: 'Trajet' }).click()
  await choose(page, brand, 'Kia')
  await expect(model).toHaveValue('')
  await model.click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Rio', 'Carnival', 'Model belum diketahui'])
  await page.getByRole('option', { name: 'Rio' }).click()
  await page.clock.fastForward(13_000)
  await expect(model).toHaveValue('Rio')
  await model.fill('Model Tidak Ada')
  await expect(dialog.getByRole('button', { name: '+ Tambah Model Baru' })).toHaveJSProperty('disabled', !catalogEnabled)
  await brand.fill('Merek Tidak Ada')
  await expect(dialog.getByRole('button', { name: '+ Tambah Merek Baru' })).toHaveJSProperty('disabled', !catalogEnabled)
  await expect(dialog.getByRole('textbox', { name: 'Nama merek baru' })).toHaveCount(0)
  const plate = dialog.getByRole('textbox', { name: 'Plat Nomer' })
  await plate.fill('B 1010 QA')
  await plate.press('Enter')
  await expect(dialog.getByRole('button', { name: 'Simpan kendaraan' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog.getByText('Buang perubahan yang belum disimpan?')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Lanjut isi' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Lanjut isi' }).click()
  await expect(plate).toHaveValue('B 1010 QA')
  await dialog.getByRole('button', { name: 'Tutup dialog' }).click()
  await dialog.getByRole('button', { name: 'Buang perubahan' }).click()
  await expect(add).toBeFocused()
  await expect(page.getByRole('button', { name: 'Simpan PKB' })).toBeDisabled()
  expect(writes).toEqual([])
})

test('PKB, dialog, dan opsi panjang tidak overflow pada 320–1440 px', async ({ page, context }, testInfo) => {
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: [] }),
    catalog: () => ({ status: 200, json: [{ id: 'long-brand', name: 'Merek '.concat('W'.repeat(100)), models: [] }] }),
  })
  await openFixture(page)
  await choose(page, await findCustomers(page), 'Pelanggan A · 0000001234')
  for (const width of [320, 360, 375, 390, 430, 700, 701, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 780 })
    if (width === 390 || width === 1440) {
      await page.getByRole('heading', { name: 'Buat PKB' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`pkb-profil-${width}.png`) })
    }
    await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
    const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
    await dialog.getByRole('combobox', { name: 'Merek kendaraan' }).fill('Merek')
    const list = page.getByRole('listbox')
    await expect(list.getByRole('option')).toBeVisible()
    for (const overlay of [dialog.locator('.dialog-panel'), list]) {
      const box = (await overlay.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(-1)
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
      expect(await overlay.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    expect(await page.evaluate(() => [document.documentElement, document.body, document.querySelector('.shell')!]
      .every((el) => el.scrollWidth <= el.clientWidth))).toBe(true)
    if (width === 320 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`pkb-${width}.png`) })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    if (width <= 700) {
      const panel = (await dialog.locator('.dialog-panel').boundingBox())!
      expect(panel).toMatchObject({ x: 0, y: 0, width, height: 780 })
    }
    if (width === 320) {
      const engine = dialog.getByRole('textbox', { name: 'Nomor mesin' })
      await engine.scrollIntoViewIfNeeded()
      await engine.focus()
      await page.setViewportSize({ width, height: 310 })
      const body = dialog.locator('.dialog-scroll-body')
      await expect.poll(async () => {
        const field = (await engine.boundingBox())!
        const region = (await body.boundingBox())!
        return field.y >= region.y - 1 && field.y + field.height <= region.y + region.height + 1
      }).toBe(true)
      await expect(dialog.getByRole('button', { name: 'Simpan kendaraan' })).toBeInViewport({ ratio: 1 })
      await expect(dialog.getByRole('button', { name: 'Tutup dialog' })).toBeInViewport({ ratio: 1 })
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})

const sameOwner: VehicleCandidate = {
  vehicleId: 'a1', ownership: 'same_customer', isActive: true, matchedBy: ['chassis', 'plate'],
  plate: 'B 1010 QA', brand: 'Hyundai', model: 'Trajet', chassisSuffix: 'A123', engineSuffix: null,
  verifiedChassis: true, plateDiffers: false,
}
const otherOwner: VehicleCandidate = {
  ...sameOwner, vehicleId: 'b1', ownership: 'other_customer', matchedBy: ['chassis'],
  plate: 'B 3030 QA', brand: 'Kia', model: 'Rio', chassisSuffix: 'C890', plateDiffers: true,
}

test('kandidat bertentangan diarahkan ke review kepemilikan tanpa tindakan tulis', async ({ page, context }) => {
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: vehiclesA }),
    catalog: () => ({ status: 200, json: catalog }),
  })
  await page.route('**/api/pkb-fixture-candidates', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ customerId: customerA, identity: { plate: null, chassis: 'ABA123', engine: null } })
    await route.fulfill({ json: { items: [
      sameOwner, { ...otherOwner, matchedBy: ['engine'], matchedHistoricalPlate: true }, { ...sameOwner, vehicleId: 'not-in-pkb' },
      { ...sameOwner, vehicleId: 'a2', matchedBy: ['plate'], verifiedChassis: false },
    ], hasMore: false, classification: 'conflicting', totalMatches: 4 } })
  })
  await openFixture(page, true)
  await choose(page, await findCustomers(page), 'Pelanggan A · 0000001234')
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await expect(dialog.getByRole('button', { name: 'Periksa Kendaraan' })).toHaveCount(0)
  await choose(page, dialog.getByRole('combobox', { name: 'Merek kendaraan' }), 'Hyundai')
  await dialog.getByRole('button', { name: 'Kendaraan tidak memiliki plat?' }).click()
  await dialog.getByRole('textbox', { name: 'Nomor rangka' }).fill(' ab-a123 ')
  await dialog.getByRole('checkbox', { name: /Saya telah mencocokkan/ }).check()
  await dialog.getByRole('button', { name: 'Simpan Kendaraan' }).click()
  await expect(dialog.getByText('Kendaraan terdaftar dengan kepemilikan berbeda.')).toBeVisible()
  await expect(dialog.getByText(/plat berbeda/)).toBeVisible()
  await expect(dialog.getByText('Identitas bertentangan')).toBeVisible()
  await expect(dialog.getByText('Plat ditemukan dalam riwayat kendaraan.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Periksa Kepemilikan' }).click()
  await expect(dialog.getByRole('button', { name: 'Ajukan transfer' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Kembali ke kandidat' }).click()
  await expect(dialog.getByRole('button', { name: 'Gunakan kendaraan ini' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Simpan kendaraan' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Kembali ke Form' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Nomor rangka' })).toHaveValue('AB-A123')
})

test('pemeriksaan kendaraan gagal tanpa write dan draft dapat dicoba ulang melalui Simpan', async ({ page, context }) => {
  let release = () => {}
  const wait = new Promise<void>((resolve) => { release = resolve })
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: vehiclesA }),
    catalog: () => ({ status: 200, json: catalog }),
  })
  await page.route('**/api/pkb-fixture-candidates', async (route) => {
    const { identity } = route.request().postDataJSON() as { identity: { plate: string } }
    if (identity.plate === 'B1') {
      await wait
      await route.fulfill({ status: 503, json: { error: 'fixture' } })
      return
    }
    await route.fulfill({ json: { items: [sameOwner], hasMore: false, classification: 'exact', totalMatches: 1 } })
  })
  await openFixture(page, true)
  await choose(page, await findCustomers(page), 'Pelanggan A · 0000001234')
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await choose(page, dialog.getByRole('combobox', { name: 'Merek kendaraan' }), 'Hyundai')
  const plate = dialog.getByRole('textbox', { name: 'Plat Nomer' })
  await plate.fill('b 1')
  const started = page.waitForRequest((request) => request.url().endsWith('/api/pkb-fixture-candidates'))
  await dialog.getByRole('button', { name: 'Simpan Kendaraan' }).click()
  await started
  await expect(plate).toBeDisabled()
  release()
  await expect(dialog.getByRole('alert')).toContainText('Pemeriksaan kendaraan gagal')
  await expect(plate).toHaveValue('B 1')
  await plate.fill('b 2')
  await dialog.getByRole('button', { name: 'Simpan Kendaraan' }).click()
  await expect(dialog.getByRole('heading', { name: 'Kandidat Kendaraan Ditemukan' })).toBeFocused()
})

test('kandidat kuat untuk pelanggan yang sama memilih kendaraan lama', async ({ page, context }) => {
  await stubSupabase(context, { vehicles: () => ({ status: 200, json: vehiclesA }), catalog: () => ({ status: 200, json: catalog }),
    vehicleRegistry(rpc) {
      expect(rpc).toBe('djm_get_vehicle_detail')
      return { status: 404, json: { code: 'P0002' } }
    } })
  await page.route('**/api/pkb-fixture-candidates', (route) =>
    route.fulfill({ json: { items: [sameOwner], hasMore: false, classification: 'exact', totalMatches: 1 } }))
  await openFixture(page, true)
  await choose(page, await findCustomers(page), 'Pelanggan A · 0000001234')
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await choose(page, dialog.getByRole('combobox', { name: 'Merek kendaraan' }), 'Hyundai')
  await dialog.getByRole('textbox', { name: 'Plat Nomer' }).fill('B 1010 QA')
  await dialog.getByRole('button', { name: 'Simpan Kendaraan' }).click()
  await dialog.getByRole('button', { name: 'Gunakan kendaraan ini' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('radio', { name: 'Hyundai Trajet · B 1010 QA' })).toBeChecked()
})

test('pelanggan dan kendaraan baru dipilih dari respons, katalog inline, serta draft tetap utuh', async ({ page, context }) => {
  const master = structuredClone(catalog)
  const savedCustomer = { id: 'new-customer', name: 'Pelanggan Kontekstual', phone: '0899991111' }
  const roster: typeof vehiclesA = []
  let customerExists = false
  let failedCreate = false
  let originalRequestKey = ''
  let brandWrites = 0
  let failCatalogRefresh = false
  await stubSupabase(context, {
    vehicleRegistry(rpc) {
      expect(rpc).toBe('djm_get_vehicle_detail')
      return { status: 404, json: { code: 'P0002' } }
    },
    vehicles: (id) => {
      expect(id).toBe(savedCustomer.id)
      return { status: 200, json: roster }
    },
    catalog: () => {
      if (failCatalogRefresh) {
        failCatalogRefresh = false
        return { status: 503, json: { code: 'XX000', message: 'Fixture catalog error' } }
      }
      return { status: 200, json: master }
    },
  })
  await page.route('**/api/pkb-fixture-candidates', (route) =>
    route.fulfill({ json: { items: [], hasMore: false, classification: 'clear', totalMatches: 0 } }))
  await page.route('**/api/contextual-fixture/*', async (route) => {
    const action = new URL(route.request().url()).pathname.split('/').at(-1)
    if (action === 'search') return route.fulfill({ json: customerExists ? [savedCustomer] : [] })
    if (action === 'check-customer') return route.fulfill({ json: [] })
    if (action === 'create-customer') {
      const requestKey = (route.request().postDataJSON() as { key: string }).key
      if (!failedCreate) {
        originalRequestKey = requestKey
        failedCreate = true
        return route.fulfill({ status: 503, json: {} })
      }
      expect(requestKey).toBe(originalRequestKey)
      customerExists = true
      return route.fulfill({ json: savedCustomer })
    }
    if (action === 'catalog') {
      const { brandId, name } = route.request().postDataJSON() as { brandId: string | null; name: string }
      if (!brandId) {
        expect(name).toBe('Merek Baru')
        brandWrites += 1
        failCatalogRefresh = true
        master.push({ id: 'brand-new', name, models: [] })
        return route.fulfill({ json: { id: 'brand-new', name } })
      }
      expect(brandId).toBe('brand-new')
      expect(name).toBe('Model Baru')
      master.find((item) => item.id === brandId)!.models.push({ id: 'new-model', name })
      return route.fulfill({ json: { id: 'new-model', name } })
    }
    if (action === 'register') {
      const request = route.request().postDataJSON() as { customerId: string; draft: { brandId: string; modelId: string } }
      expect(request.customerId).toBe(savedCustomer.id)
      expect(request.draft).toMatchObject({ brandId: 'brand-new', modelId: 'new-model' })
      roster.push({ vehicle_id: 'new-vehicle', plate: 'B 9876 QA', brand: 'Merek Baru', model: 'Model Baru' })
      return route.fulfill({ json: { status: 'registered', customerId: savedCustomer.id, vehicleId: 'new-vehicle' } })
    }
    throw new Error('Fixture tidak dikenal')
  })
  await login(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'Halo, Admin' })).toBeVisible()
  await page.clock.setFixedTime(new Date('2026-11-22T18:18:00Z'))
  await page.goto('/tests/fixtures/pkb.html#contextual-fixture')
  await page.getByLabel('Kilometer masuk').fill('57000')
  await page.getByLabel('Keluhan pelanggan').fill('Bunyi dari rem depan')
  const dateTrigger = page.getByRole('button', { name: 'Tanggal dan waktu masuk' })
  await expect(dateTrigger).toContainText('23 Nov 2026, 01:18')
  await dateTrigger.click()
  const datePicker = page.getByRole('dialog', { name: 'Pilih tanggal dan waktu' })
  await datePicker.getByRole('button', { name: /21 November 2026/ }).click()
  await datePicker.getByLabel('Jam (00–23)').fill('24')
  await expect(datePicker.getByRole('button', { name: 'Terapkan' })).toBeDisabled()
  await datePicker.getByLabel('Jam (00–23)').fill('10')
  await datePicker.getByLabel('Menit (00–59)').fill('30')
  await datePicker.getByRole('button', { name: 'Terapkan' }).click()
  await expect(datePicker).toBeHidden()
  await page.getByLabel('Kendaraan dititipkan').check()
  await page.getByLabel('Catatan tambahan').fill('Hubungi sebelum estimasi')
  await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill(savedCustomer.name)
  await expect(page.getByText('Pelanggan tidak ditemukan')).toBeVisible()
  await page.getByRole('button', { name: 'Tambah Pelanggan' }).click()
  const customer = page.getByRole('dialog', { name: 'Tambah Pelanggan' })
  await expect(customer.getByRole('textbox', { name: 'Nama pelanggan' })).toHaveValue(savedCustomer.name)
  await customer.getByRole('textbox', { name: 'Nomor Telepon / WhatsApp' }).fill(savedCustomer.phone)
  const save = customer.getByRole('button', { name: 'Simpan Pelanggan' })
  await save.click()
  await expect(customer.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
  await save.click()
  await expect(customer).toBeHidden()
  await expect(page.locator('.customer-profile')).toContainText(savedCustomer.name)
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  const vehicle = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await vehicle.getByRole('textbox', { name: 'Plat Nomer' }).fill('B 9876 QA')
  const brand = vehicle.getByRole('combobox', { name: 'Merek kendaraan' })
  const addBrand = vehicle.getByRole('button', { name: '+ Tambah Merek Baru', exact: true })
  await expect(addBrand).toBeEnabled()
  await expect(vehicle.getByRole('button', { name: '+ Tambah Model Baru', exact: true })).toBeDisabled()
  await addBrand.click()
  await expect(vehicle.getByRole('textbox', { name: 'Nama merek baru' })).toHaveValue('')
  await vehicle.getByRole('button', { name: 'Batal', exact: true }).click()
  await brand.fill('Merek Baru')
  await addBrand.click()
  const newBrand = vehicle.getByRole('textbox', { name: 'Nama merek baru' })
  await expect(newBrand).toBeFocused()
  await expect(newBrand).toHaveValue('Merek Baru')
  await newBrand.press('Enter')
  await expect(vehicle.getByRole('alert')).toContainText('Merek belum dapat dikonfirmasi')
  await expect(newBrand).toHaveValue('Merek Baru')
  await vehicle.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(newBrand).toHaveCount(0)
  expect(brandWrites).toBe(1)
  await expect(brand).toHaveValue('Merek Baru')
  const model = vehicle.getByRole('combobox', { name: 'Model kendaraan' })
  await model.fill('Model Baru')
  await vehicle.getByRole('button', { name: '+ Tambah Model Baru', exact: true }).click()
  await expect(vehicle.getByRole('textbox', { name: 'Nama model baru' })).toHaveValue('Model Baru')
  await vehicle.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(model).toHaveValue('Model Baru')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await vehicle.getByRole('button', { name: 'Simpan kendaraan' }).click()
  await expect(vehicle).toBeHidden()
  await expect(page.getByRole('radio', { name: 'Merek Baru Model Baru · B 9876 QA' })).toBeChecked()
  await expect(page.getByLabel('Kilometer masuk')).toHaveValue('57000')
  await expect(page.getByLabel('Keluhan pelanggan')).toHaveValue('Bunyi dari rem depan')
  await expect(dateTrigger).toContainText('21 Nov 2026, 10:30')
  await expect(page.locator('[name="checked_in_at"]')).toHaveValue('2026-11-21T10:30')
  await expect(page.getByLabel('Kendaraan dititipkan')).toBeChecked()
  await expect(page.getByLabel('Catatan tambahan')).toHaveValue('Hubungi sebelum estimasi')
  await expect(page.getByRole('button', { name: 'Simpan PKB' })).toBeDisabled()
})

test('master data ada di Lainnya dan katalog hidup mendukung pemilihan keyboard', async ({ page, context }) => {
  const readOnly = process.env.DJM_E2E_VEHICLE_CATALOG === 'false'
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: catalog }),
    catalogManagement: (rpc, args) => ({
      status: 200,
      json: rpc === 'djm_list_vehicle_brands'
        ? catalog.map(({ id, name, models }) => ({ id, name, model_count: models.length, version: 1, is_active: true }))
        : (catalog.find(({ id }) => id === args.p_brand_id)?.models ?? []).map((model) => ({
          ...model, brand_id: args.p_brand_id, version: 1, is_active: true,
        })),
    }),
  })
  await page.setViewportSize({ width: 390, height: 780 })
  await login(page, accounts.admin, '/lainnya')
  await page.getByRole('link', { name: /Master Data/ }).click()
  await page.getByRole('link', { name: 'Merek & Model Kendaraan' }).click()
  if (!readOnly) {
    const kia = page.getByRole('button', { name: 'Kia', exact: true })
    await kia.focus()
    await kia.press('Enter')
    await expect(page.getByRole('heading', { name: 'Model Kia' })).toBeFocused()
    await expect(page.getByRole('list', { name: 'Daftar model kendaraan' }).getByText('Carnival')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tambah Model' })).toBeEnabled()
    return
  }
  const brand = page.getByRole('combobox', { name: 'Merek kendaraan' })
  await brand.fill('Kia')
  await brand.press('ArrowDown')
  await expect(brand).toHaveAttribute('aria-activedescendant', /.+/)
  await brand.press('Enter')
  await expect(brand).toHaveValue('Kia')
  const model = page.getByRole('combobox', { name: 'Model kendaraan' })
  await model.fill('Sportage')
  await expect(page.getByRole('button', { name: '+ Tambah Model Baru' })).toBeDisabled()
})
