import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const master = '/lainnya/master-data'
const racksPath = `${master}/rak`
const partsPath = `${master}/sparepart?jenis=03200000-0000-4000-a000-000000000005`
const rackId = '03200000-0000-4000-a000-000000000001'
const nextRack = '03200000-0000-4000-a000-000000000002'
const inlineRack = '03200000-0000-4000-a000-000000000003'
const partId = '03200000-0000-4000-a000-000000000004'
const assignedPart = { id: partId, sku: 'SP-000032', name: 'Filter Rak', unit: 'pcs', available_stock: 2.75 }
const linkedModels = [
  { id: '03300000-0000-4000-a000-000000000001', name: 'Avanza', brand: 'Toyota', active: true },
  { id: '03300000-0000-4000-a000-000000000002', name: 'Xenia', brand: 'Daihatsu', active: false },
]
const compatibleModels = 'Toyota Avanza · Belum terverifikasi, Daihatsu Xenia · Belum terverifikasi · Nonaktif'
const product = { id: '03200000-0000-4000-a000-000000000005', name: 'Filter Rak', unit: 'pcs', category: 'Filter', version: 1, variant_count: 1, unit_locked: false }
const brand = { id: '03200000-0000-4000-a000-000000000006', name: 'Merek Rak' }
type RackFixture = { id: string; code: string; name: string; notes: string | null; active: boolean; edit_token: string; part_count: number }
const existing = { id: rackId, code: 'A-01', name: 'Area Kaki-kaki', notes: 'Bagian atas', active: true, edit_token: 'token-rak', part_count: 1 }

async function fillRack(form: Locator, code: string, area: string, notes: string) {
  await form.getByLabel(/^Kode rak/).fill(code)
  await form.getByLabel(/^Nama \/ Area Rak/).fill(area)
  await form.getByLabel('Keterangan').fill(notes)
}

async function expectBackLink(link: Locator, heading: Locator, href: string) {
  await expect(link).toHaveAttribute('href', href)
  const [back, title] = await Promise.all([link.boundingBox(), heading.boundingBox()])
  if (!back || !title) throw new Error('Tombol kembali atau judul Rak tidak tampil.')
  // Panah sebaris di kiri judul dengan bidang sentuh 44px.
  expect(back.x + back.width).toBeLessThanOrEqual(title.x + 1)
  expect(Math.abs(back.y + back.height / 2 - (title.y + title.height / 2))).toBeLessThanOrEqual(3)
  expect(Math.min(back.width, back.height)).toBeGreaterThanOrEqual(44)
}

test('Owner memakai form Rak yang sama di Master dan Sparepart, mengedit, dan menjaga draft serta tautan', async ({ page, context }) => {
  const racks: RackFixture[] = [existing]
  let created = 0
  let saves = 0
  let partSaves = 0
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [] }),
    inventory(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_list_inventory_rack_master') return { status: 200, json: racks }
      if (rpc === 'djm_list_inventory_racks') return { status: 200, json: racks.filter((rack) => rack.active) }
      if (rpc === 'djm_get_inventory_rack') {
        const rack = racks.find(({ id }) => id === args.p_rack_id)
        const part = rack?.code === 'A-11' ? { ...assignedPart, vehicle_models: linkedModels } : assignedPart
        return { status: 200, json: rack ? { ...rack, spareparts: rack.part_count ? [part] : [] } : null }
      }
      if (['djm_list_sparepart_brands', 'djm_list_inventory_suppliers'].includes(rpc)) return { status: 200, json: [] }
      if (rpc === 'djm_list_sparepart_products') return { status: 200, json: [product] }
      if (rpc === 'djm_list_inventory_spareparts' || rpc === 'djm_get_inventory_sparepart') {
        const part = { ...assignedPart, part_number: null, brand: null, category: null, master_status: 'active', procurement_method: 'stock',
          selling_price: 150000, price_status: 'official', rack_code: racks[0]!.code, rack_name: racks[0]!.name,
          vehicle_models: [], suppliers: [], unit_cost: 90000, price_version: 1, margin_amount: 60000 }
        return { status: 200, json: rpc.startsWith('djm_list') ? [part] : part }
      }
      if (rpc === 'djm_save_inventory_rack') {
        saves++
        expect(args.p_request_key).toMatch(/^[a-f0-9-]{36}$/)
        const code = String(args.p_code).toUpperCase()
        const collision = racks.some((rack) => rack.code === code && rack.id !== args.p_rack_id)
        if (collision) return { status: 409, json: { code: 'DJ039' } }
        const index = racks.findIndex(({ id }) => id === args.p_rack_id)
        const prior = racks[index]
        if (prior && !args.p_active && prior.part_count) return { status: 400, json: { code: 'DJ040' } }
        expect(args.p_edit_token).toBe(prior?.edit_token ?? null)
        const rack: RackFixture = { id: prior?.id ?? (created++ ? inlineRack : nextRack), code, name: String(args.p_name),
          notes: args.p_notes as string | null, active: Boolean(args.p_active), edit_token: `simpan-${saves}`, part_count: prior?.part_count ?? 0 }
        if (index >= 0) racks[index] = rack
        else racks.push(rack)
        return { status: 200, json: rack }
      }
      if (rpc === 'djm_register_product_variants') partSaves++
      return { status: 503, json: { message: 'Tidak diharapkan' } }
    },
  })
  await login(page, accounts.owner, master)
  await page.getByRole('link', { name: /Lokasi Rak/ }).click()
  await expect(page).toHaveURL(racksPath)
  await expectBackLink(page.getByRole('link', { name: 'Master Data', exact: true }).and(page.locator('.page-back-link')),
    page.getByRole('heading', { name: 'Master Rak' }), master)
  await page.getByRole('button', { name: 'Tambah Rak', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Tambah Rak Baru' })
  await expect(form.getByRole('combobox', { name: 'Status' })).toHaveCount(0)
  await fillRack(form, ' a-01 ', '', '')
  await form.getByRole('button', { name: 'Simpan' }).click()
  expect(saves).toBe(0)
  await fillRack(form, 'a-01', 'Tidak disimpan', '')
  await form.getByRole('button', { name: 'Simpan' }).click()
  await expect(form.getByRole('alert')).toHaveText(/Kode rak sudah digunakan/)
  expect(racks).toHaveLength(1)
  await fillRack(form, 'b-02', 'Area Mesin', 'Laci bawah')
  await form.getByRole('button', { name: 'Simpan' }).click()
  await expect(page).toHaveURL(`${racksPath}/${nextRack}`)
  await expect(page.getByText('Laci bawah', { exact: true })).toBeVisible()

  await page.goto(partsPath)
  await page.getByRole('button', { name: 'Tambah Varian', exact: true }).first().click()
  const sparepart = page.getByRole('dialog', { name: 'Tambah Varian' })
  await sparepart.getByLabel('Seri / tipe').fill('Draft filter')
  await sparepart.getByLabel(/^Harga jual/).fill('90000')
  await sparepart.getByRole('textbox', { name: 'Stok awal terverifikasi (pcs)', exact: true }).fill('2,5')
  await sparepart.getByRole('combobox', { name: 'Rak utama' }).click()
  await page.getByRole('option', { name: 'B-02 · Area Mesin' }).click()
  await sparepart.getByRole('button', { name: 'Tambah Rak Baru' }).click()
  await fillRack(form, 'c-03', 'Area Kelistrikan', 'Rak bagian atas')
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 680 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await form.locator('.dialog-scroll-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await form.getByRole('button', { name: 'Simpan' }).click()
  await expect(form).toBeHidden()
  await expect(sparepart.getByRole('combobox', { name: 'Rak utama' })).toHaveText('C-03 · Area Kelistrikan')
  await expect(sparepart.getByLabel('Seri / tipe')).toHaveValue('Draft filter')
  await expect(sparepart.getByLabel(/^Harga jual/)).toHaveValue('90.000')
  await expect(sparepart.getByRole('textbox', { name: 'Stok awal terverifikasi (pcs)', exact: true })).toHaveValue('2,5')
  expect(partSaves).toBe(0)
  await sparepart.getByRole('button', { name: 'Batal' }).click()

  await page.goto(racksPath)
  const search = page.getByRole('searchbox', { name: 'Cari rak' })
  for (const term of ['C-03', 'Kelistrikan', 'Rak bagian atas']) {
    await search.fill(term)
    await expect(page.getByRole('link', { name: 'C-03' })).toBeVisible()
  }
  await search.clear()
  await page.getByRole('link', { name: 'A-01' }).click()
  await expect(page.getByRole('cell', { name: assignedPart.sku })).toBeVisible()
  await expect(page.getByRole('cell', { name: '2,75 pcs' })).toBeVisible()
  await expectBackLink(page.getByRole('link', { name: 'Daftar Rak' }), page.getByRole('heading', { name: 'A-01' }), racksPath)
  await expect(page.getByRole('columnheader', { name: 'Kompatibilitas' })).toHaveCount(0)
  await expect(page.getByText(/modal acuan|margin|harga jual/i)).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit Rak' }).click()
  const editing = page.getByRole('dialog', { name: 'Edit Rak' })
  await expect(editing.getByLabel(/^Nama \/ Area Rak/)).toHaveValue('Area Kaki-kaki')
  await editing.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Nonaktif' }).click()
  await editing.getByRole('button', { name: 'Simpan' }).click()
  await expect(editing.getByRole('alert')).toHaveText(/Pindahkan sparepart/)
  await editing.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Aktif', exact: true }).click()
  await fillRack(editing, 'A-11', 'Area Kaki-kaki Baru', 'Akses depan')
  await editing.getByRole('button', { name: 'Simpan' }).click()
  await expect(page.getByRole('heading', { name: 'A-11' })).toBeVisible()
  await expect(page).toHaveURL(`${racksPath}/${rackId}`)
  await expect(page.getByRole('columnheader', { name: 'Kompatibilitas' })).toBeVisible()
  await expect(page.getByRole('cell', { name: compatibleModels })).toBeVisible()
  await page.getByRole('link', { name: assignedPart.name }).click()
  await expect(page.getByText('A-11 · Area Kaki-kaki Baru', { exact: true })).toBeVisible()
  await expect(page.getByText('2,75 pcs', { exact: true })).toBeVisible()

  await page.goto(`${racksPath}/${nextRack}`)
  await page.getByRole('button', { name: 'Edit Rak' }).click()
  await editing.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Nonaktif' }).click()
  await editing.getByRole('button', { name: 'Simpan' }).click()
  await expect(editing).toBeHidden()
  await expect(page.getByText('Nonaktif', { exact: true })).toBeVisible()
  await page.goto(partsPath)
  await page.getByRole('button', { name: 'Tambah Varian', exact: true }).first().click()
  await sparepart.getByRole('combobox', { name: 'Rak utama' }).click()
  await expect(page.getByRole('option', { name: 'B-02 · Area Mesin' })).toHaveCount(0)
  await expect(page.getByRole('option', { name: 'C-03 · Area Kelistrikan' })).toBeVisible()
})

test('Admin mencari, menambah rak dari dua pintu masuk, dan mengajukan Sparepart tanpa akses edit atau modal', async ({ page, context }) => {
  const historical = { ...existing, active: false, edit_token: null }
  const racks = [historical]
  let proposals = 0
  await page.setViewportSize({ width: 390, height: 680 })
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [] }),
    inventory(rpc, args, user) {
      expect(user.role).toBe('admin')
      switch (rpc) {
        case 'djm_list_inventory_rack_master':
          return { status: 200, json: racks }
        case 'djm_list_inventory_racks':
          return { status: 200, json: racks.filter(({ active }) => active) }
        case 'djm_get_inventory_rack': {
          const rack = racks.find(({ id }) => id === args.p_rack_id)!
          return { status: 200, json: { ...rack, spareparts: rack.part_count ? [{ ...assignedPart, vehicle_models: linkedModels }] : [] } }
        }
        case 'djm_save_inventory_rack': {
          expect(args).toMatchObject({ p_request_key: expect.any(String), p_rack_id: null, p_edit_token: null, p_active: true })
          const rack = { id: racks.length === 1 ? nextRack : inlineRack, code: String(args.p_code).toUpperCase(),
            name: String(args.p_name), notes: String(args.p_notes), active: true, edit_token: null, part_count: 0 }
          expect(racks.some(({ code }) => code === rack.code)).toBe(false)
          racks.push(rack)
          return { status: 200, json: rack }
        }
        case 'djm_list_sparepart_products':
          return { status: 200, json: [product] }
        case 'djm_list_sparepart_brands':
          return { status: 200, json: [brand] }
        case 'djm_list_inventory_suppliers':
        case 'djm_list_inventory_spareparts':
          return { status: 200, json: [] }
        case 'djm_register_product_variants': {
          expect(args).toMatchObject({ p_product_id: product.id, p_variants: [{ brand_id: brand.id, series: 'Usulan Admin', part_number: 'FR-1',
            unit: 'pcs', procurement_method: 'stock', rack_id: inlineRack }] })
          for (const key of ['unit_cost', 'selling_price', 'opening_stock']) expect((args.p_variants as object[])[0]).not.toHaveProperty(key)
          proposals++
          return { status: 200, json: { product_id: product.id, items: [{ id: partId, sku: assignedPart.sku, brand_id: brand.id, master_status: 'pending' }] } }
        }
        case 'djm_get_inventory_sparepart':
          return { status: 200, json: { ...assignedPart, name: 'Usulan Admin', available_stock: 0, part_number: null, brand: null,
            category: 'Filter', master_status: 'pending', procurement_method: 'stock', selling_price: null, price_status: 'missing',
            rack_code: 'D-04', rack_name: 'Area Filter', vehicle_models: [], suppliers: [] } }
        default:
          throw new Error(`RPC Admin tidak diharapkan: ${rpc}`)
      }
    },
  })
  await login(page, accounts.admin, racksPath)
  await page.getByRole('searchbox', { name: 'Cari rak' }).fill('Kaki-kaki')
  await page.getByRole('link', { name: 'A-01' }).click()
  await expect(page.getByRole('heading', { name: 'A-01' })).toBeVisible()
  await expect(page.getByText('Nonaktif', { exact: true })).toBeVisible()
  const itemCard = page.getByRole('link', { name: /Filter Rak/ })
  await expect(itemCard.getByText(assignedPart.sku, { exact: true })).toBeVisible()
  await expect(itemCard.getByText('2,75 pcs', { exact: true })).toBeVisible()
  await expect(itemCard.getByText(`Kompatibilitas · ${compatibleModels}`, { exact: true })).toBeVisible()
  await expectBackLink(page.getByRole('link', { name: 'Daftar Rak' }), page.getByRole('heading', { name: 'A-01' }), racksPath)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await expect(page.getByRole('button', { name: 'Edit Rak' })).toHaveCount(0)
  await expect(page.getByText(/modal acuan|margin|harga jual/i)).toHaveCount(0)

  await page.getByRole('link', { name: 'Daftar Rak' }).click()
  await page.getByRole('button', { name: 'Tambah Rak', exact: true }).click()
  const rackForm = page.getByRole('dialog', { name: 'Tambah Rak Baru' })
  await fillRack(rackForm, 'b-02', 'Area Mesin', 'Dibuat dari Master')
  await expect(rackForm.getByRole('combobox', { name: 'Status' })).toHaveCount(0)
  await rackForm.getByRole('button', { name: 'Simpan' }).click()
  await expect(page).toHaveURL(`${racksPath}/${nextRack}`)
  await expect(page.getByText('Area Mesin', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit Rak' })).toHaveCount(0)

  await page.goto(partsPath)
  await page.getByRole('button', { name: 'Tambah Varian', exact: true }).first().click()
  const partForm = page.getByRole('dialog', { name: 'Tambah Varian' })
  await partForm.getByLabel('Seri / tipe').fill('Usulan Admin')
  await partForm.getByLabel('Nomor part / OEM').fill('FR-1')
  await partForm.getByRole('combobox', { name: 'Merek sparepart' }).click()
  await page.getByRole('option', { name: brand.name }).click()
  await partForm.getByRole('combobox', { name: /^Metode pengadaan/ }).click()
  await page.getByRole('option', { name: 'Stok', exact: true }).click()
  const picker = partForm.getByRole('combobox', { name: 'Rak utama' })
  await picker.click()
  await page.getByRole('option', { name: 'B-02 · Area Mesin' }).click()
  await partForm.getByRole('button', { name: 'Tambah Rak Baru' }).click()
  await fillRack(rackForm, 'd-04', 'Area Filter', 'Dibuat dari Sparepart')
  await expect(rackForm.getByRole('combobox', { name: 'Status' })).toHaveCount(0)
  await rackForm.getByRole('button', { name: 'Simpan' }).click()
  await expect(rackForm).toBeHidden()
  await expect(picker).toHaveText('D-04 · Area Filter')
  await expect(partForm.getByLabel('Seri / tipe')).toHaveValue('Usulan Admin')
  await expect(partForm.getByLabel('Nomor part / OEM')).toHaveValue('FR-1')
  await expect(partForm.getByRole('combobox', { name: /^Metode pengadaan/ })).toHaveText('Stok')
  await expect(partForm.getByText(/modal acuan|margin|harga jual/i)).toHaveCount(0)
  expect(proposals).toBe(0)
  await partForm.getByRole('button', { name: 'Ajukan Varian' }).click()
  await page.getByRole('dialog', { name: '1 varian diajukan' }).getByRole('link', { name: assignedPart.sku }).click()
  await expect(page.getByText('Menunggu Persetujuan', { exact: true })).toBeVisible()
  await expect(page.getByText('D-04 · Area Filter', { exact: true })).toBeVisible()
  await expect(page.getByText(/modal acuan|margin/i)).toHaveCount(0)
  expect(proposals).toBe(1)
})
