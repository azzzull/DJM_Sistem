import { expect, test } from '@playwright/test'
import type { NonStockItem } from '../src/features/pkb/pkbEstimationApi'
import { pickDate } from './date-picker'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_PKB_STOCK_ISSUE !== 'true' || process.env.DJM_E2E_PHASE_A !== 'true'
  || process.env.VITE_DJM_PROCUREMENT_SIMPLE_API !== 'true', 'Aktifkan fixture Phase A dan alur pengadaan sederhana (054).')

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
          proposed_cost: '15000', proposed_price: '22000', eta: '2026-12-30' } })
        created = true
        Object.assign(item, { proposed_price: '22000.00', eta: '2026-12-30' })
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
  await add.getByLabel('Usulan harga jual per satuan').pressSequentially('22000')
  await pickDate(page, add.getByRole('button', { name: 'Perkiraan datang' }), '2026-12-30')
  await expect(add.getByText('Rp. 7.000')).toBeVisible()
  if (process.env.DJM_SHOT) await add.screenshot({ path: process.env.DJM_SHOT + '/nonstock-add.png' })
  await expect(add.getByLabel(/anggaran/i)).toHaveCount(0)
  await add.getByRole('button', { name: 'Usulkan ke Owner', exact: true }).click()
  await expect(page.getByText(/Barang non-stok diajukan ke Owner/)).toBeVisible()
  await logout(page)

  await login(page, accounts.owner, `/servis/${pkbId}`)
  const region = page.getByRole('region', { name: 'Penawaran', exact: true })
  await region.getByRole('button', { name: 'ACC Harga Jual' }).click()
  const acc = page.getByRole('dialog', { name: 'ACC Harga Jual' })
  await expect(acc.getByText(/Pesan \/ inden/)).toBeVisible()
  await expect(acc.getByLabel(/anggaran/i)).toHaveCount(0)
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
