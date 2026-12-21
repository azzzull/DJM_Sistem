import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_SPAREPART_VARIANT !== 'true', 'Aktifkan kontrak 037 untuk uji ini.')

const id = (value: number) => '03700000-0000-4000-a000-' + String(value).padStart(12, '0')
const models = [{ id: id(10), name: 'Mobil A' }, { id: id(11), name: 'Mobil B' }] as const
const catalog = [
  { id: id(12), name: 'Pabrikan A', models: [models[0]] },
  { id: id(13), name: 'Pabrikan B', models: [models[1]] },
] as const
const brand = { id: id(20), name: 'Merek A' }
const common = {
  name: 'Kampas Rem Depan', unit: 'pcs', category: 'Rem', master_status: 'active',
  procurement_method: 'stock', selling_price: 3500, price_status: 'official',
  rack_code: 'RAK-A', rack_name: null, suppliers: [], brand_id: brand.id,
}
const fitments = [
  { ...models[0], brand: catalog[0].name, active: true, verified: true, year_from: 2016, year_to: 2020 },
  { ...models[1], brand: catalog[1].name, active: true, verified: true, engine_type: '1.5L', vehicle_variant: 'Sport' },
]
const partA = { ...common, id: id(1), sku: 'SP-000101', brand: brand.name, part_number: 'A-123',
  specification: 'Keramik-' + 'SPESIFIKASI-PANJANG'.repeat(7), available_stock: 5, vehicle_models: fitments }
const partB = { ...common, id: id(2), sku: 'SP-000102', brand: 'Merek B', part_number: 'B-456',
  available_stock: 11, vehicle_models: [{ ...fitments[0], verified: false }] }
const master = '/lainnya/master-data/sparepart'
const ok = (json: object | null) => ({ status: 200, json })

async function select(page: Page, label: string, option: string | RegExp) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
}

async function checkWidths(page: Page, dialog = false) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 520 : 820 })
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth,
      document.querySelector('main')?.scrollWidth ?? 0))).toBeLessThanOrEqual(width)
    if (dialog) {
      const sizes = await page.getByRole('dialog').evaluate((element) => [element.scrollWidth, element.clientWidth] as const)
      expect(sizes[0]).toBeLessThanOrEqual(sizes[1])
    }
  }
}

test('Master mencari model terverifikasi dan menyimpan usulan Admin dengan dua model', async ({ page, context }) => {
  let saved = false
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    inventory(rpc, args, account) {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_list_inventory_spareparts') return ok([partA, partB])
      if (rpc === 'djm_list_sparepart_brands') return ok([brand])
      if (rpc === 'djm_list_inventory_suppliers' || rpc === 'djm_list_inventory_racks') return ok([])
      if (rpc === 'djm_get_inventory_sparepart') return ok({ ...partA, id: id(5), master_status: 'pending', price_status: 'missing' })
      expect(rpc).toBe('djm_register_sparepart_variant')
      expect(args).toMatchObject({ p_name: 'Kampas Rem Depan', p_brand_id: brand.id, p_part_number: 'A-999',
        p_specification: 'Keramik berventilasi', p_vehicle_model_ids: [models[0].id, models[1].id],
        p_fitments: [
          { model_id: models[0].id, verified: true, year_from: 2016, year_to: 2020 },
          { model_id: models[1].id, verified: false },
        ] })
      expect(args).not.toHaveProperty('p_selling_price')
      expect(args).not.toHaveProperty('p_unit_cost')
      saved = true
      return ok({ id: id(5), sku: partA.sku, master_status: 'pending', brand_id: brand.id })
    },
  })
  await page.setViewportSize({ width: 1440, height: 820 })
  await login(page, accounts.admin, master)
  await page.getByRole('link', { name: 'Lihat semua SKU' }).click()
  const table = page.getByRole('table')
  await expect(table.getByText('Pabrikan A Mobil A · 2016–2020 · Belum terverifikasi')).toBeVisible()
  await checkWidths(page)
  const search = page.getByRole('searchbox', { name: 'Cari sparepart' })
  await search.fill('Pabrikan A Mobil A')
  await expect(table.getByText(partA.sku, { exact: true })).toBeVisible()
  await expect(table.getByText(partB.sku, { exact: true })).toHaveCount(0)
  await search.fill('B-456')
  await expect(table.getByText(partB.sku, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Tambah Sparepart' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Nama sparepart').fill('Kampas Rem Depan')
  await dialog.getByRole('textbox', { name: 'Satuan', exact: true }).fill('pcs')
  await select(page, 'Metode pengadaan', 'Stok')
  await select(page, 'Merek sparepart', brand.name)
  await dialog.getByLabel('Nomor part / OEM').fill('A-999')
  await dialog.getByLabel('Spesifikasi sparepart').fill('Keramik berventilasi')
  await select(page, 'Model kendaraan', 'Pabrikan A Mobil A')
  await select(page, 'Model kendaraan', 'Pabrikan B Mobil B')
  const first = dialog.getByRole('group', { name: 'Pabrikan A Mobil A' })
  await first.getByRole('checkbox').check()
  await first.getByLabel('Tahun mulai').fill('2016')
  await first.getByLabel('Tahun akhir').fill('2020')
  await checkWidths(page, true)
  await expect(dialog.getByLabel('Harga jual', { exact: false })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Ajukan Sparepart' }).click()
  await expect(page).toHaveURL(master + '/' + id(5))
  expect(saved).toBe(true)
})

test('kartu jenis menandai SKU menipis dan membuka setiap SKU dengan saldo sendiri', async ({ page, context }) => {
  const low = { ...partA, name: 'Filter Oli', available_stock: 2, minimum_stock: 3 }
  const healthy = { ...partB, name: 'filter  oli ', available_stock: 10, minimum_stock: 3 }
  const empty = { ...partA, id: id(88), sku: 'SP-000188', name: 'Fanbelt', available_stock: 0, minimum_stock: 0 }
  const byOrder = { ...partA, id: id(89), sku: 'SP-000189', name: 'Seal-' + 'PENGGANTI-PANJANG-'.repeat(5),
    available_stock: 0, minimum_stock: 5, procurement_method: 'by_order' }
  await stubSupabase(context, {
    inventory(rpc, args) {
      if (rpc === 'djm_list_inventory_spareparts') return ok([low, healthy, empty, byOrder])
      expect(rpc).toBe('djm_get_inventory_sparepart')
      expect(args).toMatchObject({ p_sparepart_id: low.id })
      return ok(low)
    },
  })
  await login(page, accounts.admin, master)
  const kinds = page.getByRole('list', { name: 'Jenis sparepart' })
  const filter = kinds.getByRole('link', { name: /Filter Oli/ })
  const warning = kinds.getByRole('button', { name: 'Peringatan stok Filter Oli', exact: true })
  const tooltip = kinds.getByRole('tooltip')
  await expect(filter).toContainText('2 varian')
  await expect(filter).not.toContainText('perlu stok')
  await expect(warning).toHaveAttribute('aria-expanded', 'false')
  await expect(kinds.getByRole('button', { name: 'Peringatan stok Fanbelt', exact: true })).toBeVisible()
  await expect(kinds.getByRole('button', { name: /Peringatan stok Seal-/ })).toHaveCount(0)
  await warning.hover()
  await expect(tooltip).toHaveText('1 varian perlu stok')
  await tooltip.hover()
  await expect(tooltip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)
  await page.mouse.move(0, 0)
  await filter.focus()
  await page.keyboard.press('Tab')
  await expect(warning).toBeFocused()
  await expect(tooltip).toHaveText('1 varian perlu stok')
  await page.keyboard.press('Escape')
  await expect(warning).toHaveAttribute('aria-expanded', 'false')
  await expect(warning).toBeFocused()
  await expect(page.getByRole('searchbox', { name: 'Cari sparepart' })).toHaveCount(0)
  await checkWidths(page)
  await page.getByRole('link', { name: 'Lihat semua SKU' }).click()
  await expect(page.getByRole('heading', { name: 'Semua SKU', exact: true })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Cari sparepart' }).fill('B-456')
  const allSkus = page.getByRole('table', { name: 'Daftar sparepart' })
  await expect(allSkus.getByRole('row').filter({ hasText: healthy.sku })).toBeVisible()
  await expect(allSkus.getByRole('row').filter({ hasText: low.sku })).toHaveCount(0)
  await page.getByRole('link', { name: 'Kembali ke Master Sparepart' }).click()
  await filter.click()
  await expect(page).toHaveURL(master + '?jenis=filter+oli')
  await expect(page.getByRole('heading', { name: 'Filter Oli', exact: true })).toBeVisible()
  const table = page.getByRole('table', { name: 'Daftar varian' })
  const lowRow = table.getByRole('row').filter({ hasText: low.sku })
  const healthyRow = table.getByRole('row').filter({ hasText: healthy.sku })
  await expect(lowRow).toContainText('2 pcs')
  await expect(lowRow).toContainText('Stok menipis')
  await expect(healthyRow).toContainText('10 pcs')
  await expect(healthyRow).not.toContainText('Stok menipis')
  await checkWidths(page)
  await page.setViewportSize({ width: 320, height: 620 })
  const cards = page.getByRole('list', { name: 'Daftar varian' })
  await expect(cards.getByRole('link', { name: new RegExp(low.sku) })).toContainText('Stok menipis')
  await cards.getByRole('link', { name: new RegExp(low.sku) }).click()
  await expect(page).toHaveURL(master + '/' + low.id + '?jenis=filter+oli')
  await page.getByRole('link', { name: 'Kembali ke Jenis Sparepart' }).click()
  await expect(page.getByRole('heading', { name: 'Filter Oli', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Kembali ke Master Sparepart' }).click()
  await expect(kinds).toBeVisible()
})

test.describe('peringatan stok di perangkat sentuh', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } })
  test.skip(process.env.DJM_E2E_SPAREPART_PRODUCTS === 'true', 'Kartu Barang (055) diuji di sparepart-products.spec.ts.')

  test('ketuk tanda seru menampilkan jumlah tanpa membuka kartu jenis', async ({ page, context }) => {
    const low = { ...partA, name: 'Filter Oli', available_stock: 2, minimum_stock: 3 }
    await stubSupabase(context, { inventory: () => ok([low]) })
    await login(page, accounts.admin, master)
    const warning = page.getByRole('button', { name: 'Peringatan stok Filter Oli', exact: true })
    await expect(warning).toHaveAttribute('aria-expanded', 'false')
    await warning.tap()
    const tooltip = page.getByRole('tooltip')
    await expect(tooltip).toHaveText('1 varian perlu stok')
    const bounds = await tooltip.boundingBox()
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320).toBeTruthy()
    await expect(page).toHaveURL(master)
    await page.getByRole('heading', { name: 'Master Sparepart', exact: true }).tap()
    await expect(tooltip).toHaveCount(0)
  })
})

test('Owner menyimpan perubahan spesifikasi pada SKU yang sama dalam satu Edit', async ({ page, context }) => {
  let part = { ...partA, unit_cost: 2000, margin_amount: 1500, price_version: 1 }
  const rack = { id: id(30), code: 'RAK-A', name: null }
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    inventory(rpc, args, account) {
      expect(account.role).toBe('owner')
      if (rpc === 'djm_get_inventory_sparepart') return ok(part)
      if (rpc === 'djm_list_inventory_suppliers') return ok([])
      if (rpc === 'djm_list_inventory_racks') return ok([rack])
      if (rpc === 'djm_get_sparepart_edit') return ok({ ...part,
        edit_token: 'token-varian', rack_id: rack.id, physical_stock: '5.000', stock_revision: '1',
        unit_lock_reason: 'stock', opening_stock_eligible: false, minimum_stock_input: '2.000',
        unit_cost_input: '2000.00', selling_price_input: '3500.00', legacy_price_input: null, part_brands: [brand],
      })
      expect(rpc).toBe('djm_save_sparepart_variant')
      expect(args).toMatchObject({ p_sparepart_id: part.id, p_edit_token: 'token-varian', p_specification: 'Keramik revisi',
        p_part_number: 'A-123', p_fitments: [
          { model_id: models[0].id, verified: true, year_from: 2016, year_to: 2020 },
          { model_id: models[1].id, verified: true, engine_type: '1.5L', vehicle_variant: 'Sport' },
        ] })
      part = { ...part, specification: 'Keramik revisi' }
      return ok({ id: part.id, sku: part.sku, opname_id: null, movement_id: null })
    },
  })
  await login(page, accounts.owner, master + '/' + part.id)
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Nomor part / OEM')).toHaveValue('A-123')
  await expect(dialog.getByRole('group', { name: 'Pabrikan B Mobil B' }).getByLabel('Tipe mesin')).toHaveValue('1.5L')
  await dialog.getByLabel('Spesifikasi sparepart').fill('Keramik revisi')
  await checkWidths(page, true)
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page.getByText('Perubahan sparepart tersimpan.')).toBeVisible()
  await expect(page.getByText('Keramik revisi', { exact: true })).toBeVisible()
})

test('PR memuat kendaraan PKB, menerapkan batas fitment dan mempertahankan UUID pilihan', async ({ page, context }) => {
  let submitted = false
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    inventory: (rpc) => ok(rpc === 'djm_list_inventory_suppliers' ? [] : [partA, partB]),
    procurement(rpc, args) {
      if (rpc === 'djm_get_procurement_pkb_vehicle') {
        expect(args).toEqual({ p_number: 'PKB-037' })
        return ok({ model_id: models[0].id, vehicle_name: 'Pabrikan A Mobil A', year: 2018 })
      }
      if (rpc === 'djm_get_procurement') return ok(null)
      expect(rpc).toBe('djm_save_procurement_request')
      expect(args).toMatchObject({
        p_pkb_number: 'PKB-037', p_items: [{ sparepart_id: partA.id, qty: '2', unit: 'pcs' }],
      })
      submitted = true
      return ok({ id: id(6) })
    },
  })
  await login(page, accounts.admin, '/pengadaan/baru')
  await page.getByLabel('Nomor PKB terkait').fill('PKB-037')
  await expect(page.getByLabel('Tahun kendaraan')).toHaveValue('2018')
  await page.setViewportSize({ width: 320, height: 620 })
  const partPicker = page.getByRole('combobox', { name: 'Pilih sparepart 1', exact: true })
  await partPicker.press('Enter')
  await expect(page.getByRole('option', { name: /A-123.*Stok tersedia 5 pcs/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /B-456/ })).toHaveCount(0)
  const menu = await page.getByRole('listbox').boundingBox()
  expect(menu && menu.x >= 0 && menu.x + menu.width <= 320).toBeTruthy()
  expect(await page.getByRole('listbox').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(partPicker).toBeFocused()
  await select(page, 'Model kendaraan', 'Pabrikan A Mobil A')
  await page.getByLabel('Tahun kendaraan').fill('2021')
  await expect(page.getByText('Tidak ada hasil yang terverifikasi sesuai dengan filter kendaraan ini.')).toBeVisible()
  await select(page, 'Model kendaraan', 'Pabrikan B Mobil B')
  await expect(page.getByText('Tidak ada hasil yang terverifikasi sesuai dengan filter kendaraan ini.')).toBeVisible()
  await page.getByLabel('Tipe mesin').fill('1.5L')
  await page.getByLabel('Varian kendaraan').fill('Sport')
  await select(page, 'Pilih sparepart 1', /A-123/)
  await page.getByRole('textbox', { name: 'Jumlah (pcs)', exact: true }).fill('2')
  await select(page, 'Model kendaraan', 'Semua model')
  await page.getByRole('searchbox', { name: 'Cari sparepart 1' }).fill('B-456')
  await partPicker.click()
  await expect(page.getByRole('option', { name: /B-456.*Belum terverifikasi/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Gunakan kendaraan PKB' }).click()
  await expect(partPicker).toContainText(partA.sku)
  await checkWidths(page)
  await page.getByLabel('Alasan pengadaan').fill('Untuk PKB')
  await page.getByRole('button', { name: 'Ajukan untuk ACC' }).click()
  await expect(page).toHaveURL('/pengadaan/' + id(6))
  expect(submitted).toBe(true)
})

test('Stok dan detail rak membedakan dua varian pada daftar dan detail', async ({ page, context }) => {
  const rackId = id(30)
  await stubSupabase(context, {
    inventory(rpc, args) {
      if (rpc === 'djm_list_inventory_spareparts') return ok([partA, partB])
      if (rpc === 'djm_get_inventory_rack') return ok({ id: rackId, code: 'RAK-A', name: null, notes: null,
        active: true, part_count: 2, edit_token: null, spareparts: [partA, partB] })
      expect(rpc).toBe('djm_get_inventory_stock')
      expect(args).toMatchObject({ p_sparepart_id: partA.id })
      return ok({ ...partA, physical_stock: '5.000', opname_revision: null, movements: [], has_more: false })
    },
  })
  await login(page, accounts.admin, '/stok')
  await checkWidths(page)
  await expect(page.getByRole('table').getByText(/Merek A · A-123/)).toBeVisible()
  await expect(page.getByRole('table').getByText(/Merek B · B-456/)).toBeVisible()
  await page.getByRole('table').getByRole('row').filter({ hasText: partA.sku }).getByRole('link').click()
  await expect(page.getByText(/Merek A · A-123/)).toBeVisible()
  await checkWidths(page)
  await page.goto('/lainnya/master-data/rak/' + rackId)
  await expect(page.getByRole('table').getByText(/Merek A · A-123/)).toBeVisible()
  await expect(page.getByRole('table').getByText(/Merek B · B-456/)).toBeVisible()
  await checkWidths(page)
})
