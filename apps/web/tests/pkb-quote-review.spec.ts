import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (number: number) => '04700000-0000-4000-a000-' + String(number).padStart(12, '0')
const pkbId = id(10)
const jobA = id(11)
const sentAt = '2026-11-25T03:00:00Z'
const ok = (json: object | null) => ({ status: 200, json })
const quote = { id: id(30), version: 1, status: 'sent', sent_at: sentAt, channel: 'whatsapp', configuration_id: null, total: '100000.00',
  lines: [{ id: id(31), kind: 'labor', reference_id: id(32), label: 'Ganti oli', qty: '1.000', unit: 'jasa', price: '100000.00', amount: '100000.00',
    sku: null, brand: null, part_number: null, verified_fit: false, decision: null, stock: null }] }
const review = { id: id(40), status: 'pending', subtotal: '100000.00', discount_type: null, discount_value: null, discount_amount: '0.00',
  grand_total: '100000.00', submitted_at: sentAt, submitted_by: 'Admin Uji', decided_at: null, decided_by: null, note: null, estimate_ids: [id(30)] }

function pkbMock(opts: { role: 'admin' | 'owner'; quotes: object[]; review: object; decided?: Record<string, unknown>[] }) {
  return (rpc: string, args: Record<string, unknown>) => {
    if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-047', status: 'diagnosing', checked_in_at: sentAt,
      customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 047 QA', complaint: 'Servis', note: null,
      handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
    if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
    if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
    if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA], records_has_more: false,
      records: [], items: [{ id: jobA, description: 'Ganti oli', status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
        created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
    if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: null, year: null, vehicle_id: id(26), brand_id: null, configuration: null, can_write: true,
      jobs: [{ id: jobA, description: 'Ganti oli', status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: opts.quotes, issues: [], non_stock_items: [] }] })
    if (rpc === 'djm_get_pkb_quote_review') return ok({ pkb_id: pkbId, required: true, can_decide: opts.role === 'owner', ...opts.review })
    if (rpc === 'djm_decide_pkb_quote_review') { opts.decided?.push(args); return ok({ id: review.id }) }
    return ok(null)
  }
}
const approvedReview = { ...review, status: 'approved', decided_at: sentAt, decided_by: 'Owner Uji' }
const withDecision = (outcome: 'approved' | 'rejected') => ({ ...quote, lines: [{ ...quote.lines[0], decision: { outcome, channel: 'whatsapp', confirmed_at: sentAt, actor: 'Admin Uji', evidence_reference: null } }] })

test('Setelah ACC Owner: CTA pelanggan menyetujui penawaran', async ({ page, context }) => {
  await stubSupabase(context, { pkb: pkbMock({ role: 'admin', quotes: [quote], review: { reviews: [approvedReview], unsubmitted: [] } }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByText('Siap dikirim ke pelanggan')).toBeVisible()
  await page.getByRole('button', { name: 'Catat Keputusan' }).click()
  const popup = page.getByRole('dialog', { name: 'Catat Keputusan Pelanggan' })
  await expect(popup).toContainText('Semua disetujui: pekerjaan langsung dapat dikerjakan.')
  await popup.getByRole('button', { name: 'Tolak Semua' }).click()
  await expect(popup).toContainText('Item yang ditolak tidak dikerjakan dan tidak ditagihkan')
})

test('Ada item ditolak: Revisi Penawaran v2 lalu kembali ke Owner', async ({ page, context }) => {
  await stubSupabase(context, { pkb: pkbMock({ role: 'admin', quotes: [withDecision('rejected')], review: { reviews: [approvedReview], unsubmitted: [] } }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByText('Semua item ditolak').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Revisi Penawaran', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Catat Keputusan' })).toHaveCount(0)
})

test('Semua disetujui: tahap selesai', async ({ page, context }) => {
  await stubSupabase(context, { pkb: pkbMock({ role: 'admin', quotes: [withDecision('approved')], review: { reviews: [approvedReview], unsubmitted: [] } }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByText('Semua item disetujui pelanggan. Pekerjaan dapat dikerjakan.')).toBeVisible()
})

for (const role of ['admin', 'owner'] as const) {
  test(`Tahap Penawaran menunggu ACC Owner (${role})`, async ({ page, context }) => {
    const decided: Record<string, unknown>[] = []
    await stubSupabase(context, {
      pkb(rpc, args) {
        if (rpc === 'djm_get_service_order') return ok({ id: pkbId, order_number: 'PKB-QA-047', status: 'diagnosing', checked_in_at: sentAt,
          customer: 'Pelanggan Uji', vehicle: 'Pabrikan Uji Model Uji', plate: 'B 047 QA', complaint: 'Servis', note: null,
          handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] })
        if (rpc === 'djm_get_workshop_context') return ok({ pkb_id: pkbId, mechanics: [], custody: null, custody_history: [], custody_has_more: false, legacy_handover: null, inspection: null })
        if (rpc === 'djm_get_vehicle_overnight_custody') return ok({ pkb_id: pkbId, status: 'undecided', version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null })
        if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA], records_has_more: false,
          records: [], items: [{ id: jobA, description: 'Ganti oli', status: 'planned', version: 1, description_editable: true, start_block: 'approval_required',
            created_at: sentAt, started_at: null, completed_at: null, mechanics_ready: false, mechanics: [] }] })
        if (rpc === 'djm_get_pkb_estimation') return ok({ pkb_id: pkbId, model_id: null, year: null, vehicle_id: id(26), brand_id: null, configuration: null, can_write: true,
          jobs: [{ id: jobA, description: 'Ganti oli', status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], quotes: [quote], issues: [], non_stock_items: [] }] })
        if (rpc === 'djm_get_pkb_quote_review') return ok({ pkb_id: pkbId, required: true, can_decide: role === 'owner', reviews: [review], unsubmitted: [] })
        if (rpc === 'djm_decide_pkb_quote_review') { decided.push(args); return ok({ id: review.id }) }
        return ok(null)
      },
    })
    await login(page, accounts[role], `/servis/${pkbId}`)
    await expect(page.getByRole('list', { name: 'Tahap PKB' }).getByRole('listitem').nth(2)).toHaveAttribute('aria-current', 'step')
    await expect(page.getByRole('region', { name: 'Langkah Berikutnya' })).toContainText(role === 'owner' ? 'Setujui penawaran' : 'Tunggu ACC Owner')
    await expect(page.getByRole('list', { name: 'Daftar pekerjaan' })).toContainText('Belum di-ACC Owner')
    await expect(page.getByRole('article', { name: 'Lembar penawaran' })).toContainText('Rp. 100.000')
    await expect(page.getByText(role === 'owner' ? 'Perlu persetujuan Anda' : 'Menunggu ACC Owner').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Catat Keputusan' })).toHaveCount(0)
    if (role === 'admin') {
      await expect(page.getByRole('region', { name: 'Persetujuan Owner' })).toHaveCount(0)
      return
    }
    const box = page.getByRole('region', { name: 'Persetujuan Owner' })
    await box.getByLabel('Persen (%)').check()
    await box.getByRole('textbox', { name: 'Persentase diskon' }).fill('10')
    await expect(box.getByRole('status')).toContainText('Rp. 90.000')
    await box.getByRole('button', { name: /^Setujui/ }).click()
    await expect.poll(() => decided.length).toBe(1)
    expect(decided[0]).toMatchObject({ p_pkb_id: pkbId, p_review_id: review.id, p_outcome: 'approved', p_discount_type: 'percent', p_discount_value: '10',
      p_estimate_ids: [quote.id] })
  })
}

test('Penawaran yang masih menunggu tetap tampil walau ada ACC yang lebih baru; isi berubah ditolak dengan pesan jelas', async ({ page, context }) => {
  const base = pkbMock({ role: 'owner', quotes: [quote],
    review: { reviews: [{ ...approvedReview, id: id(41), estimate_ids: [id(39)] }, review], unsubmitted: [] } })
  await stubSupabase(context, { pkb: (rpc, args) => rpc === 'djm_decide_pkb_quote_review'
    ? { status: 400, json: { code: 'DJ091', message: 'Isi penawaran berubah sejak dibuka.', details: null, hint: null } } : base(rpc, args) })
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const box = page.getByRole('region', { name: 'Persetujuan Owner' })
  await box.getByRole('button', { name: /^Setujui/ }).click()
  await expect(box.getByRole('alert')).toHaveText('Isi penawaran berubah sejak Anda membukanya. Muat ulang halaman, lalu periksa lagi sebelum menyetujui.')
})

// Setelan wajib-ACC di server mati, tetapi mode tanpa ACC juga mati: Admin tetap harus lewat Owner dulu.
test('Penawaran belum diajukan: tombol utama Ajukan ke Owner, bukan Catat Keputusan; tanpa ACC langsung ke pelanggan', async ({ page, context }) => {
  let skip = false
  let submitted = false
  const submits: unknown[] = []
  const base = pkbMock({ role: 'admin', quotes: [quote], review: {} })
  await stubSupabase(context, { pkb: (rpc, args) => {
    if (rpc === 'djm_get_pkb_quote_review') return ok({ pkb_id: pkbId, required: false, can_decide: skip, auto_submit: true,
      reviews: submitted ? [review] : [], unsubmitted: submitted ? [] : [quote.id] })
    if (rpc === 'djm_submit_pkb_quote_review') { submitted = true; submits.push(args.p_estimate_ids); return ok({ id: review.id }) }
    return base(rpc, args)
  } })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const next = page.getByRole('region', { name: 'Langkah Berikutnya' })
  await expect(next).toContainText('Ajukan penawaran ke Owner')
  await expect(page.getByRole('button', { name: 'Catat Keputusan' })).toHaveCount(0)
  await next.getByRole('button', { name: 'Ajukan ke Owner' }).click()
  await expect(next).toContainText('Tunggu ACC Owner')
  expect(submits).toEqual([[quote.id]])
  await expect(page.getByRole('button', { name: /Catat Keputusan|Ajukan ke Owner/ })).toHaveCount(0)
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow ${width}px`).toBe(0)
  }
  skip = true
  submitted = false
  await page.reload()
  await expect(next.getByRole('button', { name: 'Catat Keputusan' })).toBeVisible()
  await expect(page.getByText(/ACC Owner|diajukan ke Owner/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Beri Diskon' })).toBeVisible()
})

const mainHeadings = (page: import('@playwright/test').Page) =>
  page.locator('.pkb-main > .pkb-phase-section').locator('h2').allInnerTexts()

test('Tahap Penawaran: section Penawaran tampil paling atas', async ({ page, context }) => {
  await stubSupabase(context, { pkb: pkbMock({ role: 'admin', quotes: [quote], review: { reviews: [review], unsubmitted: [] } }) })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByRole('article', { name: 'Lembar penawaran' })).toBeVisible()
  expect((await mainHeadings(page))[0]).toBe('Penawaran')
  await expect(page.locator('.pkb-phase-section[data-focus="true"]').getByRole('article', { name: 'Lembar penawaran' })).toBeVisible()
})

test('Tahap Pengerjaan: progres maju walau status server Pengecekan dan sparepart mendesak bisa ditambah', async ({ page, context }) => {
  const base = pkbMock({ role: 'admin', quotes: [withDecision('approved')], review: { reviews: [approvedReview], unsubmitted: [] } })
  await stubSupabase(context, { pkb: (rpc, args) => {
    if (rpc === 'djm_list_workshop_records') return ok({ pkb_id: pkbId, can_write: true, has_more: false, linked_job_ids: [jobA], records_has_more: false,
      records: [], items: [{ id: jobA, description: 'Ganti oli', status: 'in_progress', version: 2, description_editable: false, start_block: null,
        created_at: sentAt, started_at: sentAt, completed_at: null, mechanics_ready: true, mechanics: [] }] })
    return base(rpc, args)
  } })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByRole('list', { name: 'Tahap PKB' }).getByRole('listitem').nth(4)).toHaveAttribute('aria-current', 'step')
  await expect(page.getByText('Tahap 5 dari 6: Dikerjakan')).toBeVisible()
  expect((await mainHeadings(page))[0]).toBe('Pengerjaan')
  await expect(page.getByRole('button', { name: 'Tambah Pekerjaan / Sparepart' })).toBeVisible()
  await expect(page.getByText('Penawaran Disetujui')).toBeVisible()
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow ${width}px`).toBe(0)
  }
})
