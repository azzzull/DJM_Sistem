import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, logout, stubSupabase } from './supabase-mock'

const id = (n: number) => '05100000-0000-4000-a000-' + String(n).padStart(12, '0')
const at = '2026-12-21T03:00:00Z'
const pkbId = id(1)
const approvedBill = { id: id(2), version: 1, status: 'approved', subtotal: '150000.00', line_discount_amount: '0.00', discount_type: null,
  discount_value: null, order_discount_amount: '0.00', grand_total: '150000.00', submitted_at: at, submitted_by: 'Admin Uji',
  decided_at: at, decided_by: 'Owner Uji', note: null, lines: [{ line_id: id(3), job_id: id(4), kind: 'labor', label: 'Jasa servis berkala',
    unit: 'jasa', quoted_qty: '1.000', qty: '1.000', price: '150000.00', amount: '150000.00', suggested_discount: '0.00', discount: '0.00' }] }
type Payment = { id: string; kind: 'payment' | 'refund'; amount: string; method: string; reference: null; note: null; received_at: string; received_by: string }

function pkbState(bill: object = approvedBill) {
  const state = { payments: [] as Payment[], receipt: null as null | string, status: 'ready_for_pickup', calls: [] as { rpc: string; args: Record<string, unknown> }[] }
  const paid = () => state.payments.reduce((sum, p) => sum + (p.kind === 'payment' ? 1 : -1) * Number(p.amount), 0)
  const detail = () => ({ pkb_id: pkbId, order_number: 'PKB-2026-00051', status: state.status, customer: 'Budi Kasir', plate: 'B 51 KSR',
    vehicle: 'Pabrikan Uji Model Uji', customer_phone: '081234567890', odometer_km: 45200, checked_in_at: at, bill, net_paid: paid().toFixed(2), balance: (150000 - paid()).toFixed(2), payments: state.payments,
    receipt: state.receipt ? { id: id(9), number: state.receipt, total: '150000.00', issued_at: at, issued_by: 'Admin Uji', bill } : null,
    can_pay: state.status !== 'completed' && !state.receipt, can_release: Boolean(state.receipt) && state.status !== 'completed' })
  const handler = (rpc: string, args: Record<string, unknown>) => {
    state.calls.push({ rpc, args })
    if (rpc === 'djm_list_cashier_pkbs') return { status: 200, json: { total: 1, items: [{ pkb_id: pkbId, order_number: 'PKB-2026-00051',
      status: state.status, customer: 'Budi Kasir', plate: 'B 51 KSR', bill_status: 'approved', grand_total: '150000.00',
      net_paid: paid().toFixed(2), balance: (150000 - paid()).toFixed(2), receipt_number: state.receipt }] } }
    if (rpc === 'djm_get_pkb_cashier') return { status: 200, json: detail() }
    if (rpc === 'djm_record_pkb_payment') {
      state.payments.push({ id: id(20 + state.payments.length), kind: args.p_kind as 'payment', amount: String(args.p_amount), method: String(args.p_method),
        reference: null, note: null, received_at: at, received_by: 'Admin Uji' })
      if (paid() === 150000) state.receipt = 'KW-2026-00001'
      return { status: 200, json: { id: id(30), receipt_id: state.receipt ? id(9) : null, receipt_number: state.receipt } }
    }
    if (rpc === 'djm_release_pkb_vehicle') { state.status = 'completed'; return { status: 200, json: { pkb_id: pkbId, status: 'completed', released_at: at } } }
    return { status: 404, json: { code: 'P0002', message: 'tidak ada' } }
  }
  return { state, handler }
}

const complaintOrder = () => ({ status: 200, json: { id: pkbId, order_number: 'PKB-2026-00051', status: 'ready_for_pickup', checked_in_at: at, customer: 'Budi Kasir',
  customer_id: id(7), plate: 'B 51 KSR', vehicle: 'Pabrikan Uji Model Uji', handover_requested: false, odometer_km: 45200, complaint: 'Rem bunyi\nsetir bergetar', note: null,
  entrusted_items: [], created_by_name: 'Admin Uji' } })

async function noOverflow(page: Page) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow ${width}px`).toBe(0)
  }
}

test('Cetak HVS memakai desain berlogo dan jasa bukan borongan dirinci per harga', async ({ page, context }) => {
  const line = approvedBill.lines[0]!
  const { handler } = pkbState({ ...approvedBill, labor_flat: false, lines: [
    { ...line, price: '70000.00', amount: '70000.00' }, { ...line, line_id: id(5), label: 'Jasa rem', price: '50000.00', amount: '50000.00' },
    { ...line, line_id: id(6), kind: 'part', label: 'Minyak rem', unit: 'botol', price: '30000.00', amount: '30000.00' }] })
  await stubSupabase(context, { cashier: handler, pkb: complaintOrder })
  await context.route('**/rpc/djm_get_workshop_settings', (route) => route.fulfill({ json: { skip_owner_approval: false, phone: '0812-0000', payment_info: 'Bank Uji 123 a.n. DJM\nBank Dua 456 a.n. DJM' } }))
  await page.addInitScript(() => { Object.assign(window, { prints: 0, print: () => { (window as unknown as { prints: number }).prints += 1 } }) })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/kasir')
  await page.locator('.pkb-list-card').filter({ hasText: 'PKB-2026-00051' }).click()
  await page.getByRole('button', { name: 'Cetak Invoice' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { prints: number }).prints)).toBe(1)
  const sheet = page.locator('.print-design')
  await expect(sheet.locator('.print-line')).toHaveText(['Jasa servis berkalaRp. 70.000', 'Jasa remRp. 50.000', 'Minyak remRp. 30.0001 botol × Rp. 30.000'])
  await expect(sheet.locator('[data-kind="total"], [data-kind="grand"]')).toHaveText(['Total jasaRp. 120.000', 'Total sparepartRp. 30.000', 'TOTAL TAGIHANRp. 150.000'])
  await expect(sheet).toContainText('Keluhan: Rem bunyi setir bergetar')
  expect(await sheet.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  const pdf = await page.pdf({ path: process.env.DJM_PDF_DIR && `${process.env.DJM_PDF_DIR}/cetak-hvs.pdf`, preferCSSPageSize: true, printBackground: true })
  expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1)
})

test('Invoice borongan menulis nama jasa tanpa harga dan satu total jasa', async ({ page, context }) => {
  const line = approvedBill.lines[0]!
  const { handler } = pkbState({ ...approvedBill, labor_flat: true, subtotal: '230000.00', line_discount_amount: '80000.00', lines: [
    { ...line, discount: '50000.00' }, { ...line, line_id: id(5), label: 'Jasa rem', price: '50000.00', amount: '50000.00', discount: '30000.00' },
    { ...line, line_id: id(6), kind: 'part', label: 'Minyak rem', unit: 'botol', price: '30000.00', amount: '30000.00', discount: '0.00' }] })
  await stubSupabase(context, { cashier: handler, pkb: complaintOrder })
  await context.route('**/rpc/djm_get_workshop_settings', (route) => route.fulfill({ json: { skip_owner_approval: false, phone: '0812-0000', payment_info: 'Bank Uji 123 a.n. DJM\nBank Dua 456 a.n. DJM' } }))
  await page.addInitScript(() => { Object.assign(window, { prints: 0, print: () => { (window as unknown as { prints: number }).prints += 1 } }) })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/kasir')
  await page.locator('.pkb-list-card').filter({ hasText: 'PKB-2026-00051' }).click()
  const paper = page.getByRole('article', { name: 'Invoice INV/PKB-2026-00051/1' })
  await expect(paper.getByRole('listitem').nth(0)).toHaveText('Jasa servis berkala')
  await expect(paper.getByRole('listitem').nth(1)).toHaveText('Jasa rem')
  await expect(paper.getByRole('listitem').nth(2)).toHaveText('Total jasaRp. 120.000')
  await expect(paper).not.toContainText('Diskon item')
  await noOverflow(page)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh PDF Invoice' }).click()
  const file = await download
  if (process.env.DJM_PDF_DIR) await file.saveAs(process.env.DJM_PDF_DIR + '/invoice-borongan.pdf')

  // Cetak langsung: satu lembar hitam-putih yang mengikuti lebar kertas, hilang setelah selesai mencetak.
  await page.getByRole('button', { name: 'Cetak Rangkap / Struk Invoice' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { prints: number }).prints)).toBe(1)
  await page.emulateMedia({ media: 'print' })
  const sheet = page.locator('.print-sheet')
  await expect(sheet).toContainText('Telepon: 081234567890')
  await expect(sheet).toContainText('Kilometer: 45.200 km')
  await expect(sheet).toContainText('Bank Uji 123 a.n. DJM')
  await expect(sheet).toContainText('Tel./WhatsApp 0812-0000')
  await expect(sheet).toContainText('Mobil: Pabrikan Uji Model Uji')
  await expect(sheet).toContainText('Keluhan: Rem bunyi setir bergetar')
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText(['Uraian Pekerjaan', 'Uraian Biaya', 'LAMPIRAN SPAREPART'])
  await expect(sheet.locator('.print-body > section').nth(0)).toHaveText('Uraian PekerjaanJasa servis berkalaJasa rem')
  await expect(sheet.locator('.print-body > section').nth(1)).toContainText('JasaRp. 120.000SparepartRp. 30.000SubtotalRp. 150.000TOTAL TAGIHANRp. 150.000')
  await expect(sheet.locator('.print-part').nth(1)).toHaveText('1Minyak rem1 botolRp. 30.000Rp. 30.000')
  await expect(page.locator('#root')).toBeHidden()
  for (const width of [180, 270, 794]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => [...document.querySelectorAll('.print-sheet *')].filter((node) => node.getBoundingClientRect().right > innerWidth + 1).length), `kertas ${width}px`).toBe(0)
  }
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect(sheet).toHaveCount(0)
  for (const [name, width, height] of [['struk', '80mm', '260mm'], ['dotmatrix', '241mm', '140mm'], ['a4', '210mm', '297mm']] as const) {
    // page.pdf memicu afterprint, jadi lembar dibuka lagi untuk setiap ukuran kertas.
    await page.emulateMedia({ media: 'screen' })
    await page.getByRole('button', { name: 'Cetak Rangkap / Struk Invoice' }).click()
    await expect(sheet).toHaveCount(1)
    await page.emulateMedia({ media: null })
    const pdf = await page.pdf({ path: process.env.DJM_PDF_DIR && `${process.env.DJM_PDF_DIR}/cetak-${name}.pdf`, width, height, margin: { top: '5mm', bottom: '5mm', left: '5mm', right: '5mm' } })
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g), `lembar ${name}`).toHaveLength(1)
  }
})

test('Uang muka lalu pelunasan menerbitkan kwitansi dan menanyakan serah terima', async ({ page, context }) => {
  const { state, handler } = pkbState()
  await stubSupabase(context, { cashier: handler, pkb: complaintOrder })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/kasir')
  await expect(page.getByRole('heading', { name: 'Kasir' })).toBeVisible()
  await page.locator('.pkb-list-card').filter({ hasText: 'PKB-2026-00051' }).click()
  await expect(page.getByText('Rp. 150.000').first()).toBeVisible()

  // Tampilan kasir: panel pembayaran langsung di halaman (bukan popup), invoice dapat dicetak dari tagihan yang di-ACC.
  await expect(page.getByRole('article', { name: 'Invoice INV/PKB-2026-00051/1' })).toBeVisible()
  const invoicePdf = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh PDF Invoice' }).click()
  const invoiceFile = await invoicePdf
  expect(invoiceFile.suggestedFilename()).toBe('invoice-PKB-2026-00051-1.pdf')
  if (process.env.DJM_PDF_DIR) await invoiceFile.saveAs(process.env.DJM_PDF_DIR + '/invoice.pdf')
  const pay = page.getByRole('region', { name: 'Pembayaran' })
  await expect(pay.getByLabel('Uang diterima')).toHaveValue('150.000')
  await pay.getByLabel('Uang diterima').fill('50.000')
  await expect(pay.getByText('Sisa setelah bayar')).toBeVisible()
  await pay.getByRole('button', { name: 'Bayar Rp. 50.000' }).click()
  await expect(page.getByText('Pembayaran tersimpan.')).toBeVisible()
  expect(state.calls.find((call) => call.rpc === 'djm_record_pkb_payment')?.args).toMatchObject({ p_kind: 'payment', p_amount: '50000.00', p_method: 'cash' })

  await expect(pay.getByLabel('Uang diterima')).toHaveValue('100.000')
  await pay.getByText('Transfer', { exact: true }).click()
  await expect(pay.getByRole('radio', { name: 'Transfer' })).toBeChecked()
  await pay.getByLabel('Nominal').fill('120.000')
  await pay.getByRole('button', { name: /^Bayar/ }).click()
  await expect(pay.getByRole('alert')).toContainText('melebihi sisa tagihan')
  await pay.getByText('Tunai', { exact: true }).click()
  await pay.getByLabel('Uang diterima').fill('120.000')
  await expect(pay.locator('.checkout-change')).toContainText('Rp. 20.000')
  await pay.getByRole('button', { name: 'Bayar Rp. 100.000' }).click()

  const ask = page.getByRole('dialog', { name: 'Pembayaran lunas' })
  await expect(ask).toContainText('Apakah pelanggan langsung mengambil kendaraan?')
  await ask.getByRole('button', { name: 'Tidak, nanti diambil' }).click()
  await expect(page.getByText('Kendaraan menunggu diambil.')).toBeVisible()
  await expect(page.getByText('KW-2026-00001').first()).toBeVisible()
  const receiptPdf = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh PDF Kwitansi' }).click()
  const receiptFile = await receiptPdf
  expect(receiptFile.suggestedFilename()).toBe('kwitansi-KW-2026-00001.pdf')
  if (process.env.DJM_PDF_DIR) await receiptFile.saveAs(process.env.DJM_PDF_DIR + '/kwitansi.pdf')
  expect(state.calls.some((call) => call.rpc === 'djm_release_pkb_vehicle')).toBe(false)

  await page.getByRole('button', { name: 'Serah Terima Kendaraan' }).click()
  await page.getByRole('dialog', { name: 'Serah Terima Kendaraan' }).getByRole('button', { name: 'Serahkan Kendaraan' }).click()
  await expect(page.getByText('Kendaraan diserahkan.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Serah Terima Kendaraan' })).toHaveCount(0)
  await page.screenshot({ path: process.env.DJM_SHOT ?? 'test-results/kasir-servis.png', fullPage: true })
  await noOverflow(page)
})

test('Nota langsung: Admin mengajukan, Owner ACC dengan diskon, lalu dibayar tunai dengan kembalian', async ({ page, context }) => {
  const part = { id: id(40), sku: 'BSI-01', name: 'Busi Iridium', brand: 'Merek Uji', part_number: null, unit: 'pcs', price: '25000.00', stock: '5.000' }
  const sale = { id: id(41), status: 'pending', sale_number: null as string | null, buyer_name: 'Andi', buyer_phone: '08123456789', note: null,
    subtotal: '50000.00', line_discount_amount: '0.00', discount_type: null as string | null, discount_value: null as string | null,
    order_discount_amount: '0.00', grand_total: '50000.00', created_at: at, created_by: 'Admin Uji', decided_at: null as string | null, decided_by: null as string | null, decision_note: null,
    payment_method: null as string | null, payment_reference: null, cash_tendered: null as string | null, change: null as string | null, paid_at: null as string | null, paid_by: null,
    lines: [{ line_no: 1, sparepart_id: part.id, sku: part.sku, label: part.name, unit: 'pcs', qty: '2.000', price: '25000.00', amount: '50000.00', discount: '0.00', stock: '5.000' }] }
  const calls: { rpc: string; args: Record<string, unknown>; role: string }[] = []
  await stubSupabase(context, {
    cashier(rpc, args, account) {
      calls.push({ rpc, args, role: account.role })
      const owner = account.role === 'owner'
      if (rpc === 'djm_list_cashier_pkbs') return { status: 200, json: { total: 0, items: [] } }
      if (rpc === 'djm_search_sale_spareparts') return { status: 200, json: { items: [part] } }
      if (rpc === 'djm_list_counter_sales') return { status: 200, json: { total: 1, can_decide: owner, pending: sale.status === 'pending' ? 1 : 0,
        items: [{ id: sale.id, status: sale.status, sale_number: sale.sale_number, buyer_name: sale.buyer_name, subtotal: sale.subtotal, grand_total: sale.grand_total, created_at: at, lines: 1 }] } }
      if (rpc === 'djm_create_counter_sale') return { status: 200, json: { id: sale.id, status: 'pending' } }
      if (rpc === 'djm_get_counter_sale') return { status: 200, json: { ...sale, can_decide: owner } }
      if (rpc === 'djm_decide_counter_sale') {
        if (!owner) return { status: 403, json: { code: '42501', message: 'owner' } }
        Object.assign(sale, { status: 'approved', decided_at: at, decided_by: 'Owner Uji', line_discount_amount: '5000.00', discount_type: 'percent',
          discount_value: '10.00', order_discount_amount: '4500.00', grand_total: '40500.00' })
        sale.lines[0]!.discount = '5000.00'
        return { status: 200, json: { id: sale.id, status: 'approved', grand_total: '40500.00' } }
      }
      if (rpc === 'djm_pay_counter_sale') {
        Object.assign(sale, { status: 'paid', sale_number: 'NT-2026-00001', payment_method: 'cash', cash_tendered: '50000.00', change: '9500.00', paid_at: at })
        return { status: 200, json: { id: sale.id, status: 'paid', sale_number: 'NT-2026-00001' } }
      }
      return { status: 404, json: { code: 'P0002', message: 'tidak ada' } }
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/kasir?tab=nota')
  await page.getByRole('button', { name: 'Nota Baru', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Nota Penjualan Langsung' })
  await form.getByLabel('Cari sparepart').fill('busi')
  await page.getByRole('option', { name: /Busi Iridium/ }).click()
  await form.getByRole('textbox', { name: 'Jumlah Busi Iridium' }).fill('9')
  await form.getByLabel('Nama pembeli').fill('Andi')
  await form.getByLabel('Nomor telepon').fill('0812-3456-789')
  await form.getByRole('button', { name: 'Ajukan ke Owner' }).click()
  await expect(form.getByRole('alert')).toContainText('Stok Busi Iridium hanya')
  await form.getByRole('textbox', { name: 'Jumlah Busi Iridium' }).fill('2')
  await expect(form.getByText('Rp. 50.000').first()).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await form.evaluate((node) => [...node.querySelectorAll(":not(.sr-only)")].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible").map((el) => el.tagName + "." + el.className + ":" + el.scrollWidth + "/" + el.clientWidth))).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  await page.screenshot({ path: process.env.DJM_SHOT_FORM ?? 'test-results/kasir-form.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await form.getByRole('button', { name: 'Ajukan ke Owner' }).click()
  await expect(page.getByText('Menunggu persetujuan Owner.')).toBeVisible()
  expect(calls.find((call) => call.rpc === 'djm_create_counter_sale')?.args).toMatchObject({ p_buyer_name: 'Andi', p_buyer_phone: '08123456789',
    p_lines: [{ sparepart_id: part.id, qty: '2' }] })
  await expect(page.getByRole('button', { name: 'Setujui / Tolak' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Pembayaran' })).toHaveCount(0)
  await noOverflow(page)

  await page.setViewportSize({ width: 390, height: 844 })
  await logout(page)
  await login(page, accounts.owner, '/kasir?tab=nota')
  await expect(page.getByText('1 nota menunggu ACC Anda.')).toBeVisible()
  await page.locator('.pkb-list-card').filter({ hasText: 'Andi' }).click()
  await page.getByRole('button', { name: 'Setujui / Tolak' }).click()
  const decide = page.getByRole('dialog', { name: 'Keputusan Nota' })
  await decide.getByText(/Diskon per item/).click()
  await decide.getByLabel('Diskon Busi Iridium').fill('60.000')
  await decide.getByRole('button', { name: 'Setujui' }).click()
  await expect(decide.getByText('Diskon item tidak boleh melebihi nilai item.')).toBeVisible()
  expect(calls.filter((call) => call.rpc === 'djm_decide_counter_sale')).toHaveLength(0)
  await decide.getByLabel('Diskon Busi Iridium').fill('5.000')
  await decide.getByRole('radio', { name: 'Persen (%)' }).check()
  await decide.getByLabel('Persentase diskon').fill('10')
  await expect(decide.getByRole('status', { name: 'Ringkasan diskon' })).toContainText('Rp. 40.500')
  // Alur: isi diskon dulu, bon hasilnya di bawah isian.
  const discountBox = (await decide.getByLabel('Persentase diskon').boundingBox())!
  const billBox = (await decide.getByRole('article', { name: 'Nota setelah diskon' }).boundingBox())!
  expect(billBox.y).toBeGreaterThanOrEqual(discountBox.y + discountBox.height)
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  await page.screenshot({ path: process.env.DJM_SHOT_DISCOUNT ?? 'test-results/kasir-diskon.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await decide.getByRole('button', { name: 'Setujui' }).click()
  await expect(page.getByText('Nota disetujui dengan total Rp. 40.500.')).toBeVisible()
  expect(calls.filter((call) => call.rpc === 'djm_decide_counter_sale').at(-1)?.args).toMatchObject({ p_outcome: 'approved',
    p_line_discounts: [{ line_id: part.id, amount: '5000.00' }], p_discount_type: 'percent', p_discount_value: '10' })
  await expect(page.getByText('Diskon item − Rp. 5.000')).toBeVisible()
  await expect(page.locator('.qs-grand')).toContainText('Rp. 40.500')
  const pay = page.getByRole('region', { name: 'Pembayaran' })
  await expect(pay.getByLabel('Uang diterima')).toHaveValue('40.500')
  await pay.getByLabel('Uang diterima').fill('50.000')
  await expect(pay.locator('.checkout-change')).toContainText('Rp. 9.500')
  await pay.getByRole('button', { name: 'Bayar Rp. 40.500' }).click()
  await expect(page.getByText('Nota NT-2026-00001 lunas. Kembalian Rp. 9.500.')).toBeVisible()
  expect(calls.find((call) => call.rpc === 'djm_pay_counter_sale')?.args).toMatchObject({ p_method: 'cash', p_cash_tendered: '50000.00' })
  const notaPdf = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh PDF Nota' }).click()
  const notaFile = await notaPdf
  expect(notaFile.suggestedFilename()).toBe('nota-NT-2026-00001.pdf')
  if (process.env.DJM_PDF_DIR) await notaFile.saveAs(process.env.DJM_PDF_DIR + '/nota.pdf')
  await page.screenshot({ path: process.env.DJM_SHOT_NOTA ?? 'test-results/kasir-nota.png', fullPage: true })
  await noOverflow(page)
})

test('Owner membatalkan nota yang sudah disetujui; Admin tidak melihat aksinya', async ({ page, context }) => {
  const line = { line_no: 1, sparepart_id: id(40), sku: 'BSI-01', label: 'Busi Iridium', unit: 'pcs', qty: '2.000', price: '25000.00', amount: '50000.00', discount: '0.00', stock: '3.000' }
  const sale = { id: id(41), status: 'approved', sale_number: null, buyer_name: 'Andi', buyer_phone: null, note: null, subtotal: '50000.00',
    line_discount_amount: '0.00', discount_type: null, discount_value: null, order_discount_amount: '0.00', grand_total: '50000.00', created_at: at,
    created_by: 'Admin Uji', decided_at: at, decided_by: 'Owner Uji', decision_note: null, payment_method: null, payment_reference: null,
    cash_tendered: null, change: null, paid_at: null, paid_by: null, cancelled_at: null as string | null, cancelled_by: null as string | null,
    cancel_note: null as string | null, lines: [line] }
  const cancels: Record<string, unknown>[] = []
  await stubSupabase(context, {
    cashier(rpc, args, account) {
      if (rpc === 'djm_list_counter_sales') return { status: 200, json: { total: 1, can_decide: account.role === 'owner', pending: 0,
        items: [{ id: sale.id, status: sale.status, sale_number: null, buyer_name: 'Andi', subtotal: '50000.00', grand_total: '50000.00', created_at: at, lines: 1 }] } }
      if (rpc === 'djm_get_counter_sale') return { status: 200, json: { ...sale, can_decide: account.role === 'owner' } }
      if (rpc !== 'djm_cancel_counter_sale') return { status: 200, json: { total: 0, items: [] } }
      cancels.push(args)
      if (cancels.length === 1) return { status: 503, json: { message: 'Respons terputus' } }
      Object.assign(sale, { status: 'cancelled', cancelled_at: at, cancelled_by: 'Owner Uji', cancel_note: 'Pembeli batal' })
      return { status: 200, json: { id: sale.id, status: 'cancelled' } }
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/kasir?tab=nota')
  await page.locator('.pkb-list-card').filter({ hasText: 'Andi' }).click()
  await expect(page.getByRole('region', { name: 'Pembayaran' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Batalkan Nota' })).toHaveCount(0)
  await logout(page)
  await login(page, accounts.owner, '/kasir?tab=nota')
  await page.locator('.pkb-list-card').filter({ hasText: 'Andi' }).click()
  await page.getByRole('button', { name: 'Batalkan Nota' }).click()
  const dialog = page.getByRole('dialog', { name: 'Batalkan nota?' })
  const send = dialog.getByRole('button', { name: 'Batalkan Nota' })
  await send.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  expect(cancels).toHaveLength(0)
  await dialog.getByLabel('Alasan').fill('Pembeli batal')
  await send.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await send.click()
  await expect(page.getByText('Nota dibatalkan. Stok sudah dikembalikan.')).toBeVisible()
  expect(cancels[1]).toEqual(cancels[0])
  expect(cancels[0]).toMatchObject({ p_sale_id: sale.id, p_note: 'Pembeli batal', p_request_key: expect.any(String) })
  await expect(page.getByRole('region', { name: 'Pembayaran' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Batalkan Nota' })).toHaveCount(0)
  await noOverflow(page)
})

test('Respons pembayaran hilang: isian terkunci dan Bayar mengulang permintaan yang sama', async ({ page, context }) => {
  const { state, handler } = pkbState()
  const attempts: Record<string, unknown>[] = []
  await stubSupabase(context, { cashier: (rpc, args) => {
    if (rpc !== 'djm_record_pkb_payment') return handler(rpc, args)
    attempts.push(args)
    // Percobaan pertama tersimpan di server, tetapi jawabannya tidak sampai.
    if (attempts.length === 1) { handler(rpc, args); return { status: 504, json: { message: 'Gateway Timeout' } } }
    if (attempts.length === 2) return { status: 401, json: { code: 'PGRST303', message: 'JWT expired' } }
    return { status: 200, json: { id: id(30), receipt_id: null, receipt_number: null } }
  } })
  await login(page, accounts.admin, '/kasir')
  await page.getByRole('button', { name: 'Buka tagihan PKB-2026-00051' }).click()
  const pay = page.getByRole('region', { name: 'Pembayaran' })
  await pay.getByLabel('Uang diterima').fill('50.000')
  await pay.getByRole('button', { name: 'Bayar Rp. 50.000' }).click()
  await expect(pay.getByRole('alert')).toContainText('belum terkonfirmasi')
  await expect(pay.getByLabel('Uang diterima')).toBeDisabled()
  // Sesi habis saat mengulang tidak membuktikan percobaan pertama gagal: isian tetap terkunci.
  await pay.getByRole('button', { name: 'Bayar Rp. 50.000' }).click()
  await expect(pay.getByRole('alert')).toContainText('Sesi tidak berlaku')
  await expect(pay.getByLabel('Uang diterima')).toBeDisabled()
  await pay.getByRole('button', { name: 'Bayar Rp. 50.000' }).click()
  await expect(page.getByText('Pembayaran tersimpan.')).toBeVisible()
  expect(attempts).toHaveLength(3)
  expect(attempts[1]).toEqual(attempts[0])
  expect(attempts[2]).toEqual(attempts[0])
  expect(state.payments).toHaveLength(1)
  await expect(pay.getByLabel('Uang diterima')).toBeEnabled()
})
