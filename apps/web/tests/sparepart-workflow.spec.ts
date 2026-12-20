import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_SPAREPART_WORKFLOW !== 'true', 'Kandidat Sparepart 028 perlu diaktifkan untuk uji ini.')

const path = '/lainnya/master-data/sparepart'
const partId = '08121000-5540-477c-bc27-eeec3d02ce87'
const supplier = { id: '08121000-5540-477c-bc27-eeec3d02ce88', name: 'Supplier Tetap', phone: null, address: null, active: true, row_version: 1 }
const rack = { id: '08121000-5540-477c-bc27-eeec3d02ce89', code: 'RAK-B-12' }
const model = { id: '08121000-5540-477c-bc27-eeec3d02ce90', name: 'Avanza', brand: 'Toyota', active: true }
const item = { id: partId, name: 'Filter ' + 'A'.repeat(80), sku: 'SP-000078', category: 'Filter', unit: 'pcs', part_number: null, brand: null,
  master_status: 'pending', price_status: 'missing', selling_price: null as number | null, procurement_method: 'stock',
  available_stock: 0, rack_code: rack.code, vehicle_models: [model] }

async function option(page: Page, field: Locator, name: string) {
  await field.click()
  await page.getByRole('option', { name, exact: true }).click()
}

async function fillItem(page: Page, form: Locator) {
  await form.getByLabel(/^Nama sparepart/).fill(item.name)
  await form.getByLabel(/^Satuan/).fill('pcs')
  await form.getByLabel(/^Kategori/).fill('Filter')
  await option(page, form.getByRole('combobox', { name: /^Metode pengadaan/ }), 'Stok')
  await option(page, form.getByRole('combobox', { name: 'Rak utama' }), rack.code)
  await option(page, form.getByRole('combobox', { name: 'Supplier referensi' }), supplier.name)
  await option(page, form.getByRole('combobox', { name: 'Model kompatibel' }), 'Toyota Avanza')
}

async function checkLayout(page: Page) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 340 : 760 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `viewport ${width}`).toBeLessThanOrEqual(width)
    const dialog = page.getByRole('dialog')
    if (await dialog.isVisible()) {
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), `dialog ${width}`).toBe(true)
      await expect(dialog.getByRole('button', { name: /^(Simpan|Setujui dan Aktifkan)$/ })).toBeInViewport()
    }
  }
}

const catalog = () => ({ status: 200, json: [{ id: 'brand-toyota', name: model.brand, models: [model] }] })
const refs = { p_name: item.name, p_unit: 'pcs', p_category: 'Filter', p_part_number: null, p_procurement_method: 'stock',
  p_rack_id: rack.id, p_supplier_ids: [supplier.id], p_vehicle_model_ids: [model.id] }

test('Owner melihat laba, menyimpan stok awal terverifikasi sekali dan barang langsung Aktif', async ({ page, context }) => {
  let saved: Record<string, unknown> | null = null
  let attempts = 0
  const active = { ...item, master_status: 'active', price_status: 'official', selling_price: 150000, available_stock: 2.5 }
  await stubSupabase(context, { catalog, inventory(rpc, args, user) {
    expect(user.role).toBe('owner')
    if (rpc === 'djm_list_inventory_spareparts') return { status: 200, json: saved ? [active] : [] }
    if (rpc === 'djm_list_inventory_suppliers') return { status: 200, json: [supplier] }
    if (rpc === 'djm_list_inventory_racks') return { status: 200, json: [rack] }
    if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: { ...active, suppliers: [supplier], unit_cost: null,
      price_version: 1, margin_amount: null } }
    expect(rpc).toBe('djm_register_inventory_sparepart')
    expect(args).toEqual({ ...refs, p_request_key: expect.any(String), p_unit_cost: null, p_selling_price: '150000',
      p_confirm_free: false, p_opening_stock: '2.5', p_opening_verified: true })
    if (++attempts === 1) { saved = args; return { status: 503, json: { message: 'Respons terputus' } } }
    expect(args).toEqual(saved)
    return { status: 200, json: { id: partId, sku: item.sku, master_status: 'active' } }
  } })

  await login(page, accounts.owner, path)
  await page.getByRole('button', { name: 'Tambah Sparepart' }).click()
  const form = page.getByRole('dialog', { name: 'Tambah Sparepart' })
  await expect(form.getByLabel('SKU', { exact: true })).toHaveValue('Dibuat saat disimpan')
  await expect(form.getByLabel('Stok awal terverifikasi', { exact: true })).toBeVisible()
  await fillItem(page, form)
  const price = form.getByLabel(/^Harga jual/)
  await price.pressSequentially('150000')
  await expect(price).toHaveValue('150,000')
  const cost = form.getByLabel(/^Modal acuan/)
  await cost.pressSequentially('900000')
  await expect(cost).toHaveValue('900,000')
  await cost.press('Backspace')
  await expect(cost).toHaveValue('90,000')
  await expect(form.getByText(/Rp\. 60\.000/)).toBeVisible()
  await expect(form.getByText('40%', { exact: true })).toBeVisible()
  await cost.clear()
  await form.getByLabel('Stok awal terverifikasi', { exact: true }).fill('2,5')
  const save = form.getByRole('button', { name: 'Simpan', exact: true })
  await save.click()
  expect(attempts).toBe(0)
  await form.getByRole('checkbox', { name: 'Saya telah menghitung stok fisik awal' }).check()
  await checkLayout(page)
  await save.click()
  await expect(form.getByRole('alert')).toHaveText(/belum terkonfirmasi/)
  await save.click()
  await expect(page).toHaveURL(`${path}/${partId}`)
  await expect(page.getByText('Aktif', { exact: true })).toBeVisible()
  await expect(page.getByText('2,5 pcs', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tinjau Usulan' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Kembali ke Sparepart' }).click()
  const search = page.getByRole('searchbox', { name: 'Cari sparepart' })
  for (const term of [item.sku, 'Toyota Avanza', rack.code]) {
    await search.fill(term)
    await expect(page.getByRole('link', { name: new RegExp(item.name) })).toBeVisible()
  }
  await expect(page.getByRole('columnheader', { name: 'Stok tersedia' })).toBeVisible()
  await checkLayout(page)
  expect(attempts).toBe(2)
})

test('Admin mengajukan satu record dan Owner menyetujuinya tanpa memasukkan ulang data', async ({ page, context }) => {
  let current = item
  let proposals = 0
  let approvals = 0
  await stubSupabase(context, { catalog, inventory(rpc, args, user) {
    if (rpc === 'djm_list_inventory_spareparts') return { status: 200, json: proposals ? [current] : [] }
    if (rpc === 'djm_list_inventory_suppliers') return { status: 200, json: [supplier] }
    if (rpc === 'djm_list_inventory_racks') return { status: 200, json: [rack] }
    if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: { ...current, suppliers: [supplier],
      ...(user.role === 'owner' && { unit_cost: current.selling_price === null ? null : 60000,
        price_version: current.selling_price === null ? 1 : 2, margin_amount: current.selling_price === null ? null : 40000,
        ...(current.master_status === 'pending' && { review_token: 'version-pending' }) }) } }
    if (rpc === 'djm_register_inventory_sparepart') {
      expect(user.role).toBe('admin')
      expect(args).toEqual({ ...refs, p_request_key: expect.any(String) })
      proposals++
      return { status: 200, json: { id: partId, sku: item.sku, master_status: 'pending' } }
    }
    expect(rpc).toBe('djm_approve_inventory_sparepart')
    expect(user.role).toBe('owner')
    expect(args).toEqual({ p_request_key: expect.any(String), p_sparepart_id: partId, p_review_token: 'version-pending',
      p_unit_cost: '60000', p_selling_price: '100000', p_confirm_free: false })
    approvals++
    current = { ...current, master_status: 'active', selling_price: 100000, price_status: 'official' }
    return { status: 200, json: { id: partId, sku: item.sku, master_status: 'active' } }
  } })

  await login(page, accounts.admin, path)
  await page.getByRole('button', { name: 'Tambah Sparepart' }).click()
  const add = page.getByRole('dialog', { name: 'Tambah Sparepart' })
  await expect(add.getByLabel(/Harga jual|Modal acuan|Stok awal/)).toHaveCount(0)
  await fillItem(page, add)
  await add.getByRole('button', { name: 'Ajukan Sparepart' }).click()
  await expect(page).toHaveURL(`${path}/${partId}`)
  await expect(page.getByText('Menunggu Persetujuan', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tinjau Usulan' })).toHaveCount(0)
  await expect(page.getByText(/Modal acuan|Margin/)).toHaveCount(0)
  await logout(page)
  await login(page, accounts.owner, `${path}/${partId}`)
  await page.getByRole('button', { name: 'Tinjau Usulan' }).click()
  const review = page.getByRole('dialog', { name: 'Setujui Sparepart' })
  await expect(review.getByText(item.name, { exact: true })).toBeVisible()
  await expect(review.getByText(supplier.name, { exact: true })).toBeVisible()
  await expect(review.getByText('Toyota Avanza', { exact: true })).toBeVisible()
  await expect(review.getByLabel(/^Nama sparepart/)).toHaveCount(0)
  await review.getByLabel(/^Harga jual/).fill('100000')
  await review.getByLabel(/^Modal acuan/).fill('60000')
  await expect(review.getByText('40%', { exact: true })).toBeVisible()
  await checkLayout(page)
  await review.getByRole('button', { name: 'Setujui dan Aktifkan' }).click()
  await expect(page).toHaveURL(`${path}/${partId}`)
  await expect(page.getByText('Usulan disetujui. Sparepart aktif.')).toBeVisible()
  await expect(page.getByText('0 pcs', { exact: true })).toBeVisible()
  await expect(page.getByText(/Rp\. 40\.000/)).toBeVisible()
  expect(proposals).toBe(1)
  expect(approvals).toBe(1)
})
