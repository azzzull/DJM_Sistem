import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (n: number) => `05800000-0000-4000-a000-${String(n).padStart(12, '0')}`
const ok = (json: unknown) => ({ status: 200, json: json as object | null })
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const oil = { id: id(1), sku: 'SP-000101', name: 'Oli Mesin 1L - Shell Helix HX7 - 10W-30 1 L', unit: 'botol', part_number: null,
  master_status: 'active', whole_quantity: true, stock: '2.000', minimum: '3.000', unit_cost: '50000.00', last_cost: '60000.00' }
const filter = { id: id(2), sku: 'SP-000102', name: 'Filter Oli - Sakura', unit: 'pcs', part_number: 'C-1', master_status: 'active',
  whole_quantity: false, stock: '10.000', minimum: '2.000', unit_cost: null, last_cost: null }
const products = [{ id: id(10), name: 'Oli Mesin 1L', unit: 'botol', category: 'Oli Kemasan', version: 1, variant_count: 1, unit_locked: true }]
const brands = [{ id: id(20), name: 'Shell' }, { id: id(21), name: 'Aspira' }]

type Line = Record<string, unknown>
function purchaseJson(purchaseId: string, args: Record<string, unknown>, status: string, version: number, actor: string) {
  const lines = (args.p_lines as Line[]).map((line, index) => {
    const part = line.sparepart_id === oil.id ? oil : line.sparepart_id === filter.id ? filter : null
    const created = line.new as Record<string, unknown> | undefined
    const qty = Number(line.qty); const cost = Number(line.unit_cost)
    return { id: id(300 + index), sparepart_id: part?.id ?? id(400 + index), sku: part?.sku ?? `SP-0002${index}`,
      name: part?.name ?? `${String(created?.product_name)} - Aspira`, product_id: id(10), unit: part?.unit ?? String(created?.unit),
      qty: qty.toFixed(3), unit_cost: cost.toFixed(2), amount: (qty * cost).toFixed(2), new_item: Boolean(created),
      master_status: created && !created.selling_price ? 'pending' : 'active', cost_before: status === 'received' ? part?.unit_cost ?? null : null,
      cost_after: status === 'received' && part ? '56000.00' : null, stock: part?.stock ?? '0' }
  })
  return { id: purchaseId, number: `BLJ-${today.slice(2).replaceAll('-', '')}-001`, status, purchase_date: args.p_date, supplier_id: null,
    supplier_name: args.p_supplier_name, note: args.p_note, total: lines.reduce((sum, line) => sum + Number(line.amount), 0).toFixed(2),
    version, created_by: actor, created_at: `${today}T03:00:00Z`, received_at: status === 'received' ? `${today}T03:00:00Z` : null,
    received_by: status === 'received' ? actor : null, cancelled_at: null, cancel_note: null, lines }
}

async function stub(page: Page, saves: Record<string, unknown>[], statuses: Record<string, unknown>[]) {
  const purchases = new Map<string, Record<string, unknown>>()
  await stubSupabase(page.context(), {
    inventory: (rpc) => rpc === 'djm_list_sparepart_products' ? ok(products) : rpc === 'djm_list_sparepart_brands' ? ok(brands) : ok([]),
    materialPurchase(rpc, args, account) {
      if (rpc === 'djm_list_material_parts') return ok([oil, filter])
      if (rpc === 'djm_list_material_purchases') {
        const items = [...purchases.values()].map((row) => ({ id: row.id, kind: 'material', number: row.number, status: row.status,
          date: row.purchase_date, supplier_name: row.supplier_name, total: row.total, items: (row.lines as Line[]).length }))
        const received = items.filter((row) => row.status === 'received').reduce((sum, row) => sum + Number(row.total), 0)
        const ordered = items.filter((row) => row.status === 'ordered').reduce((sum, row) => sum + Number(row.total), 0)
        return ok({ from: args.p_from, to: args.p_to, received_total: received.toFixed(2), ordered_total: ordered.toFixed(2),
          days: received ? [{ date: today, total: received.toFixed(2), count: items.filter((row) => row.status === 'received').length }] : [],
          items: [...items, { id: id(90), kind: 'procurement', number: 'PB-000007', status: 'received', date: today,
            supplier_name: 'Toko Pengadaan', total: '125000.00', items: 1 }] })
      }
      if (rpc === 'djm_get_material_purchase') return ok(purchases.get(String(args.p_id)) ?? null)
      if (rpc === 'djm_save_material_purchase') {
        saves.push(args)
        const row = purchaseJson(id(200 + saves.length), args, String(args.p_status), 1, account.fullName)
        purchases.set(row.id, row)
        return ok(row)
      }
      statuses.push(args)
      const voiding = rpc === 'djm_void_material_purchase'
      const current = purchases.get(String(args.p_id))!
      const row = { ...current, status: voiding ? 'cancelled' : args.p_status, version: Number(current.version) + 1, received_at: `${today}T04:00:00Z`,
        cancelled_at: voiding ? `${today}T05:00:00Z` : null, cancel_note: voiding ? args.p_note : null,
        received_by: account.fullName, lines: (current.lines as Line[]).map((line) => ({ ...line, cost_before: '50000.00', cost_after: '56000.00' })) }
      purchases.set(String(args.p_id), row)
      return ok(row)
    },
  })
}

test('Admin: notifikasi stok menipis → beli, tambah barang baru menunggu harga Owner, langsung diterima', async ({ page }) => {
  const saves: Record<string, unknown>[] = []
  await stub(page, saves, [])
  await login(page, accounts.admin, '/belanja')
  await expect(page.getByRole('heading', { name: 'Belanja Material' })).toBeVisible()
  await expect(page.getByText(/Stok menipis/)).toHaveCount(0)
  await expect(page.getByText('PB-000007 · 1 barang · dari Pengadaan')).toBeVisible()
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: test.info().outputPath('belanja-daftar.png'), fullPage: true })
  // Tautan notifikasi stok menipis membuka form belanja dengan barang itu.
  await page.goto(`/belanja/baru?sku=${oil.id}`)

  await expect(page.getByRole('heading', { name: 'Catat Belanja' })).toBeVisible()
  const lines = page.getByRole('list', { name: 'Barang di belanja' })
  await expect(lines.getByText(oil.name)).toBeVisible()
  await expect(page.getByLabel(`Harga beli ${oil.name}`)).toHaveValue('60.000')
  await page.getByRole('textbox', { name: `Jumlah ${oil.name}` }).fill('6')
  await expect(lines.getByText('Modal menjadi Rp. 57.500 (rata-rata)')).toBeVisible()
  await page.getByRole('textbox', { name: `Jumlah ${oil.name}` }).fill('1,5')
  await page.getByRole('button', { name: 'Simpan & Masukkan Stok' }).click()
  await expect(page.getByRole('alert')).toHaveText(`Jumlah ${oil.name} harus bilangan bulat.`)
  await page.getByRole('textbox', { name: `Jumlah ${oil.name}` }).fill('6')
  if (process.env.DJM_SHOTDIR) {
    await page.screenshot({ path: process.env.DJM_SHOTDIR + '/belanja-form-390.png', fullPage: true })
    await page.getByRole('button', { name: 'Tanggal belanja' }).click()
    await page.screenshot({ path: process.env.DJM_SHOTDIR + '/belanja-date-390.png' })
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByRole('button', { name: 'Tanggal belanja' }).click()
    await page.screenshot({ path: process.env.DJM_SHOTDIR + '/belanja-date-1280.png' })
    await page.keyboard.press('Escape')
    await page.screenshot({ path: process.env.DJM_SHOTDIR + '/belanja-form-1280.png', fullPage: true })
    for (const width of [320, 360, 768]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByText('Status barang').scrollIntoViewIfNeeded()
    await page.screenshot({ path: process.env.DJM_SHOTDIR + '/belanja-radio-390.png' })
  }

  await page.getByRole('button', { name: 'Barang baru', exact: true }).click()
  const fresh = lines.locator('li').nth(1)
  await fresh.getByRole('button', { name: 'Barang', exact: true }).click()
  await page.getByRole('option', { name: '+ Barang baru (belum ada di daftar)' }).click()
  await fresh.getByLabel('Nama barang').fill('Kampas Rem Depan')
  await fresh.getByLabel('Satuan').fill('set')
  await fresh.getByRole('button', { name: 'Merek', exact: true }).click()
  await page.getByRole('option', { name: 'Aspira', exact: true }).click()
  await fresh.getByLabel('Nomor part').fill('KR-01')
  await fresh.getByLabel('Stok minimum').fill('2')
  await expect(fresh.getByLabel('Harga jual')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Jumlah barang baru 2' }).fill('4')
  await page.getByLabel('Harga beli barang baru 2').fill('70000')
  await expect(page.getByText('Barang baru menunggu harga jual dari Owner.', { exact: false })).toBeVisible()
  await page.getByLabel('Toko / supplier').fill('Toko Maju')
  await expect(page.locator('.belanja-action-bar .belanja-total strong')).toHaveText('Rp. 640.000')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.screenshot({ path: test.info().outputPath('belanja-form.png'), fullPage: true })
  await page.getByRole('button', { name: 'Simpan & Masukkan Stok' }).click()

  await expect(page.getByText('Belanja tersimpan.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('belanja-nota.png'), fullPage: true })
  expect(saves).toHaveLength(1)
  expect(saves[0]).toMatchObject({ p_id: null, p_version: null, p_status: 'received', p_date: today, p_supplier_name: 'Toko Maju',
    p_lines: [{ sparepart_id: oil.id, qty: '6', unit_cost: '60000.00' },
      { qty: '4', unit_cost: '70000.00', new: { product_name: 'Kampas Rem Depan', unit: 'set', category: null, brand_id: id(21),
        series: null, specification: null, part_number: 'KR-01', minimum_stock: '2' } }] })
  expect((saves[0]!.p_lines as Line[])[1]!.new).not.toHaveProperty('selling_price')
  await expect(page.getByText('Barang baru · menunggu harga Owner')).toBeVisible()
  await expect(page.getByText('Modal Rp. 50.000 → Rp. 56.000')).toBeVisible()
  await expect(page.locator('header .status-badge')).toHaveText('Diterima')
  await expect(page.getByRole('button', { name: 'Terima Barang' })).toHaveCount(0)
})

test('Owner: pesan dulu dengan harga jual barang baru, lalu terima barang', async ({ page }) => {
  const saves: Record<string, unknown>[] = []
  const statuses: Record<string, unknown>[] = []
  await stub(page, saves, statuses)
  await login(page, accounts.owner, '/belanja/baru')
  await expect(page.getByRole('heading', { name: 'Catat Belanja' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Cari sparepart' }).fill('filter')
  await page.getByRole('option', { name: /Filter Oli - Sakura/ }).click()
  await page.getByRole('textbox', { name: `Jumlah ${filter.name}` }).fill('5')
  await page.getByLabel(`Harga beli ${filter.name}`).fill('30000')
  await page.getByRole('button', { name: 'Barang baru', exact: true }).click()
  const fresh = page.getByRole('list', { name: 'Barang di belanja' }).locator('li').nth(1)
  await fresh.getByRole('button', { name: 'Barang', exact: true }).click()
  await page.getByRole('option', { name: /^Oli Mesin 1L · botol/ }).click()
  await fresh.getByRole('button', { name: 'Merek', exact: true }).click()
  await page.getByRole('option', { name: 'Shell', exact: true }).click()
  await fresh.getByLabel('Spesifikasi').fill('5W-30 1 L')
  await fresh.getByLabel('Harga jual').fill('95000')
  await page.getByRole('textbox', { name: 'Jumlah barang baru 2' }).fill('12')
  await page.getByLabel('Harga beli barang baru 2').fill('70000')
  await page.getByText('Baru dipesan').click()
  await page.getByRole('button', { name: 'Simpan Pesanan' }).click()

  await expect(page.getByText('Belanja tersimpan.')).toBeVisible()
  expect(saves[0]).toMatchObject({ p_status: 'ordered', p_lines: [{ sparepart_id: filter.id, qty: '5', unit_cost: '30000.00' },
    { qty: '12', unit_cost: '70000.00', new: { product_id: id(10), brand_id: id(20), specification: '5W-30 1 L', selling_price: '95000.00' } }] })
  await expect(page.locator('header .status-badge')).toHaveText('Dipesan')
  await page.getByRole('button', { name: 'Terima Barang' }).click()
  const dialog = page.getByRole('dialog', { name: 'Terima barang?' })
  await expect(dialog).toContainText('2 barang · Rp. 990.000')
  await dialog.getByRole('button', { name: 'Terima Barang' }).click()
  await expect(page.getByText('Barang diterima. Stok dan harga modal sudah diperbarui.')).toBeVisible()
  expect(statuses).toEqual([expect.objectContaining({ p_status: 'received', p_version: 1, p_note: null })])
  await expect(page.locator('header .status-badge')).toHaveText('Diterima')

  await page.goto(page.url())
  await page.getByRole('button', { name: 'Batalkan Belanja' }).click()
  const undo = page.getByRole('dialog', { name: 'Batalkan belanja?' })
  await expect(undo).toContainText('harga modal dihitung ulang')
  await undo.getByRole('button', { name: 'Batalkan Belanja' }).click()
  await expect(undo.getByRole('alert')).toHaveText('Isi alasan pembatalan minimal 3 karakter.')
  await undo.getByRole('button', { name: 'Kembali' }).click()

  await page.locator('#konten').getByRole('link', { name: 'Belanja Material' }).click()
  await expect(page.locator('.belanja-summary')).toContainText('Rp. 990.000')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: test.info().outputPath('belanja-daftar-desktop.png'), fullPage: true })
})

test('Hanya Owner membatalkan belanja yang sudah diterima, dengan alasan dan versi nota', async ({ page }) => {
  const statuses: Record<string, unknown>[] = []
  await stub(page, [], statuses)
  await login(page, accounts.owner, `/belanja/baru?sku=${oil.id}`)
  await page.getByRole('textbox', { name: `Jumlah ${oil.name}` }).fill('6')
  await page.getByRole('button', { name: 'Simpan & Masukkan Stok' }).click()
  await expect(page.locator('header .status-badge')).toHaveText('Diterima')
  const url = page.url()
  await page.getByRole('button', { name: 'Batalkan Belanja' }).click()
  const dialog = page.getByRole('dialog', { name: 'Batalkan belanja?' })
  await dialog.getByLabel('Alasan').fill('Salah catat')
  await dialog.getByRole('button', { name: 'Batalkan Belanja' }).click()
  await expect(page.getByText('Belanja dibatalkan. Stok dan harga modal sudah dikembalikan.')).toBeVisible()
  await expect(page.locator('header .status-badge')).toHaveText('Dibatalkan')
  await expect(page.getByRole('button', { name: 'Batalkan Belanja' })).toHaveCount(0)
  expect(statuses).toEqual([{ p_request_key: expect.any(String), p_id: id(201), p_version: 1, p_note: 'Salah catat' }])
  expect(url).toContain(id(201))
})

test('Owner memasukkan barang dari Daftar Harga lalu langsung mencatat belanjanya', async ({ page }) => {
  const saves: Record<string, unknown>[] = []
  let added: Record<string, unknown> | null = null
  const bearing = { ...filter, id: id(3), sku: 'SP-000103', name: 'BEARING-FR WHEEL HUB - HMID', part_number: '51720-02000', stock: '0' }
  await stubSupabase(page.context(), {
    inventory: () => ok([]),
    priceList(rpc, args) {
      if (rpc === 'djm_add_price_list_item_to_master') { added = args; return ok({ id: bearing.id, sku: bearing.sku, master_status: 'active' }) }
      return ok({ total: 1, items: [{ id: id(500), brand: 'HMID', part_number: '51720-02000', name: 'BEARING-FR WHEEL HUB', category: null, reference_numbers: null,
        fitment: null, price: 771561, price_date: '2026-03-04', replaced: false, master: null }] })
    },
    materialPurchase(rpc, args, account) {
      if (rpc === 'djm_list_material_parts') return ok(added ? [filter, bearing] : [filter])
      if (rpc === 'djm_save_material_purchase') saves.push(args)
      return ok(purchaseJson(id(200), saves[0]!, 'received', 1, account.fullName))
    },
  })
  await login(page, accounts.owner, '/belanja/baru')
  await page.getByRole('combobox', { name: 'Cari sparepart' }).fill('51720')
  await page.getByRole('button', { name: 'Masukkan 51720-02000 ke Master' }).click()
  await page.getByRole('button', { name: 'Simpan ke Master' }).click()
  await expect(page.getByText('Isi harga jual lebih dari Rp. 0.')).toBeVisible()
  await page.getByLabel(/^Harga jual/).fill('900000')
  await page.getByLabel(/^Harga jual/).press('Enter')
  const line = page.getByRole('list', { name: 'Barang di belanja' })
  await expect(line).toContainText('51720-02000 · SP-000103')
  expect(added).toMatchObject({ p_item_id: id(500), p_unit: 'pcs', p_unit_cost: null, p_selling_price: '900000' })
  expect(saves).toHaveLength(0)
  await page.getByLabel(/^Harga beli BEARING/).fill('700000')
  await page.getByRole('button', { name: 'Simpan & Masukkan Stok' }).click()
  await expect.poll(() => saves.length).toBe(1)
  expect(saves[0]!.p_lines).toEqual([{ sparepart_id: bearing.id, qty: '1', unit_cost: '700000.00' }])
})
