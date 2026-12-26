import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const master = '/lainnya/master-data'
const parts = `${master}/sparepart`
const suppliers = `${master}/supplier`
const supplier = {
  id: 'ec9cc810-71fe-4aba-8cbc-f59d6191b04e', name: 'Supplier Uji', phone: '+6281234567', address: 'Alamat Uji', active: true, row_version: 1,
}
const active = {
  id: 'aeb70c37-0906-4049-98dd-37836acfafc6', name: 'Filter Oli', sku: 'SP-000002', part_number: 'OEM-123', brand: 'DJM',
  unit: 'pcs', category: 'Filter', master_status: 'active', procurement_method: 'stock', selling_price: 85000, price_status: 'official',
  available_stock: 3, rack_code: null, vehicle_models: [],
}
const draft = {
  ...active, id: '933ee76a-24a5-4d95-9c6a-907fc6de6896', name: 'Filter Kabin', sku: 'SP-000003', master_status: 'draft',
  selling_price: null, price_status: 'missing',
}

async function select(page: Page, control: Locator, label: string) {
  await control.click()
  await page.getByRole('option', { name: label, exact: true }).click()
}

async function noOverflow(page: Page, dialogs = false) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 360 : 780 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `viewport ${width}`).toBeLessThanOrEqual(width)
    if (dialogs) {
      const dialog = page.getByRole('dialog')
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), `dialog ${width}`).toBe(true)
      await expect(dialog.getByRole('button', { name: /^(Simpan|Simpan Draft)$/ })).toBeInViewport()
    }
  }
}

test('Owner menyimpan supplier sekali, mengulang dengan UUID yang sama, lalu mengedit versi terkonfirmasi', async ({ page, context }) => {
  let item: typeof supplier | null = null
  let supplierId = ''
  let calls = 0
  const longName = 'Pemasok' + 'A'.repeat(110)
  await stubSupabase(context, { inventory(rpc, args, account) {
    expect(account.role).toBe('owner')
    if (rpc === 'djm_list_inventory_suppliers') return { status: 200, json: item ? [item] : [] }
    expect(rpc).toBe('djm_save_inventory_supplier')
    expect(args.p_active).toBe(true)
    if (!item) {
      supplierId = String(args.p_supplier_id)
      item = { ...supplier, id: supplierId, name: longName }
    }
    expect(args.p_supplier_id).toBe(item.id)
    if (++calls <= 2) {
      expect(args).toMatchObject({ p_expected_version: 0, p_name: longName, p_phone: supplier.phone, p_address: supplier.address })
      return calls === 1 ? { status: 503, json: { message: 'Respons terputus' } } : { status: 200, json: item }
    }
    expect(args.p_expected_version).toBe(1)
    expect(args.p_address).toBe('Alamat hasil koreksi')
    item = { ...item, address: 'Alamat hasil koreksi', row_version: 2 }
    return { status: 200, json: item }
  } })
  await login(page, accounts.owner, suppliers)
  await expect(page.getByText('Belum ada supplier', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Tambah Supplier' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Supplier' })
  await dialog.getByLabel(/^Nama supplier/).fill(longName)
  await dialog.getByLabel('Telepon / WhatsApp').fill(supplier.phone)
  await dialog.getByLabel('Alamat').fill(supplier.address)
  await noOverflow(page, true)
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('alert')).toHaveText(/belum terkonfirmasi/)
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(page.getByRole('heading', { name: longName })).toBeVisible()
  await expect(page).toHaveURL(`${suppliers}/${supplierId}`)
  await noOverflow(page)
  await page.getByRole('button', { name: 'Edit Supplier' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Supplier' })
  await expect(edit.getByLabel(/^Nama supplier/)).toHaveValue(longName)
  await edit.getByLabel('Alamat').fill('Alamat hasil koreksi')
  await edit.getByRole('button', { name: 'Simpan' }).click()
  await expect(page.getByText('Perubahan supplier tersimpan.')).toBeVisible()
  await expect(page.getByText('Alamat hasil koreksi')).toBeVisible()
  await page.getByRole('link', { name: 'Kembali ke Supplier' }).click()
  await expect(page.getByRole('link', { name: longName, exact: true })).toBeVisible()
  await noOverflow(page)
  expect(calls).toBe(3)
})

test('Katalog mencari semua batch, menyaring status, dan membedakan hasil kosong dari RPC gagal', async ({ page, context }) => {
  const first = Array.from({ length: 100 }, (_, index) => ({ ...active, name: 'Bagian' + 'X'.repeat(105),
    id: `c3fe7e2e-4bbb-4c78-b495-${String(index).padStart(12, '0')}` }))
  const free = { ...active, id: '08ccbc2c-5490-4594-83d4-409060430cc8', name: 'Barang Garansi', selling_price: 0 }
  let failed = false
  await stubSupabase(context, { inventory(rpc, args, account) {
    expect(account.role).toBe('admin')
    if (rpc === 'djm_list_sparepart_products') return { status: 200, json: [] }
    expect(rpc).toBe('djm_list_inventory_spareparts')
    expect(args.p_limit).toBe(100)
    if (!failed) { failed = true; return { status: 403, json: { code: '42501' } } }
    return { status: 200, json: args.p_offset === 0 ? first : [draft, free] }
  } })
  await login(page, accounts.admin, `${parts}?tampilan=semua`)
  await expect(page.getByRole('alert')).toHaveText(/Akses ditolak/)
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.getByRole('navigation', { name: 'Halaman hasil' })).toBeVisible()
  await noOverflow(page)
  const search = page.getByRole('searchbox', { name: 'Cari sparepart' })
  await search.fill(draft.sku)
  await expect(page.getByRole('link', { name: draft.name, exact: true })).toBeVisible()
  await expect(page.getByText('Belum ditetapkan', { exact: true }).filter({ visible: true })).toBeVisible()
  const status = page.getByRole('combobox', { name: 'Status' })
  await select(page, status, 'Aktif')
  await expect(page.getByText('Sparepart tidak ditemukan', { exact: true })).toBeVisible()
  await search.fill('barang garansi')
  await expect(page.getByText('Gratis (Rp. 0)', { exact: true }).filter({ visible: true })).toBeVisible()
})
