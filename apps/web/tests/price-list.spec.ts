import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const path = '/lainnya/master-data/daftar-harga'
const mandoFile = '../../docs/Data Mando HMI Qp Stock New Price List dt 10 DEC 2026.xlsx'
const profile = { sheet_key: 'MANDO', brand: 'MANDO', columns: { part: ['PART NO'], name: ['PART NAME'], price: ['HET TERMASUK PPN'],
  category: ['PRODUCT'], references: ['PART REFF', 'BEFORE PART'], fitment: ['BRAND', 'MODEL'] } }
const partId = '06500000-0000-4000-a000-000000000001'
const item = { id: '06500000-0000-4000-a000-000000000002', brand: 'HMID', part_number: '51720-02000', name: 'BEARING-FR WHEEL HUB', category: null,
  reference_numbers: null, fitment: 'AK,LC,MX,MY,PA,PB,BA', price: 771561, price_date: '2026-03-04', replaced: true, master: null }

async function noOverflow(page: Page) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
}

test('Owner mengimport Excel asli: kolom dikenali, kolom baru diatur, diperiksa, disimpan bertahap, lalu dibatalkan', async ({ page, context }) => {
  test.setTimeout(60_000)
  const uploaded: { sheet: string; brand: string; rows: Record<string, unknown>[] }[] = []
  let started: Record<string, unknown> = {}
  let status = 'draft'
  let applied = 0
  let failed = false
  await stubSupabase(context, {
    priceList(rpc, args, user) {
      expect(user.role).toBe('owner')
      switch (rpc) {
        case 'djm_list_price_list_profiles': return { status: 200, json: [profile] }
        case 'djm_list_price_list_imports': return { status: 200, json: [] }
        case 'djm_save_price_list_profile':
          expect(args).toEqual({ p_sheet_key: 'HMI QP', p_brand: 'HMI-QP', p_columns: { part: ['PART NO'], name: ['PART NAME'], price: ['HET TERMASUK PPN'], category: [], references: [], fitment: [] } })
          return { status: 200, json: null }
        case 'djm_start_price_list_import': started = args; return { status: 200, json: null }
        case 'djm_upload_price_list_rows': {
          if (!failed) { failed = true; return { status: 503, json: { message: 'terputus' } } }
          uploaded.push({ sheet: args.p_sheet as string, brand: args.p_brand as string, rows: args.p_rows as Record<string, unknown>[] })
          return { status: 200, json: null }
        }
        case 'djm_apply_price_list_import': {
          expect(args.p_skip_unusual).toBe(true)
          applied += 1
          status = applied === 1 ? 'applying' : 'applied'
          return { status: 200, json: { remaining: applied === 1 ? 1500 : 0 } }
        }
        case 'djm_revert_price_list_import': status = 'reverted'; return { status: 200, json: { remaining: 0 } }
        default: {
          expect(rpc).toBe('djm_get_price_list_import')
          return { status: 200, json: { id: args.p_id, file_name: started.p_file_name, price_date: started.p_price_date, status, expected_rows: started.p_expected_rows,
            counts: { total: 2581, new: 2400, up: 100, down: 50, same: 30, error: 1, unusual: 7, applied: status === 'applied' ? 2543 : 0 }, matches: 1,
            rows: [args.p_group === 'error'
              ? { id: 'MANDO:9', sheet: 'MANDO', row: 9, part_number: null, name: 'BUSI', price: 1000, old_price: null, status: 'error', unusual: false, note: 'Part number kosong' }
              : { id: 'MANDO:4', sheet: 'MANDO', row: 4, part_number: 'HC976743M001', name: 'VALVE - CONTROL A/C', price: 978000, old_price: 600000, status: 'up', unusual: true, note: null }] } }
        }
      }
    },
  })
  await login(page, accounts.owner, `${path}/import`)
  await page.getByLabel(/^File Excel pemasok/).setInputFiles(mandoFile)
  const sheets = page.getByRole('list', { name: 'Sheet di file' }).getByRole('listitem')
  await expect(sheets.filter({ hasText: 'Import 1.903 baris · merek MANDO' })).toBeVisible()
  const quick = sheets.filter({ hasText: 'HMI-QP' })
  await expect(quick).toContainText('Kolom belum dikenali')
  await quick.getByRole('button', { name: 'Atur Kolom' }).click()
  await quick.getByLabel(/^Merek sparepart/).fill('hmi-qp')
  for (const [label, option] of [['part number', 'PART NO.'], ['nama barang', 'PART NAME'], ['harga', /^HET/]] as const) {
    await quick.getByRole('combobox', { name: new RegExp(`^Kolom ${label}`) }).click()
    await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
  }
  await noOverflow(page)
  await quick.getByRole('button', { name: 'Simpan Pengaturan Kolom' }).click()
  await expect(quick).toContainText('Import 678 baris · merek HMI-QP')
  await page.getByRole('button', { name: 'Periksa 2.581 Baris' }).click()
  await expect(page.getByText('Pilih tanggal harga mulai berlaku.')).toBeVisible()
  await page.getByRole('button', { name: /^Harga berlaku sejak/ }).click()
  await page.getByRole('button', { name: 'Hari ini', exact: true }).click()
  await page.getByRole('button', { name: 'Periksa 2.581 Baris' }).click()

  await expect(page.getByRole('heading', { name: 'Hasil Pemeriksaan' })).toBeVisible()
  expect(started.p_expected_rows).toBe(2581)
  expect(uploaded.map(({ sheet, rows }) => [sheet, rows.length])).toEqual([['MANDO', 1000], ['MANDO', 903], ['HMI-QP', 678]])
  expect(uploaded[0]!.rows[0]).toEqual({ row: 4, part: 'HC976743M001', part_is_number: false, name: 'VALVE - CONTROL A/C', price: '978000',
    category: 'AIR CONDITION', references: '976743M001', fitment: 'HYUNDAI, NEW SANTAFE (TM)' })
  await expect(page.getByText('Rp. 600.000 → Rp. 978.000 (+63%)')).toBeVisible()
  await expect(page.getByText('Berubah lebih dari 30%', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Kelompok' }).click()
  await page.getByRole('option', { name: 'Bermasalah' }).click()
  await expect(page.getByText('Part number kosong')).toBeVisible()
  await noOverflow(page)
  expect(applied).toBe(0)
  await page.getByRole('button', { name: 'Simpan 2.543 Harga Acuan' }).click()
  await expect(page.getByText('Tersimpan', { exact: true })).toBeVisible()
  expect(applied).toBe(2)
  await page.getByRole('button', { name: 'Batalkan Import' }).click()
  await page.getByRole('button', { name: 'Ya, Batalkan Import' }).click()
  await expect(page.getByText('Import ini sudah dibatalkan.', { exact: false })).toBeVisible()
})

test('Admin mencari harga acuan, melihat stok master, dan tidak bisa membuka import', async ({ page, context }) => {
  await stubSupabase(context, {
    priceList(rpc, args) {
      if (rpc === 'djm_get_price_list_history') return { status: 200, json: [{ id: 'a', price: 771561, old_price: 700000, price_date: '2026-03-04', file_name: 'hmid.xlsx' }] }
      expect(rpc).toBe('djm_search_price_list')
      return { status: 200, json: args.p_query === '5172002000'
        ? { total: 2, items: [item, { ...item, id: partId, brand: 'HMI-QP', part_number: '51720-02000HMI', fitment: 'HYUNDAI, ALL', replaced: false, models: ['Hyundai Palisade', 'Hyundai Santa Fe TM'], supplier: 'PT Cakra Indonesia Autopart',
          master: { id: partId, sku: 'SP-000001', unit: 'pcs', stock: 3 } }] }
        : { total: 0, items: [] } }
    },
  })
  await login(page, accounts.admin, path)
  await expect(page.getByText('Belum ada daftar harga')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Import Excel' })).toHaveCount(0)
  await page.getByLabel('Cari part number atau nama').fill('5172002000')
  await page.setViewportSize({ width: 1440, height: 800 })
  const table = page.getByRole('table', { name: 'Daftar harga pemasok' })
  await expect(table.getByRole('columnheader')).toHaveText(['Part number', 'Nama barang', 'Merek', 'Kategori', 'No. referensi', 'Cocok untuk', 'Harga acuan', 'Berlaku', 'Sparepart DJM'])
  const rows = table.locator('tbody > tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Rp. 771.561')
  await expect(rows.first()).toContainText('+ Master')
  await expect(rows.first()).toContainText('Sudah diganti')
  await expect(rows.last().getByRole('link', { name: 'SP-000001 · Stok 3 pcs' })).toBeVisible()
  await rows.first().getByRole('button', { name: 'Detail 51720-02000' }).click()
  await expect(table.getByRole('list', { name: 'Riwayat harga acuan' })).toContainText('Rp. 700.000 → Rp. 771.561')
  await expect(rows.last()).toContainText('Hyundai Palisade, Hyundai Santa Fe TM, Semua model HYUNDAI')
  await noOverflow(page)
  await page.setViewportSize({ width: 320, height: 800 })
  const compact = page.getByRole('list', { name: 'Daftar harga pemasok' })
  await expect(compact.getByRole('button', { name: 'Masukkan 51720-02000 ke Master', exact: true })).toBeVisible()
  await expect(compact).toContainText('Sudah diganti')
  await page.goto(`${path}/import`)
  await expect(page.getByLabel(/^File Excel pemasok/)).toHaveCount(0)
})

test('Admin mengajukan barang dari Daftar Harga ke master, dan kegagalan tidak menggandakan permintaan', async ({ page, context }) => {
  const requests: Record<string, unknown>[] = []
  await stubSupabase(context, {
    priceList(rpc, args) {
      if (rpc === 'djm_add_price_list_item_to_master') {
        requests.push(args)
        return requests.length === 1 ? { status: 503, json: { message: 'terputus' } } : { status: 200, json: { id: partId, sku: 'SP-000009', master_status: 'pending' } }
      }
      return { status: 200, json: { total: 1, items: [{ ...item, models: ['Hyundai i10', 'Hyundai i20'], supplier: 'Pemasok Uji', master: requests.length > 1 ? { id: partId, sku: 'SP-000009', unit: 'pcs', stock: 0 } : null }] } }
    },
  })
  await login(page, accounts.admin, path)
  await page.getByRole('button', { name: 'Masukkan 51720-02000 ke Master' }).click()
  await expect(page.getByLabel(/^Harga jual/)).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Masukkan 51720-02000 ke Master' }).getByText('Langsung terhubung ke mobil: Hyundai i10, Hyundai i20')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Masukkan 51720-02000 ke Master' }).getByText('Pemasok: Pemasok Uji')).toBeVisible()
  await noOverflow(page)
  await page.getByRole('button', { name: 'Ajukan ke Owner' }).click()
  await expect(page.getByRole('alert')).toContainText('tidak akan dobel')
  await page.getByRole('button', { name: 'Ajukan ke Owner' }).click()
  await expect(page.getByRole('link', { name: 'SP-000009 · Stok 0 pcs' })).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(requests[0]).toMatchObject({ p_item_id: item.id, p_unit: 'pcs', p_unit_cost: null, p_selling_price: null })
})
