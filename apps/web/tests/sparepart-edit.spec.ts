import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = '02900000-0000-4000-a000-000000000001'
const path = `/lainnya/master-data/sparepart/${id}`
const brand = { id: '02900000-0000-4000-a000-000000000002', name: 'Merek part' }
const supplier = { id: '02900000-0000-4000-a000-000000000003', name: 'Supplier tetap', phone: null, address: null, active: true, row_version: 1 }
const model = { id: '02900000-0000-4000-a000-000000000004', name: 'Avanza', brand: 'Toyota', active: true }
const rack = { id: '02900000-0000-4000-a000-000000000005', code: 'B-01' }
const movement = '02900000-0000-4000-a000-000000000007'
const oldRack = '02900000-0000-4000-a000-000000000008'
const part = {
  id, sku: 'SP-000029', name: 'Filter Lama', unit: 'Pcs ', category: 'Filter', part_number: 'OEM-029', brand_id: brand.id,
  brand: brand.name, master_status: 'active', procurement_method: 'stock', selling_price: 200000, price_status: 'official',
  available_stock: 5.5, rack_code: 'LAMA-01', suppliers: [supplier], vehicle_models: [model], specification: null as string | null,
}

test('Owner mengedit varian dengan merek dan rak baru dalam satu Simpan, lalu memuat perubahan pada UUID yang sama', async ({ page, context }) => {
  let attempts = 0
  let saved: Record<string, unknown> | null = null
  let stored = part
  const createdBrand = { id: '02900000-0000-4000-a000-000000000009', name: 'Merek baru' }
  const createdRack = { id: '02900000-0000-4000-a000-000000000010', code: 'C-02', name: 'Area Baru', notes: null, active: true,
    edit_token: 'rak', part_count: 0 }
  const ownerPart = () => ({ ...stored, unit_cost: 120000, price_version: saved ? 2 : 1, margin_amount: stored.selling_price - 120000 })
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [{ id: 'toyota', name: 'Toyota', models: [model] }] }),
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: ownerPart() }
      if (rpc === 'djm_list_inventory_suppliers') return { status: 200, json: [supplier] }
      if (rpc === 'djm_list_inventory_racks') return { status: 200, json: [rack] }
      if (rpc === 'djm_create_sparepart_reference') {
        expect(args).toEqual({ p_kind: 'brand', p_value: createdBrand.name })
        return { status: 200, json: createdBrand }
      }
      if (rpc === 'djm_save_inventory_rack') {
        expect(args).toMatchObject({ p_rack_id: null, p_code: createdRack.code, p_name: createdRack.name })
        return { status: 200, json: createdRack }
      }
      if (rpc === 'djm_get_sparepart_edit') return { status: 200, json: { ...ownerPart(),
        edit_token: 'fixture-edit-token', rack_id: oldRack, physical_stock: '5.500', stock_revision: '1',
        unit_lock_reason: 'stock', opening_stock_eligible: false,
        minimum_stock_input: '2.000', unit_cost_input: '120000.00', selling_price_input: '200000.00', legacy_price_input: null,
        part_brands: [brand],
      } }
      expect(rpc).toBe('djm_save_product_variant')
      expect(args).toEqual({ p_request_key: expect.any(String), p_sparepart_id: id, p_edit_token: 'fixture-edit-token',
        p_fitments: [], p_series: 'Seri Baru', p_values: expect.any(Object) })
      expect(args.p_values).toMatchObject({
        p_name: part.name, p_unit: part.unit, p_category: part.category, p_procurement_method: 'stock', p_part_number: part.part_number,
        p_specification: 'Kertas', p_brand_id: createdBrand.id, p_rack_id: createdRack.id, p_minimum_stock: '2', p_supplier_ids: [supplier.id],
        p_unit_cost: '120000', p_selling_price: '240000', p_confirm_free: false, p_change_reason: 'Pembaruan harga',
        p_counted_stock: null, p_opening_verified: false, p_reactivate_rejected: false,
      })
      if (++attempts === 1) {
        saved = args
        stored = { ...part, selling_price: 240000, rack_code: createdRack.code, specification: 'Kertas' }
        return { status: 503, json: { message: 'Respons terputus' } }
      }
      expect(args).toEqual(saved)
      return { status: 200, json: { id, sku: part.sku, opname_id: null, movement_id: null } }
    },
  })
  await login(page, accounts.owner, path)
  await expect(page.getByRole('button', { name: 'Tetapkan Harga Resmi' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ubah Metode Pengadaan' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Sparepart' })
  const save = dialog.getByRole('button', { name: 'Simpan', exact: true })
  await expect(save).toHaveCount(1)
  await expect(dialog.getByLabel(/^Nama sparepart|^Satuan/)).toHaveCount(0)
  await expect(dialog.getByText(/Ubah lewat tombol Ubah Barang/)).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: 'Metode pengadaan' })).toHaveText('Stok')
  await expect(dialog.getByRole('combobox', { name: 'Rak utama' })).toHaveText('LAMA-01 (Nonaktif)')
  await expect(dialog.getByRole('button', { name: `Hapus ${supplier.name}` })).toBeVisible()
  await expect(dialog.getByText('Stok fisik', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('Stok awal', { exact: true })).toHaveCount(0)
  await dialog.getByLabel('Seri / tipe').fill('Seri Baru')
  await dialog.getByLabel('Spesifikasi sparepart').fill('Kertas')
  await dialog.getByRole('button', { name: 'Tambah merek' }).click()
  const addBrand = page.getByRole('dialog', { name: 'Tambah merek' })
  await addBrand.getByLabel('Nama merek').fill(createdBrand.name)
  await addBrand.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('combobox', { name: 'Merek sparepart' })).toHaveText(createdBrand.name)
  await dialog.getByRole('button', { name: 'Tambah Rak Baru' }).click()
  const addRack = page.getByRole('dialog', { name: 'Tambah Rak Baru' })
  await addRack.getByLabel(/^Kode rak/).fill(createdRack.code)
  await addRack.getByLabel(/^Nama \/ Area Rak/).fill(createdRack.name)
  await addRack.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('combobox', { name: 'Rak utama' })).toHaveText('C-02 · Area Baru')
  await expect(dialog.getByLabel('Seri / tipe')).toHaveValue('Seri Baru')
  const price = dialog.getByLabel(/^Harga jual/)
  await price.fill('Rp. 240.000')
  const cost = dialog.getByLabel(/^Modal acuan/)
  await cost.clear()
  await expect(price).toHaveValue('240.000')
  await expect(dialog.getByText('—', { exact: true })).toHaveCount(2)
  await cost.fill('120000')
  await expect(dialog.getByText('50%', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/Rp\. 120\.000/)).toBeVisible()
  await dialog.getByLabel(/^Alasan perubahan harga atau metode pengadaan/).fill('Pembaruan harga')
  await dialog.getByText('Detail lanjutan', { exact: true }).click()
  const minimum = dialog.getByLabel(/^Stok minimum/)
  await expect(minimum).toHaveValue('2')
  await expect(minimum).toHaveAttribute('inputmode', 'numeric')
  await dialog.getByRole('button', { name: 'Tambah stok minimum' }).click()
  await expect(minimum).toHaveValue('3')
  await minimum.press('ArrowDown')
  await expect(minimum).toHaveValue('2')
  await minimum.fill('1,5')
  await expect(minimum).toHaveValue('2')
  await save.click()
  expect(attempts).toBe(0)
  await minimum.clear()
  await minimum.fill('2')
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 500 : 760 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expect(save).toBeInViewport()
  }
  await save.click()
  await expect(dialog.getByRole('alert')).toHaveText(/belum terkonfirmasi/)
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: 'Perubahan sparepart tersimpan.' })).toBeVisible()
  await page.reload()
  await expect(page).toHaveURL(path)
  await expect(page.getByText('SP-000029', { exact: true })).toBeVisible()
  await expect(page.getByText(createdRack.code, { exact: true })).toBeVisible()
  await expect(page.getByText(/Rp\. 240\.000/)).toBeVisible()
  await expect(page.getByText('Kertas', { exact: true })).toBeVisible()
  expect(attempts).toBe(2)
})

test('Admin melihat harga jual tanpa tombol Edit, modal, margin atau penyesuaian', async ({ page, context }) => {
  await stubSupabase(context, { inventory(rpc, args, user) {
    expect(user.role).toBe('admin')
    expect(rpc).toBe('djm_get_inventory_sparepart')
    expect(args).toEqual({ p_sparepart_id: id })
    return { status: 200, json: part }
  } })
  await login(page, accounts.admin, path)
  await expect(page.getByRole('heading', { name: part.name })).toBeVisible()
  await expect(page.getByText(/Rp\. 200\.000/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Edit Sparepart|Tetapkan Harga Resmi|Ubah Metode Pengadaan/ })).toHaveCount(0)
  await expect(page.getByText(/Modal acuan|Margin kotor|Penyesuaian stok/)).toHaveCount(0)
})

test('Owner melengkapi barang lama dan stok awal sekali, lalu melihat harga, rak dan stok di katalog', async ({ page, context }) => {
  const legacy = {
    ...part, sku: 'SKU-LAMA-90', name: 'Filter Lama Belum Lengkap', unit: 'set', brand_id: null, brand: null, part_number: null,
    selling_price: null, price_status: 'missing', procurement_method: null, rack_code: null, available_stock: 0, vehicle_models: [],
  }
  const completed = { ...legacy, selling_price: 125000, price_status: 'official',
    procurement_method: 'stock', rack_code: rack.code, vehicle_models: [model], available_stock: 4.25 }
  let stored: Record<string, unknown> | null = null
  let attempts = 0
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [{ id: 'toyota', name: 'Toyota', models: [model] }] }),
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      const current = stored ? completed : legacy
      const pricing = { unit_cost: stored ? 75000 : null, margin_amount: stored ? 50000 : null, price_version: stored ? 2 : 1 }
      if (rpc === 'djm_list_inventory_spareparts') return { status: 200, json: [{ ...current, ...pricing }] }
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: { ...current, ...pricing } }
      if (rpc === 'djm_list_inventory_suppliers') return { status: 200, json: [supplier] }
      if (rpc === 'djm_list_inventory_racks') return { status: 200, json: [rack] }
      if (rpc === 'djm_get_sparepart_edit') return { status: 200, json: {
        ...current, ...pricing, edit_token: stored ? 'token-after-opening' : 'token-legacy',
        unit_lock_reason: stored ? 'stock' : null, opening_stock_eligible: !stored, physical_stock: stored ? '4.250' : '0',
        stock_revision: stored ? '1' : '0', rack_id: stored ? rack.id : null, minimum_stock_input: '0.500',
        unit_cost_input: stored ? '75000.00' : null, selling_price_input: stored ? '125000.00' : null, legacy_price_input: null,
        part_brands: [brand],
      } }
      expect(rpc).toBe('djm_save_product_variant')
      expect(args).toMatchObject({ p_sparepart_id: id, p_edit_token: 'token-legacy', p_values: {
        p_name: legacy.name, p_unit: 'set', p_procurement_method: 'stock', p_part_number: null, p_brand_id: null,
        p_rack_id: rack.id, p_minimum_stock: '0.500', p_unit_cost: '75000', p_selling_price: '125000',
        p_change_reason: 'Lengkapi katalog lama', p_counted_stock: '4.25', p_stock_revision: '0', p_stock_reason: null,
        p_opening_verified: true, p_reactivate_rejected: false,
      } })
      if (++attempts === 1) {
        stored = args
        return { status: 503, json: { message: 'Respons terputus' } }
      }
      expect(args).toEqual(stored)
      return { status: 200, json: { id, sku: legacy.sku, opname_id: null, movement_id: movement } }
    },
  })
  await login(page, accounts.owner, path)
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Sparepart' })
  const save = dialog.getByRole('button', { name: 'Simpan', exact: true })
  await expect(dialog.getByLabel(/^Harga jual/)).toHaveValue('')
  await expect(dialog.getByLabel(/^Modal acuan/)).toHaveValue('')
  await expect(dialog.getByRole('button', { name: `Hapus ${supplier.name}` })).toBeVisible()
  for (const [label, option] of [['Metode pengadaan', 'Stok'], ['Rak utama', rack.code]]) {
    await dialog.getByRole('combobox', { name: label }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  await dialog.getByLabel(/^Harga jual/).fill('125000')
  await dialog.getByLabel(/^Modal acuan/).fill('75000')
  await expect(dialog.getByText('40%', { exact: true })).toBeVisible()
  await dialog.getByLabel(/^Alasan perubahan harga atau metode pengadaan/).fill('Lengkapi katalog lama')
  await dialog.getByText('Detail lanjutan', { exact: true }).click()
  await expect(dialog.getByLabel('Stok minimum', { exact: true })).toHaveValue('')
  await expect(dialog.getByText(/Saat ini 0,5/)).toBeVisible()
  await dialog.getByLabel('Stok awal', { exact: true }).fill('4,25')
  await expect(dialog.getByText('+4,25 set', { exact: true })).toBeVisible()
  await save.click()
  expect(attempts).toBe(0)
  await dialog.getByRole('checkbox', { name: 'Saya telah menghitung stok fisik awal' }).check()
  await save.click()
  await expect(dialog.getByRole('alert')).toHaveText(/belum terkonfirmasi/)
  await save.click()
  await expect(page.getByRole('heading', { name: completed.name })).toBeVisible()
  await page.reload()
  await expect(page).toHaveURL(path)
  await expect(page.getByRole('heading', { name: completed.name })).toBeVisible()
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  await expect(dialog.getByText('Stok fisik', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('Stok awal', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Batal' }).click()
  await page.goto('/lainnya/master-data/sparepart?tampilan=semua')
  await page.getByRole('searchbox', { name: 'Cari sparepart' }).fill(legacy.sku)
  const row = page.getByRole('row').filter({ hasText: legacy.sku })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('4,25 set')
  await expect(row).toContainText(rack.code)
  await expect(row).toContainText(/Rp\. 125\.000/)
  expect(attempts).toBe(2)
})

test('Owner hanya mengaktifkan barang Ditolak saat memilih Aktifkan kembali sebelum satu Simpan', async ({ page, context }) => {
  let current = { ...part, name: 'Filter Ditolak', master_status: 'rejected', selling_price: null as number | null, price_status: 'missing',
    available_stock: 0, unit_cost: null as number | null, margin_amount: null as number | null, price_version: 1 }
  const flags: unknown[] = []
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [] }),
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: current }
      if (rpc === 'djm_list_inventory_suppliers') return { status: 200, json: [supplier] }
      if (rpc === 'djm_list_inventory_racks') return { status: 200, json: [rack] }
      if (rpc === 'djm_get_sparepart_edit') return { status: 200, json: {
        ...current, edit_token: `edit-${flags.length}`, rack_id: oldRack, physical_stock: '0', stock_revision: '0',
        unit_lock_reason: null, opening_stock_eligible: true, minimum_stock_input: '0', unit_cost_input: null,
        selling_price_input: null, legacy_price_input: null, part_brands: [brand],
      } }
      expect(rpc).toBe('djm_save_product_variant')
      expect(args.p_sparepart_id).toBe(id)
      const values = args.p_values as Record<string, unknown>
      flags.push(values.p_reactivate_rejected)
      if (flags.length === 1) {
        expect(values).toMatchObject({ p_specification: 'Revisi', p_reactivate_rejected: false, p_selling_price: null })
        current = { ...current, specification: 'Revisi' }
      } else if (flags.length === 2) {
        expect(values).toMatchObject({ p_reactivate_rejected: false, p_selling_price: '150000' })
        return { status: 400, json: { code: 'DJ034', message: 'Konfirmasi diperlukan' } }
      } else {
        expect(values).toMatchObject({ p_reactivate_rejected: true, p_selling_price: '150000', p_change_reason: 'Pemeriksaan ulang' })
        current = { ...current, master_status: 'active', price_status: 'official', selling_price: 150000, price_version: 2 }
      }
      return { status: 200, json: { id, sku: part.sku, opname_id: null, movement_id: null } }
    },
  })
  await login(page, accounts.owner, path)
  const edit = page.getByRole('button', { name: 'Edit Sparepart' })
  const dialog = page.getByRole('dialog', { name: 'Edit Sparepart' })
  const reactivate = dialog.getByRole('checkbox', { name: 'Aktifkan kembali', exact: true })
  const price = dialog.getByLabel(/^Harga jual/)
  const save = dialog.getByRole('button', { name: 'Simpan', exact: true })

  await edit.click()
  await expect(reactivate).not.toBeChecked()
  await dialog.getByLabel('Spesifikasi sparepart').fill('Revisi')
  await save.click()
  await expect(page.getByText('Revisi', { exact: true })).toBeVisible()
  await expect(page.getByText('Ditolak', { exact: true })).toBeVisible()

  await edit.click()
  await expect(reactivate).not.toBeChecked()
  await reactivate.check()
  await expect(price).toHaveJSProperty('required', true)
  await save.click()
  expect(flags).toEqual([false])
  await reactivate.uncheck()
  await price.fill('150000')
  await dialog.getByLabel(/^Alasan perubahan harga atau metode pengadaan/).fill('Pemeriksaan ulang')
  await save.click()
  await expect(dialog.getByRole('alert')).toHaveText(/Centang Aktifkan kembali/)
  await expect(reactivate).not.toBeChecked()
  await expect(page.getByText('Ditolak', { exact: true })).toBeVisible()
  await reactivate.check()
  await expect(save).toHaveCount(1)
  await save.click()
  await expect(page).toHaveURL(path)
  await expect(page.getByText('Aktif', { exact: true })).toBeVisible()
  await expect(page.getByText(part.sku, { exact: true })).toBeVisible()
  expect(flags).toEqual([false, false, true])
})

test('Owner dapat memakai kembali nominal lama tanpa menganggapnya sudah resmi', async ({ page, context }) => {
  const historical = { ...part, selling_price: null, price_status: 'legacy_unverified', unit_cost: 80000, margin_amount: null, price_version: 1 }
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [] }),
    inventory(rpc, _args, user) {
      expect(user.role).toBe('owner')
      switch (rpc) {
        case 'djm_get_inventory_sparepart': return { status: 200, json: historical }
        case 'djm_list_inventory_suppliers': return { status: 200, json: [supplier] }
        case 'djm_list_inventory_racks': return { status: 200, json: [rack] }
        default:
          expect(rpc).toBe('djm_get_sparepart_edit')
          return { status: 200, json: {
            ...historical, edit_token: 'token-historical', rack_id: oldRack, physical_stock: '0', stock_revision: '0',
            unit_lock_reason: 'transaction', opening_stock_eligible: true, minimum_stock_input: '0',
            unit_cost_input: '80000.00', selling_price_input: null, legacy_price_input: '100000.00', part_brands: [brand],
          } }
      }
    },
  })
  await login(page, accounts.owner, path)
  await page.getByRole('button', { name: 'Edit Sparepart' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Sparepart' })
  await expect(dialog.getByLabel(/^Harga jual/)).toHaveValue('')
  await dialog.getByRole('button', { name: /^Gunakan harga lama/ }).click()
  await expect(dialog.getByLabel(/^Harga jual/)).toHaveValue('100.000')
  await expect(dialog.getByLabel(/^Alasan perubahan harga atau metode pengadaan/)).toBeVisible()
  await expect(dialog.getByText('20%', { exact: true })).toBeVisible()
})

test('Riwayat harga dimuat saat dibuka Owner dan tidak tampil untuk Admin', async ({ browser }) => {
  const history = [
    { id: '2', source: 'purchase', old_cost: 50000, new_cost: 65000, old_price: 200000, new_price: 200000, actor: 'Admin Satu', changed_at: '2026-12-29T03:00:00Z' },
    { id: '1', source: 'initial', old_cost: null, new_cost: 50000, old_price: null, new_price: 200000, actor: null, changed_at: '2026-12-28T03:00:00Z' },
  ]
  for (const account of [accounts.owner, accounts.admin]) {
    const context = await browser.newContext({ viewport: { width: 320, height: 720 } })
    const page = await context.newPage()
    let reads = 0
    await stubSupabase(context, {
      inventory(rpc, args) {
        if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: account === accounts.owner
          ? { ...part, unit_cost: 65000, price_version: 1, margin_amount: 135000 } : part }
        expect(rpc).toBe('djm_list_sparepart_price_history')
        expect(args).toEqual({ p_sparepart_id: id })
        reads += 1
        return { status: 200, json: history }
      },
    })
    await login(page, account, path)
    await expect(page.getByText('Harga jual resmi')).toBeVisible()
    const summary = page.getByText('Riwayat harga', { exact: true })
    if (account === accounts.admin) await expect(summary).toHaveCount(0)
    else {
      expect(reads).toBe(0)
      await summary.click()
      await expect(page.getByText('Modal: Rp. 50.000 → Rp. 65.000')).toBeVisible()
      await expect(page.getByText(/Rata-rata belanja · Admin Satu/)).toBeVisible()
      await expect(page.getByText('Modal: Rp. 50.000', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    }
    await context.close()
  }
})
