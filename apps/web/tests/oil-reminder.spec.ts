import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const ok = (json: object | number | null) => ({ status: 200, json })
const id = (number: number) => '05900000-0000-4000-a000-' + String(number).padStart(12, '0')
const base = { maintenance_type: 'engine_oil', version: 3, customer_id: id(90), phone: '0812-3456-7890', wa_number: '6281234567890', last_actual_date: '2026-05-20', source: 'djm',
  maintenance_due_at: '2026-11-20', next_followup_at: '2026-11-20', last_contacted_at: null, view: 'due', overdue: true }
const due = { ...base, schedule_id: id(1), vehicle_id: id(11), plate: 'B 1234 OLI', vehicle: 'Hyundai Grand Avega GL', customer_name: 'Budi Santoso' }
const noPhone = { ...base, maintenance_type: 'timing_belt', schedule_id: id(2), vehicle_id: id(12), plate: null, vehicle: 'Kia Carnival ' + 'W'.repeat(60), customer_name: 'Sari ' + 'S'.repeat(60),
  phone: null, wa_number: null, source: 'external_self_reported', next_followup_at: '2026-12-01', visit_date: '2026-12-01' }
const off = { ...due, schedule_id: id(3), view: 'inactive', next_followup_at: null, overdue: false }
const history = { schedule: due, events: [
  { id: id(21), actual_date: '2026-05-20', source: 'djm', status: 'confirmed', notes: null, pkb_id: id(31), pkb_number: 'PKB-OLI', recorded_by: 'Admin Uji', created_at: '2026-05-20T03:00:00Z' },
  { id: id(22), actual_date: '2025-10-01', source: 'external_self_reported', status: 'voided', notes: 'Salah catat', pkb_id: null, pkb_number: null, recorded_by: null, created_at: '2025-10-01T03:00:00Z' }],
followups: [{ id: id(23), outcome: 'not_ready', method: 'phone', contacted_at: '2026-06-01T03:00:00Z', next_followup_at: '2026-07-01', note: 'Masih jarang dipakai', customer: 'Budi Santoso', actor: 'Admin Uji' }] }
const totals = { sales: '1250000.00', cash: '900000.00', service_sales: '1000000.00', counter_sales: '250000.00', service_documents: 4, counter_documents: 2,
  purchases: '300000.00', pkb_in: 6, pkb_done: 4, margin: { labor: { sales: '600000.00', cost: '0', unknown: '0' },
    parts: { sales: '350000.00', cost: '250000.00', unknown: '50000.00' }, counter: { sales: '250000.00', cost: '200000.00', unknown: '0' } } }
const slot = { labor_margin: '60000.00', parts_margin: '-15000.00', unknown_cost: '5000.00' }
const activity = { id: id(41), title: 'Tagihan menunggu ACC', subject: 'B 1234 OLI · PKB-OLI', link: `/servis/${id(31)}`, at: '2026-12-25T02:00:00Z' }
const summary = { date: '2026-12-25', oil_due: 2, oil_items: [{ maintenance_type: 'brake', vehicle_id: id(11), plate: 'B 1234 OLI', vehicle: 'Avega', customer_name: 'Budi Santoso',
  maintenance_due_at: '2026-11-20', next_followup_at: '2026-11-20', view: 'due' }], activities: [activity] }

function report(args: Record<string, unknown>): Record<string, unknown> {
  if (args.p_unit === 'month') return { ...report({ ...args, p_to: args.p_from, p_unit: 'day' }), to: args.p_to, unit: 'month', previous_from: '2025-01-01', previous_to: '2025-12-25',
    services: Array.from({ length: 60 }, (_, index) => ({ name: `Jasa ${index + 1}`, count: 60 - index })),
    series: Array.from({ length: Number(String(args.p_to).slice(5, 7)) }, (_, index) => ({ date: `${String(args.p_from).slice(0, 4)}-${String(index + 1).padStart(2, '0')}-01`,
      sales: `${(index + 1) * 1000000}.00`, cash: `${(index + 1) * 900000}.00`, purchases: '250000.00', ...slot })) }
  const from = Date.parse(`${args.p_from}T00:00:00Z`)
  const length = (Date.parse(`${args.p_to}T00:00:00Z`) - from) / 86_400_000 + 1
  return { from: args.p_from, to: args.p_to, unit: 'day', previous_from: '2026-10-01', previous_to: '2026-10-31', current: totals, previous: { ...totals, sales: '1000000.00', cash: '0' },
    series: Array.from({ length }, (_, index) => ({ date: new Date(from + index * 86_400_000).toISOString().slice(0, 10),
      sales: `${(index % 5) * 125000}.00`, cash: index === 1 ? '-50000.00' : `${(index % 4) * 98500}.00`, purchases: '0', ...slot })),
    services: [{ name: 'Ganti Oli', count: 3 }, { name: 'Servis ' + 'X'.repeat(60), count: 1 }], parts: [{ name: 'Oli Mesin 5W-30', unit: 'liter', qty: '12.5' }] }
}

async function sideways(page: Page) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => [...document.querySelectorAll('main *, dialog[open] *')].filter((element) => {
      const { width, left, right } = element.getBoundingClientRect()
      return width > 1 && !element.closest('.sr-only, .management-table-frame') && (left < -1 || right > innerWidth + 1)
    }).map((element) => element.className || element.tagName)), `lebar ${width}`).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
}

test('Admin membuka pengingat dari Lainnya, WhatsApp berisi pesan, dan mencatat respons', async ({ page, context }) => {
  const calls: [string, Record<string, unknown>][] = []
  let stale = true
  await stubSupabase(context, { oil(rpc, args) {
    calls.push([rpc, args])
    if (rpc === 'djm_get_dashboard_summary') return ok({ ...summary, role: 'admin', low_stock: 1 })
    if (rpc === 'djm_get_oil_history') return ok(history)
    if (rpc === 'djm_record_oil_followup' && stale) {
      stale = false
      return { status: 409, json: { code: '40001', message: 'Pengingat sudah diperbarui pengguna lain. Muat ulang data.', details: 'oil_stale' } }
    }
    if (rpc !== 'djm_list_oil_reminders') return ok({})
    return ok({ counts: { due: 2, upcoming: 0, snoozed: 0, inactive: 1 }, items: args.p_view === 'due' ? [due, noPhone] : args.p_view === 'inactive' ? [off] : [] })
  } })
  await login(page, accounts.admin, '/lainnya')
  await page.locator('#konten').getByRole('link', { name: /Pengingat Servis/ }).click()
  await expect(page).toHaveURL('/pengingat-oli')
  const rows = page.getByRole('table', { name: 'Perlu dihubungi' }).locator('tbody tr')
  await expect(rows).toHaveCount(2)
  const link = page.getByRole('link', { name: 'Hubungi pemilik B 1234 OLI, ganti oli via WhatsApp' })
  await expect(link).toHaveAttribute('href', /^https:\/\/wa\.me\/6281234567890\?text=.*Diant%20Jaya%20Motor/)
  await expect(rows.first()).toContainText(/ lalu20 Mei 2026 · DJM/)
  await expect(rows.first()).toContainText(/lewat .+20 Nov 2026/)
  await expect(rows.nth(1)).toContainText('Ganti timing belt')
  await expect(rows.nth(1)).toContainText('Janji datang 1 Des 2026')
  await expect(rows.nth(1)).toContainText('Nomor WhatsApp belum valid')
  await expect(rows.nth(1).getByRole('link')).toHaveCount(0)
  if (process.env.DJM_SHOT) for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.screenshot({ path: `${process.env.DJM_SHOT}/pengingat-${width}.png` })
  }
  await sideways(page)

  const last = (rpc: string) => calls.filter(([name]) => name === rpc).at(-1)?.[1]
  await page.getByRole('button', { name: 'Catat respons B 1234 OLI' }).click()
  const dialog = page.getByRole('dialog', { name: 'Catat respons' })
  await sideways(page)
  if (process.env.DJM_SHOT) {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: `${process.env.DJM_SHOT}/respons.png` })
  }
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Pilih tanggal datang.')
  await dialog.getByLabel('Tanggal datang').click()
  await page.getByRole('button', { name: 'Hari ini', exact: true }).click()
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('alert')).toContainText('sudah diperbarui pengguna lain')
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Respons B 1234 OLI tersimpan.' })).toBeVisible()
  expect(last('djm_record_oil_followup')).toMatchObject({ p_schedule_id: id(1), p_expected_version: 3, p_outcome: 'visit_agreed', p_contact_method: 'whatsapp' })
  expect(last('djm_record_oil_followup')!.p_next_followup).toMatch(/^\d{4}-\d{2}-\d{2}$/)

  await page.getByRole('button', { name: 'Catat respons B 1234 OLI' }).click()
  await dialog.getByLabel('Respons pelanggan').click()
  await page.getByRole('option', { name: 'Sudah servis di bengkel lain' }).click()
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Pilih tanggal ganti oli.')
  await dialog.getByLabel('Tanggal ganti oli').click()
  await page.getByRole('button', { name: 'Hari ini', exact: true }).click()
  await dialog.getByRole('button', { name: 'Simpan' }).click()
  await expect(dialog).toHaveCount(0)
  expect(last('djm_record_external_oil_change')).toMatchObject({ p_vehicle_id: id(11), p_contact_method: 'whatsapp', p_type: 'engine_oil' })

  await page.getByRole('button', { name: 'Riwayat B 1234 OLI' }).click()
  await expect(page.getByRole('dialog', { name: 'Riwayat B 1234 OLI, ganti oli' })).toContainText('Masih jarang dipakai')
  await sideways(page)
  await page.keyboard.press('Escape')
  await page.getByRole('combobox', { name: 'Jenis servis' }).click()
  await page.getByRole('option', { name: 'Servis rem' }).click()
  await expect.poll(() => last('djm_list_oil_reminders')!.p_type).toBe('brake')
  await page.getByRole('button', { name: /^Nonaktif/ }).click()
  await page.getByRole('button', { name: 'Aktifkan pengingat B 1234 OLI' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Aktifkan', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'tersimpan' })).toBeVisible()
  expect(last('djm_record_oil_followup')).toMatchObject({ p_outcome: 'reactivated', p_next_followup: null })
})

test('pengingat gagal dimuat dapat dicoba lagi', async ({ page, context }) => {
  let broken = true
  await stubSupabase(context, { oil: () => broken ? { status: 503, json: { message: 'x' } } : ok({ counts: { due: 0, upcoming: 0, snoozed: 0, inactive: 0 }, items: [] }) })
  await login(page, accounts.admin, '/pengingat-oli')
  await expect(page.getByRole('alert')).toContainText('Pengingat gagal dimuat')
  broken = false
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.getByText('Tidak ada pelanggan yang perlu dihubungi')).toBeVisible()
})

for (const role of ['owner', 'admin'] as const) {
  test(`kartu Beranda ${role} terisi dan membuka daftarnya`, async ({ page, context }) => {
    await stubSupabase(context, {
      pkb: (rpc) => ok(rpc === 'djm_list_recent_pkb' ? [] : role === 'owner' ? { role, active: 3 } : { role, checked_in_today: 1, in_progress: 2, awaiting_customer_approval: 0 }),
      oil: () => ok({ ...summary, role, ...(role === 'owner' ? { cash_today: '12500000.00', sales_today: '0', approvals: 5 } : { low_stock: 4 }) }),
    })
    await login(page, accounts[role])
    const card = (title: string) => page.locator('a.metric').filter({ hasText: title })
    const expected = role === 'owner'
      ? [['Uang masuk hari ini', 'Rp. 12.500.000', '/laporan'], ['Menunggu persetujuan', '5', '/persetujuan'], ['Servis aktif', '3', '/servis'], ['Pengingat servis', '2', '/pengingat-oli']]
      : [['Mobil masuk', '1', '/servis'], ['Sedang servis', '2', '/servis'], ['Perlu persetujuan', '0', '/servis'], ['Stok menipis', '4', '/stok?stok=menipis'], ['Pengingat servis', '2', '/pengingat-oli']]
    for (const [title, value, href] of expected) {
      await expect(card(title!).locator('.metric-value')).toHaveText(value!)
      await expect(card(title!)).toHaveAttribute('href', href!)
    }
    await expect(page.locator('.metric')).toHaveCount(expected.length)
    await expect(page.getByRole('list', { name: 'Pengingat terdekat' })).toContainText('Servis rem · Budi Santoso')
    await expect(page.getByRole('link', { name: /Tagihan menunggu ACC/ })).toHaveAttribute('href', activity.link)
    await sideways(page)
  })
}

test('Owner membaca laporan, memilih hari dengan keyboard, dan mengganti periode', async ({ page, context }) => {
  const ranges: Record<string, unknown>[] = []
  await stubSupabase(context, { oil: (rpc, args) => { if (rpc !== 'djm_get_owner_report') return ok(null); ranges.push(args); return ok(report(args)) } })
  await login(page, accounts.owner, '/laporan')
  await page.getByLabel('Periode laporan').click()
  await page.getByRole('option', { name: '30 hari terakhir' }).click()
  await expect(page.locator('.chart-slot')).toHaveCount(30)
  const sales = page.locator('.report-totals > div').filter({ has: page.getByText('Penjualan', { exact: true }) })
  await expect(sales).toContainText('Rp. 1.250.000')
  await expect(sales).toContainText('Naik 25% dari periode sebelumnya')
  const hero = page.locator('.report-hero')
  await expect(hero.locator('.report-hero-figure')).toHaveText('Rp. 750.000')
  await expect(hero).toContainText('62,5% dari penjualan yang dihitung')
  await expect(hero.locator('.report-sum')).toHaveText(/Rp\. 1\.200\.000.*-Rp\. 450\.000/)
  await expect(page.locator('.report-margin > div')).toHaveText([/^JasaRp\. 600\.000.*100%$/, /^Sparepart servisRp\. 100\.000.*modal Rp\. 250\.00028,5%$/,
    /^Penjualan langsungRp\. 50\.000.*20%$/])
  await expect(page.getByText('Penjualan Rp. 50.000 belum masuk margin')).toBeVisible()
  const chart = page.getByRole('slider', { name: 'Margin per hari' })
  await chart.press('Home')
  await chart.press('ArrowRight')
  await expect(page.locator('.chart-readout')).toContainText('Rp. 45.000')
  await page.getByText('Lihat tabel margin per hari').click()
  await expect(page.getByRole('row')).toHaveCount(31)
  await page.getByRole('button', { name: 'Penjualan', exact: true }).click()
  const sold = page.getByRole('slider', { name: 'Penjualan per hari' })
  await sold.press('Home')
  await sold.press('ArrowRight')
  await expect(page.locator('.chart-readout')).toContainText('Rp. 125.000')
  await page.getByRole('button', { name: 'Uang masuk', exact: true }).click()
  await expect(page.locator('.chart-readout')).toContainText('-Rp. 50.000')
  await expect(page.getByRole('columnheader', { name: 'Uang masuk' })).toBeVisible()
  await sideways(page)
  await page.getByLabel('Periode laporan').click()
  await page.getByRole('option', { name: 'Hari ini' }).click()
  await expect(page.getByRole('slider')).toHaveCount(0)
  await expect.poll(() => ranges.at(-1)!.p_from === ranges.at(-1)!.p_to).toBe(true)
})

test('Admin tidak dapat membuka laporan', async ({ page, context }) => {
  let asked = false
  await stubSupabase(context, { oil: () => { asked = true; return ok(null) } })
  await login(page, accounts.admin, '/laporan')
  await expect(page.getByText('Halaman ini khusus Owner')).toBeVisible()
  expect(asked).toBe(false)
})

test('ringkasan Beranda gagal dimuat lalu pulih, tanpa menyembunyikan servis', async ({ page, context }) => {
  let broken = true
  await stubSupabase(context, { pkb: (rpc) => ok(rpc === 'djm_list_recent_pkb' ? [] : { role: 'admin', checked_in_today: 1, in_progress: 2, awaiting_customer_approval: 0 }),
    oil: () => broken ? { status: 503, json: { message: 'x' } } : ok({ ...summary, role: 'admin', low_stock: 4 }) })
  await login(page, accounts.admin)
  await expect(page.locator('.metric').filter({ hasText: 'Stok menipis' })).toContainText('Gagal dimuat')
  await expect(page.locator('.metric').filter({ hasText: 'Sedang servis' }).locator('.metric-value')).toHaveText('2')
  broken = false
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.locator('.metric').filter({ hasText: 'Stok menipis' }).locator('.metric-value')).toHaveText('4')
})

test('kartu Stok menipis membuka daftar yang tersaring', async ({ page, context }) => {
  await stubSupabase(context, { inventory: () => ok([]), oil: () => ok(null) })
  await login(page, accounts.admin, '/stok?stok=menipis')
  await expect(page.getByText('Hanya stok menipis · 0 barang')).toBeVisible()
  await page.getByRole('button', { name: 'Tampilkan semua' }).click()
  await expect(page).toHaveURL('/stok')
})

test('Owner menandai jenis pengingat jasa dan mengoreksi catatan di Detail Kendaraan', async ({ page, context }) => {
  const calls: [string, Record<string, unknown>][] = []
  let marked = {}
  const service = { id: id(51), code: 'JAS-000001', name: 'Ganti Oli', category: null, active: true, general_tariff: '50000.00', model_count: 0, notes: null,
    edit_version: null, model_tariffs: [], configuration_tariffs: [] }
  const vehicle = { vehicle_id: id(11), plate: 'B 1234 OLI', brand: 'Hyundai', model: 'Avega', year: 2012, color: null, is_active: true, owner_id: id(90), owner_name: 'Budi',
    brand_id: id(60), model_id: id(61), configuration: null, row_version: 1, chassis_number: null, chassis_verified: false, engine_number: null, owner_since: '2026-01-01',
    last_odometer_km: null, latest_oil_change: null, next_oil_reminder: null, plate_history: { items: [], total: 0 }, engine_history: { items: [], total: 0 } }
  await stubSupabase(context, { servicePricelist: () => ok(service), catalog: () => ok([]), vehicleRegistry: () => ok(vehicle), oil: (rpc, args) => {
    calls.push([rpc, args])
    if (rpc === 'djm_set_service_maintenance_type') marked = { [id(51)]: args.p_type }
    return ok(rpc === 'djm_list_service_maintenance_types' ? marked : rpc === 'djm_get_oil_history' ? history : {})
  } })
  await login(page, accounts.owner, `/lainnya/master-data/jasa-servis/${id(51)}`)
  const mark = page.getByRole('combobox', { name: 'Jenis pengingat' })
  await expect(mark).toHaveText('Tanpa pengingat')
  await mark.click()
  await page.getByRole('option', { name: 'Ganti timing belt' }).click()
  await expect(mark).toHaveText('Ganti timing belt')
  await expect(page.getByText('membuat pengingat 4 tahun berikutnya')).toBeVisible()
  expect(calls).toContainEqual(['djm_set_service_maintenance_type', { p_service_id: id(51), p_type: 'timing_belt' }])

  await page.goto(`/lainnya/master-data/kendaraan/${id(11)}`)
  await page.getByRole('button', { name: 'Koreksi ganti oli 20 Mei 2026' }).click()
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan ganti oli' })
  await dialog.getByRole('button', { name: 'Batalkan Catatan' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Isi alasan koreksi.')
  await sideways(page)
  await dialog.getByLabel('Alasan').fill('Salah kendaraan')
  await dialog.getByRole('button', { name: 'Batalkan Catatan' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Catatan ganti oli dibatalkan.' })).toBeVisible()
  expect(calls.findLast(([rpc]) => rpc === 'djm_correct_oil_event')![1]).toMatchObject({ p_event_id: id(21), p_actual_date: null, p_reason: 'Salah kendaraan' })
  await page.getByRole('combobox', { name: 'Jenis servis' }).click()
  await page.getByRole('option', { name: 'Servis rem' }).click()
  await expect.poll(() => calls.findLast(([rpc]) => rpc === 'djm_get_oil_history')![1].p_type).toBe('brake')
  if (process.env.DJM_SHOT) {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('heading', { name: 'Servis berkala' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${process.env.DJM_SHOT}/berkala.png` })
  }
  await page.getByRole('button', { name: 'Catat dari luar DJM' }).click()
  await expect(page.getByRole('dialog', { name: 'Catat servis rem di luar DJM' })).toBeVisible()
  await sideways(page)
})

test('Owner membuka laporan tahunan lalu mengunduh CSV dan PDF', async ({ page, context }) => {
  const ranges: Record<string, unknown>[] = []
  await stubSupabase(context, { oil: (rpc, args) => { if (rpc !== 'djm_get_owner_report') return ok(null); ranges.push(args); return ok(report(args)) } })
  await login(page, accounts.owner, '/laporan')
  await page.getByLabel('Periode laporan').click()
  await page.getByRole('option', { name: 'Tahun 2026' }).click()
  await expect(page.getByRole('slider', { name: 'Margin per bulan' })).toBeVisible()
  expect(ranges.at(-1)).toMatchObject({ p_from: '2026-01-01', p_unit: 'month' })
  await expect(page.getByText('55 lainnya ada di file unduhan.')).toBeVisible()
  await sideways(page)
  const save = async (name: string) => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
    if (process.env.SHOT) await download.saveAs(`${process.env.SHOT}/${download.suggestedFilename()}`)
    return { name: download.suggestedFilename(), body: await readFile(await download.path()) }
  }
  const csv = await save('Unduh CSV')
  expect(csv.name).toMatch(/^laporan-djm-2026-01-01-sd-2026-\d{2}-\d{2}\.csv$/)
  expect(csv.body.toString('utf8')).toContain('Januari 2026;1000000;900000;250000')
  expect(csv.body.toString('utf8')).toContain('Jasa 60;1')
  expect(csv.body.toString('utf8')).toContain('Sparepart servis;350000;250000;100000;28,5%')
  expect(csv.body.toString('utf8')).toContain('Januari 2026;60000;-15000;45000;5000')
  await sideways(page)
  if (process.env.SHOT) for (const width of [360, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 360 ? 2300 : 900 })
    await page.screenshot({ path: `${process.env.SHOT}/laporan-${width}.png`, fullPage: true })
  }
  const pdf = await save('Unduh PDF')
  expect(pdf.name).toMatch(/\.pdf$/)
  expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-')
})
