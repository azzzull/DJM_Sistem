import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const saleId = '07400000-0000-4000-a000-000000000001'
const partId = '07400000-0000-4000-a000-000000000002'
const at = '2026-12-29T03:00:00Z'

test('Owner menyalakan mode tanpa ACC; kegagalan tidak dianggap berhasil', async ({ page, context }) => {
  let on = false
  let fail = true
  const calls: unknown[] = []
  await stubSupabase(context)
  await context.route('**/rpc/djm_get_workshop_settings', (route) => route.fulfill({ json: { skip_owner_approval: on } }))
  await context.route('**/rpc/djm_set_owner_approval_skip', (route) => {
    calls.push(route.request().postDataJSON())
    if (fail) return route.fulfill({ status: 500, json: { code: 'XX000', message: 'gagal' } })
    on = true
    return route.fulfill({ json: { skip_owner_approval: on } })
  })
  await login(page, accounts.owner, '/lainnya/pengaturan')
  const toggle = page.getByRole('switch', { name: 'Selesaikan tagihan tanpa ACC Owner' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(page.getByText(/^Pengaturan belum terkonfirmasi/)).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  fail = false
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText(/^Menyala\. Admin boleh/)).toBeVisible()
  expect(calls).toEqual([{ p_on: true }, { p_on: true }])
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px`).toBe(0)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  if (process.env.DJM_SHOT_SKIP) await page.screenshot({ path: process.env.DJM_SHOT_SKIP })
})

test('Admin tidak melihat setelan persetujuan Owner', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.admin, '/lainnya/pengaturan')
  await expect(page.getByRole('heading', { name: 'Akun' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Selesaikan tagihan tanpa ACC Owner' })).toHaveCount(0)
  await expect(page.getByLabel('Nomor rekening')).toHaveCount(0)
})

test('Mode menyala: Admin menyetujui nota dengan catatan telepon, tetapi tidak dapat membatalkannya', async ({ page, context }) => {
  let status = 'pending'
  let belowCost = true
  const calls: { rpc: string; args: Record<string, unknown> }[] = []
  await stubSupabase(context, { cashier: (rpc, args) => {
    calls.push({ rpc, args })
    if (rpc === 'djm_decide_counter_sale' && belowCost) {
      belowCost = false
      return { status: 400, json: { code: 'DJ098', details: 'below_cost', hint: null, message: 'Diskon Admin membuat harga di bawah modal.' } }
    }
    if (rpc === 'djm_decide_counter_sale') { status = 'approved'; return { status: 200, json: { id: saleId, status, grand_total: '50000.00' } } }
    if (rpc === 'djm_get_counter_sale') return { status: 200, json: { id: saleId, status, sale_number: null, buyer_name: 'Budi', buyer_phone: null, note: null,
      subtotal: '50000.00', line_discount_amount: '0.00', discount_type: null, discount_value: null, order_discount_amount: '0.00', grand_total: '50000.00',
      created_at: at, created_by: 'Admin Uji', decided_at: status === 'pending' ? null : at, decided_by: status === 'pending' ? null : 'Admin Uji',
      decision_note: null, payment_method: null, payment_reference: null, cash_tendered: null, change: null, paid_at: null, paid_by: null,
      cancelled_at: null, cancelled_by: null, cancel_note: null, can_decide: true,
      lines: [{ line_no: 1, sparepart_id: partId, sku: 'SP-1', label: 'Busi', unit: 'pcs', qty: '1.000', price: '50000.00', amount: '50000.00', discount: '0.00', stock: '5.000' }] } }
    return { status: 200, json: { total: 0, items: [], pending: 0, can_decide: true } }
  } })
  await login(page, accounts.admin, `/kasir?tab=nota&id=${saleId}`)
  await page.getByRole('button', { name: 'Setujui / Tolak' }).click()
  const dialog = page.getByRole('dialog', { name: 'Keputusan Nota' })
  await dialog.getByLabel(/^Catatan/).fill('Owner OK lewat telepon')
  await dialog.getByRole('button', { name: 'Setujui' }).click()
  await expect(dialog.getByRole('alert')).toContainText('di bawah modal')
  await dialog.getByRole('button', { name: 'Setujui' }).click()
  await expect(page.getByRole('region', { name: 'Pembayaran' })).toBeVisible()
  expect(calls.find((call) => call.rpc === 'djm_decide_counter_sale')?.args).toMatchObject({ p_outcome: 'approved', p_note: 'Owner OK lewat telepon' })
  await expect(page.getByRole('button', { name: 'Batalkan Nota' })).toHaveCount(0)
})

test('Owner mengisi telepon dan rekening untuk dokumen; kegagalan tidak dianggap tersimpan', async ({ page, context }) => {
  let fail = true
  const calls: unknown[] = []
  await stubSupabase(context)
  await context.route('**/rpc/djm_set_workshop_document_details', (route) => {
    const args = route.request().postDataJSON() as { p_phone: string; p_payment_info: string }
    calls.push(args)
    return fail ? route.fulfill({ status: 500, json: { code: 'XX000', message: 'gagal' } })
      : route.fulfill({ json: { skip_owner_approval: false, phone: args.p_phone.trim(), payment_info: args.p_payment_info } })
  })
  await login(page, accounts.owner, '/lainnya/pengaturan')
  const box = page.getByRole('region', { name: 'Dokumen dan rekening' })
  await box.getByLabel('Telepon / WhatsApp bengkel').fill(' 0812-0000')
  await box.getByLabel('Nomor rekening').fill('Bank Uji 123 a.n. DJM')
  await box.getByRole('button', { name: 'Simpan' }).click()
  await expect(box.getByRole('alert')).toContainText('belum tersimpan')
  fail = false
  await box.getByRole('button', { name: 'Simpan' }).click()
  await expect(box.getByRole('status')).toContainText('Tersimpan')
  await expect(box.getByLabel('Telepon / WhatsApp bengkel')).toHaveValue('0812-0000')
  expect(calls.at(-1)).toEqual({ p_phone: ' 0812-0000', p_payment_info: 'Bank Uji 123 a.n. DJM' })
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px`).toBe(0)
  }
})
