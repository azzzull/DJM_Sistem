import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_SPAREPART_VARIANT_BATCH !== 'true', 'Aktifkan kontrak kandidat 038 untuk uji ini.')

const uuid = (suffix: number) => '03800000-0000-4000-a000-' + String(suffix).padStart(12, '0')
const master = '/lainnya/master-data/sparepart'
const models = [{ id: uuid(10), name: 'Mobil A' }, { id: uuid(11), name: 'Mobil B' }] as const
const catalog = [{ id: uuid(12), name: 'Pabrikan Uji', models }]
const brands = [{ id: uuid(20), name: 'Merek A' }, { id: uuid(21), name: 'Merek B' },
  { id: uuid(22), name: 'MEREK-PANJANG-' + 'PRODUSEN-ASEAN-'.repeat(4) }] as const
const racks = [{ id: uuid(30), code: 'RAK-A', name: null }, { id: uuid(31), code: 'RAK-B', name: null },
  { id: uuid(32), code: 'RAK-C', name: null }] as const
const supplier = { id: uuid(35), name: 'Supplier A', active: true, phone: null, address: null, row_version: 1 }
const legacy = { id: uuid(1), sku: 'LEG-038', name: 'Kampas Rem Depan', unit: 'pcs', category: 'Rem',
  part_number: null, brand: null, specification: null, available_stock: 12, rack_code: 'RAK-L',
  master_status: 'active', price_status: 'official', selling_price: 10000, procurement_method: 'stock',
  vehicle_models: [], suppliers: [] }
const ok = (json: object | null) => ({ status: 200, json })

function referenceRead(rpc: string) {
  switch (rpc) {
    case 'djm_list_sparepart_brands': return ok(brands)
    case 'djm_list_inventory_racks': return ok(racks)
    case 'djm_list_inventory_suppliers': return ok([supplier])
    case 'djm_list_inventory_spareparts': return ok([legacy])
    default: return null
  }
}

async function choose(page: Page, scope: Locator, field: string, option: string) {
  await scope.getByRole('combobox', { name: field, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

function card(dialog: Locator, number: number) {
  return dialog.getByRole('group', { name: 'Varian ' + number, exact: true })
}

async function fillVariant(page: Page, scope: Locator, index: 0 | 1 | 2, partNumber: string) {
  await scope.getByRole('textbox', { name: 'Satuan', exact: true }).fill('pcs')
  await choose(page, scope, 'Metode pengadaan', 'Stok')
  await choose(page, scope, 'Merek sparepart', brands[index].name)
  await choose(page, scope, 'Rak utama', racks[index].code)
  await scope.getByRole('textbox', { name: 'Nomor part / OEM' }).fill(partNumber)
  await scope.getByRole('textbox', { name: 'Spesifikasi sparepart' }).fill('Keramik')
  await choose(page, scope, 'Model kendaraan', 'Pabrikan Uji Mobil A')
}

function receipt(index: number, status = 'active') {
  return { id: uuid(50 + index), sku: 'SP-038-' + (index + 1), brand_id: brands[index]?.id, master_status: status }
}

async function checkWidths(page: Page, dialog: Locator) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 360 : 850 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
}

test('Owner menyimpan tiga kartu lewat satu RPC dan memakai kunci yang sama saat retry', async ({ page, context }) => {
  let request: Record<string, unknown> | undefined
  let attempts = 0
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    inventory(rpc, args, account) {
      if (rpc !== 'djm_register_sparepart_variants') {
        const read = referenceRead(rpc)
        if (!read) throw new Error('RPC di luar transaksi batch: ' + rpc)
        return read
      }
      expect(account.role).toBe('owner')
      expect(args).toMatchObject({
        p_name: 'Kampas Rem Depan', p_category: 'Rem', p_variants: [0, 1, 2].map((index) => ({
          brand_id: brands[index]?.id, part_number: 'OEM-123', specification: 'Keramik',
          rack_id: racks[index]?.id, unit: 'pcs', procurement_method: 'stock', selling_price: String((index + 1) * 3000),
          opening_stock: String(index + 1), opening_verified: true,
          supplier_ids: index === 0 ? [supplier.id] : [],
          model_ids: index === 0 ? [models[0].id, models[1].id] : [models[0].id],
          fitments: index === 0 ? [
            { model_id: models[0].id, verified: true, year_from: 2016, year_to: 2020 },
            { model_id: models[1].id, verified: false, engine_type: '1.5L', vehicle_variant: 'Sport' },
          ] : [{ model_id: models[0].id, verified: false }],
        })),
      })
      if (++attempts === 1) {
        request = args
        return { status: 503, json: { message: 'Respons terputus' } }
      }
      expect(args).toEqual(request)
      return ok({ items: [0, 1, 2].map((index) => receipt(index)) })
    },
  })
  await page.setViewportSize({ width: 320, height: 600 })
  await login(page, accounts.owner, master)
  const addSparepart = page.getByRole('button', { name: 'Tambah Sparepart', exact: true })
  await addSparepart.click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Sparepart', exact: true })
  const save = dialog.getByRole('button', { name: 'Simpan', exact: true })
  const add = dialog.getByRole('button', { name: 'Tambah Varian', exact: true })
  await expect(dialog.getByRole('form')).toHaveCount(1)
  await expect(save).toHaveCount(1)
  await dialog.getByRole('textbox', { name: 'Nama sparepart', exact: true }).fill('Kampas Rem Depan')
  await dialog.getByRole('textbox', { name: 'Kategori', exact: true }).fill('Rem')
  await save.click()
  expect(attempts).toBe(0)
  for (const index of [0, 1, 2] as const) {
    if (index > 0) {
      await add.click()
      await expect(card(dialog, index + 1)).toBeFocused()
    }
    const scope = card(dialog, index + 1)
    await fillVariant(page, scope, index, 'OEM-123')
    await scope.getByRole('textbox', { name: 'Harga jual (Rp)', exact: true }).fill(String((index + 1) * 3000))
    await scope.getByRole('textbox', { name: 'Stok awal terverifikasi', exact: true }).fill(String(index + 1))
    await scope.getByRole('checkbox', { name: 'Saya telah menghitung stok fisik awal' }).check()
  }
  const first = card(dialog, 1)
  await choose(page, first, 'Supplier referensi', supplier.name)
  await choose(page, first, 'Model kendaraan', 'Pabrikan Uji Mobil B')
  const fitA = first.getByRole('group', { name: 'Pabrikan Uji Mobil A', exact: true })
  const fitB = first.getByRole('group', { name: 'Pabrikan Uji Mobil B', exact: true })
  await fitA.getByRole('checkbox').check()
  await fitA.getByLabel('Tahun mulai').fill('2016')
  await fitA.getByLabel('Tahun akhir').fill('2020')
  await fitB.getByLabel('Tipe mesin').fill('1.5L')
  await fitB.getByLabel('Varian kendaraan').fill('Sport')
  await add.click()
  await card(dialog, 4).getByRole('button', { name: 'Hapus varian 4' }).click()
  await expect(card(dialog, 4)).toHaveCount(0)
  await card(dialog, 3).getByRole('combobox', { name: 'Merek sparepart', exact: true }).press('Enter')
  const menu = page.getByRole('listbox')
  const box = await menu.boundingBox()
  expect(box && box.x >= 0 && box.x + box.width <= 320).toBeTruthy()
  expect(await menu.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await checkWidths(page, dialog)
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Coba lagi dengan isian yang sama.')
  await save.click()
  await expect(dialog).toHaveCount(0)
  const result = page.getByRole('dialog', { name: '3 varian tersimpan', exact: true })
  await expect(result).toBeVisible()
  for (const index of [0, 1, 2]) {
    const item = receipt(index)
    await expect(result.getByRole('link', { name: item.sku })).toHaveAttribute('href', master + '/' + item.id)
  }
  const close = result.getByRole('button', { name: 'Tutup', exact: true })
  await expect(close).toBeFocused()
  await checkWidths(page, result)
  await close.click()
  await expect(result).toHaveCount(0)
  await expect(page.getByText('3 varian tersimpan', { exact: true })).toHaveCount(0)
  await expect(addSparepart).toBeFocused()
  expect(attempts).toBe(2)
})

test('Admin hanya mengajukan usulan dan dapat membetulkan varian duplikat dalam form yang sama', async ({ page, context }) => {
  let key: unknown
  let attempts = 0
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    inventory(rpc, args, account) {
      if (rpc !== 'djm_register_sparepart_variants') {
        const read = referenceRead(rpc)
        if (!read) throw new Error('RPC di luar transaksi batch: ' + rpc)
        return read
      }
      expect(account.role).toBe('admin')
      const variants = args.p_variants as Record<string, unknown>[]
      expect(variants).toHaveLength(2)
      for (const entry of variants) {
        expect(entry).not.toHaveProperty('selling_price')
        expect(entry).not.toHaveProperty('unit_cost')
        expect(entry).not.toHaveProperty('opening_stock')
      }
      if (++attempts === 1) {
        key = args.p_request_key
        expect(variants[1]).toMatchObject({ brand_id: brands[0].id, part_number: 'OEM-A' })
        return { status: 409, json: { code: '23505', message: 'Varian sparepart yang sama', details: 'variant_index=2' } }
      }
      expect(args.p_request_key).toBe(key)
      expect(variants[1]).toMatchObject({ brand_id: brands[1].id, part_number: 'OEM-B' })
      return ok({ items: [receipt(0, 'pending'), receipt(1, 'pending')] })
    },
  })
  await login(page, accounts.admin, master)
  await page.getByRole('button', { name: 'Tambah Sparepart', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Nama sparepart', exact: true }).fill('Kampas Rem Depan')
  await fillVariant(page, card(dialog, 1), 0, 'OEM-A')
  await dialog.getByRole('button', { name: 'Tambah Varian', exact: true }).click()
  const second = card(dialog, 2)
  await fillVariant(page, second, 0, 'OEM-A')
  await expect(dialog.getByLabel(/Harga jual|Modal acuan|Stok awal/)).toHaveCount(0)
  await expect(dialog.getByText('Margin kotor')).toHaveCount(0)
  const submit = dialog.getByRole('button', { name: 'Ajukan Sparepart', exact: true })
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Varian 2')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(card(dialog, 1).getByRole('textbox', { name: 'Nomor part / OEM' })).toHaveValue('OEM-A')
  await choose(page, second, 'Merek sparepart', brands[1].name)
  await second.getByRole('textbox', { name: 'Nomor part / OEM' }).fill('OEM-B')
  await submit.click()
  const result = page.getByRole('dialog', { name: '2 varian diajukan', exact: true })
  await expect(result.getByText('Menunggu persetujuan Owner.', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(result).toHaveCount(0)
  expect(attempts).toBe(2)
})

test('Tambah varian dari SKU lama hanya menyalin nama dan kategori', async ({ page, context }) => {
  const created = { ...legacy, ...receipt(0), part_number: 'SKU-BARU', brand: brands[0].name }
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    inventory(rpc, args) {
      if (rpc === 'djm_get_inventory_sparepart') {
        const detail = args.p_sparepart_id === created.id ? created : legacy
        return ok({ ...detail, unit_cost: 1000, margin_amount: 9000, price_version: 1 })
      }
      const read = referenceRead(rpc)
      if (read) return read
      expect(rpc).toBe('djm_register_sparepart_variants')
      expect(args).toMatchObject({ p_name: legacy.name, p_category: legacy.category,
        p_variants: [{ brand_id: brands[0].id, part_number: 'SKU-BARU' }] })
      expect(args).not.toHaveProperty('p_sparepart_id')
      return ok({ items: [receipt(0)] })
    },
  })
  await login(page, accounts.owner, master + '/' + legacy.id)
  await expect(page.getByText('Belum dicatat', { exact: true })).toHaveCount(2)
  await page.getByRole('button', { name: 'Tambah Varian dari Barang Ini' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('textbox', { name: 'Nama sparepart' })).toHaveValue(legacy.name)
  await expect(dialog.getByRole('textbox', { name: 'Kategori' })).toHaveValue(legacy.category)
  const first = card(dialog, 1)
  await expect(first.getByRole('textbox', { name: 'Nomor part / OEM' })).toHaveValue('')
  await expect(first.getByRole('textbox', { name: 'Satuan', exact: true })).toHaveValue('')
  await expect(first.getByRole('textbox', { name: 'Harga jual (Rp)', exact: true })).toHaveValue('')
  await fillVariant(page, first, 0, 'SKU-BARU')
  await first.getByRole('textbox', { name: 'Harga jual (Rp)', exact: true }).fill('2000')
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  const result = page.getByRole('dialog', { name: '1 varian tersimpan', exact: true })
  const createdLink = result.getByRole('link', { name: created.sku })
  await expect(createdLink).toHaveAttribute('href', master + '/' + created.id)
  await expect(page).toHaveURL(master + '/' + legacy.id)
  await createdLink.click()
  await expect(page).toHaveURL(master + '/' + created.id)
  await expect(result).toHaveCount(0)
})
