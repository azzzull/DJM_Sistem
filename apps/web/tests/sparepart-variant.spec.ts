import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (value: number) => '03700000-0000-4000-a000-' + String(value).padStart(12, '0')
const models = [{ id: id(10), name: 'Mobil A' }, { id: id(11), name: 'Mobil B' }] as const
const catalog = [
  { id: id(12), name: 'Pabrikan A', models: [models[0]] },
  { id: id(13), name: 'Pabrikan B', models: [models[1]] },
] as const
const brand = { id: id(20), name: 'Merek A' }
const common = {
  name: 'Kampas Rem Depan', unit: 'pcs', category: 'Rem', master_status: 'active',
  procurement_method: 'stock', selling_price: 3500, price_status: 'official',
  rack_code: 'RAK-A', rack_name: null, suppliers: [], brand_id: brand.id,
}
const fitments = [
  { ...models[0], brand: catalog[0].name, active: true, verified: true, year_from: 2016, year_to: 2020 },
  { ...models[1], brand: catalog[1].name, active: true, verified: true, engine_type: '1.5L', vehicle_variant: 'Sport' },
]
const partA = { ...common, id: id(1), sku: 'SP-000101', brand: brand.name, part_number: 'A-123',
  specification: 'Keramik-' + 'SPESIFIKASI-PANJANG'.repeat(7), available_stock: 5, vehicle_models: fitments }
const partB = { ...common, id: id(2), sku: 'SP-000102', brand: 'Merek B', part_number: 'B-456',
  available_stock: 11, vehicle_models: [{ ...fitments[0], verified: false }] }
const ok = (json: object | null) => ({ status: 200, json })

async function checkWidths(page: Page, dialog = false) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 520 : 820 })
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth,
      document.querySelector('main')?.scrollWidth ?? 0))).toBeLessThanOrEqual(width)
    if (dialog) {
      const sizes = await page.getByRole('dialog').evaluate((element) => [element.scrollWidth, element.clientWidth] as const)
      expect(sizes[0]).toBeLessThanOrEqual(sizes[1])
    }
  }
}

test('Stok dan detail rak membedakan dua varian pada daftar dan detail', async ({ page, context }) => {
  const rackId = id(30)
  await stubSupabase(context, {
    inventory(rpc, args) {
      if (rpc === 'djm_list_inventory_spareparts') return ok([partA, partB])
      if (rpc === 'djm_get_inventory_rack') return ok({ id: rackId, code: 'RAK-A', name: null, notes: null,
        active: true, part_count: 2, edit_token: null, spareparts: [partA, partB] })
      expect(rpc).toBe('djm_get_inventory_stock')
      expect(args).toMatchObject({ p_sparepart_id: partA.id })
      return ok({ ...partA, physical_stock: '5.000', opname_revision: null, movements: [], has_more: false })
    },
  })
  await login(page, accounts.admin, '/stok')
  await checkWidths(page)
  await expect(page.getByRole('table').getByText(/Merek A · A-123/)).toBeVisible()
  await expect(page.getByRole('table').getByText(/Merek B · B-456/)).toBeVisible()
  await page.getByRole('table').getByRole('row').filter({ hasText: partA.sku }).getByRole('link').click()
  await expect(page.getByText(/Merek A · A-123/).first()).toBeVisible()
  await checkWidths(page)
  await page.goto('/lainnya/master-data/rak/' + rackId)
  await expect(page.getByRole('table').getByText(/Merek A · A-123/)).toBeVisible()
  await expect(page.getByRole('table').getByText(/Merek B · B-456/)).toBeVisible()
  await checkWidths(page)
})
