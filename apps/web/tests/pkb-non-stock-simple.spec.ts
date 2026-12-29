import { expect, test } from '@playwright/test'
import type { NonStockItem } from '../src/features/pkb/pkbEstimationApi'
import { pickDate } from './date-picker'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

const id = (number: number) => '05400000-0000-4000-a000-' + String(number).padStart(12, '0')
const pkbId = id(10)
const jobId = id(11)
const sentAt = '2026-12-21T03:00:00Z'
const description = 'Ganti klip pintu'
const ok = (json: object | null) => ({ status: 200, json })

test('Alur non-stok inden: Admin mengajukan, Owner ACC harga jual tanpa anggaran, lalu dicatat dipesan dan datang', async ({ page, context }) => {
  const item: NonStockItem = { id: id(90), label: 'Klip pintu khusus', qty: '2.000', unit: 'pcs', version: 1,
    state: 'proposed', selling_price: null, budget: null, refund: null, unit_cost: null, seller: null,
    purchase_date: null, purchase_reference: null, audit: [], sourcing: 'order', proposed_cost: '15000.00', eta: null, ordered_at: null }
  let created = false
  let quotes: object[] = []
  const writes: string[] = []
  await stubSupabase(context, {
    inventory: () => ok([]), servicePricelist: () => ok([]),
    pkb(rpc, args, account) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-054', status: 'diagnosing',
        checked_in_at: sentAt, customer: 'Pelanggan Uji', vehicle: 'Model Uji', plate: 'B 054 QA', complaint: 'Klip pintu',
        note: null, handover_requested: false, odometer_km: 41000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null,
        custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0,
        custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobId],
        records_has_more: false, records: [], items: [{ id: jobId, description, status: 'planned', version: 1, description_editable: true,
          start_block: 'approval_required', created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: null, year: null, vehicle_id: id(26), brand_id: null,
        configuration: null, can_write: true, jobs: [{ id: jobId, description, status: 'planned', version: 1,
          work_approved: quotes.length > 0, legacy_quote: false, mechanics: [], quotes, issues: [], non_stock_items: created ? [item] : [] }] })
      if (rpc !== 'djm_save_pkb_non_stock') return ok(null)
      writes.push(String(args.p_action))
      if (args.p_action === 'add') {
        expect(account.role).toBe('admin')
        expect(args).toMatchObject({ p_job_id: jobId, p_data: { label: item.label, unit: 'pcs', qty: '2', sourcing: 'order',
          proposed_cost: '15000', eta: '2026-12-30' } })
        expect(args.p_data).not.toHaveProperty('proposed_price')
        created = true
        Object.assign(item, { eta: '2026-12-30' })
      } else if (args.p_action === 'authorize') {
        expect(account.role).toBe('owner')
        expect(args.p_data).toMatchObject({ selling_price: '22000' })
        expect((args.p_data as Record<string, unknown>).budget ?? null).toBeNull()
        Object.assign(item, { state: 'authorized', version: 2, selling_price: '22000.00' })
        // Penawaran disampaikan dan disetujui pelanggan (di luar fokus tes ini).
        quotes = [{ id: id(30), version: 1, status: 'sent', sent_at: sentAt, channel: 'whatsapp', configuration_id: null, total: '44000.00',
          lines: [{ id: id(31), kind: 'non_stock', reference_id: item.id, label: item.label, qty: '2.000', unit: 'pcs', price: '22000.00',
            amount: '44000.00', sku: null, brand: null, part_number: null, verified_fit: false, stock: null,
            decision: { outcome: 'approved', channel: 'whatsapp', confirmed_at: sentAt, actor: 'Admin Uji', evidence_reference: null } }] }]
      } else if (args.p_action === 'order') {
        expect(args.p_data).toMatchObject({ seller: 'Toko Uji', eta: '2026-12-30' })
        Object.assign(item, { version: 3, ordered_at: sentAt, seller: 'Toko Uji' })
      } else if (args.p_action === 'buy') {
        expect(args.p_data).toMatchObject({ seller: 'Toko Uji', unit_cost: '15000.00' })
        Object.assign(item, { state: 'purchased', version: 4, unit_cost: '15000.00' })
      }
      return ok({ id: item.id })
    },
  })
  await page.clock.setFixedTime(new Date('2026-12-21T05:00:00+07:00'))
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const add = page.getByRole('form', { name: 'Buat Penawaran' })
  await add.getByRole('tab', { name: 'Non-stok' }).click()
  await add.getByRole('button', { name: 'Tambah Barang Non-Stok' }).click()
  await add.getByRole('radio', { name: 'Pesan / inden' }).check()
  await add.getByLabel('Nama barang').fill(item.label)
  await add.getByRole('textbox', { name: 'Jumlah', exact: true }).fill('2')
  await add.getByLabel('Harga beli per satuan').pressSequentially('15000')
  const price = add.getByLabel('Harga jual per satuan')
  await expect(add.getByText('Minimal Rp. 18.000 (modal × 1,2).')).toBeVisible()
  await price.pressSequentially('17999')
  await add.getByRole('button', { name: 'Simpan Barang', exact: true }).click()
  await expect(add.getByRole('alert')).toContainText('Harga jual minimal Rp. 18.000')
  expect(writes).toEqual([])
  await price.fill('')
  await price.pressSequentially('22000')
  await pickDate(page, add.getByRole('button', { name: 'Perkiraan datang' }), '2026-12-30')
  await expect(add.getByText('Rp. 7.000')).toBeVisible()
  if (process.env.DJM_SHOT) await add.screenshot({ path: process.env.DJM_SHOT + '/nonstock-add.png' })
  await expect(add.getByLabel(/anggaran/i)).toHaveCount(0)
  // Modal dan harga jual lengkap langsung berlaku; tanpa harga jual, barang menunggu Owner.
  await expect(add.getByRole('button', { name: 'Simpan Barang', exact: true })).toBeVisible()
  await price.fill('')
  await add.getByRole('button', { name: 'Usulkan ke Owner', exact: true }).click()
  await expect(page.getByText(/Barang non-stok diajukan ke Owner/)).toBeVisible()
  await logout(page)

  await login(page, accounts.owner, `/servis/${pkbId}`)
  const region = page.getByRole('region', { name: 'Penawaran', exact: true })
  await region.getByRole('button', { name: 'ACC Harga Jual' }).click()
  const acc = page.getByRole('dialog', { name: 'ACC Harga Jual' })
  await expect(acc.getByText(/Pesan \/ inden/)).toBeVisible()
  await expect(acc.getByLabel(/anggaran/i)).toHaveCount(0)
  await acc.getByLabel('Harga jual per satuan').pressSequentially('17000')
  await expect(acc.getByText(/di bawah modal × 1,2, isi alasan/)).toBeVisible()
  await expect(acc.getByLabel('Alasan')).toBeVisible()
  await acc.getByLabel('Harga jual per satuan').fill('')
  await acc.getByLabel('Harga jual per satuan').pressSequentially('22000')
  if (process.env.DJM_SHOT) await acc.screenshot({ path: process.env.DJM_SHOT + '/nonstock-acc.png' })
  await acc.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(acc).toBeHidden()

  await region.getByRole('button', { name: 'Catat Sudah Dipesan' }).click()
  const order = page.getByRole('dialog', { name: 'Catat Sudah Dipesan' })
  await order.getByLabel('Dipesan ke').fill('Toko Uji')
  await order.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(region.getByText(/Dipesan · menunggu barang datang/)).toBeVisible()
  if (process.env.DJM_SHOT) await region.screenshot({ path: process.env.DJM_SHOT + '/nonstock-ordered.png' })

  await region.getByRole('button', { name: 'Barang Datang' }).click()
  const buy = page.getByRole('dialog').filter({ has: page.getByLabel('Nama penjual') })
  await expect(buy.getByLabel('Nama penjual')).toHaveValue('Toko Uji')
  await buy.getByRole('button', { name: 'Simpan', exact: true }).click()
  await expect(buy).toBeHidden()
  expect(writes).toEqual(['add', 'authorize', 'order', 'buy'])
})

test('Barang non-stok yang sudah di-ACC otomatis masuk total estimasi dan bisa dikeluarkan', async ({ page, context }) => {
  const base = { unit: 'pcs', version: 2, budget: null, refund: null, unit_cost: null, seller: null, purchase_date: null,
    purchase_reference: null, audit: [], sourcing: 'direct', proposed_cost: null, eta: null, ordered_at: null }
  const items = [
    { ...base, id: id(91), label: 'Klip pintu khusus', qty: '2.000', state: 'authorized', selling_price: '22000.00' },
    { ...base, id: id(92), label: 'Karet pintu', qty: '1.000', state: 'authorized', selling_price: '50000.00' },
    { ...base, id: id(93), label: 'Engsel pintu', qty: '1.000', state: 'proposed', selling_price: null, proposed_price: '90000.00' },
  ]
  const sent: unknown[] = []
  await stubSupabase(context, {
    inventory: () => ok([]),
    servicePricelist: (rpc) => ok(rpc === 'djm_list_service_catalog'
      ? [{ id: id(95), code: 'JAS-900', name: 'Setel pintu', category: null, active: true, general_tariff: null, model_count: 0 }] : null),
    pkb(rpc, args) {
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-055', status: 'diagnosing',
        checked_in_at: sentAt, customer: 'Pelanggan Uji', vehicle: 'Model Uji', plate: 'B 055 QA', complaint: 'Klip pintu',
        note: null, handover_requested: false, odometer_km: 41000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null,
        custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0,
        custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobId],
        records_has_more: false, records: [], items: [{ id: jobId, description, status: 'planned', version: 1, description_editable: true,
          start_block: 'approval_required', created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: null, year: null, vehicle_id: id(26), brand_id: null,
        configuration: null, can_write: true, jobs: [{ id: jobId, description, status: 'planned', version: 1,
          work_approved: false, legacy_quote: false, mechanics: [], quotes: [], issues: [], non_stock_items: items }] })
      if (rpc === 'djm_issue_pkb_estimate') { sent.push(args.p_lines); return ok({ id: id(94) }) }
      return ok(null)
    },
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const form = page.getByRole('form', { name: 'Buat Penawaran' })
  const total = form.getByRole('status').filter({ hasText: 'Total estimasi' })
  // Satu judul dan satu tombol kembali; subtotal per pekerjaan hanya bila pekerjaannya lebih dari satu.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Buat Penawaran')
  await expect(page.getByRole('link', { name: 'Kembali ke Servis' })).toBeHidden()
  await expect(form.getByText('Subtotal pekerjaan')).toHaveCount(0)
  // Back HP menutup Buat Penawaran dan tetap di PKB.
  await page.goBack()
  await expect(form).toBeHidden()
  await expect(page).toHaveURL(`/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  await expect(total).toContainText('Rp. 94.000')
  await expect(form.getByText(/Engsel pintu.*belum dihitung/)).toBeVisible()
  await form.getByRole('button', { name: 'Keluarkan Karet pintu' }).click()
  await expect(total).toContainText('Rp. 44.000')
  await form.getByRole('tab', { name: 'Non-stok' }).click()
  await form.getByRole('checkbox', { name: /Karet pintu/ }).check()
  await expect(total).toContainText('Rp. 94.000')
  // Jasa tanpa tarif tidak boleh menghilangkan item lain dari total.
  await form.getByRole('tab', { name: 'Jasa', exact: true }).click()
  await form.getByRole('button', { name: /Setel pintu/ }).click()
  await expect(form.getByText('Ada item tanpa harga atau jumlah, belum dihitung.')).toBeVisible()
  await expect(total).toContainText('Rp. 94.000')
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    if (process.env.DJM_SHOT) await form.screenshot({ path: `${process.env.DJM_SHOT}/nonstock-total-${width}.png` })
  }
  await form.getByRole('button', { name: 'Hapus jasa Setel pintu' }).click()
  await form.getByRole('combobox', { name: 'Kanal penyampaian' }).click()
  await page.getByRole('option', { name: 'WhatsApp' }).click()
  const confirm = form.getByRole('checkbox', { name: /sudah disampaikan/ })
  if (await confirm.count()) await confirm.check()
  await form.getByRole('button', { name: 'Catat Penawaran Disampaikan' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toEqual([
    { kind: 'non_stock', ref: id(91), qty: '2.000', expected_price: '22000.00' },
    { kind: 'non_stock', ref: id(92), qty: '1.000', expected_price: '50000.00' },
  ])
})
