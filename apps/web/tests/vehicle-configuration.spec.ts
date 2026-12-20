import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { VehicleConfiguration } from '../src/features/vehicle-catalog/configurationApi'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_VEHICLE_CONFIGURATION !== 'true', 'Aktifkan kontrak kandidat 039.')

const uuid = (number: number) => '03900000-0000-4000-a000-' + String(number).padStart(12, '0')
const master = '/lainnya/master-data'
const longTrim = 'SERIE-KHUSUS-'.repeat(7)
const makes = [
  { id: uuid(1), name: 'Pabrikan A', models: [{ id: uuid(10), name: 'Model A' }] },
  { id: uuid(2), name: 'Pabrikan B', models: [{ id: uuid(11), name: 'Model B' }] },
]
const automatic: VehicleConfiguration = { id: uuid(20), brand_id: uuid(1), brand: 'Pabrikan A', model_id: uuid(10), model: 'Model A',
  year_from: 2016, year_to: 2020, engine_type: '1.5 Fixture', engine_code: null, displacement_cc: 1500,
  transmission: 'automatic', trim: longTrim, generation: null, active: true, catalog_active: true, version: 1 }
const manual: VehicleConfiguration = { ...automatic, id: uuid(21), transmission: 'manual', trim: null }
const cross = { ...manual, id: uuid(22), brand_id: uuid(2), brand: 'Pabrikan B', model_id: uuid(11), model: 'Model B' }
const part = { id: uuid(30), sku: 'SP-039-A', name: 'Kampas Uji', brand: 'Merek Uji', part_number: 'OEM-039',
  specification: null, unit: 'pcs', category: 'Rem', available_stock: 2, rack_code: null,
  master_status: 'active', price_status: 'official', selling_price: 12000, procurement_method: 'stock',
  vehicle_models: [], vehicle_configurations: [{ ...automatic, verified: true }], suppliers: [] }
const alternate = { ...part, id: uuid(31), sku: 'SP-039-B', brand: 'Merek Alternatif', part_number: 'OEM-040' }
const unverified = { ...part, id: uuid(32), sku: 'SP-039-C', vehicle_configurations: [{ ...automatic, verified: false }] }
const ok = (json: object | null) => ({ status: 200, json })

async function choose(page: Page, scope: Locator | Page, label: string, option: string | RegExp) {
  await scope.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
}

async function widths(page: Page, dialog?: Locator) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 520 : 850 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (dialog) expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
}

for (const role of ['owner', 'admin'] as const) {
  test(`${role} menambah SKU baru dari kartu Fanbelt dengan nama jenis terkunci`, async ({ page, context }) => {
    const existing = { ...part, name: 'Fanbelt', category: 'Mesin' }
    const created = { ...existing, id: uuid(65), sku: 'SP-FANBELT-2', brand_id: uuid(50), part_number: 'FB-002',
      master_status: role === 'owner' ? 'active' : 'pending' }
    let saved = false
    await stubSupabase(context, {
      catalogManagement(rpc) {
        expect(rpc).toBe('djm_list_vehicle_configurations')
        return ok([])
      },
      inventory(rpc, args, account) {
        expect(account.role).toBe(role)
        if (rpc === 'djm_list_inventory_spareparts') return ok(saved ? [existing, created] : [existing])
        if (rpc === 'djm_list_sparepart_brands') return ok([{ id: uuid(50), name: existing.brand }])
        if (rpc === 'djm_list_inventory_racks' || rpc === 'djm_list_inventory_suppliers') return ok([])
        expect(rpc).toBe('djm_register_sparepart_configurations')
        expect(args).toMatchObject({ p_name: 'Fanbelt', p_category: 'Mesin', p_variants: [
          { brand_id: uuid(50), part_number: 'FB-002', unit: 'pcs' },
        ] })
        expect(args).not.toHaveProperty('p_sparepart_id')
        if (role === 'admin') expect((args.p_variants as Record<string, unknown>[])[0]).not.toHaveProperty('selling_price')
        saved = true
        return ok({ items: [created] })
      },
    })
    const directory = master + '/sparepart'
    await login(page, accounts[role], directory)
    await page.setViewportSize({ width: 320, height: 620 })
    await expect(page.getByRole('button', { name: 'Tambah Sparepart', exact: true })).toBeVisible()
    await page.getByRole('link', { name: /Fanbelt/ }).click()
    await expect(page.getByRole('button', { name: 'Tambah Sparepart', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Tambah Varian', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Tambah Varian', exact: true })
    await expect(dialog.getByLabel('Nama sparepart')).toHaveValue('Fanbelt')
    await expect(dialog.getByLabel('Nama sparepart')).not.toBeEditable()
    await expect(dialog.getByLabel('Kategori')).toHaveValue('Mesin')
    await choose(page, dialog, 'Metode pengadaan', 'Stok')
    await choose(page, dialog, 'Merek sparepart', existing.brand)
    await dialog.getByLabel('Satuan').fill('pcs')
    await dialog.getByLabel('Nomor part / OEM').fill('FB-002')
    if (role === 'owner') {
      await dialog.getByLabel('Harga jual (Rp)').fill('10000')
      await widths(page, dialog)
    }
    await dialog.getByRole('button', { name: role === 'owner' ? 'Simpan Varian' : 'Ajukan Varian', exact: true }).click()
    const success = page.getByRole('dialog', { name: role === 'owner' ? '1 varian tersimpan' : '1 varian diajukan' })
    await expect(success.getByRole('link', { name: created.sku })).toHaveAttribute('href', directory + '/' + created.id + '?jenis=fanbelt')
    await success.getByRole('button', { name: 'Tutup', exact: true }).click()
    await expect(page).toHaveURL(directory + '?jenis=fanbelt')
    await expect(page.getByText('2 varian', { exact: true })).toBeVisible()
  })
}

test('Owner menyimpan oli kemasan 1 L dan 4 L tanpa nomor OEM', async ({ page, context }) => {
  test.skip(process.env.DJM_E2E_WORKSHOP_PARTS !== 'true', 'Aktifkan fixture 042.')
  let saves = 0
  const brand = { id: uuid(50), name: 'Merek Oli Uji' }
  const rack = { id: uuid(51), code: 'RAK-OLI', name: null }
  const sizes = [1, 4]
  await stubSupabase(context, {
    catalogManagement: () => ok([]),
    inventory(rpc, args, account) {
      if (rpc === 'djm_list_sparepart_brands') return ok([brand])
      if (rpc === 'djm_list_inventory_racks') return ok([rack])
      if (rpc === 'djm_list_inventory_suppliers' || rpc === 'djm_list_inventory_spareparts') return ok([])
      expect(account.role).toBe('owner')
      expect(rpc).toBe('djm_register_sparepart_configurations')
      expect(args).toMatchObject({ p_name: 'Oli Seri Uji', p_category: 'Oli Kemasan',
        p_variants: sizes.map((size) => ({ brand_id: brand.id, part_number: '', specification: `5W-30 API SP ${size} L`,
          unit: 'botol', rack_id: rack.id, opening_stock: String(size), selling_price: String(50000 * size) })) })
      saves++
      return ok({ items: sizes.map((size) => ({ id: uuid(70 + size), sku: `SP-OIL-${size}L`,
        brand_id: brand.id, specification: `5W-30 API SP ${size} L`, master_status: 'active' })) })
    },
  })
  await login(page, accounts.owner, master + '/sparepart')
  await page.getByRole('button', { name: 'Tambah Sparepart', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Sparepart' })
  await dialog.getByLabel('Nama sparepart').fill('Oli Seri Uji')
  await dialog.getByLabel('Kategori').fill('Oli Kemasan')
  await dialog.getByRole('button', { name: 'Tambah Varian', exact: true }).click()
  for (const [index, size] of sizes.entries()) {
    const variant = dialog.getByRole('group', { name: `Varian ${index + 1}`, exact: true })
    await expect(variant.getByLabel('Nomor part / OEM')).not.toHaveAttribute('required', '')
    await variant.getByLabel('Satuan').fill('botol')
    await choose(page, variant, 'Metode pengadaan', 'Stok')
    await choose(page, variant, 'Merek sparepart', brand.name)
    await choose(page, variant, 'Rak utama', rack.code)
    await variant.getByLabel('Spesifikasi sparepart').fill(`5W-30 API SP ${size} L`)
    await variant.getByLabel('Harga jual (Rp)').fill(String(50000 * size))
    await variant.getByRole('textbox', { name: 'Stok awal terverifikasi', exact: true }).fill(String(size))
    await variant.getByRole('checkbox', { name: 'Saya telah menghitung stok fisik awal' }).check()
  }
  await widths(page, dialog)
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  const result = page.getByRole('dialog', { name: '2 varian tersimpan' })
  await expect(result.getByRole('link', { name: 'SP-OIL-1L' })).toBeVisible()
  await expect(result.getByRole('link', { name: 'SP-OIL-4L' })).toBeVisible()
  expect(saves).toBe(1)
})

test('Owner membuat konfigurasi pada model yang sudah ada', async ({ page, context }) => {
  let records = [automatic]
  await stubSupabase(context, {
    catalogManagement(rpc, args, account) {
      if (rpc === 'djm_list_vehicle_brands') return ok([{ id: uuid(1), name: 'Pabrikan A', is_active: true, version: 1, model_count: 1 }])
      if (rpc === 'djm_list_vehicle_models') return ok([{ id: uuid(10), name: 'Model A', brand_id: uuid(1), is_active: true, version: 1 }])
      if (rpc === 'djm_list_vehicle_configurations') {
        expect(args).toEqual({ p_model_id: uuid(10) })
        return ok(records)
      }
      expect(rpc).toBe('djm_save_vehicle_configuration')
      expect(account.role).toBe('owner')
      expect(args).toMatchObject({ p_model_id: uuid(10), p_id: null, p_version: null,
        p_values: { engine_type: '1.5 Fixture', transmission: 'manual', year_from: 2016, year_to: 2020, active: true } })
      records = [...records, manual]
      return ok(manual)
    },
  })
  await login(page, accounts.owner, master + '/katalog-kendaraan')
  await page.setViewportSize({ width: 320, height: 620 })
  await page.getByRole('button', { name: 'Pabrikan A', exact: true }).click()
  await page.getByRole('button', { name: 'Konfigurasi Model A' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/Otomatis/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Tambah Konfigurasi' }).click()
  await dialog.getByLabel('Tahun awal').fill('2016')
  await dialog.getByLabel('Tahun akhir').fill('2020')
  await dialog.getByLabel('Tipe mesin').fill('1.5 Fixture')
  await choose(page, dialog, 'Transmisi', 'Manual')
  await widths(page, dialog)
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByText('Konfigurasi tersimpan.')).toBeVisible()
  await expect(dialog.getByText(/1500 cc · Manual/)).toBeVisible()
})

test('Owner menambah dua konfigurasi pada satu model, memuat ulang, lalu mengedit satu UUID', async ({ page, context }) => {
  let records: VehicleConfiguration[] = []
  await stubSupabase(context, {
    catalogManagement(rpc, args, account) {
      if (rpc === 'djm_list_vehicle_brands') return ok([{ id: uuid(1), name: 'Pabrikan A', is_active: true, version: 1, model_count: 1 }])
      if (rpc === 'djm_list_vehicle_models') return ok([{ id: uuid(10), name: 'Model A', brand_id: uuid(1), is_active: true, version: 1 }])
      expect(args.p_model_id).toBe(uuid(10))
      if (rpc === 'djm_list_vehicle_configurations') return ok(records)
      expect(rpc).toBe('djm_save_vehicle_configuration')
      expect(account.role).toBe('owner')
      if (args.p_id === null) {
        const result = records.length === 0 ? automatic : manual
        expect(args).toMatchObject({ p_version: null, p_values: { engine_type: '1.5 Fixture', transmission: result.transmission } })
        records = [...records, result]
        return ok(result)
      }
      expect(args).toMatchObject({ p_id: automatic.id, p_version: 1, p_values: { engine_code: 'KODE-FIXTURE' } })
      const result = { ...automatic, engine_code: 'KODE-FIXTURE', version: 2 }
      records = records.map((entry) => entry.id === result.id ? result : entry)
      return ok(result)
    },
  })
  const open = async () => {
    await page.getByRole('button', { name: 'Pabrikan A', exact: true }).click()
    await page.getByRole('button', { name: 'Konfigurasi Model A' }).click()
  }
  await login(page, accounts.owner, master + '/katalog-kendaraan')
  await open()
  const dialog = page.getByRole('dialog')
  for (const transmission of ['Otomatis', 'Manual']) {
    await dialog.getByRole('button', { name: 'Tambah Konfigurasi' }).click()
    await dialog.getByLabel('Tipe mesin').fill('1.5 Fixture')
    await choose(page, dialog, 'Transmisi', transmission)
    await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
    await expect(dialog.getByText('Konfigurasi tersimpan.')).toBeVisible()
  }
  await page.reload()
  await open()
  const automaticRow = dialog.getByRole('listitem').filter({ hasText: 'Otomatis' })
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Manual' })).toHaveCount(1)
  await automaticRow.getByRole('button', { name: 'Edit', exact: true }).click()
  await dialog.getByLabel('Kode mesin').fill('KODE-FIXTURE')
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(automaticRow).toContainText('KODE-FIXTURE')
  expect(records).toEqual([{ ...automatic, engine_code: 'KODE-FIXTURE', version: 2 }, manual])
})

test('Admin mengajukan satu SKU untuk konfigurasi lintas merek dengan verifikasi eksplisit', async ({ page, context }) => {
  await stubSupabase(context, {
    catalogManagement(rpc) {
      expect(rpc).toBe('djm_list_vehicle_configurations')
      return ok([automatic, manual, cross])
    },
    inventory(rpc, args, account) {
      if (rpc === 'djm_list_inventory_spareparts') return ok([part])
      if (rpc === 'djm_list_sparepart_brands') return ok([{ id: uuid(50), name: 'Merek Uji' }])
      if (rpc === 'djm_list_inventory_racks' || rpc === 'djm_list_inventory_suppliers') return ok([])
      expect(rpc).toBe('djm_register_sparepart_configurations')
      expect(account.role).toBe('admin')
      expect(args.p_variants).toEqual([expect.objectContaining({
        brand_id: uuid(50), part_number: 'OEM-039-NEW', fitments: [], model_ids: [],
        configuration_fitments: [automatic, manual, cross].map((entry) => ({
          configuration_id: entry.id, verified: entry.id !== cross.id,
        })),
      })])
      const [variant] = args.p_variants as Record<string, unknown>[]
      expect(variant).not.toHaveProperty('opening_stock')
      expect(variant).not.toHaveProperty('selling_price')
      return ok({ items: [{ id: uuid(51), sku: 'SP-039-USULAN', brand_id: uuid(50), master_status: 'pending' }] })
    },
  })
  await login(page, accounts.admin, master + '/sparepart')
  await page.setViewportSize({ width: 320, height: 620 })
  await page.getByRole('button', { name: 'Tambah Sparepart', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Sparepart' })
  await dialog.getByLabel(/Nama sparepart/).fill('Kampas Uji')
  await dialog.getByLabel('Satuan').fill('pcs')
  await choose(page, dialog, 'Metode pengadaan', 'Stok')
  await choose(page, dialog, 'Merek sparepart', 'Merek Uji')
  await dialog.getByLabel('Nomor part / OEM').fill('OEM-039-NEW')
  await choose(page, dialog, 'Merek kendaraan', 'Pabrikan A')
  await choose(page, dialog, 'Model kendaraan', 'Model A')
  const all = dialog.getByRole('button', { name: 'Tambahkan Semua sebagai Terverifikasi' })
  await expect(all).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /Saya sudah memeriksa/ }).check()
  await all.click()
  await choose(page, dialog, 'Merek kendaraan', 'Pabrikan B')
  await choose(page, dialog, 'Model kendaraan', 'Model B')
  await dialog.getByRole('checkbox', { name: /1500 cc · Manual/ }).check()
  await expect(dialog.getByRole('checkbox', { name: 'Belum terverifikasi', exact: true })).not.toBeChecked()
  await expect(dialog.getByLabel('Tahun awal')).toHaveCount(0)
  await expect(dialog.getByLabel(/Harga jual/)).toHaveCount(0)
  await widths(page, dialog)
  await dialog.getByRole('button', { name: 'Ajukan Sparepart' }).click()
  await expect(page.getByText('SP-039-USULAN', { exact: false })).toBeVisible()
})

test('Edit Owner mempertahankan SKU dan menyediakan tinjauan catatan lama', async ({ page, context }) => {
  const legacy = { id: uuid(10), brand: 'Pabrikan A', name: 'Model A', active: true, verified: false,
    year_from: 2016, year_to: 2020, engine_type: null, vehicle_variant: null, legacy_review: true }
  let linked = part.vehicle_configurations
  await stubSupabase(context, {
    catalogManagement(rpc, args) {
      if (rpc === 'djm_list_vehicle_configurations') return ok([automatic, manual, cross])
      expect(rpc).toBe('djm_review_sparepart_legacy_fitment')
      expect(args).toEqual({ p_sparepart_id: part.id, p_model_id: uuid(10) })
      return { status: 400, json: { code: 'DJ065', message: 'Pemetaan belum tunggal' } }
    },
    inventory(rpc, args, account) {
      const detail = { ...part, vehicle_models: [legacy], vehicle_configurations: linked, brand_id: uuid(50),
        unit_cost: null, margin_amount: null, price_version: 1 }
      expect(account.role).toBe('owner')
      if (rpc === 'djm_get_inventory_sparepart') return ok(detail)
      if (rpc === 'djm_list_inventory_racks' || rpc === 'djm_list_inventory_suppliers') return ok([])
      if (rpc === 'djm_get_sparepart_edit') return ok({ ...detail, edit_token: 'fixture-039', rack_id: null, physical_stock: '2.000',
        stock_revision: '1', minimum_stock_input: '0', unit_lock_reason: 'stock', opening_stock_eligible: false,
        selling_price_input: '12000', unit_cost_input: null, legacy_price_input: null, part_brands: [{ id: uuid(50), name: part.brand }] })
      expect(rpc).toBe('djm_save_sparepart_configuration_edit')
      expect(args).toMatchObject({ p_sparepart_id: part.id, p_edit_token: 'fixture-039', p_fitments: [
        { configuration_id: automatic.id, verified: true }, { configuration_id: manual.id, verified: false },
      ] })
      linked = [...linked, { ...manual, verified: false }]
      return ok({ id: part.id, sku: part.sku, opname_id: null, movement_id: null })
    },
  })
  await login(page, accounts.owner, master + '/sparepart/' + part.id)
  await page.getByText('Catatan fitment lama').click()
  await expect(page.getByText('Perlu ditinjau', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Petakan jika cocok tunggal' }).click()
  await expect(page.getByRole('alert')).toContainText('satu konfigurasi aktif')
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Sparepart' })
  await expect(dialog.getByRole('checkbox', { name: 'Terverifikasi', exact: true })).toBeChecked()
  await choose(page, dialog, 'Merek kendaraan', 'Pabrikan A')
  await choose(page, dialog, 'Model kendaraan', 'Model A')
  await dialog.getByRole('checkbox', { name: /1500 cc · Manual/ }).check()
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(/Manual · Belum terverifikasi/)).toBeVisible()
  await expect(page.getByText(part.sku, { exact: true })).toBeVisible()
})

test('Pengadaan menunggu konfigurasi eksplisit dan menyimpan SKU pilihan Admin', async ({ page, context }) => {
  let saved = false
  await stubSupabase(context, {
    catalog: () => ok(makes),
    catalogManagement(rpc, args) {
      if (rpc === 'djm_list_vehicle_configurations') return ok([automatic, manual, cross])
      expect(rpc).toBe('djm_list_sparepart_substitutions')
      expect(args).toEqual({ p_part_id: part.id, p_configuration_id: automatic.id })
      return ok([alternate])
    },
    inventory(rpc) { return ok(rpc === 'djm_list_inventory_spareparts' ? [part, alternate, unverified] : []) },
    procurement(rpc, args) {
      if (rpc === 'djm_get_procurement_pkb_vehicle') return ok({ model_id: uuid(10), vehicle_name: 'Pabrikan A Model A', year: 2018 })
      if (rpc === 'djm_get_procurement') return ok(null)
      expect(rpc).toBe('djm_save_procurement_request')
      expect(args.p_items).toEqual([{ sparepart_id: part.id, qty: '2', unit: 'pcs' }])
      saved = true
      return ok({ id: uuid(90) })
    },
  })
  await login(page, accounts.admin, '/pengadaan/baru')
  await page.setViewportSize({ width: 320, height: 620 })
  await page.getByLabel('Nomor PKB terkait').fill('PKB-FIXTURE-039')
  await expect(page.getByText('Pilih konfigurasi untuk melihat kecocokan terverifikasi.')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Konfigurasi kendaraan' })).toHaveText('Belum diketahui')
  await page.getByRole('button', { name: 'Pilih sparepart 1' }).click()
  await expect(page.getByRole('option', { name: /SP-039-C/ })).toBeVisible()
  await expect(page.getByRole('listbox')).not.toContainText('Terverifikasi')
  await page.keyboard.press('Escape')
  await choose(page, page, 'Konfigurasi kendaraan', /Otomatis/)
  await page.getByRole('button', { name: 'Pilih sparepart 1' }).click()
  await expect(page.getByRole('option', { name: /SP-039-C/ })).toHaveCount(0)
  await page.getByRole('option', { name: /SP-039-A/ }).click()
  await expect(page.getByText(/^SP-039-B · Kampas Uji/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pilih sparepart 1' })).toContainText('SP-039-A')
  await page.getByRole('textbox', { name: 'Jumlah (pcs)' }).fill('2')
  await page.getByLabel('Alasan pengadaan').fill('Kebutuhan fixture 039')
  await widths(page)
  await page.getByRole('button', { name: 'Ajukan untuk ACC' }).click()
  await expect(page).toHaveURL(new RegExp('/pengadaan/' + uuid(90) + '$'))
  expect(saved).toBe(true)
})
