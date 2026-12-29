import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (n: number) => `07100000-0000-4000-a000-${String(n).padStart(12, '0')}`
const pkbId = id(10)
const jobId = id(11)
const at = '2026-12-29T03:00:00Z'
const ok = (json: object | null) => ({ status: 200, json })
const master = { id: id(20), code: 'JAS-1', name: 'Ganti oli', category: 'Mesin', active: true, general_tariff: '50000.00', model_count: 0, master_status: 'active' }

test('Jasa di luar Master diketik di penawaran, harganya bisa diganti, lalu ikut ditawarkan', async ({ page, context }) => {
  const manual = { ...master, id: id(21), code: 'JAS-2', name: 'Las knalpot', category: null, general_tariff: '150000.00', master_status: 'pending' }
  const saves: Record<string, unknown>[] = []
  const issued: Record<string, unknown>[] = []
  let resolved = ''
  await stubSupabase(context, {
    inventory: () => ok([]), catalogManagement: () => ok([]),
    servicePricelist(rpc, args) {
      if (rpc === 'djm_list_service_catalog') return ok([master])
      return ok({ tariff: args.p_service_id === manual.id ? resolved : '50000.00', source: 'GENERAL' })
    },
    pkb(rpc, args) {
      if (rpc === 'djm_save_pkb_service') {
        saves.push(args)
        if (saves.length === 1) return { status: 409, json: { code: '23505', message: 'x' } }
        resolved = `${String(args.p_price)}.00`
        return ok({ ...manual, general_tariff: resolved })
      }
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-071', status: 'diagnosing', checked_in_at: at,
        customer: 'Pelanggan Uji', vehicle: 'Mobil Uji', plate: 'B 71 QA', complaint: 'Knalpot bocor', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobId], records_has_more: false,
        records: [], items: [{ id: jobId, description: 'Knalpot', status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: at, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: id(23), year: 2020, vehicle_id: id(26), brand_id: id(25), configuration: null, can_write: true,
        jobs: [{ id: jobId, description: 'Knalpot', status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: [] }] })
      if (rpc === 'djm_issue_pkb_estimate') { issued.push(args); return ok({ id: id(50) }) }
      return ok(null)
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await offer.getByRole('button', { name: 'Ketik Jasa Manual' }).click()
  const form = offer.getByRole('group', { name: 'Jasa di luar Master' })
  await form.getByRole('button', { name: 'Simpan Jasa' }).click()
  await expect(form.getByRole('alert')).toHaveText('Isi nama jasa.')
  await form.getByLabel('Nama jasa').fill('Las knalpot')
  await form.getByLabel('Harga jasa').fill('150000')
  await form.getByRole('button', { name: 'Simpan Jasa' }).click()
  await expect(form.getByRole('alert')).toContainText('sudah ada di Master Jasa')
  // Enter menyimpan jasa, bukan mengirim penawaran.
  await form.getByLabel('Harga jasa').press('Enter')
  await expect(form).toBeHidden()
  expect(issued).toHaveLength(0)
  const preview = offer.getByRole('group', { name: 'Isi penawaran Knalpot' }).first()
  await expect(preview).toContainText('Rp. 150.000')
  await offer.getByRole('button', { name: 'Ubah harga Las knalpot' }).click()
  const change = offer.getByRole('group', { name: 'Ubah harga jasa' })
  await expect(change.getByLabel('Nama jasa')).toHaveAttribute('readonly', '')
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await offer.screenshot({ path: test.info().outputPath('ubah-harga.png') })
  await change.getByLabel('Harga jasa').fill('175000')
  await change.getByRole('button', { name: 'Simpan Jasa' }).click()
  await expect(preview).toContainText('Rp. 175.000')
  await offer.getByRole('combobox', { name: 'Kanal penyampaian' }).click()
  await page.getByRole('option', { name: 'WhatsApp' }).click()
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(offer).toBeHidden()
  expect(saves.map(({ p_pkb_id: pkb, p_name: name, p_price: price }) => [pkb, name, price])).toEqual([
    [pkbId, 'Las knalpot', '150000'], [pkbId, 'Las knalpot', '150000'], [pkbId, 'Las knalpot', '175000']])
  expect(issued[0]).toMatchObject({ p_lines: [{ kind: 'labor', ref: manual.id, qty: '1', expected_price: '175000.00' }] })
})

for (const accept of [true, false]) test(`Owner memutuskan jasa dari PKB: ${accept ? 'masuk Master' : 'khusus PKB itu'}`, async ({ page, context }) => {
  let status = 'pending'
  const reviews: Record<string, unknown>[] = []
  await stubSupabase(context, {
    catalog: () => ok([]), catalogManagement: () => ok([]), servicePricelist: () => ok({ ...master, name: 'Las knalpot', category: null, notes: null, edit_version: status === 'pending' ? 2 : 3,
      model_tariffs: [], configuration_tariffs: [], master_status: status }),
  })
  await context.route('**/rpc/djm_review_pkb_service', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    reviews.push(route.request().postDataJSON())
    status = accept ? 'active' : 'pkb_only'
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { ...master, name: 'Las knalpot', master_status: status } })
  })
  await login(page, accounts.owner, `/lainnya/master-data/jasa-servis/${master.id}`)
  const section = page.getByRole('heading', { name: 'Konfirmasi Jasa Baru' })
  await expect(section).toBeVisible()
  await page.getByRole('button', { name: accept ? 'Masukkan ke Master Jasa' : 'Khusus PKB Itu Saja' }).click()
  await expect(section).toHaveCount(0)
  await expect(page.getByText(accept ? 'Jasa masuk ke Master Jasa.' : 'Jasa tetap khusus PKB asalnya.')).toBeVisible()
  expect(reviews).toHaveLength(1)
  expect(reviews[0]).toMatchObject({ p_service_id: master.id, p_expected_version: 2, p_accept: accept })
})
