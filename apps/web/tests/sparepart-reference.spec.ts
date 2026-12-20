import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_SPAREPART_REFERENCE !== 'true', 'Kandidat referensi 030 perlu diaktifkan.')

const path = '/lainnya/master-data/sparepart'
const id = '03000000-0000-4000-a000-000000000001'
const brand = { id: '03000000-0000-4000-a000-000000000002', name: 'Merek Baru' }
const rack = { id: '03000000-0000-4000-a000-000000000003', name: 'A-01' }
const movement = '03000000-0000-4000-a000-000000000004'

for (const mode of ['Tambah', 'Edit'] as const) {
  const touch = mode === 'Edit'
  const formTest = test.extend({ hasTouch: touch })
  formTest(`${mode} Sparepart membuat dan memilih merek serta rak tanpa kehilangan isian`, async ({ page, context }) => {
    let saved = false
    const references: string[] = []
    const data = () => ({
      id, sku: 'SP-030001', name: saved ? 'Filter Baru' : 'Filter Lama', unit: 'pcs', category: null, part_number: null,
      brand_id: saved ? brand.id : null, brand: saved ? brand.name : null, master_status: 'active', procurement_method: 'stock',
      selling_price: 150000, price_status: 'official', available_stock: saved ? 3.5 : 0, rack_code: saved ? rack.name : null,
      vehicle_models: [], suppliers: [], unit_cost: null, price_version: 1, margin_amount: null,
    })
    await stubSupabase(context, {
      catalog: () => ({ status: 200, json: [] }),
      inventory(rpc, args, user) {
        expect(user.role).toBe('owner')
        if (['djm_list_sparepart_brands', 'djm_list_inventory_racks', 'djm_list_inventory_suppliers', 'djm_list_inventory_spareparts'].includes(rpc)) {
          return { status: 200, json: [] }
        }
        if (rpc === 'djm_get_inventory_sparepart') return { status: 200, json: data() }
        if (rpc === 'djm_get_sparepart_edit') return { status: 200, json: {
          ...data(), edit_token: 'reference-edit-token', rack_id: null, part_brands: [], minimum_stock_input: '0',
          unit_cost_input: null, selling_price_input: '150000.00', legacy_price_input: null, physical_stock: '0',
          stock_revision: '0', unit_lock_reason: null, opening_stock_eligible: true,
        } }
        if (rpc === 'djm_create_sparepart_reference') {
          if (args.p_kind === 'brand') {
            expect(args.p_value).toBe(brand.name)
            references.push('brand')
            return { status: 200, json: brand }
          }
          expect(args).toEqual({ p_kind: 'rack', p_value: 'a-01' })
          references.push('rack')
          return { status: 200, json: rack }
        }
        expect(rpc).toBe(mode === 'Tambah' ? 'djm_register_inventory_sparepart_with_brand' : 'djm_save_sparepart_edit')
        expect(references).toEqual(['brand', 'rack'])
        expect(saved).toBe(false)
        expect(args).toMatchObject({ p_name: 'Filter Baru', p_brand_id: brand.id, p_rack_id: rack.id, p_opening_verified: true })
        if (mode === 'Tambah') expect(args).toMatchObject({ p_opening_stock: '3.5' })
        else expect(args).toMatchObject({ p_counted_stock: '3.5', p_sparepart_id: id })
        saved = true
        return { status: 200, json: { id, sku: 'SP-030001', brand_id: brand.id, master_status: 'active', opname_id: null, movement_id: movement } }
      },
    })
    await login(page, accounts.owner, mode === 'Tambah' ? path : `${path}/${id}`)
    await page.getByRole('button', { name: `${mode} Sparepart` }).click()
    const form = page.getByRole('dialog', { name: `${mode} Sparepart` })
    await form.getByLabel(/^Nama sparepart/).fill('Filter Baru')
    if (mode === 'Tambah') {
      await form.getByLabel(/^Satuan/).fill('pcs')
      await form.getByRole('combobox', { name: /^Metode pengadaan/ }).click()
      await page.getByRole('option', { name: 'Stok', exact: true }).click()
      await form.getByLabel(/^Harga jual/).fill('150000')
    }
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(touch)
    const stock = form.getByLabel(mode === 'Tambah' ? 'Stok awal terverifikasi' : 'Stok awal', { exact: true })
    const stockControls = form.getByRole('group', { name: /^Kontrol stok awal/ })
    const increase = stockControls.getByRole('button', { name: /^Tambah stok awal/ })
    const decrease = stockControls.getByRole('button', { name: /^Kurangi stok awal/ })
    const method = form.getByRole('combobox', { name: /^Metode pengadaan/ })
    const brandSelect = form.getByRole('combobox', { name: 'Merek sparepart' })
    const rackSelect = form.getByRole('combobox', { name: 'Rak utama' })
    for (const width of [1440, 1024, 768, 550, 430, 390, 375, 360, 320]) {
      await page.setViewportSize({ width, height: 800 })
      const [methodBox, stockBox, brandBox, rackBox, up, down] = await Promise.all(
        [method, stock, brandSelect, rackSelect, increase, decrease].map((control) => control.boundingBox()),
      )
      if (!methodBox || !stockBox || !brandBox || !rackBox || !up || !down) throw new Error('Kolom Sparepart belum tampil lengkap.')
      for (const arrow of [up, down]) {
        expect(arrow.x).toBeGreaterThan(stockBox.x)
        expect(arrow.x + arrow.width).toBeLessThan(stockBox.x + stockBox.width)
        expect(arrow.y).toBeGreaterThan(stockBox.y)
        expect(arrow.y + arrow.height).toBeLessThan(stockBox.y + stockBox.height)
        expect(arrow.width).toBeGreaterThanOrEqual(touch ? 44 : 24)
        expect(arrow.height).toBeGreaterThanOrEqual(touch ? 44 : 24)
      }
      if (touch) {
        expect(up.x + up.width).toBeCloseTo(down.x, 0)
        expect(down.y).toBeCloseTo(up.y, 0)
      } else {
        expect(up.y + up.height).toBeCloseTo(down.y, 0)
        expect(down.x).toBeCloseTo(up.x, 0)
      }
      expect(down.x + down.width).toBeCloseTo(stockBox.x + stockBox.width - 1, 0)
      expect(brandBox.y, `baris merek di lebar ${width}`).toBeGreaterThan(stockBox.y + stockBox.height)
      for (const [first, second] of [[methodBox, stockBox], [brandBox, rackBox]] as const) {
        expect(second.width, `lebar kolom di ${width}`).toBeCloseTo(first.width, 0)
        if (width >= 550) {
          expect(second.x).toBeGreaterThan(first.x + first.width)
          expect(second.y).toBeCloseTo(first.y, 0)
        } else {
          expect(second.x).toBeCloseTo(first.x, 0)
          expect(second.y).toBeGreaterThan(first.y + first.height)
        }
      }
      expect(await form.locator('.dialog-scroll-body').evaluate((body) => body.scrollWidth <= body.clientWidth)).toBe(true)
    }
    await expect(stock).toHaveAttribute('inputmode', 'decimal')
    await expect(decrease).toBeDisabled()
    if (touch) await increase.tap()
    else await increase.click()
    await expect(stock).toHaveValue('1')
    if (touch) await decrease.tap()
    else await decrease.click()
    await expect(stock).toHaveValue('')
    await stock.fill('2,5')
    await stock.fill('2e5')
    await expect(stock).toHaveValue('2,5')
    expect(await stock.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(false)
    await stock.fill('9999999999999,999')
    await expect(increase).toBeDisabled()
    await stock.fill('2,5')
    await stock.press('ArrowUp')
    await expect(stock).toHaveValue('3,5')
    expect(saved).toBe(false)
    await form.getByRole('checkbox', { name: 'Saya telah menghitung stok fisik awal' }).check()
    await page.setViewportSize({ width: 320, height: 640 })
    for (const [action, input, value, field, selected] of [
      ['Tambah merek', 'Nama merek', brand.name, 'Merek sparepart', brand.name],
      ['Tambah rak', 'Kode rak', 'a-01', 'Rak utama', rack.name],
    ] as const) {
      await form.getByRole('button', { name: action }).click()
      const nested = page.getByRole('dialog', { name: action })
      await expect(nested).toBeVisible()
      expect(await nested.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      await nested.getByLabel(input).fill(value)
      await nested.getByRole('button', { name: 'Simpan' }).click()
      await expect(nested).toBeHidden()
      expect(saved).toBe(false)
      await expect(form.getByRole('combobox', { name: field })).toHaveText(selected)
      await expect(form.getByLabel(/^Nama sparepart/)).toHaveValue('Filter Baru')
      await expect(stock).toHaveValue('3,5')
    }
    await form.getByRole('button', { name: 'Simpan' }).click()
    await expect(page).toHaveURL(`${path}/${id}`)
    await expect(page.getByRole('heading', { name: 'Filter Baru' })).toBeVisible()
    await expect(page.getByText('3,5 pcs', { exact: true })).toBeVisible()
  })
}
