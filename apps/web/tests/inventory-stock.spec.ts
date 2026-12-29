import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

const id = '03500000-0000-4000-a000-000000000001'
const otherId = '03500000-0000-4000-a000-000000000002'
const movementId = '03500000-0000-4000-a000-000000000003'
const opnameId = '03500000-0000-4000-a000-000000000004'
const stockPath = `/stok/${id}`
const masterPath = `/lainnya/master-data/sparepart/${id}`
const model = { id: otherId, name: 'Avanza Panjang'.repeat(12), brand: 'Toyota', active: true }
const part = { id, name: 'Filter Oli', sku: 'SP-000035', unit: 'pcs', category: 'Mesin',
  rack_code: 'RAK-01', rack_name: 'Gudang Utama'.repeat(12), available_stock: 10,
  vehicle_models: [model], part_number: null, brand: null, master_status: 'active',
  procurement_method: 'stock', selling_price: 200000, price_status: 'official', suppliers: [],
}
const emptyPart = { ...part, id: otherId, name: 'Kampas Rem', sku: 'SP-000036', category: 'Rem',
  rack_code: null, rack_name: null, available_stock: 0, vehicle_models: [] }
const opening = { id: movementId, type: 'opening_stock', delta: '10.000', balance_before: '0.000',
  balance_after: '10.000', source_table: 'spareparts', source_id: id, source_number: null,
  reason: 'Stok awal dihitung Owner', actor: 'Owner Uji', created_at: '2026-12-01T02:30:00.123456+00:00',
}
const adjustment = { ...opening, id: opnameId, type: 'opname_adjustment', delta: '-2.000',
  balance_before: '10.000', balance_after: '8.000', source_table: 'stock_opname_lines',
  source_id: opnameId, source_number: 'OPN-UJI-035', reason: 'Hasil hitung gudang',
}
const viewports = [320, 360, 375, 390, 430, 768, 1024, 1440]

async function fit(page: Page, width: number, dialog?: Locator) {
  await page.setViewportSize({ width, height: width === 320 ? 500 : 800 })
  expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.getElementById('konten')?.scrollWidth ?? 0)))
    .toBeLessThanOrEqual(width)
  if (dialog) expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
}

async function filter(page: Page, label: string, option: string | RegExp) {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option }).click()
}

test('Admin mencari stok dan rak, membaca histori serta Master tanpa data biaya atau aksi opname', async ({ page, context }) => {
  let listAttempts = 0
  const current = { ...part, available_stock: 8 }
  await stubSupabase(context, {
    inventory(rpc, args, user) {
      expect(user.role).toBe('admin')
      if (rpc === 'djm_list_inventory_spareparts') {
        if (++listAttempts === 1) return { status: 503, json: { message: 'Gangguan' } }
        return { status: 200, json: [current, emptyPart] }
      }
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: current }
      expect(rpc).toBe('djm_get_inventory_stock')
      expect(args.p_sparepart_id).toBe(id)
      const older = 'p_before_at' in args
      if (older) expect(args).toMatchObject({ p_before_at: adjustment.created_at, p_before_id: adjustment.id })
      return { status: 200, json: { ...current, physical_stock: '8.000',
        opname_revision: null, movements: [older ? opening : adjustment], has_more: !older } }
    },
  })
  await page.setViewportSize({ width: 390, height: 760 })
  await login(page, accounts.admin, '/stok')
  await expect(page.getByRole('alert').filter({ hasText: 'Stok barang gagal dimuat' })).toBeVisible()
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  const search = page.getByRole('searchbox', { name: 'Cari stok barang' })
  const row = page.getByRole('link', { name: /Filter Oli/ })
  const emptyRow = page.getByRole('link', { name: /Kampas Rem/ })
  for (const query of ['filter', 'SP-000035', 'rak-01', 'toyota avanza']) {
    await search.fill(query)
    await expect(row).toBeVisible()
    await expect(emptyRow).toBeHidden()
  }
  await search.clear()
  await filter(page, 'Ketersediaan', 'Habis')
  await expect(emptyRow).toBeVisible()
  await expect(row).toBeHidden()
  await filter(page, 'Ketersediaan', 'Tersedia')
  await filter(page, 'Kategori', 'Mesin')
  await filter(page, 'Rak', /^RAK-01/)
  await expect(row).toContainText('Fisik 8 pcs · Tersedia 8 pcs')
  await fit(page, 320)
  const rackFilter = page.getByRole('combobox', { name: 'Rak' })
  await rackFilter.focus()
  await rackFilter.press('Enter')
  const rackOptions = page.getByRole('listbox')
  await expect(rackOptions).toBeVisible()
  const bounds = await rackOptions.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320).toBe(true)
  await page.keyboard.press('Escape')
  await expect(rackFilter).toBeFocused()
  for (const width of viewports) await fit(page, width)
  await expect(page.getByRole('table', { name: 'Daftar stok barang' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Stok fisik' })).toHaveAttribute('scope', 'col')
  await row.click()
  await expect(page).toHaveURL(new RegExp(stockPath + '$'))
  await expect(page.getByRole('heading', { name: part.name })).toBeVisible()
  const history = page.getByRole('region', { name: 'Riwayat mutasi stok' })
  await expect(history.getByText('−2 pcs')).toBeVisible()
  await expect(history.getByText('Hasil hitung gudang')).toBeVisible()
  await expect(history.getByText(/OPN-UJI-035/)).toBeVisible()
  await expect(history.getByText('Owner Uji')).toBeVisible()
  await expect(history.locator('time')).toHaveAttribute('datetime', opening.created_at)
  await history.getByRole('button', { name: 'Mutasi lebih lama' }).click()
  await expect(history.getByText('Stok awal', { exact: true })).toBeVisible()
  await history.getByRole('button', { name: 'Mutasi lebih baru' }).click()
  await expect(history.getByText('Penyesuaian opname')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stok Opname' })).toHaveCount(0)
  for (const width of viewports) await fit(page, width)
  await page.getByRole('link', { name: 'Lihat Master Sparepart' }).click()
  await expect(page).toHaveURL(new RegExp(masterPath + '$'))
  await expect(page.getByText('8 pcs', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Modal acuan')).toHaveCount(0)
  await expect(page.getByText(/margin/i)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Stok Opname' })).toHaveCount(0)
})

test('Owner memakai satu dialog di kedua detail, memeriksa selisih dan retry dengan kunci tetap', async ({ page, context }) => {
  let balance = 10
  let attempts = 0
  let first: Record<string, unknown> | undefined
  await stubSupabase(context, {
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_get_inventory_stock') return { status: 200, json: { ...part, available_stock: balance,
        physical_stock: `${balance}.000`, opname_revision: balance === 10 ? '1' : '2',
        movements: balance === 10 ? [opening] : [adjustment, opening], has_more: false } }
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: { ...part, available_stock: balance,
        unit_cost: 80000, margin_amount: 120000, price_version: 1 } }
      expect(rpc).toBe('djm_record_inventory_opname')
      attempts++
      expect(args).toMatchObject({ p_sparepart_id: id, p_stock_revision: '1', p_expected_unit: 'pcs',
        p_counted_stock: '8', p_reason: 'Hasil hitung gudang' })
      if (attempts === 1) {
        first = args
        balance = 8
        return { status: 503, json: { message: 'Respons terputus' } }
      }
      expect(args).toEqual(first)
      return { status: 200, json: { id, opname_id: opnameId, movement_id: movementId } }
    },
  })
  await login(page, accounts.owner, stockPath)
  await page.getByRole('button', { name: 'Stok Opname' }).click()
  const dialog = page.getByRole('dialog', { name: 'Stok Opname' })
  const count = dialog.getByRole('textbox', { name: 'Jumlah fisik hasil hitung', exact: true })
  const save = dialog.getByRole('button', { name: 'Simpan', exact: true })
  await expect(dialog.getByText('10 pcs')).toBeVisible()
  await count.fill('8')
  await expect(dialog.getByText('−2 pcs')).toBeVisible()
  await save.click()
  expect(attempts).toBe(0)
  await expect(dialog.getByLabel('Alasan penyesuaian stok')).toBeFocused()
  await dialog.getByLabel('Alasan penyesuaian stok').fill('Hasil hitung gudang')
  for (const width of viewports) await fit(page, width, dialog)
  await page.setViewportSize({ width: 320, height: 300 })
  await expect(save).toBeInViewport()
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
  await save.click()
  await expect(dialog).toBeHidden()
  expect(attempts).toBe(2)
  await expect(page.getByText('Stok opname tersimpan. Mutasi tercatat.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Persediaan' }).getByText('8 pcs')).toHaveCount(2)
  await expect(page.getByText('Penyesuaian opname', { exact: true })).toHaveCount(1)
  await page.getByRole('link', { name: 'Lihat Master Sparepart' }).click()
  await expect(page.getByText('8 pcs', { exact: true }).first()).toBeVisible()
  const masterOpname = page.locator('.page-heading').getByRole('button', { name: 'Stok Opname' })
  await masterOpname.click()
  await expect(dialog.getByText('8 pcs', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Simpan', exact: true })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(masterOpname).toBeFocused()
})

test('Owner menemukan Stok Opname pada kedua detail barang yang belum punya stok awal', async ({ page, context }) => {
  await stubSupabase(context, {
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_list_inventory_spareparts') return { status: 200, json: [emptyPart] }
      expect(args.p_sparepart_id).toBe(otherId)
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: {
        ...emptyPart, unit_cost: 80000, margin_amount: 120000, price_version: 1,
      } }
      expect(rpc).toBe('djm_get_inventory_stock')
      return { status: 200, json: { ...emptyPart, physical_stock: '0.000', opname_revision: null, movements: [], has_more: false } }
    },
  })
  await page.setViewportSize({ width: 320, height: 540 })
  await login(page, accounts.owner, '/stok')
  await page.getByRole('link', { name: /Kampas Rem/ }).click()
  await expect(page).toHaveURL(new RegExp(`/stok/${otherId}$`))
  const action = page.locator('.page-heading').getByRole('button', { name: 'Stok Opname' })
  const dialog = page.getByRole('dialog', { name: 'Stok Opname' })
  for (const detail of ['stock', 'master']) {
    if (detail === 'master') await page.getByRole('link', { name: 'Lihat Master Sparepart' }).click()
    await expect(action).toBeInViewport()
    await action.click()
    await expect(dialog.getByText('Catat stok awal terverifikasi melalui Edit Sparepart.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Simpan', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('textbox', { name: 'Jumlah fisik hasil hitung', exact: true })).toHaveCount(0)
    await fit(page, 320, dialog)
    await page.keyboard.press('Escape')
    await expect(action).toBeFocused()
  }
})

test('Owner meninjau stok dari PKB; Admin tidak melihatnya', async ({ page, context }) => {
  const entry = { id: movementId, sparepart_id: id, sku: part.sku, name: part.name, unit: 'pcs', pkb_id: opnameId, pkb_number: 'PKB-QA-067',
    at: '2026-12-29T03:00:00+00:00', actor: 'Admin Uji' }
  await stubSupabase(context, { inventory: () => ({ status: 200, json: [part] }),
    pkbStockReviews: { uncounted: [{ ...entry, qty: '2.000' }], counted: [{ ...entry, before: '0.000', counted: '5.000' }] } })
  await login(page, accounts.owner, '/stok')
  await page.getByText('Belum diopname dari PKB (1)').click()
  await expect(page.getByRole('list', { name: 'Belum diopname dari PKB' })).toContainText('Terpakai 2 pcs')
  await page.getByText('Stok fisik diisi dari PKB (1)').click()
  await expect(page.getByRole('list', { name: 'Stok fisik diisi dari PKB' })).toContainText('Sistem 0 → dihitung 5 pcs')
  await expect(page.getByRole('link', { name: 'PKB-QA-067' }).first()).toHaveAttribute('href', `/servis/${opnameId}`)
  for (const width of viewports) await fit(page, width)
  await logout(page)
  await login(page, accounts.admin, '/stok')
  await expect(page.getByRole('link', { name: part.name }).first()).toBeVisible()
  await expect(page.getByText(/dari PKB \(/)).toHaveCount(0)
})
