import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const uuid = (suffix: number) => '05500000-0000-4000-a000-' + String(suffix).padStart(12, '0')
const master = '/lainnya/master-data/sparepart'
const ok = (json: object | null) => ({ status: 200, json })
const oil = { id: uuid(1), name: 'Oli Mesin 1L', unit: 'botol', category: 'Mesin', version: 1, variant_count: 2, unit_locked: true }
const brakeId = uuid(2)
const brands = [{ id: uuid(20), name: 'Shell' }, { id: uuid(21), name: 'Motul' }]
const racks = [{ id: uuid(30), code: 'A-004', name: 'Oli' }]
const variant = (id: number, brand: number, series: string, spec: string, price: number, stock: number) => ({
  id: uuid(id), sku: 'SP-00000' + id, name: oil.name, unit: oil.unit, category: oil.category, product_id: oil.id,
  part_number: null, brand: brands[brand]!.name, brand_id: brands[brand]!.id, series, specification: spec,
  display_name: `${oil.name} - ${brands[brand]!.name} ${series} - ${spec}`,
  available_stock: stock, rack_code: 'A-004', rack_name: 'Oli', master_status: 'active', price_status: 'official',
  selling_price: price, procurement_method: 'stock', vehicle_models: [], vehicle_configurations: [], suppliers: [],
})
const parts = [variant(9, 0, 'Helix HX7', '10W-30', 110000, 5), { ...variant(8, 1, '8100 X-clean', '5W-40', 140000, 3), minimum_stock: 4 }]

async function choose(page: Page, scope: Locator, field: string, option: string) {
  await scope.getByRole('combobox', { name: field, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function noOverflow(page: Page) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
}

test('Owner menambah Barang lalu varian dengan seri; satuan dan kategori ikut Barang', async ({ page, context }) => {
  const products: object[] = [oil]
  const writes: Record<string, unknown>[] = []
  const shot = process.env.DJM_SHOT
  await stubSupabase(context, {
    catalogManagement: () => ok([]),
    inventory(rpc, args, account) {
      if (rpc === 'djm_list_sparepart_products') return ok(products)
      if (rpc === 'djm_list_inventory_spareparts') return ok(args.p_offset === 0 ? parts : [])
      if (rpc === 'djm_list_sparepart_brands') return ok(brands)
      if (rpc === 'djm_list_inventory_racks') return ok(racks)
      if (rpc === 'djm_list_inventory_suppliers') return ok([])
      if (rpc === 'djm_save_sparepart_product') {
        expect(account.role).toBe('owner')
        expect(args).toMatchObject({ p_product_id: null, p_version: null, p_name: 'Kampas Rem Depan', p_unit: 'set', p_category: 'Rem' })
        writes.push(args)
        const created = { id: brakeId, name: 'Kampas Rem Depan', unit: 'set', category: 'Rem', version: 1, variant_count: 0, unit_locked: false }
        products.push(created)
        return ok(created)
      }
      if (rpc === 'djm_register_product_variants') {
        expect(args).toMatchObject({ p_product_id: brakeId, p_variants: [{ brand_id: brands[0]!.id, series: 'Ultra Grip',
          part_number: 'KR-77', specification: 'Keramik', unit: 'set', procurement_method: 'stock', selling_price: '250000' }] })
        writes.push(args)
        return ok({ product_id: brakeId, items: [{ id: uuid(60), sku: 'SP-000060', brand_id: brands[0]!.id, master_status: 'active',
          display_name: 'Kampas Rem Depan - Shell Ultra Grip - Keramik' }] })
      }
      return ok([])
    },
  })
  await login(page, accounts.owner, master)
  const list = page.getByRole('list', { name: 'Barang sparepart' })
  await expect(list.getByRole('link', { name: /Oli Mesin 1L/ })).toContainText('Rp. 110.000 – Rp. 140.000')
  await expect(list.getByRole('link', { name: /Oli Mesin 1L/ })).toContainText('Motul · Shell')
  await list.getByRole('button', { name: 'Peringatan stok Oli Mesin 1L', exact: true }).click()
  await expect(page.getByRole('tooltip')).toHaveText('1 varian perlu stok')
  await expect(page).toHaveURL(master)
  await noOverflow(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  if (shot) await page.screenshot({ path: shot + '/products-list.png' })

  await page.getByRole('button', { name: 'Tambah Barang' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Barang' })
  await dialog.getByLabel('Nama barang').fill('Kampas Rem Depan')
  await dialog.getByLabel('Kategori').fill('Rem')
  await dialog.getByLabel('Satuan').fill('set')
  await dialog.getByRole('button', { name: 'Simpan Barang' }).click()
  await expect(page.getByRole('heading', { name: 'Kampas Rem Depan', level: 1 })).toBeVisible()
  await expect(page.getByText('Belum ada varian')).toBeVisible()

  await page.getByRole('button', { name: 'Tambah Varian' }).first().click()
  const add = page.getByRole('dialog', { name: 'Tambah Varian' })
  await expect(add).toContainText('Kampas Rem Depan · Rem · Satuan set')
  await expect(add.getByRole('textbox', { name: 'Satuan', exact: true })).toHaveCount(0)
  await choose(page, add, 'Merek sparepart', 'Shell')
  await add.getByRole('textbox', { name: 'Seri / tipe' }).fill('Ultra Grip')
  await add.getByRole('textbox', { name: 'Nomor part / OEM' }).fill('KR-77')
  await add.getByRole('textbox', { name: 'Spesifikasi sparepart' }).fill('Keramik')
  await choose(page, add, 'Metode pengadaan', 'Stok')
  await add.getByRole('textbox', { name: 'Harga jual (Rp)', exact: true }).fill('250000')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  if (shot) await add.screenshot({ path: shot + '/variant-add.png' })
  await add.getByRole('button', { name: 'Simpan Varian' }).click()
  await expect(page.getByText('Kampas Rem Depan - Shell Ultra Grip - Keramik')).toBeVisible()
  expect(writes).toHaveLength(2)
})

test('Halaman Barang menampilkan varian merek + seri dan detail memakai nama lengkap', async ({ page, context }) => {
  await stubSupabase(context, {
    catalogManagement: () => ok([]),
    inventory(rpc, args) {
      if (rpc === 'djm_list_sparepart_products') return ok([oil])
      if (rpc === 'djm_list_inventory_spareparts') return ok(args.p_offset === 0 ? parts : [])
      if (rpc === 'djm_get_inventory_sparepart') return ok({ ...parts[0], suppliers: [], review_token: null,
        unit_cost: 80000, recorded_selling_price: 110000, margin_amount: 30000, price_version: 1, price_set_at: '2026-12-21T03:00:00Z', price_set_by: uuid(99) })
      return ok([])
    },
  })
  await login(page, accounts.owner, master + '?jenis=' + oil.id)
  await expect(page.getByRole('heading', { name: 'Oli Mesin 1L', level: 1 })).toBeVisible()
  await expect(page.getByText('Mesin · Satuan botol · 2 varian')).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })
  const table = page.getByRole('table')
  await expect(table.getByRole('link', { name: 'Shell Helix HX7' })).toBeVisible()
  await expect(table).toContainText('10W-30 · SP-000009')
  if (process.env.DJM_SHOT) await page.screenshot({ path: process.env.DJM_SHOT + '/product-page.png' })
  await noOverflow(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await table.getByRole('link', { name: 'Shell Helix HX7' }).click()
  await expect(page.getByRole('heading', { name: 'Oli Mesin 1L - Shell Helix HX7 - 10W-30', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Kembali ke Oli Mesin 1L' })).toBeVisible()
  if (process.env.DJM_SHOT) await page.screenshot({ path: process.env.DJM_SHOT + '/variant-detail.png' })
})

test('Admin mengusulkan dua varian, membetulkan yang ganda, lalu mengulang dengan kunci yang sama', async ({ page, context }) => {
  const attempts: Record<string, unknown>[] = []
  await stubSupabase(context, {
    catalogManagement: () => ok([]),
    inventory(rpc, args, account) {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_list_sparepart_products') return ok([oil])
      if (rpc === 'djm_list_inventory_spareparts') return ok(args.p_offset === 0 ? parts : [])
      if (rpc === 'djm_list_sparepart_brands') return ok(brands)
      if (rpc === 'djm_list_inventory_racks') return ok(racks)
      if (rpc !== 'djm_register_product_variants') return ok([])
      for (const entry of args.p_variants as object[]) {
        for (const secret of ['selling_price', 'unit_cost', 'opening_stock']) expect(entry).not.toHaveProperty(secret)
      }
      attempts.push(args)
      if (attempts.length === 1) return { status: 409, json: { code: '23505', message: 'Varian sama', details: 'variant_index=2' } }
      if (attempts.length === 2) return { status: 503, json: { message: 'Respons terputus' } }
      return ok({ product_id: oil.id, items: [0, 1].map((index) => ({ id: uuid(70 + index), sku: 'SP-07' + index,
        brand_id: brands[index]!.id, master_status: 'pending' })) })
    },
  })
  await login(page, accounts.admin, master + '?jenis=' + oil.id)
  await expect(page.getByRole('button', { name: 'Ubah Barang' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Tambah Varian', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Varian' })
  await dialog.getByRole('button', { name: 'Tambah Varian', exact: true }).click()
  const card = (number: number) => dialog.getByRole('group', { name: 'Varian ' + number, exact: true })
  await expect(card(2)).toBeFocused()
  for (const number of [1, 2]) {
    await choose(page, card(number), 'Merek sparepart', 'Shell')
    await choose(page, card(number), 'Metode pengadaan', 'Stok')
    await card(number).getByRole('textbox', { name: 'Nomor part / OEM' }).fill('OEM-1')
  }
  await expect(dialog.getByLabel(/Harga jual|Modal acuan|Stok awal/)).toHaveCount(0)
  await noOverflow(page)
  const submit = dialog.getByRole('button', { name: 'Ajukan Varian' })
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Varian 2')
  await choose(page, card(2), 'Merek sparepart', 'Motul')
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('Coba lagi dengan isian yang sama.')
  await submit.click()
  await expect(page.getByRole('dialog', { name: '2 varian diajukan' })).toContainText('Menunggu persetujuan Owner.')
  expect(attempts[2]).toEqual(attempts[1])
  expect(attempts[1]!.p_request_key).toBe(attempts[0]!.p_request_key)
})
