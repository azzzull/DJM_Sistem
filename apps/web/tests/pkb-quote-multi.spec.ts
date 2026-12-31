import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

const id = (number: number) => '04100000-0000-4000-a000-' + String(number).padStart(12, '0')
const pkbId = id(10)
const jobA = id(11)
const jobB = id(12)
const serviceId = id(20)
const partId = id(21)
const configId = id(22)
const modelId = id(23)
const sentAt = '2026-11-25T03:00:00Z'
const ok = (json: object | null) => ({ status: 200, json })
const configuration = { id: configId, model_id: modelId, brand_id: id(25), brand: 'Pabrikan Uji', model: 'Model Uji',
  year_from: 2019, year_to: 2021, engine_type: 'Mesin Uji', engine_code: null, displacement_cc: 1500,
  transmission: 'automatic', trim: null, generation: null, active: true, catalog_active: true, version: 1 }
const product = { id: partId, sku: 'SP-MULTI', name: 'Filter Uji', unit: 'pcs', category: 'Mesin', part_number: 'FB-41',
  brand: 'Merek Uji', specification: null, selling_price: 12000, price_status: 'official', master_status: 'active',
  procurement_method: 'stock', available_stock: 9, rack_code: 'R-041', vehicle_models: [],
  vehicle_configurations: [{ ...configuration, verified: true }] }

async function choose(page: Page, scope: Locator, label: string, option: string | RegExp) {
  await scope.getByRole(label === 'Jasa yang ditawarkan' || label.startsWith('SKU ') ? 'button' : 'combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
}

test('Satu penawaran memuat beberapa pekerjaan dan tersimpan per pekerjaan', async ({ page, context }) => {
  const issued: Record<string, unknown>[] = []
  const jobs = [{ id: jobA, description: 'Ganti filter oli' }, { id: jobB, description: 'Servis rem' }]
  await stubSupabase(context, {
    inventory: () => ok([product]), catalogManagement: () => ok([]),
    servicePricelist(rpc) {
      if (rpc === 'djm_list_service_catalog') return ok([{ id: serviceId, code: 'JAS-041', name: 'Pasang filter', category: null, active: true, general_tariff: '50000.00', model_count: 0 }])
      return ok({ tariff: '50000.00', source: 'GENERAL' })
    },
    pkb(rpc, args) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-041', status: 'diagnosing', checked_in_at: sentAt,
        customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 041 QA', complaint: 'Servis', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA, jobB], records_has_more: false,
        records: [], items: jobs.map((job) => ({ ...job, status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] })) })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26), brand_id: id(25), configuration, can_write: true,
        jobs: jobs.map((job) => ({ ...job, status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: [] })) })
      if (rpc === 'djm_issue_pkb_estimate') { issued.push(args); return ok({ id: id(50 + issued.length) }) }
      return ok(null)
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await expect(offer.getByRole('checkbox', { name: 'Ikutkan Ganti filter oli' })).toBeChecked()
  await expect(offer.getByRole('checkbox', { name: 'Ikutkan Servis rem' })).toBeChecked()
  await offer.getByRole('button', { name: /^Pilih Pasang filter/ }).click()
  await offer.getByRole('tab', { name: 'Sparepart' }).click()
  await offer.getByRole('button', { name: 'Tambah Filter Uji' }).click()
  await offer.getByRole('textbox', { name: 'Jumlah 1', exact: true }).fill('2')
  await offer.getByRole('button', { name: 'Servis rem', exact: true }).click()
  await offer.getByRole('tab', { name: 'Jasa' }).click()
  await offer.getByRole('button', { name: /^Pilih Pasang filter/ }).click()
  await choose(page, offer, 'Kanal penyampaian', 'WhatsApp')
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(offer).toBeHidden()
  expect(issued).toHaveLength(2)
  expect(issued[0]).toMatchObject({ p_job_id: jobA, p_channel: 'whatsapp', p_lines: [
    { kind: 'labor', ref: serviceId, qty: '1', expected_price: '50000.00' }, { kind: 'part', ref: partId, qty: '2', expected_price: '12000' }] })
  expect(issued[1]).toMatchObject({ p_job_id: jobB, p_lines: [{ kind: 'labor', ref: serviceId, qty: '1', expected_price: '50000.00' }] })
  expect(issued[0]?.p_request_key).not.toBe(issued[1]?.p_request_key)
})

test('Kegagalan di pekerjaan kedua melaporkan yang sudah tersimpan', async ({ page, context }) => {
  const issued: Record<string, unknown>[] = []
  await stubSupabase(context, {
    inventory: () => ok([product]), catalogManagement: () => ok([]),
    servicePricelist(rpc) {
      if (rpc === 'djm_list_service_catalog') return ok([{ id: serviceId, code: 'JAS-041', name: 'Pasang filter', category: null, active: true, general_tariff: '50000.00', model_count: 0 }])
      return ok({ tariff: '50000.00', source: 'GENERAL' })
    },
    pkb(rpc, args) {
      if (rpc === 'djm_submit_pkb_quote_review') return ok({ id: id(70) })
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-041', status: 'diagnosing', checked_in_at: sentAt,
        customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 041 QA', complaint: 'Servis', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      const list = [{ id: jobA, description: 'Ganti filter oli' }, { id: jobB, description: 'Servis rem' }]
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA, jobB], records_has_more: false,
        records: [], items: list.map((job) => ({ ...job, status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] })) })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26), brand_id: id(25), configuration, can_write: true,
        jobs: list.map((job) => ({ ...job, status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: [] })) })
      if (rpc === 'djm_issue_pkb_estimate') {
        issued.push(args)
        return args.p_job_id === jobB ? { status: 409, json: { message: 'Versi pekerjaan berubah' } } : ok({ id: id(60) })
      }
      return ok(null)
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await offer.getByRole('button', { name: /^Pilih Pasang filter/ }).click()
  await offer.getByRole('button', { name: 'Servis rem', exact: true }).click()
  await offer.getByRole('button', { name: /^Pilih Pasang filter/ }).click()
  await choose(page, offer, 'Kanal penyampaian', 'WhatsApp')
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(offer).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: 'Penawaran diajukan ke Owner untuk disetujui.' })).toContainText('Gagal untuk Servis rem')
  expect(issued).toHaveLength(2)
})

test('Menambah barang non-stok tidak membuang draf penawaran dan PKB dimuat ulang setelah kembali', async ({ page, context }) => {
  const added: Record<string, unknown>[] = []
  let loads = 0
  await stubSupabase(context, {
    inventory: () => ok([product]), catalogManagement: () => ok([]),
    servicePricelist: (rpc) => rpc === 'djm_list_service_catalog' ? ok([]) : ok({ tariff: null, source: 'UNAVAILABLE' }),
    pkb(rpc, args) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-041', status: 'diagnosing', checked_in_at: sentAt,
        customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 041 QA', complaint: 'Servis', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA], records_has_more: false,
        records: [], items: [{ id: jobA, description: 'Ganti filter oli', status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_save_pkb_non_stock') { added.push(args); return ok({ id: id(80) }) }
      if (rpc === 'djm_get_pkb_estimation') {
        loads += 1
        return ok({ pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26), brand_id: id(25), configuration, can_write: true,
          jobs: [{ id: jobA, description: 'Ganti filter oli', status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [],
            non_stock_items: added.length ? [{ id: id(80), label: 'Karet pintu', qty: '1.000', unit: 'pcs', version: 1, state: 'authorized', selling_price: '25000.00',
              proposed_price: '25000.00', budget: null, unit_cost: null, refund: null, seller: null, purchase_date: null, purchase_reference: null, audit: [] }] : [] }] })
      }
      return ok(null)
    },
  })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await offer.getByRole('tab', { name: 'Sparepart' }).click()
  await offer.getByRole('button', { name: 'Tambah Filter Uji' }).click()
  await offer.getByRole('textbox', { name: 'Jumlah 1', exact: true }).fill('3')
  await offer.getByRole('tab', { name: 'Non-stok' }).click()
  await offer.getByRole('button', { name: 'Tambah Barang Non-Stok' }).click()
  await offer.getByLabel(/^Nama barang/).fill('Karet pintu')
  await offer.getByLabel(/^Harga jual per satuan/).fill('25000')
  await offer.getByRole('button', { name: 'Simpan Barang' }).click()
  await expect(offer.getByText('Barang non-stok ditambahkan dan masuk ke penawaran ini.')).toBeVisible()
  expect(added).toHaveLength(1)
  const draft = offer.getByRole('group', { name: 'Isi penawaran Ganti filter oli', exact: true }).first()
  await expect(draft).toContainText('Karet pintu')
  await expect(offer.getByRole('textbox', { name: 'Jumlah 1', exact: true })).toHaveValue('3')
  const before = loads
  await page.goBack()
  await expect(offer).toBeHidden()
  await expect.poll(() => loads).toBeGreaterThan(before)
  await expect(page.getByText('Karet pintu').first()).toBeVisible()
})

test('Barang dari Daftar Harga masuk ke penawaran tanpa menghapus draf; usulan Admin menunggu Owner', async ({ page, context }) => {
  const issued: Record<string, unknown>[] = []
  let role = 'admin'
  const bearing = { ...product, id: id(31), sku: 'SP-HARGA', name: 'BEARING', part_number: '51720-02000', selling_price: 900000, available_stock: 0, vehicle_configurations: [] }
  const jobs = [{ id: jobA, description: 'Ganti filter oli' }]
  await stubSupabase(context, {
    inventory: (rpc) => rpc === 'djm_get_inventory_sparepart' ? ok({ ...bearing, suppliers: [], unit_cost: null, margin_amount: null, price_version: 1 }) : ok([product]),
    priceList: (rpc) => rpc === 'djm_add_price_list_item_to_master' ? ok({ id: bearing.id, sku: bearing.sku, master_status: role === 'owner' ? 'active' : 'pending' })
      : ok({ total: 1, items: [{ id: id(500), brand: 'HMID', part_number: '51720-02000', name: 'BEARING', category: null, reference_numbers: null, fitment: null,
        price: 771561, price_date: '2026-03-04', replaced: false, master: null }] }), catalogManagement: () => ok([]),
    servicePricelist(rpc) {
      if (rpc === 'djm_list_service_catalog') return ok([{ id: serviceId, code: 'JAS-041', name: 'Pasang filter', category: null, active: true, general_tariff: '50000.00', model_count: 0 }])
      return ok({ tariff: '50000.00', source: 'GENERAL' })
    },
    pkb(rpc, args) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-041', status: 'diagnosing', checked_in_at: sentAt,
        customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 041 QA', complaint: 'Servis', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA, jobB], records_has_more: false,
        records: [], items: jobs.map((job) => ({ ...job, status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] })) })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26), brand_id: id(25), configuration, can_write: true,
        jobs: jobs.map((job) => ({ ...job, status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: [] })) })
      if (rpc === 'djm_issue_pkb_estimate') { issued.push(args); return ok({ id: id(50 + issued.length) }) }
      return ok(null)
    },
  })
  const open = async (account: typeof accounts.owner | typeof accounts.admin) => {
    role = account.role
    await login(page, account, `/servis/${pkbId}`)
    await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
    const offer = page.getByRole('form', { name: 'Buat Penawaran' })
    await offer.getByRole('button', { name: /^Pilih Pasang filter/ }).click()
    await offer.getByRole('tab', { name: 'Sparepart' }).click()
    await offer.getByRole('searchbox', { name: 'Cari' }).fill('51720')
    await offer.getByRole('button', { name: 'Masukkan 51720-02000 ke Master' }).click()
    return offer
  }
  let offer = await open(accounts.admin)
  await offer.getByRole('button', { name: 'Ajukan ke Owner' }).click()
  await expect(offer.getByText('SP-HARGA diajukan ke Owner.', { exact: false })).toBeVisible()
  await offer.getByRole('button', { name: '+ Tambah Sparepart Baru' }).click()
  const fresh = offer.getByRole('group', { name: 'Sparepart baru' })
  await expect(fresh.getByLabel('Nama barang')).toHaveValue('51720')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await offer.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await fresh.getByRole('button', { name: 'Batal' }).click()
  await logout(page)

  offer = await open(accounts.owner)
  await offer.getByLabel(/^Harga jual/).fill('900000')
  await offer.getByRole('button', { name: 'Simpan ke Master' }).click()
  const paper = offer.getByRole('article', { name: 'Pratinjau penawaran' })
  await expect(paper).toContainText('51720-02000 · SP-HARGA')
  await expect(paper).toContainText('Pasang filter')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await paper.getByRole('checkbox', { name: /memeriksa kecocokan SKU/ }).check()
  await choose(page, offer, 'Kanal penyampaian', 'WhatsApp')
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect.poll(() => issued.length).toBe(1)
  expect(issued[0]).toMatchObject({ p_lines: [{ kind: 'labor', ref: serviceId }, { kind: 'part', ref: bearing.id, qty: '1', expected_price: '900000' }] })
})

test('Sparepart bisa diganti ke yang lebih murah atau diketik manual, dan tulisan mekanik tinggal diisi harga', async ({ page, context }) => {
  const added: Record<string, unknown>[] = []
  const issued: Record<string, unknown>[] = []
  const searched: unknown[] = []
  const barang = id(30)
  const variant = (number: number, brand: string, price: number, extra = {}) => ({ ...product, id: id(number), sku: 'SP-' + brand, brand, series: null,
    display_name: 'Filter Uji - ' + brand, product_id: barang, selling_price: price, vehicle_configurations: [], ...extra })
  const other = (values: Record<string, unknown>) => ({ qty: '1.000', unit: 'pcs', version: 1, state: 'authorized', proposed_price: null,
    budget: null, unit_cost: null, refund: null, seller: null, purchase_date: null, purchase_reference: null, audit: [], ...values })
  await stubSupabase(context, {
    inventory: () => ok([variant(21, 'Original', 120000, { part_number: '51720-02000HMI', vehicle_configurations: [{ ...configuration, verified: true }] }),
      variant(31, 'OEM', 80000), variant(32, 'KW', 45000),
      variant(33, 'Mobil Lain', 1000, { vehicle_configurations: [{ ...configuration, id: id(29), verified: true }] }),
      { ...variant(34, 'Beda Barang', 500), product_id: id(35) }]),
    catalogManagement: () => ok([]),
    priceList: (_rpc, args) => { searched.push(args.p_query); return ok({ total: 0, items: [] }) },
    servicePricelist: (rpc) => rpc === 'djm_list_service_catalog' ? ok([{ id: serviceId, code: 'JAS-041', name: 'Pasang filter', category: null,
      active: true, general_tariff: '50000.00', model_count: 0 }]) : ok({ tariff: '50000.00', source: 'GENERAL' }),
    pkb(rpc, args) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-041', status: 'diagnosing', checked_in_at: sentAt,
        customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 041 QA', complaint: 'Servis', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA], records_has_more: false,
        records: [], items: [{ id: jobA, description: 'Ganti filter oli', status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_list_workshop_plans') return ok([{ job_id: jobA, record_id: id(60), source: 'inspection', recorded_at: sentAt, finding: null, summary: null,
        service: { id: serviceId, code: 'JAS-041', name: 'Pasang filter', category: null },
        parts: [{ sparepart_id: partId, sku: 'SP-Original', name: 'Filter Uji', unit: 'pcs', qty: '2.000' },
          { sparepart_id: null, sku: null, name: 'Karet Pintu', unit: null, qty: '1.000' }] }])
      if (rpc === 'djm_save_pkb_non_stock') { added.push(args); return ok({ id: id(79 + added.length) }) }
      if (rpc === 'djm_issue_pkb_estimate') { issued.push(args); return ok({ id: id(60) }) }
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: modelId, year: 2020, vehicle_id: id(26), brand_id: id(25), configuration, can_write: true,
        jobs: [{ id: jobA, description: 'Ganti filter oli', status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [],
          non_stock_items: [other({ id: id(80), label: 'Karet Pintu', selling_price: '25000.00' }),
            other({ id: id(81), label: 'Filter Uji KW 2', qty: '2.000', selling_price: '36000.00' })].slice(0, added.length) }] })
      return ok(null)
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  const draft = offer.getByRole('article', { name: 'Pratinjau penawaran' })
  const list = offer.getByRole('list', { name: 'Katalog sparepart' })

  await offer.getByRole('button', { name: 'Isi harga Karet Pintu' }).click()
  await expect(offer.getByLabel(/^Nama barang/)).toHaveValue('Karet Pintu')
  await offer.getByLabel(/^Harga beli per satuan/).fill('20000')
  await offer.getByLabel(/^Harga jual per satuan/).fill('25000')
  await offer.getByRole('button', { name: 'Simpan Barang' }).click()
  await expect(draft).toContainText('Karet Pintu')
  await expect(offer.getByRole('button', { name: 'Isi harga Karet Pintu' })).toHaveCount(0)

  // Barang sejenis, termurah dulu; yang tercatat khusus mobil lain dan barang berbeda tidak ikut.
  await offer.getByRole('button', { name: 'Ganti sparepart 1' }).click()
  await expect(offer.getByRole('heading', { name: 'Ganti Filter Uji - Original' })).toBeFocused()
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list.getByRole('listitem').first()).toContainText('Lebih murah Rp. 75.000')
  await expect(list.getByRole('listitem').last()).toContainText('Lebih murah Rp. 40.000')
  await expect.poll(() => searched).toContain('51720-02000')
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px`).toBeLessThanOrEqual(width)
    if (process.env.DJM_SHOT) await page.screenshot({ path: `${process.env.DJM_SHOT}/ganti-${width}.png`, fullPage: true })
  }
  await offer.getByRole('button', { name: 'Pakai Filter Uji - KW' }).click()
  await expect(draft).toContainText('Filter Uji - KW')
  await expect(draft).not.toContainText('Original')
  await expect(offer.getByRole('textbox', { name: 'Jumlah 1', exact: true })).toHaveValue('2')
  await expect(offer.getByRole('checkbox', { name: /memeriksa kecocokan SKU/ })).not.toBeChecked()

  await offer.getByRole('button', { name: 'Ganti sparepart 1' }).click()
  await offer.getByRole('button', { name: 'Ketik Manual' }).click()
  await offer.getByLabel(/^Nama barang/).fill('Filter Uji KW 2')
  await expect(offer.getByRole('textbox', { name: 'Jumlah', exact: false }).first()).toHaveValue('2')
  await offer.getByLabel(/^Harga beli per satuan/).fill('30000')
  await offer.getByLabel(/^Harga jual per satuan/).fill('36000')
  await offer.getByRole('button', { name: 'Simpan Barang' }).click()
  await expect(draft).toContainText('Filter Uji KW 2')
  await expect(offer.getByRole('button', { name: 'Hapus sparepart 1' })).toHaveCount(0)
  await choose(page, offer, 'Kanal penyampaian', 'WhatsApp')
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(offer).toBeHidden()
  expect(issued[0]).toMatchObject({ p_lines: [{ kind: 'labor', ref: serviceId }, { kind: 'non_stock', ref: id(80) }, { kind: 'non_stock', ref: id(81), qty: '2.000' }] })
})
