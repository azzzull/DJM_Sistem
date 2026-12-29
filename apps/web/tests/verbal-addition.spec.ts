import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (n: number) => `07200000-0000-4000-a000-${String(n).padStart(12, '0')}`
const pkbId = id(10)
const at = '2026-12-29T03:00:00Z'
const ok = (json: object | null) => ({ status: 200, json })
const service = { id: id(20), code: 'JAS-1', name: 'Ganti kampas', category: 'Rem', active: true, general_tariff: '100000.00', model_count: 0, master_status: 'active' }

function quote(n: number, version: number, evidence: string | null) {
  return { id: id(n), version, status: 'accepted', channel: 'phone', sent_at: at, configuration_id: null, total: '100000.00',
    lines: [{ id: id(n + 1), kind: 'labor', reference_id: service.id, label: 'Ganti kampas', sku: null, unit: 'jasa', qty: '1.000', price: '100000.00', amount: '100000.00',
      brand: null, part_number: null, verified_fit: false, context_fitment_confirmed: false, price_source: 'GENERAL', price_reason: null, stock: null,
      decision: { outcome: 'approved', channel: 'phone', confirmed_at: at, actor: 'Admin Uji', evidence_reference: evidence } }] }
}

test('Tambahan yang disetujui lisan dicatat dengan nama penyetuju tanpa menunggu ACC Owner', async ({ page, context }) => {
  const verbal: Record<string, unknown>[] = []
  const others: string[] = []
  const job = (n: number, description: string, done: boolean) => ({ id: id(n), description, version: 2, status: done ? 'in_progress' : 'planned' })
  await stubSupabase(context, {
    inventory: () => ok([]), catalogManagement: () => ok([]),
    servicePricelist: (rpc) => rpc === 'djm_list_service_catalog' ? ok([service]) : ok({ tariff: '100000.00', source: 'GENERAL' }),
    pkb(rpc, args) {
      if (rpc === 'djm_issue_pkb_verbal_quote') { verbal.push(args); return ok({ id: id(50) }) }
      if (rpc === 'djm_issue_pkb_estimate' || rpc === 'djm_submit_pkb_quote_review') others.push(rpc)
      if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-072', status: 'in_progress', checked_in_at: at,
        customer: 'Pelanggan Uji', vehicle: 'Mobil Uji', plate: 'B 72 QA', complaint: 'Rem bunyi', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
      if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
      if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
      if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [id(11), id(12)], records_has_more: false, records: [],
        items: [[job(11, 'Rem depan', true), at], [job(12, 'Rem belakang', verbal.length > 0), verbal.length ? at : null]].map(([entry, started]) => ({ ...(entry as object),
          description_editable: false, start_block: started ? null : 'approval_required', created_at: at, started_at: started, completed_at: null, mechanics_ready: true, mechanics: [{ id: id(30), name: 'Budi', phone: null, specialization: null, active: true }] })) })
      if (rpc === 'djm_get_pkb_quote_review') return ok({ pkb_id: pkbId, required: true, can_decide: false, unsubmitted: [], reviews: [{ id: id(60), status: 'approved', subtotal: '100000.00',
        discount_type: null, discount_value: null, discount_amount: '0.00', line_discount_amount: '0.00', grand_total: '100000.00', submitted_at: at, submitted_by: 'Admin Uji', decided_at: at, decided_by: 'Owner Uji', note: null, estimate_ids: [id(40)], line_discounts: [] }] })
      if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: id(23), year: 2020, vehicle_id: id(26), brand_id: id(25), configuration: null, can_write: true,
        jobs: [{ ...job(11, 'Rem depan', true), quotes: [quote(40, 1, null)], work_approved: true },
          { ...job(12, 'Rem belakang', verbal.length > 0), quotes: verbal.length ? [quote(50, 2, 'Disetujui lisan oleh Pak Budi')] : [], work_approved: verbal.length > 0 }]
          .map((entry) => ({ ...entry, legacy_quote: false, mechanics: [], issues: [], non_stock_items: [] })) })
      return ok(null)
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Buat Penawaran', exact: true }).first().click()
  const offer = page.getByRole('form', { name: 'Buat Penawaran' })
  await offer.getByRole('button', { name: 'Pilih Ganti kampas' }).click()
  const agreed = offer.getByRole('checkbox', { name: /Pelanggan sudah setuju lisan/ })
  // Merevisi penawaran lama tidak boleh lewat jalur lisan.
  await offer.getByRole('checkbox', { name: 'Ikutkan Rem depan' }).check()
  await expect(agreed).toBeHidden()
  await offer.getByRole('checkbox', { name: 'Ikutkan Rem depan' }).uncheck()
  await agreed.check()
  await offer.getByRole('combobox', { name: 'Disetujui lewat' }).click()
  await page.getByRole('option', { name: 'Telepon' }).click()
  const name = offer.getByLabel('Nama yang menyetujui')
  await name.fill(' ')
  await offer.getByRole('button', { name: 'Simpan Tambahan' }).click()
  await expect(offer.getByRole('alert')).toHaveText('Isi nama yang menyetujui.')
  await name.fill(' Pak Budi ')
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await offer.screenshot({ path: test.info().outputPath('lisan.png') })
  await offer.getByRole('button', { name: 'Simpan Tambahan' }).click()
  await expect(offer).toBeHidden()
  await expect(page.getByText('Tambahan disetujui lisan oleh Pak Budi dan bisa langsung dikerjakan.')).toBeVisible()
  expect(verbal).toHaveLength(1)
  expect(verbal[0]).toMatchObject({ p_pkb_id: pkbId, p_job_id: id(12), p_expected_job_version: 2, p_approver: 'Pak Budi', p_channel: 'phone',
    p_lines: [{ kind: 'labor', ref: service.id, qty: '1', expected_price: '100000.00' }] })
  expect(others).toEqual([])
  await page.getByText('Penawaran Disetujui', { exact: true }).click()
  await expect(page.getByText(/Disetujui lisan oleh Pak Budi · Telepon · .* · dicatat Admin Uji/)).toBeVisible()
  await expect(page.getByText('Rp. 200.000').first()).toBeVisible()
})
