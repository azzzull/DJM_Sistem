import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, openSection, stubSupabase } from './supabase-mock'

const id = (number: number) => '04800000-0000-4000-a000-' + String(number).padStart(12, '0')
const pkbId = id(10)
const otherPkb = id(90)
const jobA = id(11)
const vehicleId = id(26)
const labor = id(31)
const oil = id(33)
const at = '2026-12-20T03:00:00Z'
const ok = (json: object | null) => ({ status: 200, json })
const decision = (outcome: 'approved' | 'rejected') => ({ outcome, channel: 'whatsapp', confirmed_at: at, actor: 'Admin Uji', evidence_reference: null })
const baseLine = { qty: '1.000', sku: null, brand: null, part_number: null, verified_fit: false, decision: null, stock: null }
const lines = (laborDecision: 'approved' | 'rejected' | null, oilDecision: 'approved' | 'rejected' | null) => [
  { ...baseLine, id: labor, kind: 'labor', reference_id: id(32), label: 'Jasa ganti oli', unit: 'jasa', price: '100000.00', amount: '100000.00',
    decision: laborDecision && decision(laborDecision) },
  { ...baseLine, id: oil, kind: 'part', reference_id: id(34), label: 'Oli Mesin', brand: 'Merek', qty: '2.000', unit: 'botol', price: '50000.00',
    amount: '100000.00', sku: 'OLI-1L', decision: oilDecision && decision(oilDecision) },
]
const quote = (laborDecision: 'approved' | 'rejected' | null = null, oilDecision: 'approved' | 'rejected' | null = null) => ({
  id: id(30), version: 1, status: 'sent', sent_at: at, channel: 'whatsapp', configuration_id: null, total: '200000.00', lines: lines(laborDecision, oilDecision) })
const review = { id: id(40), status: 'pending', subtotal: '200000.00', discount_type: null, discount_value: null, discount_amount: '0.00',
  line_discount_amount: '0.00', grand_total: '200000.00', submitted_at: at, submitted_by: 'Admin Uji', decided_at: null, decided_by: null, note: null,
  estimate_ids: [id(30)], line_discounts: [] }
const approvedReview = { ...review, status: 'approved', decided_at: at, decided_by: 'Owner Uji', discount_type: 'percent', discount_value: '10.00',
  line_discount_amount: '10000.00', discount_amount: '29000.00', grand_total: '171000.00', line_discounts: [{ line_id: labor, amount: '10000.00' }] }
const deferredOther = { id: id(70), line_id: id(71), status: 'open', description: 'Ganti kampas rem depan', follow_up_on: '2027-03-20', note: 'Sisa 30%',
  pkb_id: otherPkb, pkb_number: 'PKB-LAMA', quoted_amount: '350000.00', created_at: at, created_by: 'Admin Uji', closed_at: null, closed_note: null, closed_pkb_id: null }
const billLine = { line_id: labor, job_id: jobA, kind: 'labor', label: 'Jasa ganti oli', unit: 'jasa', quoted_qty: '1.000', qty: '1.000',
  price: '100000.00', amount: '100000.00', suggested_discount: '10000.00' }
const preview = { lines: [billLine], subtotal: '100000.00', suggested_line_discount: '10000.00', suggested_order_discount: '9000.00' }
const pendingBill = { id: id(80), version: 1, status: 'pending', subtotal: '100000.00', line_discount_amount: '10000.00', discount_type: 'amount',
  discount_value: '9000.00', order_discount_amount: '9000.00', grand_total: '81000.00', submitted_at: at, submitted_by: 'Admin Uji',
  decided_at: null, decided_by: null, note: null, lines: [{ ...billLine, discount: '10000.00' }] }

type Options = { quotes: object[]; review: object; issues?: () => object[]; jobStatus?: 'planned' | 'in_progress' | 'completed'; deferred?: () => object[]
  bill?: () => object; calls: { rpc: string; args: Record<string, unknown> }[]; respond?: (rpc: string) => { status: number; json: object | null } | undefined }

function pkbMock(opts: Options) {
  const status = opts.jobStatus ?? 'planned'
  return (rpc: string, args: Record<string, unknown>) => {
    if (/^djm_(decide|defer|close|submit)_/.test(rpc)) opts.calls.push({ rpc, args })
    const custom = opts.respond?.(rpc)
    if (custom) return custom
    if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-048', status: 'diagnosing', checked_in_at: at,
      customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 048 QA', complaint: 'Servis berkala', note: null,
      handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
    if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
    if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
    if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA], records_has_more: false,
      records: [], items: [{ id: jobA, description: 'Ganti oli', status, version: 2, description_editable: false,
        start_block: status === 'planned' ? 'approval_required' : null, created_at: at, started_at: status === 'planned' ? null : at,
        completed_at: status === 'completed' ? at : null, mechanics_ready: status !== 'planned', mechanics: [] }] })
    if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: null, year: null, vehicle_id: vehicleId, brand_id: null, configuration: null, can_write: true,
      jobs: [{ id: jobA, description: 'Ganti oli', status, version: 2, work_approved: status !== 'planned', legacy_quote: false, mechanics: [],
        quotes: opts.quotes, issues: opts.issues?.() ?? [], non_stock_items: [] }] })
    if (rpc === 'djm_get_pkb_quote_review') return ok({ pkb_id: pkbId, required: true, auto_submit: true, unsubmitted: [], ...opts.review })
    if (rpc === 'djm_list_vehicle_deferred_recommendations') return ok({ vehicle_id: vehicleId, items: opts.deferred?.() ?? [] })
    if (rpc === 'djm_get_pkb_final_bill') return ok(opts.bill?.() ?? { pkb_id: pkbId, can_decide: false, ready: false, open_jobs: 1, preview, bills: [] })
    if (rpc === 'djm_decide_pkb_quote_review' || rpc === 'djm_decide_pkb_final_bill' || rpc === 'djm_close_deferred_recommendation')
      return ok({ id: args.p_review_id ?? args.p_bill_id ?? args.p_id, status: args.p_outcome })
    if (rpc === 'djm_defer_pkb_estimate_line') return ok({ id: id(72), status: 'open' })
    if (rpc === 'djm_submit_pkb_final_bill') return ok({ id: pendingBill.id, status: 'pending' })
    return ok(null)
  }
}

async function noOverflow(page: Page) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow ${width}px`).toBe(0)
  }
}

test('Owner menyetujui penawaran dengan diskon per item dan diskon persen', async ({ page, context }) => {
  const calls: Options['calls'] = []
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote()], review: { can_decide: true, reviews: [review] }, calls }) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const box = page.getByRole('region', { name: 'Persetujuan Owner' })
  await box.getByText('Diskon per item').click()
  await box.getByLabel('Diskon Oli Mesin Merek').fill('10000')
  await box.getByLabel('Persen (%)').check()
  await box.getByRole('textbox', { name: 'Persentase diskon' }).fill('10')
  await expect(box.getByRole('status', { name: 'Ringkasan diskon' })).toContainText('Rp. 171.000')
  await noOverflow(page)
  await box.getByRole('button', { name: /^Setujui/ }).click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]!.args).toMatchObject({ p_review_id: review.id, p_outcome: 'approved', p_discount_type: 'percent', p_discount_value: '10',
    p_line_discounts: [{ line_id: oil, amount: '10000.00' }] })
})

test('Harga borongan jasa menjadi diskon baris jasa; sparepart tidak ikut', async ({ page, context }) => {
  const calls: Options['calls'] = []
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote()], review: { can_decide: true, reviews: [review] }, calls }) })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const box = page.getByRole('region', { name: 'Persetujuan Owner' })
  await box.getByRole('radio', { name: 'Borongan' }).check()
  await box.getByRole('button', { name: /^Setujui/ }).click()
  await expect(box.getByRole('alert')).toContainText('Isi harga borongan jasa.')
  await box.getByLabel('Harga borongan semua jasa').fill('150000')
  await box.getByRole('button', { name: /^Setujui/ }).click()
  await expect(box.getByRole('alert')).toContainText('tidak boleh melebihi total harga jasa')
  await box.getByLabel('Harga borongan semua jasa').fill('75000')
  await expect(box.getByText('Jasa menjadi Rp. 75.000.')).toBeVisible()
  await box.getByText('Diskon per item').click()
  await expect(box.getByLabel('Diskon Jasa ganti oli')).toHaveCount(0)
  await noOverflow(page)
  await page.setViewportSize({ width: 390, height: 844 })
  if (process.env.DJM_SHOT_LABOR) {
    await box.getByRole('radiogroup', { name: 'Harga jasa' }).evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: process.env.DJM_SHOT_LABOR })
  }
  await box.getByRole('button', { name: /^Setujui/ }).click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]!.args).toMatchObject({ p_outcome: 'approved', p_line_discounts: [{ line_id: labor, amount: '25000.00' }], p_discount_type: null, p_labor_flat: true })
})

test('Penawaran borongan: PDF terunduh dan tagihan akhir meneruskan harga keseluruhan jasa', async ({ page, context }) => {
  const calls: Options['calls'] = []
  const flatReview = { ...approvedReview, labor_flat: true }
  const flatLine = { ...billLine, discount: '10000.00' }
  let decided = false
  const bill = () => ({ ...pendingBill, ...(decided && { status: 'approved', decided_at: at, decided_by: 'Owner Uji', labor_flat: true }), lines: [flatLine] })
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote('approved', 'approved')], review: { can_decide: true, reviews: [flatReview] },
    jobStatus: 'completed', calls, bill: () => ({ pkb_id: pkbId, can_decide: true, ready: true, open_jobs: 0, preview, bills: [bill()] }) }) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const box = page.getByRole('region', { name: 'Persetujuan tagihan' })
  await expect(box.getByRole('radio', { name: 'Borongan' })).toBeChecked()
  await expect(box.getByLabel('Harga borongan semua jasa')).toHaveValue('90.000')
  const download = page.waitForEvent('download')
  await openSection(page.getByRole('region', { name: 'Penawaran', exact: true }))
  await page.getByRole('button', { name: 'Unduh PDF Penawaran' }).click()
  const file = await download
  if (process.env.DJM_PDF_DIR) await file.saveAs(process.env.DJM_PDF_DIR + '/penawaran-borongan.pdf')
  decided = true
  await box.getByRole('button', { name: 'Setujui Tagihan' }).click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]!.args).toMatchObject({ p_labor_flat: true, p_line_discounts: [{ line_id: labor, amount: '10000.00' }] })
  const paper = page.getByRole('article', { name: 'Tagihan aktual v1' })
  await expect(paper.getByRole('listitem')).toHaveText(['Jasa ganti oli', 'Total jasaRp. 90.000'])
  await expect(paper).not.toContainText('Diskon item')
  await expect(paper).toContainText('Rp. 81.000')
  await noOverflow(page)
})

test('Diskon item melebihi nilai item ditolak sebelum dikirim', async ({ page, context }) => {
  const calls: Options['calls'] = []
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote()], review: { can_decide: true, reviews: [review] }, calls }) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const box = page.getByRole('region', { name: 'Persetujuan Owner' })
  await box.getByText('Diskon per item').click()
  await box.getByLabel('Diskon Jasa ganti oli').fill('100001')
  await box.getByRole('button', { name: /^Setujui/ }).click()
  await expect(box.getByText('Diskon item tidak boleh melebihi nilai item.')).toBeVisible()
  await expect(box.getByText('Melebihi nilai item.', { exact: true })).toBeVisible()
  expect(calls).toHaveLength(0)
})

test('Sebagian ditolak: tidak perlu v2, item ditolak ditandai lain kali, rekomendasi lama dapat diabaikan', async ({ page, context }) => {
  const calls: Options['calls'] = []
  let deferredOil = false
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote('approved', 'rejected')], review: { can_decide: false, reviews: [approvedReview] }, calls,
    deferred: () => [deferredOther, ...(deferredOil ? [{ ...deferredOther, id: id(72), line_id: oil, description: 'Oli Mesin', pkb_id: pkbId,
      pkb_number: 'PKB-QA-048', follow_up_on: '2027-06-20', note: null }] : [])] }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const paper = page.getByRole('article', { name: 'Lembar penawaran' })
  await expect(paper).toContainText('Diskon item − Rp. 10.000')
  await expect(paper).toContainText('Diskon 10%')
  await expect(paper).toContainText('Rp. 171.000')
  await expect(page.getByText('Pelanggan menyetujui sebagian')).toBeVisible()
  await expect(page.getByRole('button', { name: /Revisi Penawaran \(v2\)/ })).toHaveCount(0)

  await paper.getByRole('button', { name: 'Lain kali' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tandai Lain Kali' })
  await dialog.getByLabel('6 bulan lagi').check()
  await dialog.getByLabel('Catatan (opsional)').fill('Oli masih bagus')
  deferredOil = true
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]!.args).toMatchObject({ p_pkb_id: pkbId, p_line_id: oil, p_note: 'Oli masih bagus' })
  expect(String(calls[0]!.args.p_follow_up_on)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  await expect(paper.getByText('Lain kali', { exact: true })).toBeVisible()

  const card = page.getByRole('region', { name: 'Rekomendasi tertunda' })
  await expect(card).toContainText('Ganti kampas rem depan')
  await expect(card).not.toContainText('Oli Mesin')
  await card.getByRole('button', { name: 'Abaikan' }).click()
  await page.getByRole('dialog', { name: 'Abaikan Rekomendasi' }).getByRole('button', { name: 'Abaikan' }).click()
  await expect.poll(() => calls.length).toBe(2)
  expect(calls[1]!.args).toMatchObject({ p_id: deferredOther.id, p_outcome: 'dismissed', p_service_order_id: null })
})

test('Tahap Selesai: tagihan aktual paling atas, Admin mengajukan ke Owner', async ({ page, context }) => {
  const calls: Options['calls'] = []
  let submitted = false
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote('approved', 'rejected')], review: { can_decide: false, reviews: [approvedReview] },
    jobStatus: 'completed', calls,
    bill: () => ({ pkb_id: pkbId, can_decide: false, ready: true, open_jobs: 0, preview, bills: submitted ? [pendingBill] : [] }) }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByRole('list', { name: 'Tahap PKB' }).getByRole('listitem').nth(5)).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.pkb-main > .pkb-phase-section').first().locator('h2').first()).toHaveText('Tagihan Aktual')
  const bill = page.getByRole('article', { name: 'Perkiraan tagihan aktual' })
  await expect(bill).toContainText('Jasa ganti oli')
  await expect(bill).not.toContainText('Oli Mesin')
  await expect(bill).toContainText('Rp. 81.000')
  submitted = true
  await page.getByRole('button', { name: 'Ajukan Tagihan ke Owner' }).click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]).toMatchObject({ rpc: 'djm_submit_pkb_final_bill', args: { p_pkb_id: pkbId } })
  await expect(page.getByText('Menunggu Owner menyetujui dan menetapkan diskon akhir.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Persetujuan tagihan' })).toHaveCount(0)
})

test('Owner menyetujui tagihan aktual; tagihan basi menampilkan pesan', async ({ page, context }) => {
  const calls: Options['calls'] = []
  let stale = true
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote('approved', 'rejected')], review: { can_decide: true, reviews: [approvedReview] },
    jobStatus: 'completed', calls,
    respond: (rpc) => rpc === 'djm_decide_pkb_final_bill' && stale
      ? { status: 400, json: { code: '40001', details: 'bill_stale', hint: null, message: 'Pemakaian berubah.' } } : undefined,
    bill: () => ({ pkb_id: pkbId, can_decide: true, ready: true, open_jobs: 0, preview, bills: [pendingBill] }) }) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const box = page.getByRole('region', { name: 'Persetujuan tagihan' })
  await expect(box.getByRole('status', { name: 'Ringkasan diskon' })).toContainText('Rp. 81.000')
  await box.getByRole('textbox', { name: 'Nominal diskon' }).fill('20000')
  await expect(box.getByRole('status', { name: 'Ringkasan diskon' })).toContainText('Rp. 70.000')
  await noOverflow(page)
  await box.getByRole('button', { name: 'Setujui Tagihan' }).click()
  await expect(box.getByRole('alert')).toContainText('berubah sejak tagihan diajukan')
  stale = false
  await box.getByRole('button', { name: 'Setujui Tagihan' }).click()
  await expect.poll(() => calls.length).toBe(2)
  expect(calls[1]!.args).toMatchObject({ p_bill_id: pendingBill.id, p_outcome: 'approved', p_discount_type: 'amount', p_discount_value: '20000.00',
    p_line_discounts: [{ line_id: labor, amount: '10000.00' }] })
})

test('Mode tanpa ACC: Admin membuat dan menyetujui tagihan sendiri', async ({ page, context }) => {
  const calls: Options['calls'] = []
  let submitted = false
  let belowCost = true
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote('approved', 'rejected')], review: { can_decide: true, reviews: [approvedReview] },
    jobStatus: 'completed', calls,
    respond: (rpc) => rpc === 'djm_decide_pkb_final_bill' && belowCost
      ? { status: 400, json: { code: 'DJ098', details: 'below_cost', hint: null, message: 'Diskon Admin membuat harga di bawah modal.' } } : undefined,
    bill: () => ({ pkb_id: pkbId, can_decide: true, ready: true, open_jobs: 0, preview, bills: submitted ? [pendingBill] : [] }) }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByRole('button', { name: 'Buat Tagihan' })).toBeVisible()
  submitted = true
  await page.getByRole('button', { name: 'Buat Tagihan' }).click()
  const box = page.getByRole('region', { name: 'Persetujuan tagihan' })
  await box.getByLabel(/^Catatan, misalnya/).fill('Owner OK lewat telepon')
  await noOverflow(page)
  await box.getByRole('button', { name: 'Setujui Tagihan' }).click()
  await expect(box.getByRole('alert')).toContainText('di bawah modal')
  belowCost = false
  await box.getByRole('button', { name: 'Setujui Tagihan' }).click()
  await expect.poll(() => calls.length).toBe(3)
  expect(calls[2]).toMatchObject({ rpc: 'djm_decide_pkb_final_bill', args: { p_outcome: 'approved', p_note: 'Owner OK lewat telepon' } })
})

const issue = { id: id(100), at, actor: 'Admin Uji', line_id: oil, sku: 'OLI-1L', label: 'Oli Mesin', unit: 'botol', qty: '2.000',
  stock_revision: '7', returnable: '1.000', whole_quantity: true, returns: [] as object[] }
const approvedBill = { ...pendingBill, status: 'approved', decided_at: at, decided_by: 'Owner Uji' }

async function openIssues(page: Page) {
  await openSection(page.getByRole('region', { name: 'Penawaran', exact: true }))
  await page.getByText('Barang keluar dan retur', { exact: true }).click()
  await expect(page.getByRole('list', { name: 'Pengeluaran sparepart' })).toContainText('OLI-1L · Oli Mesin')
}

test('Retur sebelum tagihan disetujui tercatat sekali; setelah disetujui server menolak dan aksi tertutup', async ({ page, context }) => {
  const posts: Record<string, unknown>[] = []
  let returned = false
  let locked = false
  await stubSupabase(context, { pkb: pkbMock({ quotes: [quote('approved', 'approved')], review: { can_decide: false, reviews: [approvedReview] },
    jobStatus: 'completed', calls: [], issues: () => [returned ? { ...issue, returnable: '0.000',
      returns: [{ id: id(101), at, actor: 'Admin Uji', qty: '1.000', note: 'Segel utuh' }] } : issue],
    bill: () => ({ pkb_id: pkbId, can_decide: false, ready: !locked, open_jobs: 0, preview, bills: locked ? [approvedBill] : [] }),
  }) })
  await page.route('**/rest/v1/rpc/djm_post_pkb_stock', async (route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>)
    if (posts.length === 1) {
      await route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' },
        json: { code: 'P0001', details: 'bill_approved', hint: null, message: 'Tagihan aktual sudah disetujui' } })
      return
    }
    returned = true
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { id: id(101), movement_id: id(102) } })
  })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await openIssues(page)
  await page.getByRole('button', { name: 'Catat Retur' }).click()
  const form = page.getByRole('dialog', { name: 'Retur Sparepart PKB' })
  await form.getByRole('textbox', { name: /Jumlah dikembalikan/ }).fill('1')
  await form.getByLabel(/Kondisi barang/).fill('Segel utuh')
  await form.getByRole('checkbox').check()
  await form.getByRole('button', { name: 'Catat Retur Aktual' }).click()
  await expect(form.getByRole('alert')).toContainText('Tagihan aktual sudah disetujui Owner')
  await form.getByRole('button', { name: 'Catat Retur Aktual' }).click()
  await expect(form).toBeHidden()
  await openIssues(page)
  await expect(page.getByRole('list', { name: 'Retur untuk pengeluaran ini' })).toContainText('Segel utuh')
  expect(posts[1]).toMatchObject({ p_pkb_id: pkbId, p_line_id: oil, p_original_issue_id: issue.id, p_quantity: '1', p_stock_revision: '7', p_note: 'Segel utuh' })

  returned = false
  locked = true
  await page.reload()
  await expect(page.getByText(/^Disetujui Owner Uji/)).toBeVisible()
  await openIssues(page)
  await expect(page.getByRole('button', { name: 'Catat Retur' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Tambah Pekerjaan/ })).toHaveCount(0)
})

const withSecondJob = (mock: ReturnType<typeof pkbMock>, cancel?: (args: Record<string, unknown>) => { status: number; json: object }) => {
  let cancelled = false
  return (rpc: string, args: Record<string, unknown>) => {
    const base = mock(rpc, args)
    const json = base.json as Record<string, unknown> & { items: object[]; jobs: object[] }
    if (rpc === 'djm_cancel_pkb' && cancel) { const result = cancel(args); cancelled = result.status === 200; return result }
    if (rpc === 'djm_get_service_order' && cancelled) return ok({ ...json, status: 'cancelled' })
    if (rpc === 'djm_list_workshop_records') return ok({ ...json, can_write: !cancelled, linked_job_ids: [jobA, id(12)], items: [...json.items,
      { id: id(12), description: 'Servis AC', status: 'planned', version: 1, description_editable: false, start_block: 'approval_required',
        created_at: at, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
    if (rpc === 'djm_get_pkb_estimation') return ok({ ...json, can_write: !cancelled, jobs: [...json.jobs, { id: id(12), description: 'Servis AC', status: 'planned', version: 1,
      work_approved: false, legacy_quote: false, mechanics: [], issues: [], non_stock_items: [],
      quotes: [{ ...quote('rejected', 'rejected'), id: id(35), lines: lines('rejected', 'rejected').map((line, index) => ({ ...line, id: id(36 + index) })) }] }] })
    return base
  }
}

test('Satu pekerjaan selesai dan satu ditolak: tagihan aktual tetap terbuka', async ({ page, context }) => {
  await stubSupabase(context, { pkb: withSecondJob(pkbMock({ quotes: [quote('approved', 'approved')], jobStatus: 'completed',
    review: { can_decide: true, reviews: [approvedReview] }, calls: [],
    bill: () => ({ pkb_id: pkbId, can_decide: true, ready: true, open_jobs: 0, preview, bills: [] }) })) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  await expect(page.getByRole('heading', { name: 'Tagihan Aktual' })).toBeVisible()
  await expect(page.getByText('Semua pekerjaan yang disetujui sudah selesai.')).toBeVisible()
  await page.getByRole('region', { name: 'Langkah Berikutnya' }).getByText('Lainnya', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Revisi Penawaran PKB' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Batalkan PKB' })).toHaveCount(0)
})

test('PDF penawaran hanya tersedia setelah ACC Owner', async ({ page, context }) => {
  const calls: Options['calls'] = []
  const opts: Options = { quotes: [quote()], review: { can_decide: false, reviews: [review] }, calls }
  await stubSupabase(context, { pkb: (rpc, args) => pkbMock(opts)(rpc, args) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByRole('article', { name: 'Lembar penawaran' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unduh PDF Penawaran' })).toHaveCount(0)
  opts.review = { can_decide: false, reviews: [approvedReview] }
  await page.reload()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh PDF Penawaran' }).click()
  const file = await download
  if (process.env.DJM_PDF_DIR) await file.saveAs(process.env.DJM_PDF_DIR + '/penawaran.pdf')
  // Keputusan pelanggan menampilkan total setelah diskon, sama dengan ACC Owner.
  await page.getByRole('button', { name: 'Pelanggan Menyetujui Penawaran' }).click()
  await expect(page.getByRole('dialog', { name: 'Catat Keputusan Pelanggan' })).toContainText('Total disetujui Rp. 171.000')
})

test('Owner membatalkan PKB dengan alasan; penolakan server dijelaskan', async ({ page, context }) => {
  const sent: Record<string, unknown>[] = []
  await stubSupabase(context, { pkb: withSecondJob(pkbMock({ quotes: [quote('rejected', 'rejected')], review: { can_decide: true, reviews: [approvedReview] }, calls: [] }),
    (args) => { sent.push(args); return sent.length === 1 ? { status: 400, json: { code: '23514', message: 'x', details: 'cancel_paid' } }
      : { status: 200, json: { pkb_id: pkbId, status: 'cancelled' } } }) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  await expect(page.getByRole('button', { name: /^Revisi Penawaran/ }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unduh PDF Penawaran' })).toHaveCount(0)
  await page.getByRole('region', { name: 'Langkah Berikutnya' }).getByText('Lainnya', { exact: true }).click()
  await page.getByRole('button', { name: 'Batalkan PKB' }).click()
  const popup = page.getByRole('dialog', { name: 'Batalkan PKB?' })
  await popup.getByRole('button', { name: 'Batalkan PKB' }).click()
  await expect(popup.getByRole('alert')).toContainText('Isi alasan')
  await popup.getByLabel('Alasan').fill('Pelanggan menolak semua item')
  await noOverflow(page)
  await popup.getByRole('button', { name: 'Batalkan PKB' }).click()
  await expect(popup.getByRole('alert')).toContainText('Uang muka belum dikembalikan')
  if (process.env.DJM_PDF_DIR) { await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: process.env.DJM_PDF_DIR + '/batal.png' }) }
  await popup.getByRole('button', { name: 'Batalkan PKB' }).click()
  await expect(page.getByText('PKB ini sudah dibatalkan.')).toBeVisible()
  expect(sent).toHaveLength(2)
  expect(sent[1]).toMatchObject({ p_pkb_id: pkbId, p_note: 'Pelanggan menolak semua item' })
})

test('Admin tidak melihat tombol Batalkan PKB', async ({ page, context }) => {
  await stubSupabase(context, { pkb: withSecondJob(pkbMock({ quotes: [quote('rejected', 'rejected')], review: { can_decide: false, reviews: [approvedReview] }, calls: [] })) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('region', { name: 'Langkah Berikutnya' }).getByText('Lainnya', { exact: true }).click()
  await expect(page.getByRole('button', { name: /^Riwayat:/ }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Batalkan PKB' })).toHaveCount(0)
})
