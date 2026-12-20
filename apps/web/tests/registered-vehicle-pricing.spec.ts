import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_REGISTERED_CONFIGURATION !== 'true', 'Aktifkan fixture 041.')

const id = (n: number) => `04100000-0000-4000-a000-${String(n).padStart(12, '0')}`
const vehiclePath = '/lainnya/master-data/kendaraan'
const servicesPath = '/lainnya/master-data/jasa-servis'
const customerId = id(1)
const vehicleId = id(2)
const serviceId = id(3)
const brand = { id: id(4), name: 'Merek Uji' }
const model = { id: id(5), name: 'Model Uji' }
const modelWithoutConfigurations = { id: id(6), name: 'Model Tanpa Konfigurasi' }
const catalog = [{ ...brand, models: [model, modelWithoutConfigurations] }]
const automatic = { id: id(7), brand_id: brand.id, brand: brand.name, model_id: model.id, model: model.name,
  year_from: 2019, year_to: 2021, engine_type: 'Bensin', engine_code: 'AT-041', displacement_cc: 1600, transmission: 'automatic',
  generation: 'Generasi Kedua', trim: 'Edisi Touring dengan Paket Perlengkapan Kendaraan Sangat Panjang',
  active: true, catalog_active: true, version: 1 }
const manual = { ...automatic, id: id(8), transmission: 'manual', engine_code: 'MT-041', trim: 'Standar' }
const newer = { ...manual, id: id(9), year_from: 2022, year_to: 2024, engine_code: 'MT-NEW' }
const configurations = [automatic, manual, newer]
const customer = { id: customerId, name: 'Pelanggan Konfigurasi', phone: null, is_active: true }
const ok = (json: object | null) => ({ json, status: 200 })
const widths = [320, 360, 375, 390, 430, 768, 1024, 1440]

async function noOverflow(page: Page) {
  const fits = await page.evaluate(() => [...document.querySelectorAll('html, body, .shell, dialog[open], dialog[open] .dialog-panel, .select-menu')]
    .every((element) => element.scrollWidth <= element.clientWidth + 1))
  expect(fits).toBe(true)
}

async function choose(page: Page, control: Locator, option: string | RegExp) {
  await control.click()
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
}

async function chooseSuggestion(control: Locator, value: string) {
  await control.fill(value)
  await expect(control).toHaveAttribute('aria-expanded', 'true')
  await control.press('ArrowDown')
  await control.press('Enter')
}

test('Admin mendaftarkan dan mengedit konfigurasi kendaraan yang sama, lalu memilihnya di PKB', async ({ page, context }, info) => {
  let chosen: typeof automatic | null = null
  let details = { vehicle_id: vehicleId, plate: 'B 41 UJI', brand: brand.name, model: model.name, year: 2020,
    is_active: true, owner_name: customer.name, chassis_number: 'VIN041', chassis_verified: true, engine_number: 'SERIAL041',
    row_version: 1, brand_id: brand.id, model_id: model.id, color: null, owner_since: '2021-01-01', last_odometer_km: null,
    plate_history: { total: 0, items: [] }, engine_history: { total: 0, items: [] } }
  let registrations = 0
  const changes: (string | null)[] = []
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    catalogManagement(rpc, args) {
      expect(rpc).toBe('djm_list_vehicle_configurations')
      return ok(args.p_model_id === model.id ? configurations : [])
    },
    customer(rpc) {
      if (rpc === 'djm_search_customers') return ok({ items: [customer] })
      expect(rpc).toBe('djm_get_customer_detail')
      return ok({ ...customer, whatsapp_phone: null, address: null, note: null, row_version: 1 })
    },
    vehicles(id) {
      expect(id).toBe(customerId)
      return ok([{ ...details, configuration: chosen }])
    },
    vehicleRegistry(rpc, args, user) {
      expect(user.role).toBe('admin')
      if (rpc === 'djm_list_vehicles') return ok({ items: [], total: 0 })
      if (rpc === 'djm_find_vehicle_candidates') return ok({ classification: 'clear', items: [], total_matches: 0, has_more: false })
      if (rpc === 'djm_get_vehicle_detail') {
        expect(args.p_vehicle_id).toBe(vehicleId)
        return ok({ ...details, configuration: chosen })
      }
      if (rpc === 'djm_register_vehicle_checked') {
        expect(args).toMatchObject({ p_customer_id: customerId, p_brand_id: brand.id, p_model_id: model.id,
          p_configuration_id: automatic.id, p_year: 2020, p_engine: 'SERIAL041', p_chassis: 'VIN041' })
        chosen = automatic
        registrations++
        return ok({ status: 'registered', customer_id: customerId, vehicle_id: vehicleId })
      }
      expect(rpc).toBe('djm_update_vehicle_details')
      expect(args).toMatchObject({ p_vehicle_id: vehicleId, p_expected_version: details.row_version })
      changes.push(args.p_configuration_id as string | null)
      chosen = configurations.find((entry) => entry.id === args.p_configuration_id) ?? null
      details = { ...details, year: Number(args.p_year), row_version: details.row_version + 1 }
      return ok({ vehicle_id: vehicleId, row_version: details.row_version, is_active: true })
    },
  })

  await page.setViewportSize({ width: 320, height: 760 })
  await login(page, accounts.admin, vehiclePath)
  await page.getByRole('button', { name: 'Tambah Kendaraan' }).click()
  const add = page.getByRole('dialog', { name: 'Tambah Kendaraan' })
  await chooseSuggestion(add.getByRole('combobox', { name: 'Cari pelanggan' }), customer.name)
  await add.getByRole('textbox', { name: 'Plat Nomer' }).fill(details.plate)
  await add.getByRole('textbox', { name: 'Nomor rangka' }).fill(details.chassis_number)
  await add.getByRole('textbox', { name: 'Nomor mesin' }).fill(details.engine_number)
  await add.getByRole('checkbox', { name: /Saya telah mencocokkan/ }).check()
  await chooseSuggestion(add.getByRole('combobox', { name: 'Merek kendaraan' }), brand.name)
  await chooseSuggestion(add.getByRole('combobox', { name: 'Model kendaraan' }), modelWithoutConfigurations.name)
  await expect(add.getByText('Model ini belum memiliki konfigurasi aktif.')).toBeVisible()
  await expect(add.getByText('Kelola konfigurasi', { exact: false })).toHaveCount(0)
  await chooseSuggestion(add.getByRole('combobox', { name: 'Model kendaraan' }), 'Model Uji')
  await add.getByRole('textbox', { name: 'Tahun' }).fill('2020')
  const menu = add.getByRole('combobox', { name: 'Konfigurasi kendaraan' })
  for (const width of widths) {
    await page.setViewportSize({ width, height: 760 })
    await menu.click()
    await expect(page.getByRole('option', { name: /AT-041.*Otomatis/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /MT-041.*Manual/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /MT-NEW/ })).toHaveCount(0)
    await noOverflow(page)
    await page.keyboard.press('Escape')
  }
  await choose(page, menu, /AT-041.*Otomatis/)
  await expect(add.getByRole('status').filter({ hasText: 'AT-041' })).toContainText('Generasi Kedua')
  await add.getByRole('button', { name: 'Simpan kendaraan' }).click()
  await expect(page).toHaveURL(`${vehiclePath}/${vehicleId}`)
  await page.reload()
  const identity = page.getByRole('region', { name: 'Identitas kendaraan' })
  await expect(identity).toContainText('AT-041')
  await expect(identity).toContainText('SERIAL041')

  const editButton = page.getByRole('button', { name: 'Edit Informasi Umum' })
  await editButton.click()
  const edit = page.getByRole('dialog', { name: 'Edit Informasi Umum' })
  const configSelect = edit.getByRole('combobox', { name: 'Konfigurasi kendaraan' })
  await expect(configSelect).toContainText('AT-041')
  await edit.getByRole('textbox', { name: 'Tahun' }).fill('2022')
  await expect(configSelect).toHaveText('Belum Terverifikasi')
  await edit.getByRole('button', { name: 'Simpan Perubahan' }).click()
  await expect(identity).toContainText('Konfigurasi Belum Terverifikasi')
  await expect(page).toHaveURL(`${vehiclePath}/${vehicleId}`)
  await editButton.click()
  await choose(page, configSelect, /MT-NEW/)
  await edit.getByRole('button', { name: 'Simpan Perubahan' }).click()
  await expect(identity).toContainText('MT-NEW')
  await expect(identity).toContainText('VIN041')
  expect(changes).toEqual([null, newer.id])
  expect(registrations).toBe(1)

  await page.goto('/servis/baru')
  await chooseSuggestion(page.getByRole('combobox', { name: 'Cari pelanggan' }), customer.name)
  await page.getByRole('radio', { name: /B 41 UJI/ }).check()
  await expect(page.getByRole('region', { name: 'Detail kendaraan terpilih' })).toContainText('MT-NEW')
  await page.setViewportSize({ width: 320, height: 760 })
  await noOverflow(page)
  await page.screenshot({ path: info.outputPath('pkb-registered-320.png') })
})

test('Owner menambah default dan override dalam satu jasa, lalu menghapus override untuk mewarisi default', async ({ page, context }, info) => {
  const modelRate = { model_id: model.id, model_name: model.name, brand_name: brand.name, model_active: true, tariff: '75000.00' }
  let service = { id: serviceId, code: 'JAS-041', name: 'Pasang Filter', category: 'Perawatan', notes: null, edit_version: 0,
    active: true, general_tariff: null, model_count: 1, model_tariffs: [modelRate],
    configuration_tariffs: [] as { configuration: typeof automatic; tariff: string }[] }
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    catalogManagement(rpc, args) {
      expect(rpc).toBe('djm_list_vehicle_configurations')
      expect(args.p_model_id).toBe(model.id)
      return ok(configurations)
    },
    servicePricelist(rpc, args, user) {
      expect(user.role).toBe('owner')
      if (rpc === 'djm_list_service_catalog') return ok(service.edit_version ? [service] : [])
      if (rpc === 'djm_get_service_catalog') return ok(service)
      expect(rpc).toBe('djm_save_service_catalog')
      expect(args).toMatchObject({ p_service_id: service.edit_version ? service.id : null,
        p_expected_version: service.edit_version || null, p_name: service.name, p_model_tariffs: [
          { model_id: model.id, tariff: service.edit_version ? '75000.00' : '75000', confirmed_free: false },
        ] })
      expect(args.p_configuration_tariffs).toEqual(service.edit_version ? [] : [
        { configuration_id: automatic.id, tariff: '83000', confirmed_free: false },
      ])
      service = { ...service, edit_version: service.edit_version + 1,
        configuration_tariffs: service.edit_version ? [] : [{ configuration: automatic, tariff: '83000.00' }] }
      return ok(service)
    },
  })
  await login(page, accounts.owner, servicesPath)
  await page.getByRole('button', { name: 'Tambah Jasa' }).click()
  const add = page.getByRole('dialog', { name: 'Tambah Jasa' })
  await add.getByRole('textbox', { name: 'Nama Jasa' }).fill(service.name)
  await add.getByRole('textbox', { name: 'Kategori' }).fill(service.category)
  await add.getByRole('button', { name: 'Tambah Tarif Model' }).click()
  await choose(page, add.getByRole('combobox', { name: 'Merek kendaraan' }), brand.name)
  await choose(page, add.getByRole('combobox', { name: 'Model kendaraan' }), model.name)
  await add.getByRole('textbox', { name: 'Tarif Default Model' }).fill('75000')
  await add.getByText('Tarif konfigurasi kendaraan', { exact: true }).click()
  const automaticGroup = add.getByRole('group', { name: /AT-041.*Otomatis/ })
  await expect(automaticGroup).toContainText('Tarif Default Model · Rp. 75.000')
  const override = automaticGroup.getByRole('textbox', { name: 'Tarif Khusus Konfigurasi' })
  await override.fill('83000')
  await expect(override).toHaveValue('83.000')
  await expect(automaticGroup).toContainText('Tarif Khusus Konfigurasi · Rp. 83.000')
  await expect(add.getByRole('group', { name: /MT-041.*Manual/ })).toContainText('Tarif Default Model · Rp. 75.000')
  for (const width of widths) {
    await page.setViewportSize({ width, height: 760 })
    await noOverflow(page)
    if (width === 320 || width === 1440) {
      await automaticGroup.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`tarif-${width}.png`) })
    }
  }
  await add.getByRole('checkbox', { name: /Aktifkan jasa/ }).check()
  await add.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page).toHaveURL(`${servicesPath}/${serviceId}`)
  await expect(page.getByRole('region', { name: 'Tarif Resmi' })).toContainText('Rp. 83.000')
  await page.getByRole('button', { name: 'Edit Jasa' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Jasa' })
  await edit.getByText('Tarif konfigurasi kendaraan', { exact: true }).click()
  const editGroup = edit.getByRole('group', { name: /AT-041.*Otomatis/ })
  await expect(editGroup).toContainText('Tarif Khusus Konfigurasi · Rp. 83.000')
  await editGroup.getByRole('button', { name: 'Hapus tarif khusus' }).click()
  await expect(editGroup).toContainText('Tarif Default Model · Rp. 75.000')
  await edit.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Perubahan jasa tersimpan.' })).toBeVisible()
  await expect(page).toHaveURL(`${servicesPath}/${serviceId}`)
  expect(service.edit_version).toBe(2)
})

test('Admin membaca tarif sesuai konfigurasi tanpa aksi edit', async ({ page, context }) => {
  await stubSupabase(context, {
    catalog: () => ok(catalog),
    catalogManagement: () => ok(configurations),
    servicePricelist(rpc, args, user) {
      expect(user.role).toBe('admin')
      if (rpc === 'djm_get_service_catalog') return ok({ id: serviceId, code: 'JAS-041', name: 'Jasa Uji', category: null, notes: null,
        active: true, edit_version: null, general_tariff: '90000.00', model_count: 0, model_tariffs: [],
        configuration_tariffs: [{ configuration: manual, tariff: '60000.00' }] })
      expect(rpc).toBe('djm_resolve_service_tariff')
      expect(args.p_model_id).toBe(model.id)
      return ok(args.p_configuration_id === manual.id
        ? { tariff: '60000.00', source: 'CONFIGURATION_SPECIFIC' } : { tariff: null, source: 'UNAVAILABLE' })
    },
  })
  await login(page, accounts.admin, `${servicesPath}/${serviceId}`)
  const lookup = page.getByRole('region', { name: 'Cek Tarif Kendaraan' })
  await expect(page.getByRole('button', { name: 'Edit Jasa' })).toHaveCount(0)
  await choose(page, lookup.getByRole('combobox', { name: 'Model kendaraan' }), `${brand.name} ${model.name}`)
  await expect(lookup.getByRole('status').filter({ hasText: 'Tarif Belum Tersedia · Harga Perlu Ditetapkan Owner' })).toBeVisible()
  await choose(page, lookup.getByRole('combobox', { name: 'Konfigurasi kendaraan' }), /MT-041.*Manual/)
  await expect(lookup.getByRole('status').filter({ hasText: 'Rp. 60.000 · Tarif Khusus Konfigurasi' })).toBeVisible()
})

test('PKB kendaraan belum terverifikasi hanya memakai tarif default model yang tersedia', async ({ page, context }) => {
  const pkbId = id(10)
  const jobId = id(11)
  const unavailableId = id(12)
  const service = { id: serviceId, code: 'JAS-041', name: 'Jasa dengan tarif model', category: null, active: true,
    general_tariff: null, model_count: 1 }
  let issued = 0
  await stubSupabase(context, {
    inventory: () => ok([]),
    servicePricelist(rpc, args) {
      if (rpc === 'djm_list_service_catalog') return ok([service, { ...service, id: unavailableId, code: 'JAS-042',
        name: 'Jasa tarif umum saja', model_count: 0, general_tariff: '88000.00' }])
      expect(rpc).toBe('djm_resolve_service_tariff')
      expect(args).toMatchObject({ p_model_id: model.id, p_configuration_id: null })
      return ok(args.p_service_id === serviceId ? { source: 'MODEL_SPECIFIC', tariff: '74000.00' }
        : { source: 'UNAVAILABLE', tariff: null })
    },
    pkb(rpc, args) {
      expect(args.p_pkb_id).toBe(pkbId)
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-041', status: 'diagnosing',
        checked_in_at: '2026-11-25T03:00:00Z', customer: customer.name, vehicle: `${brand.name} ${model.name}`, plate: 'B 41 UJI',
        complaint: 'Pemeriksaan', note: null, handover_requested: false, odometer_km: 42000, entrusted_items: [],
        created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null,
        custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, records: [], linked_job_ids: [jobId],
        has_more: false, can_write: true, records_has_more: false, items: [{ id: jobId, description: 'Pemeriksaan', status: 'planned',
          version: 1, description_editable: true, start_block: 'approval_required', created_at: '2026-11-25T03:00:00Z', started_at: null,
          completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, vehicle_id: vehicleId, brand_id: brand.id,
        model_id: model.id, year: 2020, configuration: null, can_write: true, jobs: [{ id: jobId, description: 'Pemeriksaan',
          status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [] }] })
      expect(rpc).toBe('djm_issue_pkb_estimate')
      expect(args).toMatchObject({ p_job_id: jobId, p_configuration_id: null,
        p_lines: [{ kind: 'labor', ref: serviceId, qty: '1', expected_price: '74000.00' }] })
      issued++
      return ok({ id: id(13) })
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await expect(offer.getByText('Konfigurasi Belum Terverifikasi')).toBeVisible()
  await expect(offer.getByRole('combobox', { name: 'Konfigurasi kendaraan' })).toHaveCount(0)
  await offer.getByRole('button', { name: /^Pilih Jasa tarif umum saja/ }).click()
  await expect(offer.getByText('Tarif Belum Tersedia · Minta Owner menetapkan tarif atau harga custom.')).toBeVisible()
  await choose(page, offer.getByRole('combobox', { name: 'Kanal penyampaian' }), 'WhatsApp')
  if (process.env.DJM_E2E_PKB_COMPLETION !== 'true') await offer.getByRole('checkbox', { name: /sudah disampaikan kepada pelanggan/ }).check()
  const submit = offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' })
  await submit.click()
  await expect(offer.getByRole('alert')).toContainText('Tarif jasa belum ada')
  expect(issued).toBe(0)
  await offer.getByRole('button', { name: /^Pilih Jasa dengan tarif model/ }).click()
  await expect(offer.getByText('Rp. 74.000 · Tarif Default Model')).toBeVisible()
  await submit.click()
  await expect(offer).toBeHidden()
  expect(issued).toBe(1)
})
