import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (n: number) => `05700000-0000-4000-a000-${String(n).padStart(12, '0')}`
const pkbId = id(10)
const timestamp = '2026-12-21T03:00:00Z'
const ok = (json: object | null) => ({ status: 200, json })
const jpeg = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q=='
const mechanics = [{ id: id(51), name: 'Andi', active: true, phone: null, specialization: null }]
const services = [
  { id: id(20), code: 'JAS-100', name: 'Perbaikan kaki-kaki', category: 'Kaki-kaki', active: true, general_tariff: '350000.00', model_count: 0 },
  { id: id(21), code: 'JAS-101', name: 'Perbaikan mesin', category: 'Mesin', active: true, general_tariff: '500000.00', model_count: 0 },
  { id: id(22), code: 'JAS-102', name: 'Jasa lama', category: null, active: false, general_tariff: '1.00', model_count: 0 },
]
const tieRod = { id: id(30), sku: 'SP-TR-555', name: 'Tie rod', unit: 'pcs', category: 'Kaki-kaki', part_number: 'TR-1', brand: '555',
  series: null, specification: null, selling_price: 150000, price_status: 'official', master_status: 'active', procurement_method: 'stock',
  available_stock: 4, rack_code: 'R-1', vehicle_models: [], vehicle_configurations: [], product_id: id(31), display_name: 'Tie rod - 555' }

async function pick(page: Page, scope: Locator, label: string, search: string, option: string) {
  await scope.getByRole('button', { name: label }).click()
  await scope.getByRole('combobox', { name: search }).fill(option.slice(0, 6))
  await page.getByRole('option', { name: option, exact: true }).click()
}

test('Catat Pengecekan per rekomendasi: jenis pekerjaan Master Jasa, komponen master + bebas, lalu PDF tanpa harga', async ({ page, context }) => {
  let status = 'received'
  const saves: Record<string, unknown>[] = []
  const plans: unknown[] = []
  const records: unknown[] = []
  const items: { id: string; description: string }[] = []
  const photoReads: string[] = []
  await stubSupabase(context, {
    mechanics: () => ok({ total: 1, items: mechanics.map(({ id: mechanicId, name }) => ({ mechanic_id: mechanicId, name, phone: null,
      specialization: null, is_active: true, row_version: 1 })) }),
    inventory: () => ok([tieRod]), catalogManagement: () => ok([]),
    servicePricelist: (rpc) => rpc === 'djm_list_service_catalog' ? ok(services.filter(({ id: serviceId }) => serviceId !== id(21))) : ok({ tariff: '350000.00', source: 'GENERAL' }),
    pkb(rpc, args) {
      const base = { pkb_id: pkbId }
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-PLAN-057', status, checked_in_at: timestamp,
        customer: 'Pelanggan Uji', vehicle: 'Toyota Avanza', plate: 'B 57 QA', complaint: 'Limbung saat belok', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ ...base, mechanics: [], custody: null, custody_history: [],
        custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ ...base, status: 'undecided', version: 0, custody: null,
        custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') {
        const jobs = items.map((item) => ({ ...item, status: 'planned', version: 1, description_editable: true,
          start_block: 'approval_required', created_at: timestamp, started_at: null, completed_at: null, mechanics: [], mechanics_ready: false }))
        return ok({ ...base, can_write: true, has_more: false, items: jobs, records, linked_job_ids: jobs.map((job) => job.id), records_has_more: false })
      }
      if (rpc === 'djm_list_workshop_plans') return ok(plans)
      if (rpc === 'djm_list_service_job_states') return ok([])
      if (rpc === 'djm_get_workshop_photo') { photoReads.push(String(args.p_photo_id)); return ok({ ...base, photo_id: args.p_photo_id, jpeg }) }
      if (rpc === 'djm_get_pkb_estimation') return ok({ ...base, model_id: null, year: null, vehicle_id: id(26), brand_id: null,
        configuration: null, can_write: true, jobs: items.map((item) => ({ ...item, status: 'planned', version: 1, work_approved: false,
          legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: [] })) })
      if (rpc === 'djm_save_pkb_service') {
        const added = { ...services[1]!, name: String(args.p_name), general_tariff: `${String(args.p_price)}.00`, master_status: 'pending' }
        return ok(added)
      }
      if (rpc !== 'djm_save_workshop_record_plan') return ok(null)
      saves.push(args)
      const groups = args.p_groups as { service_id: string; finding: string; parts: { sparepart_id?: string; label?: string; qty: string }[] }[]
      const jobIds = groups.map((_, index) => id(80 + index))
      groups.forEach((group, index) => {
        const service = services.find(({ id: serviceId }) => serviceId === group.service_id)!
        items.push({ id: jobIds[index]!, description: service.name })
        plans.push({ job_id: jobIds[index], record_id: id(60), source: 'inspection', recorded_at: timestamp, description: service.name,
          finding: group.finding, summary: args.p_summary, service: { id: service.id, code: service.code, name: service.name, category: service.category, active: true },
          parts: group.parts.map((part) => part.sparepart_id
            ? { sparepart_id: part.sparepart_id, sku: tieRod.sku, name: tieRod.display_name, unit: 'pcs', qty: `${part.qty}.000`, label: null }
            : { sparepart_id: null, sku: null, name: part.label, unit: null, qty: `${part.qty}.000`, label: part.label }) })
      })
      records.push({ id: id(60), source: 'inspection', occurred_at: timestamp, findings: 'tersusun', suspected_components: null,
        actor_name: 'Admin Uji', mechanics, mechanic_name: null, photos: [id(70)],
        items: jobIds.map((jobId, index) => ({ id: jobId, description: items[index]!.description, needs_estimate: true })) })
      status = 'diagnosing'
      return ok({ ...base, record_id: id(60), job_ids: jobIds })
    },
  })
  await page.setViewportSize({ width: 375, height: 800 })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Catat Pengecekan', exact: true }).first().click()
  const form = page.getByRole('dialog', { name: 'Catat Pengecekan' })
  await expect(form.getByLabel('Temuan pengecekan')).toHaveCount(0)
  await form.getByLabel('Kondisi umum / keluhan').fill('Mobil limbung saat belok.')
  const first = form.getByRole('group', { name: /Rekomendasi 1/ })
  await pick(page, first, 'Jenis pekerjaan', 'Cari jenis pekerjaan 1', 'Perbaikan kaki-kaki')
  await expect(page.getByRole('option', { name: 'Jasa lama' })).toHaveCount(0)
  await first.getByLabel('Deskripsi kerusakan').fill('Tie rod oblak, bushing arm sobek.')
  const search1 = first.getByRole('combobox', { name: 'Cari komponen rekomendasi 1' })
  await search1.fill('tie')
  await page.getByRole('option', { name: 'Tie rod - 555 · SP-TR-555' }).click()
  await search1.fill('Bushing arm')
  await page.getByRole('option', { name: /Tambahkan “Bushing arm”/ }).click()
  await first.getByRole('textbox', { name: 'Jumlah Bushing arm' }).fill('2')
  await expect(first.getByRole('list', { name: 'Komponen rekomendasi 1' }).getByRole('listitem')).toHaveCount(2)
  // Validasi: rekomendasi kedua tanpa jenis pekerjaan ditolak sebelum dikirim.
  await form.getByRole('button', { name: 'Tambah Rekomendasi' }).click()
  await form.getByRole('checkbox', { name: 'Andi' }).check()
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(form.getByRole('alert')).toHaveText('Pilih jenis pekerjaan pada Rekomendasi 2.')
  expect(saves).toHaveLength(0)
  const second = form.getByRole('group', { name: /Rekomendasi 2/ })
  // Jasa di luar Master diketik di sini dan langsung terpilih.
  await second.getByRole('button', { name: 'Jenis pekerjaan' }).click()
  await second.getByRole('combobox', { name: 'Cari jenis pekerjaan 2' }).fill('Perbaikan mesin')
  await second.getByRole('option', { name: '+ Tambah “Perbaikan mesin”' }).click()
  await expect(second.getByLabel('Nama jasa')).toHaveValue('Perbaikan mesin')
  await second.getByLabel('Harga jasa').fill('500000')
  await second.getByRole('button', { name: 'Simpan Jasa' }).click()
  await expect(second.getByRole('button', { name: 'Jenis pekerjaan' })).toContainText('Perbaikan mesin')
  await second.getByLabel('Deskripsi kerusakan').fill('Oli bocor di head mesin.')
  await second.getByRole('combobox', { name: 'Cari komponen rekomendasi 2' }).fill('Packing head')
  await page.getByRole('option', { name: /Tambahkan “Packing head”/ }).click()
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await form.screenshot({ path: test.info().outputPath('catat-pengecekan.png') })
  await form.getByRole('group', { name: /Rekomendasi 1/ }).scrollIntoViewIfNeeded()
  await form.screenshot({ path: test.info().outputPath('catat-pengecekan-atas.png') })
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(form).toBeHidden()
  expect(saves).toHaveLength(1)
  expect(saves[0]).toMatchObject({ p_pkb_id: pkbId, p_source: 'inspection', p_summary: 'Mobil limbung saat belok.',
    p_mechanic_ids: [id(51)], p_photos: [], p_groups: [
      { service_id: id(20), finding: 'Tie rod oblak, bushing arm sobek.',
        parts: [{ sparepart_id: tieRod.id, qty: '1' }, { label: 'Bushing arm', qty: '2' }] },
      { service_id: id(21), finding: 'Oli bocor di head mesin.', parts: [{ label: 'Packing head', qty: '1' }] }] })

  const jobs = page.getByRole('list', { name: 'Daftar pekerjaan' })
  await expect(jobs.getByRole('listitem').filter({ hasText: 'Perbaikan kaki-kaki' }).first()).toContainText('Tie rod - 555 × 1 pcs')
  await expect(jobs).toContainText('Bushing arm × 2 · belum di Master')
  await expect(jobs).toContainText('Packing head × 1')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'PDF Hasil Pemeriksaan' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('hasil-pemeriksaan-PKB-PLAN-057.pdf')
  await file.saveAs(test.info().outputPath('hasil-pemeriksaan.pdf'))
  expect(photoReads).toEqual([id(70)])
})

test('Penawaran terisi awal dari rekomendasi: jasa Master Jasa, SKU komponen, dan pengingat komponen bebas', async ({ page, context }) => {
  const jobId = id(80)
  const issued: Record<string, unknown>[] = []
  await stubSupabase(context, {
    inventory: () => ok([tieRod]), catalogManagement: () => ok([]),
    servicePricelist: (rpc) => rpc === 'djm_list_service_catalog' ? ok(services) : ok({ tariff: '350000.00', source: 'GENERAL' }),
    pkb(rpc, args) {
      const base = { pkb_id: pkbId }
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-PLAN-057', status: 'diagnosing', checked_in_at: timestamp,
        customer: 'Pelanggan Uji', vehicle: 'Toyota Avanza', plate: 'B 57 QA', complaint: 'Limbung', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ ...base, mechanics: [], custody: null, custody_history: [],
        custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ ...base, status: 'undecided', version: 0, custody: null,
        custody_version: 0, reconfirm: false, details: null, letter: null })
      const job = { id: jobId, description: 'Perbaikan kaki-kaki' }
      if (rpc === 'djm_list_workshop_records') return ok({ ...base, can_write: true, has_more: false, linked_job_ids: [jobId], records_has_more: false,
        records: [], items: [{ ...job, status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
          created_at: timestamp, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_list_workshop_plans') return ok([{ job_id: jobId, record_id: id(60), source: 'inspection', recorded_at: timestamp,
        description: job.description, finding: 'Tie rod oblak, bushing arm sobek.', summary: null,
        service: { id: id(20), code: 'JAS-100', name: 'Perbaikan kaki-kaki', category: null, active: true },
        parts: [{ sparepart_id: tieRod.id, sku: tieRod.sku, name: tieRod.display_name, unit: 'pcs', qty: '2.000', label: null },
          { sparepart_id: null, sku: null, name: 'Bushing arm', unit: null, qty: '2.000', label: 'Bushing arm' }] }])
      if (rpc === 'djm_get_pkb_estimation') return ok({ ...base, model_id: id(23), year: 2020, vehicle_id: id(26), brand_id: null,
        configuration: null, can_write: true, jobs: [{ ...job, status: 'planned', version: 1, work_approved: false, legacy_quote: false,
          mechanics: [], quotes: [], issues: [], non_stock_items: [] }] })
      if (rpc === 'djm_issue_pkb_estimate') { issued.push(args); return ok({ id: id(90) }) }
      return ok(null)
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  const note = offer.getByRole('note')
  await expect(note).toContainText('Terisi dari hasil pengecekan: Perbaikan kaki-kaki')
  await expect(note).toContainText('Bushing arm × 2')
  const preview = offer.getByRole('group', { name: 'Isi penawaran Perbaikan kaki-kaki' }).first()
  await expect(preview).toContainText('Perbaikan kaki-kaki')
  await expect(preview).toContainText('Tie rod - 555')
  // SKU tanpa data kecocokan tetap memerlukan konfirmasi petugas, sama seperti penawaran manual.
  await offer.getByRole('checkbox', { name: 'Saya sudah memeriksa kecocokan SKU ini untuk PKB ini' }).check()
  await offer.getByRole('combobox', { name: 'Kanal penyampaian', exact: true }).click()
  await page.getByRole('option', { name: 'WhatsApp', exact: true }).click()
  await offer.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect(offer).toBeHidden()
  expect(issued[0]).toMatchObject({ p_job_id: jobId, p_lines: [
    { kind: 'labor', ref: id(20), qty: '1', expected_price: '350000.00' }, { kind: 'part', ref: tieRod.id, qty: '2' }] })
})

for (const role of ['admin', 'owner'] as const) test(`Mekanik dan sparepart baru ditambah dari form pengecekan oleh ${role}`, async ({ page, context }) => {
  const saves: Record<string, unknown>[] = []
  const registered: Record<string, unknown>[] = []
  const created: Record<string, unknown>[] = []
  const roster = [{ mechanic_id: id(51), name: 'Andi', phone: null, specialization: null, is_active: true, row_version: 1 }]
  const bushing = { ...tieRod, id: id(33), sku: 'SP-BARU', name: 'Bushing arm', part_number: 'BA-1', brand: 'Merek Uji', product_id: id(34),
    display_name: 'Bushing arm - Merek Uji' }
  await stubSupabase(context, {
    mechanics: () => ok({ total: roster.length, items: roster }),
    createMechanic: (args) => {
      created.push(args)
      if (created.length === 1) return { status: 503, json: { code: 'XX000' } }
      const saved = { ...roster[0]!, mechanic_id: id(52), name: String(args.p_name) }
      roster.push(saved)
      return ok(saved)
    },
    inventory: (rpc, args) => {
      if (rpc === 'djm_list_sparepart_brands') return ok([{ id: id(40), name: 'Merek Uji' }])
      if (rpc === 'djm_create_sparepart_reference') return ok({ id: id(41), name: args.p_value, active: true })
      if (rpc === 'djm_get_inventory_sparepart') return ok({ ...bushing, suppliers: [], unit_cost: null, margin_amount: null, price_version: 1 })
      if (rpc !== 'djm_register_sparepart_configurations') return ok([tieRod])
      registered.push(args)
      const [variant] = args.p_variants as { brand_id: string }[]
      return ok({ items: [{ id: bushing.id, sku: bushing.sku, brand_id: variant!.brand_id, master_status: role === 'owner' ? 'active' : 'pending' }] })
    },
    catalogManagement: () => ok([]),
    servicePricelist: (rpc) => rpc === 'djm_list_service_catalog' ? ok(services) : ok({ tariff: '350000.00', source: 'GENERAL' }),
    pkb(rpc, args) {
      const base = { pkb_id: pkbId }
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-PLAN-057', status: 'received', checked_in_at: timestamp,
        customer: 'Pelanggan Uji', vehicle: 'Toyota Avanza', plate: 'B 57 QA', complaint: 'Limbung', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ ...base, mechanics: [], custody: null, custody_history: [],
        custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ ...base, status: 'undecided', version: 0, custody: null,
        custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ ...base, can_write: true, has_more: false, items: [], records: [], linked_job_ids: [], records_has_more: false })
      if (rpc === 'djm_list_workshop_plans' || rpc === 'djm_list_service_job_states') return ok([])
      if (rpc === 'djm_get_pkb_estimation') return ok({ ...base, model_id: null, year: null, vehicle_id: id(26), brand_id: null,
        configuration: null, can_write: true, jobs: [] })
      if (rpc !== 'djm_save_workshop_record_plan') return ok(null)
      saves.push(args)
      return ok({ ...base, record_id: id(60), job_ids: [id(80)] })
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts[role], `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Catat Pengecekan', exact: true }).first().click()
  const form = page.getByRole('dialog', { name: 'Catat Pengecekan' })
  await form.getByLabel('Kondisi umum / keluhan').fill('Limbung')
  const first = form.getByRole('group', { name: /Rekomendasi 1/ })
  await pick(page, first, 'Jenis pekerjaan', 'Cari jenis pekerjaan 1', 'Perbaikan kaki-kaki')
  await first.getByLabel('Deskripsi kerusakan').fill('Bushing sobek')

  await form.getByRole('button', { name: 'Tambah Mekanik' }).click()
  const mechanicName = form.getByRole('textbox', { name: /Nama mekanik baru/ })
  await mechanicName.fill('andi')
  await mechanicName.press('Enter')
  await expect(form.getByText('Mekanik ini sudah ada. Pilih dari daftar.')).toBeVisible()
  expect(created).toHaveLength(0)
  await mechanicName.fill('Budi')
  await form.getByRole('button', { name: 'Simpan Mekanik' }).click()
  await expect.poll(() => created.length).toBe(1)
  await form.getByRole('button', { name: 'Simpan Mekanik' }).click()
  await expect(form.getByRole('checkbox', { name: 'Budi' })).toBeChecked()
  // Mengulang setelah gagal memakai kunci yang sama, jadi mekanik tidak dobel.
  expect(created[1]!.p_request_key).toBe(created[0]!.p_request_key)

  await first.getByRole('combobox', { name: 'Cari komponen rekomendasi 1' }).fill('Bushing arm')
  await page.getByRole('option', { name: '+ Tambah “Bushing arm” ke Master Sparepart' }).click()
  const part = form.getByRole('group', { name: 'Sparepart baru' })
  await expect(part.getByLabel('Nama barang')).toHaveValue('Bushing arm')
  await part.getByLabel('Nomor part').fill('BA-1')
  await part.getByLabel('Nomor part').press('Enter')
  await expect(part.getByRole('alert')).toHaveText('Isi nama, merek, nomor part, dan satuan.')
  if (role === 'owner') {
    await part.getByRole('button', { name: 'Merek' }).click()
    await part.getByRole('combobox', { name: 'Cari merek sparepart' }).fill('Merek Lain')
    await page.getByRole('option', { name: '+ Tambah “Merek Lain”' }).click()
    await expect(part.getByRole('button', { name: 'Merek' })).toContainText('Merek Lain')
    await part.getByLabel('Harga jual').fill('90000')
  } else {
    await pick(page, part, 'Merek', 'Cari merek sparepart', 'Merek Uji')
    await expect(part.getByLabel('Harga jual')).toHaveCount(0)
  }
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await part.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('sparepart-baru.png') })
  await part.getByRole('button', { name: role === 'owner' ? 'Simpan ke Master' : 'Ajukan ke Owner' }).click()
  await expect(part).toHaveCount(0)
  expect(registered).toHaveLength(1)
  expect(registered[0]).toMatchObject({ p_name: 'Bushing arm', p_variants: [{ brand_id: id(role === 'owner' ? 41 : 40), part_number: 'BA-1',
    unit: 'pcs', procurement_method: 'stock', ...(role === 'owner' && { selling_price: '90000' }) }] })
  if (role === 'admin') expect(JSON.stringify(registered[0])).not.toMatch(/selling_price|unit_cost/)
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(form).toBeHidden()
  expect(saves).toHaveLength(1)
  expect(saves[0]).toMatchObject({ p_mechanic_ids: [id(52)],
    p_groups: [{ parts: [role === 'owner' ? { sparepart_id: bushing.id, qty: '1' } : { label: 'Bushing arm', qty: '1' }] }] })
})
