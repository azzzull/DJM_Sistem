import { expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const master = '/lainnya/master-data'
const path = `${master}/jasa-servis`
const id = '03400000-0000-4000-a000-000000000001'
const draftId = '03400000-0000-4000-a000-000000000002'
const brand = { id: '03400000-0000-4000-a000-000000000010', name: 'Merek Uji' }
const otherBrand = { id: '03400000-0000-4000-a000-000000000014', name: 'Merek Lain' }
const first = { id: '03400000-0000-4000-a000-000000000011', name: 'Model A' }
const second = { id: '03400000-0000-4000-a000-000000000012', name: 'Model B' }
const third = { id: '03400000-0000-4000-a000-000000000013', name: 'Model C' }
const longName = 'Jasa pemeriksaan dan penggantian komponen kendaraan untuk pengujian responsif'
const widths = [320, 360, 375, 390, 430, 768, 1024, 1440]

type ModelPrice = { model_id: string; tariff: string; confirmed_free: boolean }
type Fixture = {
  id: string; code: string; name: string; category: string; notes: string | null; edit_version: number; active: boolean
  general_tariff: string | null; model_count: number
  configuration_tariffs: []
  model_tariffs: { model_id: string; model_name: string; brand_name: string; model_active: boolean; tariff: string }[]
}

const activeFixture: Fixture = { id, code: 'JAS-000031', name: longName, category: 'Perawatan', notes: 'Catatan uji', edit_version: 1,
  active: true, general_tariff: '350000.00', model_count: 1, configuration_tariffs: [],
  model_tariffs: [{ model_id: first.id, model_name: first.name, brand_name: brand.name, model_active: true, tariff: '400000.00' }] }
const draftFixture: Fixture = { ...activeFixture, id: draftId, code: 'JAS-000032', name: 'Jasa draf uji', category: 'Pemeriksaan',
  active: false, general_tariff: null, model_count: 0, model_tariffs: [] }

async function stubCatalog(context: BrowserContext, records: Fixture[], { loseFirstSave = false, failList = false } = {}) {
  const calls: Record<string, unknown>[] = []
  const receipts = new Map<unknown, Fixture>()
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [{ ...brand, models: [first, second] }, { ...otherBrand, models: [third] }] }),
    servicePricelist(rpc, args, user) {
      const visible = user.role === 'owner' ? records : records.filter((record) => record.active)
      if (rpc === 'djm_list_service_catalog') {
        if (failList) { failList = false; return { status: 401, json: { code: 'PGRST301' } } }
        return { status: 200, json: visible }
      }
      const item = visible.find((record) => record.id === args.p_service_id)
      if (rpc === 'djm_get_service_catalog') return { status: 200, json: item ? { ...item,
        edit_version: user.role === 'owner' ? item.edit_version : null } : null }
      if (rpc === 'djm_resolve_service_tariff') {
        expect([first.id, second.id, third.id]).toContain(args.p_model_id)
        const exact = item?.active && item.model_tariffs.find((record) => record.model_id === args.p_model_id)
        const general = item?.active ? item.general_tariff : null
        return { status: 200, json: { source: exact ? 'MODEL_SPECIFIC' : general ? 'GENERAL' : 'UNAVAILABLE',
          tariff: exact ? exact.tariff : general } }
      }
      expect(rpc).toBe('djm_save_service_catalog')
      expect(user.role).toBe('owner')
      calls.push(args)
      const receipt = receipts.get(args.p_request_key)
      if (receipt) return { status: 200, json: receipt }
      expect(args.p_expected_version).toBe(item?.edit_version ?? null)
      const prices = args.p_model_tariffs as ModelPrice[]
      const next: Fixture = { id: item?.id ?? id, code: item?.code ?? 'JAS-000031', name: String(args.p_name), category: String(args.p_category),
        notes: args.p_notes ? String(args.p_notes) : null, active: Boolean(args.p_active), edit_version: (item?.edit_version ?? 0) + 1,
        general_tariff: args.p_general_tariff === null ? null : Number(args.p_general_tariff).toFixed(2), model_count: prices.length, configuration_tariffs: [],
        model_tariffs: prices.map(({ model_id, tariff }) => ({ model_id,
          model_name: [first, second, third].find(({ id }) => id === model_id)!.name,
          brand_name: model_id === third.id ? otherBrand.name : brand.name, model_active: true, tariff: Number(tariff).toFixed(2) })) }
      receipts.set(args.p_request_key, next)
      if (item) records.splice(records.indexOf(item), 1, next)
      else records.push(next)
      if (loseFirstSave) { loseFirstSave = false; return { status: 504, json: { message: 'Fixture lost response' } } }
      return { status: 200, json: next }
    },
  })
  return calls
}

async function choose(page: Page, trigger: Locator, option: string) {
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(trigger).toBeFocused()
}

async function expectFit(page: Page, dialog = false) {
  const content = await page.evaluate((dialog) => {
    const elements = [document.documentElement]
    if (dialog) elements.push(...document.querySelectorAll<HTMLElement>('dialog[open], dialog[open] .dialog-scroll-body'))
    return elements.map((node) => ({ width: node.clientWidth, content: node.scrollWidth }))
  }, dialog)
  for (const { width, content: scrollWidth } of content) expect(scrollWidth).toBeLessThanOrEqual(width + 1)
}

test('Owner membuat satu jasa dengan dua tarif, mengulang simpan yang sama, mengedit dan menonaktifkan', async ({ page, context }) => {
  const records: Fixture[] = []
  const calls = await stubCatalog(context, records, { loseFirstSave: true })
  await login(page, accounts.owner, master)
  await page.getByRole('link', { name: /Jasa Servis/ }).click()
  await expect(page.getByRole('heading', { name: 'Katalog & Pricelist Jasa' })).toBeVisible()
  await expect(page.getByText('Belum ada jasa')).toBeVisible()
  await page.getByRole('button', { name: 'Tambah Jasa' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Jasa' })
  await expect(dialog.getByRole('textbox', { name: 'Nama Jasa' })).toBeFocused()
  await dialog.getByRole('textbox', { name: 'Nama Jasa' }).fill(longName)
  await dialog.getByRole('textbox', { name: 'Kategori' }).fill('Perawatan')
  await dialog.getByRole('button', { name: 'Tambah Tarif Model' }).click()
  const rows = dialog.getByRole('group', { name: 'Tarif model baru' })
  const rowA = rows.nth(0)
  await expect(rowA.getByRole('combobox', { name: 'Merek kendaraan' })).toBeFocused()
  await choose(page, rowA.getByRole('combobox', { name: 'Merek kendaraan' }), brand.name)
  await choose(page, rowA.getByRole('combobox', { name: 'Model kendaraan' }), first.name)
  await choose(page, rowA.getByRole('combobox', { name: 'Merek kendaraan' }), otherBrand.name)
  await expect(rowA.getByRole('combobox', { name: 'Model kendaraan' })).toHaveText('Pilih model')
  await choose(page, rowA.getByRole('combobox', { name: 'Merek kendaraan' }), brand.name)
  await choose(page, rowA.getByRole('combobox', { name: 'Model kendaraan' }), first.name)
  const firstTariff = rowA.getByRole('textbox', { name: 'Tarif Default Model' })
  await firstTariff.pressSequentially('125000')
  await expect(firstTariff).toHaveValue('125.000')

  await dialog.getByRole('button', { name: 'Tambah Tarif Model' }).click()
  const rowB = rows.nth(1)
  await choose(page, rowB.getByRole('combobox', { name: 'Merek kendaraan' }), brand.name)
  await rowB.getByRole('combobox', { name: 'Model kendaraan' }).click()
  await expect(page.getByRole('option', { name: first.name })).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('option', { name: second.name }).click()
  await expect(rowB.getByRole('combobox', { name: 'Model kendaraan' })).toBeFocused()
  const secondTariff = rowB.getByRole('textbox', { name: 'Tarif Default Model' })
  await secondTariff.pressSequentially('190000,25')
  await expect(secondTariff).toHaveValue('190.000,25')
  await dialog.getByRole('button', { name: 'Tambah Tarif Model' }).click()
  await rows.nth(2).getByRole('button', { name: 'Hapus baris' }).click()
  await dialog.getByRole('checkbox', { name: 'Aktifkan jasa' }).check()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 720 })
    await expectFit(page, true)
  }
  await page.setViewportSize({ width: 320, height: 300 })
  await expectFit(page, true)
  await rowB.getByRole('combobox', { name: 'Model kendaraan' }).click()
  const menu = page.getByRole('listbox')
  const menuBox = await menu.boundingBox()
  expect(menuBox && menuBox.x >= 0 && menuBox.x + menuBox.width <= 321).toBeTruthy()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 780 })
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Hasil simpan belum terkonfirmasi')
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ p_service_id: null, p_general_tariff: null, p_active: true, p_model_tariffs: [
    { model_id: first.id, tariff: '125000', confirmed_free: false }, { model_id: second.id, tariff: '190000.25', confirmed_free: false },
  ] })
  await expect(dialog.getByRole('textbox', { name: 'Nama Jasa' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page).toHaveURL(`${path}/${id}`)
  expect(calls[1]).toEqual(calls[0])
  expect(records).toHaveLength(1)
  await expect(page.getByText('Rp. 190.000,25', { exact: true })).toBeVisible()
  await choose(page, page.getByRole('combobox', { name: 'Model kendaraan' }), `${otherBrand.name} ${third.name}`)
  await expect(page.getByText('Harga Perlu Ditetapkan Owner')).toBeVisible()

  await page.getByRole('button', { name: 'Edit Jasa' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Jasa' })
  const existingA = edit.getByRole('group', { name: `${brand.name} ${first.name}` }).getByRole('textbox', { name: 'Tarif Default Model' })
  const existingB = edit.getByRole('group', { name: `${brand.name} ${second.name}` }).getByRole('textbox', { name: 'Tarif Default Model' })
  await expect(existingA).toHaveValue('125.000')
  await expect(existingB).toHaveValue('190.000,25')
  await existingA.fill('135000')
  await edit.getByRole('textbox', { name: 'Tarif Umum' }).fill('80000')
  await edit.getByRole('checkbox', { name: 'Aktifkan jasa' }).uncheck()
  await edit.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page.getByText('Perubahan jasa tersimpan.')).toBeVisible()
  await expect(page.getByText('Nonaktif', { exact: true })).toBeVisible()
  await expect(page.getByText('Rp. 135.000', { exact: true })).toBeVisible()
  await expect(page.getByText('Rp. 190.000,25', { exact: true })).toBeVisible()
  expect(calls).toHaveLength(3)
  expect(calls[2]).toMatchObject({ p_service_id: id, p_expected_version: 1, p_active: false })
})

test('Admin mencari jasa aktif, membaca tarif yang berlaku, dan pulih dari kegagalan baca', async ({ page, context }) => {
  const calls = await stubCatalog(context, [activeFixture, draftFixture], { failList: true })
  await login(page, accounts.admin, path)
  await expect(page.getByText('Sesi tidak berlaku. Masuk kembali untuk melanjutkan.')).toBeVisible()
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.getByRole('link', { name: new RegExp(longName) })).toBeVisible()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 })
    await expectFit(page)
  }
  await page.setViewportSize({ width: 320, height: 780 })
  await expect(page.getByRole('button', { name: 'Tambah Jasa' })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Cari jasa' }).fill('000031')
  await choose(page, page.getByRole('combobox', { name: 'Kategori' }), 'Perawatan')
  await expect(page.getByRole('list', { name: 'Daftar jasa' }).getByText(/1 model · Tarif umum tersedia/)).toBeVisible()
  await page.getByRole('link', { name: new RegExp(longName) }).click()
  await expect(page.getByRole('button', { name: 'Edit Jasa' })).toHaveCount(0)
  await choose(page, page.getByRole('combobox', { name: 'Model kendaraan' }), `${brand.name} ${first.name}`)
  await expect(page.getByRole('status').filter({ hasText: 'Tarif Default Model' })).toHaveText('Rp. 400.000 · Tarif Default Model')
  await choose(page, page.getByRole('combobox', { name: 'Model kendaraan' }), `${otherBrand.name} ${third.name}`)
  await expect(page.getByRole('status').filter({ hasText: 'Tarif umum' })).toHaveText('Rp. 350.000 · Tarif umum')
  for (const width of widths) {
    await page.setViewportSize({ width, height: 780 })
    await expectFit(page)
  }
  await page.goto(`${path}/${draftId}`)
  await expect(page.getByText('Jasa tidak ditemukan')).toBeVisible()
  expect(calls).toHaveLength(0)
})

test('Owner dapat menyimpan draf tanpa harga dan mengaktifkan tarif nol setelah konfirmasi', async ({ page, context }) => {
  const calls = await stubCatalog(context, [])
  await login(page, accounts.owner, path)
  await page.getByRole('button', { name: 'Tambah Jasa' }).click()
  const dialog = page.getByRole('dialog')
  const generalTariff = dialog.getByRole('textbox', { name: 'Tarif Umum' })
  // Titik yang diketik adalah pemisah ribuan, bukan pecahan.
  for (const [typed, shown] of [['350.000', '350.000'], ['1.500.000', '1.500.000'], ['190.000,25', '190.000,25']] as const) {
    await generalTariff.pressSequentially(typed)
    await expect(generalTariff).toHaveValue(shown)
    await generalTariff.press('Tab')
    await expect(generalTariff).toHaveValue(shown)
    await generalTariff.clear()
  }
  await generalTariff.pressSequentially('50000')
  await expect(generalTariff).toHaveValue('50.000')
  await generalTariff.press('Backspace')
  await expect(generalTariff).toHaveValue('5.000')
  await generalTariff.press('Home')
  await generalTariff.press('ArrowRight')
  await generalTariff.press('9')
  await expect(generalTariff).toHaveValue('59.000')
  expect(await generalTariff.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(2)
  await generalTariff.press('ArrowRight')
  await generalTariff.press('Backspace')
  await expect(generalTariff).toHaveValue('5.000')
  await generalTariff.press('Delete')
  await expect(generalTariff).toHaveValue('500')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('Rp. 45.678,90'))
  await generalTariff.selectText()
  await generalTariff.press('Control+v')
  await expect(generalTariff).toHaveValue('45.678,90')
  await generalTariff.press('Tab')
  await expect(generalTariff).toHaveValue('45.678,9')
  await generalTariff.clear()
  await dialog.getByRole('textbox', { name: 'Nama Jasa' }).fill('Jasa pemeriksaan uji')
  await dialog.getByRole('textbox', { name: 'Kategori' }).fill('Pemeriksaan')
  await dialog.getByRole('checkbox', { name: 'Aktifkan jasa' }).check()
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Tetapkan minimal satu tarif')
  expect(calls).toHaveLength(0)
  await dialog.getByRole('checkbox', { name: 'Aktifkan jasa' }).uncheck()
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page.getByText('Nonaktif', { exact: true })).toBeVisible()
  expect(calls[0]).toMatchObject({ p_general_tariff: null, p_general_confirmed_free: false, p_active: false })
  await page.getByRole('button', { name: 'Edit Jasa' }).click()
  await dialog.getByRole('textbox', { name: 'Tarif Umum' }).fill('0')
  await dialog.getByRole('checkbox', { name: 'Aktifkan jasa' }).check()
  const confirmation = dialog.getByRole('checkbox', { name: 'Saya konfirmasi tarif umum gratis' })
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(confirmation).toBeFocused()
  expect(calls).toHaveLength(1)
  await confirmation.check()
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page.getByText('Rp. 0', { exact: true })).toBeVisible()
  expect(calls[1]).toMatchObject({ p_service_id: id, p_general_tariff: '0', p_general_confirmed_free: true, p_active: true })
  await page.getByRole('link', { name: 'Katalog Jasa' }).click()
  await choose(page, page.getByRole('combobox', { name: 'Status' }), 'Nonaktif')
  await expect(page.getByText('Jasa tidak ditemukan')).toBeVisible()
})
