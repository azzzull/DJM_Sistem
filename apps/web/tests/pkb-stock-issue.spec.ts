import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { Issue, NonStockItem, Quote, QuotedLine } from '../src/features/pkb/pkbEstimationApi'
import { target } from '../release/target'
import { pickDate } from './date-picker'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_PKB_STOCK_ISSUE !== 'true', 'Aktifkan fixture 040.')
const replayDeployedBuild = process.env.DJM_SMOKE_DEPLOYED_040 === 'true'
const registeredConfiguration = process.env.DJM_E2E_REGISTERED_CONFIGURATION === 'true' && !replayDeployedBuild
const workshopParts = process.env.DJM_E2E_WORKSHOP_PARTS === 'true' && registeredConfiguration
const completion = process.env.DJM_E2E_PKB_COMPLETION === 'true' && workshopParts
const simpleProcurement = process.env.VITE_DJM_PROCUREMENT_SIMPLE_API === 'true'
if (replayDeployedBuild) test.use({ baseURL: target.origin, serviceWorkers: 'block' })

const id = (number: number) => '04000000-0000-4000-a000-' + String(number).padStart(12, '0')
const pkbId = id(10)
const jobId = id(11)
const serviceId = id(20)
const partId = id(21)
const configId = id(22)
const modelId = id(23)
const sentAt = '2026-11-25T03:00:00Z'
const decisionAt = '2026-11-25T04:00:00Z'
const description = 'Ganti filter dari hasil pengecekan'
const ok = (json: object | null) => ({ status: 200, json })
const product = { id: partId, sku: 'SP-040-P', name: 'Filter Uji', unit: 'pcs', category: 'Mesin', part_number: 'FB-40',
  brand: 'Merek Uji', specification: null, selling_price: 12000, price_status: 'official', master_status: 'active',
  procurement_method: 'stock', available_stock: 7, rack_code: 'R-040', vehicle_models: [] }
const alternate = { ...product, id: id(24), sku: 'SP-040-ALT', brand: 'Merek Alternatif', part_number: 'FB-ALT' }
const configuration = { id: configId, model_id: modelId, brand_id: id(25), brand: 'Pabrikan Uji', model: 'Model Uji',
  year_from: 2019, year_to: 2021, engine_type: 'Mesin Uji', engine_code: null, displacement_cc: 1500,
  transmission: 'automatic', trim: null, generation: null, active: true, catalog_active: true, version: 1 }
const laborPrice = registeredConfiguration ? '83000.00' : '75000.00'
const offerTotal = registeredConfiguration ? '119000.00' : '111000.00'
const offerAmount = registeredConfiguration ? 'Rp. 119.000' : 'Rp. 111.000'

async function choose(page: Page, scope: Locator, label: string, option: string | RegExp) {
  await scope.getByRole(!replayDeployedBuild && (label === 'Jasa yang ditawarkan' || label.startsWith('SKU ')) ? 'button' : 'combobox',
    { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
}

async function checkLayout(page: Page, dialog: Locator) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 720 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(await dialog.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(await dialog.evaluate((node) => node.clientWidth))
  }
  await page.setViewportSize({ width: 320, height: 720 })
}

test('Admin mengutip rekomendasi, mencatat keputusan nyata, mengeluarkan dan menerima retur SKU yang sama', async ({ page, context }) => {
  if (replayDeployedBuild) {
    // This fixture checks deployed assets. Even an unhandled API request must never reach production.
    await context.route('**/*', (route) => {
      const request = route.request()
      return new URL(request.url()).origin === target.origin && ['GET', 'HEAD'].includes(request.method())
        ? route.continue() : route.abort('blockedbyclient')
    })
  }
  const writes: string[] = []
  let quote: Quote | null = null
  let issues: Issue[] = []
  let sequence = 0
  let posted = 0
  let postKey: unknown
  let revision = 1
  let physical = 7
  let finished = false
  let finishPayload: unknown

  const partLine = (): QuotedLine => ({
    id: id(33), kind: 'part', reference_id: partId, label: product.name, qty: '3.000', unit: 'pcs',
    price: '12000.00', amount: '36000.00', sku: product.sku, brand: product.brand, part_number: product.part_number,
    verified_fit: true, decision: null, stock: { physical: '7.000', available: '7.000', rack: 'R-040', revision: '1', issued: '0', remaining: '3.000' },
  })
  const workLine = (): QuotedLine => ({
    id: id(32), kind: 'labor', reference_id: serviceId, label: 'Pasang filter', qty: '1.000', unit: 'jasa',
    price: laborPrice, amount: laborPrice, sku: null, brand: null, part_number: null, verified_fit: false, decision: null, stock: null,
  })
  await stubSupabase(context, {
    apiOrigin: replayDeployedBuild ? target.supabase : undefined,
    inventory(rpc) {
      expect(rpc).toBe('djm_list_inventory_spareparts')
      return ok([{ ...product, vehicle_configurations: [{ ...configuration, verified: true }] }, alternate,
        ...(workshopParts ? [{ ...product, id: id(27), sku: 'SP-042-OLI', name: 'Oli Uji', category: 'Oli Kemasan',
          unit: 'botol', available_stock: 0, specification: '5W-30 API SP 4 L', part_number: null },
        { ...product, id: id(76), sku: 'SP-044-OLI', name: 'Oli Terverifikasi', category: 'Oli Kemasan',
          unit: 'botol', available_stock: 0, specification: '5W-40 API SP 4 L', part_number: null,
          vehicle_configurations: [{ ...configuration, verified: true }] },
        { ...product, id: id(77), sku: 'SP-044-PENDING', name: 'Filter Belum Diperiksa', available_stock: 0 },
        { ...product, id: id(28), sku: 'SP-042-LAIN', vehicle_configurations: [{ ...configuration, id: id(29), verified: true }] }] : [])])
    },
    catalogManagement(rpc, args) {
      if (rpc === 'djm_list_vehicle_configurations') {
        expect(registeredConfiguration).toBe(false)
        expect(args.p_model_id).toBe(modelId)
        return ok([configuration])
      }
      expect(rpc).toBe('djm_list_sparepart_substitutions')
      expect(args).toEqual({ p_part_id: partId, p_configuration_id: configId })
      return ok([alternate])
    },
    servicePricelist(rpc, args) {
      if (rpc === 'djm_list_service_catalog') return ok([{ id: serviceId, code: 'JAS-040', name: 'Pasang filter',
        category: null, active: true, general_tariff: '50000.00', model_count: 1 }])
      expect(rpc).toBe('djm_resolve_service_tariff')
      expect(args).toEqual({ p_service_id: serviceId, p_model_id: modelId,
        ...(registeredConfiguration ? { p_configuration_id: configId } : {}) })
      return ok({ tariff: laborPrice, source: registeredConfiguration ? 'CONFIGURATION_SPECIFIC' : 'MODEL_SPECIFIC' })
    },
    pkb(rpc, args, account) {
      expect(account.role).toBe('admin')
      expect(args.p_pkb_id).toBe(pkbId)
      if (rpc === 'djm_get_service_order') return ok({
        id: pkbId, order_number: 'PKB-QA-040', status: 'diagnosing', checked_in_at: sentAt, customer: 'Pelanggan Uji',
        vehicle: 'Pabrikan Uji Model Uji', plate: 'B 040 QA', complaint: 'Filter bocor', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [],
      })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null,
        custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0,
        custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      const workApproved = quote?.lines[0]?.decision?.outcome === 'approved'
      const onBench = completion && sequence === 2
      const status = finished ? 'completed' : onBench ? 'in_progress' : 'planned'
      const jobVersion = finished ? 5 : onBench ? 4 : quote ? 2 : 1
      if (rpc === 'djm_list_workshop_records') return ok({
        pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobId], records_has_more: false,
        records: [{ id: id(40), source: 'inspection', occurred_at: sentAt, findings: 'Filter bocor saat pengecekan.',
          suspected_components: null, actor_name: 'Admin Uji', mechanics: [], mechanic_name: null, photos: [],
          items: [{ id: jobId, description, needs_estimate: quote === null }] }],
        items: [{ id: jobId, description, status, version: jobVersion, description_editable: !quote,
          start_block: onBench ? null : workApproved ? 'mechanic_required' : 'approval_required', created_at: sentAt,
          started_at: onBench ? decisionAt : null, completed_at: finished ? decisionAt : null, mechanics_ready: onBench,
          mechanics: onBench ? [{ id: id(70), name: 'Mekanik Uji', phone: null, specialization: null, active: true }] : [] }],
      })
      if (rpc === 'djm_get_pkb_estimation') return ok({
        pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26), brand_id: id(25), configuration, can_write: true, jobs: [{
          id: jobId, description, status, version: jobVersion, work_approved: Boolean(workApproved),
          legacy_quote: false, mechanics: [{ name: 'Mekanik Uji' }], quotes: quote ? [quote] : [], issues,
        }],
      })
      writes.push(rpc)
      if (rpc === 'djm_issue_pkb_estimate') {
        expect(args).toMatchObject({ p_job_id: jobId, p_expected_job_version: 1, p_previous_id: null, p_channel: 'whatsapp',
          p_configuration_id: configId, p_lines: [
            { kind: 'labor', ref: serviceId, qty: '1', expected_price: laborPrice },
            { kind: 'part', ref: partId, qty: '3', expected_price: '12000' },
          ] })
        quote = { id: id(31), version: 1, status: 'sent', sent_at: sentAt, channel: 'whatsapp',
          configuration_id: configId, total: offerTotal, lines: [workLine(), partLine()] }
        return ok({ id: quote.id })
      }
      if (rpc === 'djm_record_pkb_estimate_decision') {
        expect(args).toMatchObject({ p_line_id: quote?.lines[sequence]?.id, p_outcome: 'approved', p_channel: 'phone',
          p_confirmed_at: '2026-11-25T04:00:00.000Z', p_evidence_reference: 'Catatan panggilan uji' })
        const line = quote?.lines[sequence++]
        if (!line) throw new Error('Missing approval fixture')
        line.decision = { outcome: 'approved', channel: 'phone', confirmed_at: decisionAt, actor: 'Admin Uji', evidence_reference: 'Catatan panggilan uji' }
        return ok({ id: id(50 + sequence), line_id: line.id })
      }
      if (rpc === 'djm_complete_pkb_job') {
        expect(completion).toBe(true)
        const line = quote?.lines[1]
        if (!line?.stock) throw new Error('Missing completion stock fixture')
        expect(args).toMatchObject({ p_job_id: jobId, p_expected_version: 4, p_estimate_id: quote?.id, p_note: null,
          p_actual: [{ line_id: line.id, qty: '2', stock_revision: '1' }] })
        if (!finished) {
          finishPayload = args
          finished = true
          physical -= 2
          line.stock = { ...line.stock, physical: '5', available: '5', issued: '2', remaining: '1', revision: '2' }
          return { status: 503, json: { message: 'Respons terputus' } }
        }
        expect(args).toEqual(finishPayload)
        return ok({ pkb_id: pkbId, job_id: jobId, status: 'completed', version: 5 })
      }
      expect(rpc).toBe('djm_post_pkb_stock')
      expect(args.p_line_id).toBe(id(33))
      expect(args).not.toHaveProperty('p_sparepart_id')
      const line = quote?.lines[1]
      if (!line?.stock) throw new Error('Missing stock fixture')
      if (!args.p_original_issue_id) {
        expect(args).toMatchObject({ p_original_issue_id: null, p_quantity: '2', p_stock_revision: '1' })
        if (++posted === 1) {
          postKey = args.p_request_key
          physical -= 2
          revision += 1
          issues = [{ id: id(60), line_id: line.id, unit: 'pcs', sku: product.sku, label: product.name,
            qty: '2.000', returnable: '2.000', at: decisionAt, actor: 'Admin Uji', stock_revision: String(revision), returns: [] }]
          line.stock = { ...line.stock, physical: String(physical), available: String(physical), revision: String(revision),
            issued: '2.000', remaining: '1.000' }
          return { status: 503, json: { message: 'Respons belum diterima' } }
        }
        expect(args.p_request_key).toBe(postKey)
        return ok({ id: id(60), movement_id: id(61) })
      }
      expect(args).toMatchObject({ p_original_issue_id: id(60), p_quantity: '1', p_stock_revision: '2', p_note: 'Utuh diterima' })
      const issue = issues[0]!
      physical += 1
      revision += 1
      issue.stock_revision = String(revision)
      issue.returnable = '1.000'
      issue.returns.push({ id: id(62), at: decisionAt, qty: '1.000', actor: 'Admin Uji', note: 'Utuh diterima' })
      line.stock = { ...line.stock, physical: String(physical), available: String(physical), revision: String(revision),
        issued: '1.000', remaining: '2.000' }
      return ok({ id: id(62), movement_id: id(63) })
    },
  })

  await page.setViewportSize({ width: 320, height: 720 })
  await login(page, accounts.admin, '/servis/' + pkbId)
  await expect(page.getByRole('region', { name: 'Riwayat' })).toContainText(description)
  const region = page.getByRole('region', { name: 'Penawaran', exact: true })
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  const partList = offer.getByRole('list', { name: 'Katalog sparepart' })
  const addPart = (sku: string) => partList.getByRole('listitem').filter({ hasText: sku }).getByRole('button', { name: /^Tambah/ }).click()
  await offer.getByRole('button', { name: /^Pilih Pasang filter/ }).click()
  await expect(offer.getByText(registeredConfiguration ? 'Rp. 83.000 · Tarif Khusus Konfigurasi' : 'Rp. 75.000 · Tarif model')).toBeVisible()
  await offer.getByRole('tab', { name: 'Sparepart' }).click()
  const search = offer.getByRole('searchbox', { name: 'Cari' })
  if (workshopParts) {
    await expect(partList.getByRole('listitem').filter({ hasText: 'SP-044-OLI' })).toContainText('Kecocokan terverifikasi')
    await expect(partList.getByText(/SP-040-ALT|SP-044-PENDING/)).toHaveCount(0)
    await search.fill('SP-042-LAIN')
    await expect(partList.getByRole('button', { name: /^Tambah/ })).toHaveCount(0)
    await offer.getByRole('checkbox', { name: /Tampilkan juga SKU/ }).check()
    await expect(partList.getByRole('button', { name: /^Tambah/ })).toHaveCount(0)
    await search.fill('5W-30 API SP 4 L')
    await expect(partList.getByRole('button', { name: /^Tambah/ })).toHaveCount(0)
    await search.fill('SP-044-PENDING')
    await expect(partList.getByRole('listitem').filter({ hasText: 'SP-044-PENDING' })).toContainText('Kecocokan belum terverifikasi')
    await checkLayout(page, offer)
    await addPart('SP-044-PENDING')
    await offer.getByRole('textbox', { name: 'Jumlah 1', exact: true }).fill('2')
    const shortcut = offer.getByRole('link', { name: 'Ajukan pembelian SKU ini' })
    await expect(shortcut).toHaveAttribute('href', `/pengadaan/baru?sku=${id(77)}&qty=2&pkb=PKB-QA-040`)
    await choose(page, offer, 'Kanal penyampaian', 'WhatsApp')
    if (!completion) await offer.getByRole('checkbox', { name: /sudah disampaikan kepada pelanggan/ }).check()
    const confirmation = offer.getByRole('checkbox', { name: /memeriksa kecocokan SKU/ })
    await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
    await expect(offer.getByRole('alert')).toContainText('Konfirmasi kecocokan')
    expect(writes).toHaveLength(0)
    await confirmation.check()
    await offer.getByRole('button', { name: 'Hapus sparepart 1' }).click()
    await search.fill('SP-040-P')
  }
  if (registeredConfiguration) {
    await expect(offer.getByRole('combobox', { name: 'Konfigurasi kendaraan' })).toHaveCount(0)
    await expect(offer.getByText(/Mesin Uji.*Otomatis/).first()).toBeVisible()
  } else {
    await choose(page, offer, 'Konfigurasi kendaraan', /Otomatis/)
    await offer.getByRole('checkbox', { name: /memeriksa konfigurasi kendaraan/ }).check()
  }
  await search.fill('SP-040-P')
  await addPart('SP-040-P')
  await expect(offer.getByRole('article', { name: 'Pratinjau penawaran' })).toContainText('SP-040-P')
  await offer.getByRole('textbox', { name: 'Jumlah 1', exact: true }).fill('3')
  await expect(offer.getByRole('status').filter({ hasText: 'Total estimasi' })).toContainText(offerAmount)
  await choose(page, offer, 'Kanal penyampaian', 'WhatsApp')
  if (completion) await expect(offer.getByRole('checkbox', { name: /sudah disampaikan kepada pelanggan/ })).toHaveCount(0)
  else if (!(await offer.getByRole('checkbox', { name: /sudah disampaikan kepada pelanggan/ }).isChecked())) {
    await offer.getByRole('checkbox', { name: /sudah disampaikan kepada pelanggan/ }).check()
  }
  await checkLayout(page, offer)
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(region.getByRole('article', { name: 'Lembar penawaran' })).toContainText(offerAmount)
  await expect(region.getByRole('button', { name: 'Keluarkan Sparepart' })).toHaveCount(0)

  await region.getByRole('button', { name: 'Pelanggan Menyetujui Penawaran' }).first().click()
  const decision = page.getByRole('dialog', { name: 'Catat Keputusan Pelanggan' })
  await expect(decision.getByRole('checkbox')).toHaveCount(2)
  await expect(decision.getByRole('status')).toContainText('2 disetujui · 0 ditolak')
  await choose(page, decision, 'Kanal konfirmasi', 'Telepon')
  const when = await pickDate(page, decision.getByRole('button', { name: 'Waktu konfirmasi (WIB)' }), '2026-11-25', 'Pilih tanggal dan waktu')
  await when.getByRole('textbox', { name: 'Jam (00–23)' }).fill('11')
  await when.getByRole('textbox', { name: 'Menit (00–59)' }).fill('00')
  await when.getByRole('button', { name: 'Terapkan' }).click()
  await decision.getByLabel('Rujukan bukti').fill('Catatan panggilan uji')
  expect(await decision.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
  await decision.getByRole('button', { name: 'Simpan 2 Keputusan' }).click()
  await expect(decision).toBeHidden()
  for (const item of ['Pasang filter', 'SP-040-P']) {
    await expect(region.getByRole('listitem').filter({ hasText: item }).last()).toContainText('Disetujui')
  }
  expect(physical).toBe(7)
  if (completion) {
    await expect(region.getByRole('button', { name: 'Keluarkan Sparepart', exact: true })).toBeHidden()
    await page.getByRole('button', { name: 'Selesaikan Pekerjaan', exact: true }).first().click()
    const finish = page.getByRole('dialog', { name: 'Selesaikan Pekerjaan' })
    const actual = finish.getByRole('textbox', { name: 'Jumlah terpakai (pcs)', exact: true })
    await expect(actual).toHaveValue('3')
    await expect(finish.getByRole('checkbox')).toHaveCount(0)
    await actual.fill('4')
    await finish.getByRole('button', { name: 'Selesaikan dan Catat Pemakaian' }).click()
    await expect(finish.getByRole('alert')).toContainText('jumlah melebihi')
    expect(writes).not.toContain('djm_complete_pkb_job')
    await actual.fill('2')
    await checkLayout(page, finish)
    await finish.getByRole('button', { name: 'Selesaikan dan Catat Pemakaian' }).click()
    await expect(finish.getByRole('alert')).toContainText('Hasil simpan belum terkonfirmasi')
    await finish.getByRole('button', { name: 'Coba lagi' }).click()
    await expect(finish).toBeHidden()
    await expect(region.getByText('Keluar bersih 2 pcs', { exact: true })).toBeVisible()
    expect(writes).toEqual(['djm_issue_pkb_estimate', 'djm_record_pkb_estimate_decision', 'djm_record_pkb_estimate_decision',
      'djm_complete_pkb_job', 'djm_complete_pkb_job'])
    expect(physical).toBe(5)
    return
  }
  await region.getByRole('button', { name: 'Keluarkan Sparepart', exact: true }).click()
  const issue = page.getByRole('dialog', { name: 'Keluarkan Sparepart' })
  await expect(issue).toContainText('R-040')
  await expect(issue).toContainText('Mekanik Uji')
  await expect(issue).toContainText('SP-040-P · Filter Uji · Merek Uji · FB-40')
  expect(await issue.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
  await issue.getByRole('textbox', { name: 'Jumlah dikeluarkan', exact: true }).fill('2')
  await issue.getByRole('button', { name: 'Konfirmasi Barang Keluar' }).click()
  await expect(issue.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
  await issue.getByRole('button', { name: 'Konfirmasi Barang Keluar' }).click()
  await expect(region.getByText(/Keluar bersih 2 pcs · Sisa 1 pcs/)).toBeVisible()
  expect(physical).toBe(5)

  await region.getByText('Riwayat barang keluar dan retur').click()
  await region.getByRole('button', { name: 'Catat Retur', exact: true }).click()
  const returning = page.getByRole('dialog', { name: 'Retur Sparepart PKB' })
  await returning.getByRole('textbox', { name: 'Jumlah dikembalikan', exact: true }).fill('1')
  await returning.getByLabel('Kondisi barang yang diterima').fill('Utuh diterima')
  await returning.getByRole('checkbox', { name: /belum dipakai dan sudah diterima/ }).check()
  await returning.getByRole('button', { name: 'Catat Retur Aktual' }).click()
  await expect(region.getByText(/Keluar bersih 1 pcs · Sisa 2 pcs/)).toBeVisible()
  expect(writes).toEqual(['djm_issue_pkb_estimate', 'djm_record_pkb_estimate_decision', 'djm_record_pkb_estimate_decision',
    'djm_post_pkb_stock', 'djm_post_pkb_stock', 'djm_post_pkb_stock'])
  expect(physical).toBe(6)
})

test('Owner mengotorisasi barang non-stok dan mengutip UUID yang sama', async ({ page, context }) => {
  test.skip(process.env.DJM_E2E_PHASE_A !== 'true', 'Aktifkan fixture Phase A.')
  const item: NonStockItem = { id: id(90), label: 'Klip pintu khusus', qty: '2.000', unit: 'pcs', version: 1,
    state: 'proposed', selling_price: null, budget: null, refund: null, unit_cost: null, seller: null,
    purchase_date: null, purchase_reference: null, audit: [] }
  let created = false
  let quoted = false
  await stubSupabase(context, {
    inventory: () => ok([]), servicePricelist: () => ok([]),
    pkb(rpc, args, account) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-044', status: 'diagnosing',
        checked_in_at: sentAt, customer: 'Pelanggan Uji', vehicle: 'Model Uji', plate: 'B 044 QA', complaint: 'Klip pintu',
        note: null, handover_requested: false, odometer_km: 41000, entrusted_items: [], created_by_name: 'Owner Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null,
        custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0,
        custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({
        pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobId], records_has_more: false,
        records: [{ id: id(40), source: 'inspection', occurred_at: sentAt, findings: 'Klip pintu patah.',
          suspected_components: null, actor_name: 'Admin Uji', mechanics: [], mechanic_name: null, photos: [],
          items: [{ id: jobId, description, needs_estimate: true }] }],
        items: [{ id: jobId, description, status: 'planned', version: 1, description_editable: true,
          start_block: 'approval_required', created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }],
      })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26),
        brand_id: id(25), configuration, can_write: true, jobs: [{ id: jobId, description, status: 'planned', version: 1,
          work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: created ? [item] : [] }] })
      if (rpc === 'djm_save_pkb_non_stock' && args.p_action === 'add') {
        expect(account.role).toBe('admin')
        expect(args).toMatchObject({ p_job_id: jobId, p_id: null, p_data: { label: item.label, unit: item.unit, qty: '2' } })
        created = true
        return ok({ id: item.id })
      }
      if (rpc === 'djm_save_pkb_non_stock') {
        expect(account.role).toBe('owner')
        expect(args).toMatchObject({ p_job_id: jobId, p_id: item.id, p_version: 1, p_action: 'authorize',
          p_data: simpleProcurement ? { selling_price: '22000' } : { selling_price: '22000', budget: '30000' } })
        Object.assign(item, { state: 'authorized', version: 2, selling_price: '22000.00', budget: simpleProcurement ? null : '30000.00' })
        return ok({ id: item.id })
      }
      if (rpc === 'djm_issue_pkb_estimate') {
        expect(args.p_lines).toEqual([{ kind: 'non_stock', ref: item.id, qty: '2.000', expected_price: '22000.00' }])
        quoted = true
        return ok({ id: id(91) })
      }
      return ok(null)
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const region = page.getByRole('region', { name: 'Penawaran', exact: true })
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const add = page.getByRole('form', { name: 'Buat Penawaran' })
  await add.getByRole('tab', { name: 'Non-stok' }).click()
  await add.getByRole('button', { name: 'Tambah Barang Non-Stok' }).click()
  await add.getByLabel('Nama barang').fill(item.label)
  await add.getByRole('textbox', { name: 'Satuan', exact: true }).fill(item.unit)
  await add.getByRole('textbox', { name: 'Jumlah', exact: true }).fill('2')
  await checkLayout(page, add)
  await add.getByRole('button', { name: /^(Usulkan ke Owner|Simpan Barang)$/ }).click()
  await logout(page)
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const accTitle = simpleProcurement ? 'ACC Harga Jual' : 'ACC Harga dan Pembelian'
  await region.getByRole('button', { name: accTitle }).click()
  const acc = page.getByRole('dialog', { name: accTitle })
  await acc.getByLabel('Harga jual per satuan').pressSequentially('22000')
  if (!simpleProcurement) await acc.getByLabel('Batas anggaran pembelian').pressSequentially('30000')
  await acc.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(region.getByText(/Otomatis masuk saat penawaran disusun/)).toBeVisible()
  await expect(region.getByRole('button', { name: 'Catat Pembelian Non-Stok' })).toHaveCount(0)
  await logout(page)
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const quote = page.getByRole('form', { name: 'Buat Penawaran' })
  await quote.getByRole('tab', { name: 'Non-stok' }).click()
  await quote.getByRole('checkbox', { name: /Klip pintu khusus/ }).check()
  await expect(quote.getByRole('status').filter({ hasText: 'Total estimasi' })).toContainText('Rp. 44.000')
  await choose(page, quote, 'Kanal penyampaian', 'WhatsApp')
  await quote.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(quote).toBeHidden()
  expect(quoted).toBe(true)
})
