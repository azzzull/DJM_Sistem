import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const path = '/lainnya/master-data/katalog-kendaraan'
const customer = { id: '57346359-06a3-4455-bd9e-096521942efc', name: 'Pelanggan Katalog',
  phone: '081234567890', address: null, whatsapp_phone: null }
const longName = 'D'.repeat(100)
type Entry = { id: string; name: string; is_active: boolean; version: number; brand_id?: string }

async function catalogFixture(context: BrowserContext, failFirstBrand = false) {
  const brands: Entry[] = [
    { id: 'hyundai', name: 'Hyundai', is_active: true, version: 1 },
    { id: 'inactive-brand', name: 'Merek Arsip', is_active: false, version: 2 },
    { id: 'long-name-brand', name: longName, is_active: true, version: 1 },
  ]
  const models: Entry[] = [
    { id: 'trajet', name: 'Trajet', is_active: true, version: 1, brand_id: 'hyundai' },
    { id: 'long-name-model', name: longName, is_active: true, version: 1, brand_id: 'long-name-brand' },
  ]
  const writes: { rpc: string; args: Record<string, unknown>; role: string }[] = []
  await stubSupabase(context, {
    vehicles: (id) => {
      expect(id).toBe(customer.id)
      return { status: 200, json: [] }
    },
    customer: (rpc) => {
      expect(rpc).toBe('djm_search_customers')
      return { status: 200, json: { items: [customer] } }
    },
    catalog: () => ({
      status: 200,
      json: brands.filter(({ is_active }) => is_active).map(({ id, name }) => ({
        id, name, models: models.filter((model) => model.is_active && model.brand_id === id),
      })),
    }),
    catalogManagement(rpc, args, account) {
      if (rpc === 'djm_list_vehicle_brands') return {
        status: 200, json: brands.map((brand) => ({ ...brand, model_count: models.filter((model) => model.brand_id === brand.id).length })),
      }
      if (rpc === 'djm_list_vehicle_models') return { status: 200, json: models.filter((model) => model.brand_id === args.p_brand_id) }
      writes.push({ rpc, args, role: account.role })
      const records = rpc.endsWith('_model') ? models : brands
      if (rpc.includes('_create_')) {
        if (failFirstBrand && rpc === 'djm_create_vehicle_brand' && writes.length === 1) {
          return { status: 503, json: { code: 'XX000', message: 'Fixture kegagalan write' } }
        }
        const name = String(args.p_name)
        const brand_id = args.p_brand_id === undefined ? undefined : String(args.p_brand_id)
        const existing = records.find((r) => r.brand_id === brand_id && r.name.toLowerCase() === name.toLowerCase())
        if (existing) return { status: 200, json: existing }
        const row = { id: `canonical-${writes.length}`, name, brand_id, is_active: true, version: 1 }
        records.push(row)
        return { status: 200, json: row }
      }
      const row = records.find(({ id }) => id === args.p_id)
      expect(row?.version).toBe(args.p_expected_version)
      if (!row) throw new Error('ID fixture tidak ditemukan')
      if (rpc.includes('_update_')) row.name = String(args.p_name)
      else {
        expect(account.role).toBe('owner')
        if (rpc.endsWith('_brand') && models.some((model) => model.brand_id === row.id && model.is_active)) {
          return { status: 409, json: { code: '23514' } }
        }
        row.is_active = false
      }
      row.version += 1
      return { status: 200, json: row }
    },
  })
  return { writes }
}

async function openVehicle(page: Page) {
  const customerPicker = page.getByRole('combobox', { name: 'Cari pelanggan' })
  await customerPicker.fill('Pelanggan')
  await expect(page.getByRole('option', { name: /Pelanggan Katalog/ })).toBeVisible()
  await customerPicker.press('ArrowDown')
  await customerPicker.press('Enter')
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  return page.getByRole('dialog', { name: 'Tambah Kendaraan' })
}

test.describe('Manajemen katalog 011', () => {
  test.skip(process.env.DJM_E2E_VEHICLE_CATALOG === 'false', 'Fixture rollout 011 diaktifkan untuk rangkaian ini.')

  test('Owner menambah, mengedit, dan menonaktifkan dari Master Data dengan fokus yang dapat dipulihkan', async ({ page, context }) => {
    const { writes } = await catalogFixture(context)
    await login(page, accounts.owner, path)
    const addBrand = page.getByRole('button', { name: 'Tambah Merek', exact: true })
    await expect(page.getByRole('table', { name: 'Daftar merek kendaraan' })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Cari merek' }).fill('arsip')
    await expect(page.getByRole('row', { name: /Merek Arsip.*Nonaktif/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Hyundai' })).toHaveCount(0)
    await addBrand.focus()
    await addBrand.press('Enter')
    const brandDialog = page.getByRole('dialog', { name: 'Tambah Merek' })
    await expect(brandDialog.getByRole('textbox', { name: 'Nama merek' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(addBrand).toBeFocused()
    await addBrand.press('Enter')
    await brandDialog.getByRole('textbox', { name: 'Nama merek' }).fill('  Merek   QA  ')
    await brandDialog.getByRole('textbox', { name: 'Nama merek' }).press('Enter')
    await expect(page.getByRole('heading', { name: 'Model Merek QA' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Merek QA', exact: true })).toHaveAttribute('aria-expanded', 'true')

    await page.getByRole('button', { name: 'Tambah Model' }).click()
    const modelDialog = page.getByRole('dialog', { name: 'Tambah Model' })
    await modelDialog.getByRole('textbox', { name: 'Nama model' }).fill('Model QA')
    await modelDialog.getByRole('button', { name: 'Simpan' }).click()
    await expect(page.getByRole('row', { name: /Merek QA.*Aktif.*1/ })).toBeVisible()
    await expect(page.getByRole('row', { name: /Model QA.*Aktif/ })).toBeVisible()

    await page.goto('/servis/baru')
    const vehicle = await openVehicle(page)
    const brandCombo = vehicle.getByRole('combobox', { name: 'Merek kendaraan' })
    await brandCombo.fill('Merek QA')
    await brandCombo.press('ArrowDown')
    await expect(brandCombo).toHaveAttribute('aria-activedescendant', /.+/)
    await brandCombo.press('Enter')
    const modelCombo = vehicle.getByRole('combobox', { name: 'Model kendaraan' })
    await modelCombo.fill('Model QA')
    await modelCombo.press('ArrowDown')
    await modelCombo.press('Enter')
    await expect(modelCombo).toHaveValue('Model QA')

    await page.goto(path)
    const brandRow = page.getByRole('row', { name: /Merek QA.*Aktif.*1/ })
    await brandRow.click({ position: { x: 200, y: 16 } })
    await expect(brandRow.locator('xpath=following-sibling::tr[1]').getByRole('region', { name: 'Model Merek QA' })).toBeVisible()
    await page.getByRole('button', { name: 'Edit Merek QA' }).click()
    const renameBrand = page.getByRole('dialog', { name: 'Edit Merek' })
    await renameBrand.getByRole('textbox').fill('Merek QA Baru')
    await renameBrand.getByRole('button', { name: 'Simpan' }).click()
    await expect(page.getByRole('heading', { name: 'Model Merek QA Baru' })).toBeVisible()
    const modelRow = page.getByRole('table', { name: 'Daftar model kendaraan' }).getByRole('row', { name: /Model QA.*Aktif/ })
    await modelRow.getByRole('button', { name: 'Edit Model QA', exact: true }).click()
    const rename = page.getByRole('dialog', { name: 'Edit Model' })
    await rename.getByRole('textbox').fill('Model QA Baru')
    await rename.getByRole('button', { name: 'Simpan' }).click()
    await page.getByRole('button', { name: 'Nonaktifkan Model QA Baru' }).click()
    await page.getByRole('dialog', { name: 'Nonaktifkan Model' }).getByRole('button', { name: 'Nonaktifkan', exact: true }).click()
    await expect(page.getByRole('row', { name: /Model QA Baru.*Nonaktif/ })).toBeVisible()
    await page.getByRole('button', { name: 'Nonaktifkan Merek QA Baru' }).click()
    await page.getByRole('dialog', { name: 'Nonaktifkan Merek' }).getByRole('button', { name: 'Nonaktifkan', exact: true }).click()
    await expect(page.getByRole('row', { name: /Merek QA Baru.*Nonaktif.*1/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tambah Model' })).toHaveCount(0)
    expect(writes.map(({ args }) => args)).toEqual([
      { p_name: 'Merek QA' }, { p_brand_id: 'canonical-1', p_name: 'Model QA' },
      { p_id: 'canonical-1', p_expected_version: 1, p_name: 'Merek QA Baru' },
      { p_id: 'canonical-2', p_expected_version: 1, p_name: 'Model QA Baru' },
      { p_id: 'canonical-2', p_expected_version: 2 }, { p_id: 'canonical-1', p_expected_version: 2 },
    ])
  })

  test('Admin membuat katalog inline setelah retry tanpa kehilangan draft PKB dan kendaraan', async ({ page, context }) => {
    const { writes } = await catalogFixture(context, true)
    const pkbWrites: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/rpc/djm_create_service_order')) pkbWrites.push(request.url())
    })
    await login(page, accounts.admin, '/servis/baru')
    const complaint = page.getByRole('textbox', { name: 'Keluhan pelanggan' })
    await complaint.fill('Mesin bergetar saat dingin')
    const vehicle = await openVehicle(page)
    const plate = vehicle.getByRole('textbox', { name: 'Plat Nomer', exact: true })
    await plate.fill('B 2026 QA')
    const brand = vehicle.getByRole('combobox', { name: 'Merek kendaraan' })
    const model = vehicle.getByRole('combobox', { name: 'Model kendaraan' })
    await brand.fill('Merek Arsip')
    await vehicle.getByRole('button', { name: '+ Tambah Merek Baru' }).click()
    const name = vehicle.getByRole('textbox', { name: 'Nama merek baru' })
    await expect(name).toHaveValue('Merek Arsip')
    await name.press('Enter')
    await expect(vehicle.getByRole('alert')).toContainText('Merek belum dapat dikonfirmasi')
    await name.press('Enter')
    await expect(vehicle.getByRole('alert')).toContainText('data nonaktif')
    await expect(model).toBeDisabled()
    await name.fill('Merek Baru QA')
    await name.press('Enter')
    await expect(brand).toBeFocused()
    await expect(brand).toHaveValue('Merek Baru QA')
    await expect(page.getByRole('dialog')).toHaveCount(1)

    await model.fill('Model Baru QA')
    await vehicle.getByRole('button', { name: '+ Tambah Model Baru' }).click()
    const modelName = vehicle.getByRole('textbox', { name: 'Nama model baru' })
    await expect(modelName).toHaveValue('Model Baru QA')
    await modelName.press('Enter')
    await expect(model).toBeFocused()
    await expect(model).toHaveValue('Model Baru QA')
    await brand.fill('Hyundai')
    await brand.press('ArrowDown')
    await brand.press('Enter')
    await expect(model).toHaveValue('')
    await expect(plate).toHaveValue('B 2026 QA')
    await expect(vehicle.getByRole('button', { name: 'Periksa Kendaraan' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await vehicle.getByRole('button', { name: 'Buang perubahan' }).click()
    await expect(complaint).toHaveValue('Mesin bergetar saat dingin')
    await page.getByRole('button', { name: 'Simpan PKB' }).click()
    await expect(page.getByRole('alert')).toHaveText('Pilih pelanggan dan kendaraan yang akan masuk.')
    expect(pkbWrites).toHaveLength(0)

    await page.goto(path)
    await page.getByRole('button', { name: 'Merek Baru QA', exact: true }).click()
    await expect(page.getByRole('row', { name: /Model Baru QA.*Aktif/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tambah Model' })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Edit Model Baru QA' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Nonaktifkan / })).toHaveCount(0)
    expect(writes.map(({ args, role }) => ({ args, role }))).toEqual([
      { args: { p_name: 'Merek Arsip' }, role: 'admin' }, { args: { p_name: 'Merek Arsip' }, role: 'admin' },
      { args: { p_name: 'Merek Baru QA' }, role: 'admin' },
      { args: { p_brand_id: 'canonical-3', p_name: 'Model Baru QA' }, role: 'admin' },
    ])
  })

  test('Admin mengoreksi merek dan model kanonik tanpa izin menonaktifkan', async ({ page, context }) => {
    const { writes } = await catalogFixture(context)
    await login(page, accounts.admin, path)
    await page.getByRole('button', { name: 'Edit Hyundai' }).click()
    const brand = page.getByRole('dialog', { name: 'Edit Merek' })
    await brand.getByRole('textbox', { name: 'Nama merek' }).fill('Hyundai Motor')
    await brand.getByRole('button', { name: 'Simpan' }).click()
    await page.getByRole('button', { name: 'Hyundai Motor', exact: true }).click()
    await page.getByRole('button', { name: 'Edit Trajet' }).click()
    const model = page.getByRole('dialog', { name: 'Edit Model' })
    await model.getByRole('textbox', { name: 'Nama model' }).fill('Trajet GLS')
    await model.getByRole('button', { name: 'Simpan' }).click()
    await expect(page.getByRole('row', { name: /Trajet GLS/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Nonaktifkan / })).toHaveCount(0)
    expect(writes).toEqual([
      { rpc: 'djm_update_vehicle_brand', args: { p_id: 'hyundai', p_expected_version: 1, p_name: 'Hyundai Motor' }, role: 'admin' },
      { rpc: 'djm_update_vehicle_model', args: { p_id: 'trajet', p_expected_version: 1, p_name: 'Trajet GLS' }, role: 'admin' },
    ])
  })

  test('daftar, nama panjang dan dialog tidak meluber dari 320 sampai 1440 px', async ({ page, context }, testInfo) => {
    await catalogFixture(context)
    await login(page, accounts.owner, path)
    await page.getByRole('button', { name: longName, exact: true }).click()
    const main = page.getByRole('main')
    const widths = [320, 360, 375, 390, 430, 768, 1024, 1440]
    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 320 ? 360 : 800 })
      const view = width >= 1024 ? 'table' : 'list'
      await expect(page.getByRole(view, { name: 'Daftar model kendaraan' })).toBeVisible()
      if (view === 'list') {
        const brand = page.getByRole('button', { name: longName, exact: true })
        await expect(brand.locator('xpath=ancestor::li[1]').getByRole('region', { name: `Model ${longName}` })).toBeVisible()
      }
      if (width === 390) {
        const addBrand = page.getByRole('button', { name: 'Tambah Merek', exact: true })
        await addBrand.click()
        const brandDialog = page.getByRole('dialog', { name: 'Tambah Merek' })
        await expect(brandDialog.getByRole('textbox')).toBeFocused()
        expect(await brandDialog.locator('.dialog-panel').evaluate((panel) =>
          Math.abs(panel.getBoundingClientRect().bottom - innerHeight) < 1)).toBe(true)
        await page.keyboard.press('Escape')
        await expect(addBrand).toBeFocused()
      }
      expect(await main.evaluate((element) => ({
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        main: element.scrollWidth - element.clientWidth,
      }))).toEqual({ doc: 0, main: 0 })
      if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`katalog-${width}.png`) })
      await page.getByRole('button', { name: 'Tambah Model' }).click()
      const dialog = page.getByRole('dialog', { name: 'Tambah Model' })
      await expect(dialog.getByRole('textbox')).toBeFocused()
      expect(await dialog.evaluate((element) => {
        const bounds = element.getBoundingClientRect()
        const body = element.querySelector('.dialog-scroll-body')!
        return bounds.left >= 0 && bounds.right <= window.innerWidth && body.scrollWidth <= body.clientWidth
      })).toBe(true)
      if (width === 320 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`dialog-katalog-${width}.png`) })
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: 'Tambah Model' })).toBeFocused()
    }
  })
})
