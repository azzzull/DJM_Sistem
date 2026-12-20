import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_SPAREPART_REJECT !== 'true', 'Kandidat penolakan 031 perlu diaktifkan.')

const id = '03100000-0000-4000-a000-000000000001'
const path = `/lainnya/master-data/sparepart/${id}`
const pending = {
  id, sku: 'SP-031001', name: 'Filter usulan', unit: 'pcs', category: null, part_number: null, brand_id: null, brand: null,
  master_status: 'pending', procurement_method: 'stock', selling_price: null as number | null, price_status: 'missing',
  available_stock: 4, rack_code: null, vehicle_models: [], suppliers: [], unit_cost: null, price_version: 1, margin_amount: null,
  review_token: 'pending-review-token',
}

test('Owner menolak dengan alasan, menerima retry yang sama, dan tetap melihat stok serta SKU lama', async ({ page, context }) => {
  let status = 'pending'
  let request: Record<string, unknown> | undefined
  let attempts = 0
  await stubSupabase(context, { inventory(rpc, args, user) {
    expect(user.role).toBe('owner')
    if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: { ...pending, master_status: status } }
    expect(rpc).toBe('djm_reject_inventory_sparepart')
    expect(args).toEqual({ p_request_key: expect.any(String), p_sparepart_id: id, p_review_token: pending.review_token,
      p_reason: 'Ukuran belum sesuai' })
    if (++attempts === 1) {
      request = args
      status = 'rejected'
      return { status: 503, json: { message: 'Respons terputus' } }
    }
    expect(args).toEqual(request)
    return { status: 200, json: { id, sku: pending.sku, master_status: 'rejected' } }
  } })
  await page.setViewportSize({ width: 320, height: 640 })
  await login(page, accounts.owner, path)
  await expect(page.getByRole('button', { name: 'Setujui & Aktifkan', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Tolak Pengajuan', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Tolak Pengajuan' })
  await expect(dialog.getByText(pending.sku, { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  const reject = dialog.getByRole('button', { name: 'Tolak Pengajuan', exact: true })
  await reject.click()
  expect(attempts).toBe(0)
  await dialog.getByLabel(/^Alasan penolakan/).fill('Ukuran belum sesuai')
  await reject.click()
  await expect(dialog.getByRole('alert')).toHaveText(/belum terkonfirmasi/)
  await reject.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Ditolak', { exact: true })).toBeVisible()
  await expect(page.getByText('4 pcs', { exact: true })).toBeVisible()
  await expect(page.getByText(pending.sku, { exact: true })).toBeVisible()
  await expect(page).toHaveURL(path)
  await expect(page.getByRole('button', { name: 'Setujui & Aktifkan' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Tolak Pengajuan' })).toHaveCount(0)
})

test('persetujuan memakai form dan Simpan yang sama, dengan harga wajib dan stok opsional', async ({ page, context }) => {
  let active = false
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [] }),
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: {
        ...pending, available_stock: 0, master_status: active ? 'active' : 'pending',
        selling_price: active ? 350000 : null, price_status: active ? 'official' : 'missing',
      } }
      if (['djm_list_inventory_suppliers', 'djm_list_inventory_racks'].includes(rpc)) return { status: 200, json: [] }
      if (rpc === 'djm_get_sparepart_edit') return { status: 200, json: {
        ...pending, available_stock: 0, edit_token: 'edit-token', rack_id: null, part_brands: [], minimum_stock_input: '0',
        unit_cost_input: null, selling_price_input: null, legacy_price_input: null, physical_stock: '0', stock_revision: '0',
        unit_lock_reason: null, opening_stock_eligible: true,
      } }
      expect(rpc).toBe('djm_save_sparepart_edit')
      expect(args).toMatchObject({
        p_sparepart_id: id, p_edit_token: 'edit-token', p_selling_price: '350000', p_counted_stock: null,
        p_stock_reason: null, p_opening_verified: false, p_reactivate_rejected: false,
      })
      active = true
      return { status: 200, json: { id, sku: pending.sku, opname_id: null, movement_id: null } }
    },
  })
  await login(page, accounts.owner, path)
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  const metadata = page.getByRole('dialog', { name: 'Edit Sparepart' })
  await expect(metadata.getByLabel(/^Nama sparepart/)).toHaveValue(pending.name)
  await expect(metadata.getByLabel(/^Harga jual/)).toHaveCount(0)
  await metadata.getByRole('button', { name: 'Batal' }).click()
  await page.getByRole('button', { name: 'Setujui & Aktifkan', exact: true }).click()
  const approval = page.getByRole('dialog', { name: 'Setujui Sparepart' })
  const save = approval.getByRole('button', { name: 'Setujui & Aktifkan', exact: true })
  await expect(approval.getByLabel('Stok awal', { exact: true })).toBeVisible()
  const price = approval.getByLabel(/^Harga jual/)
  await expect(price).toHaveJSProperty('required', true)
  await save.click()
  expect(active).toBe(false)
  await price.fill('350000')
  await approval.getByLabel(/^Alasan perubahan harga atau metode pengadaan/).fill('Harga diperiksa')
  await save.click()
  await expect(page.getByText('Aktif', { exact: true })).toBeVisible()
  await expect(page.getByText('Rp. 350.000', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(path)
})

test('Admin melihat pengajuan tanpa aksi keputusan Owner', async ({ page, context }) => {
  await stubSupabase(context, { inventory(rpc, _args, user) {
    expect(user.role).toBe('admin')
    expect(rpc).toBe('djm_get_inventory_sparepart')
    return { status: 200, json: { ...pending, review_token: undefined } }
  } })
  await login(page, accounts.admin, path)
  await expect(page.getByText('Menunggu Persetujuan', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Setujui & Aktifkan|Tolak Pengajuan/ })).toHaveCount(0)
})
