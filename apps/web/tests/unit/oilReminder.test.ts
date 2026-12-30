import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, addMonths, dueText, parseReminders, parseSummary, reminderMessage, sinceText, whatsappLink } from '../../src/features/oil-reminder/oilReminder.ts'
import { reportCsv } from '../../src/features/reports/reportExport.ts'
import { changeText, niceMax, parseReport, reportRange, reportYears, signedCents } from '../../src/features/reports/reportMath.ts'

const id = '05900000-0000-4000-a000-000000000001'
const row = { schedule_id: id, maintenance_type: 'engine_oil', version: 1, vehicle_id: id, plate: 'B 1 OLI', vehicle: 'Kia Rio', customer_id: id, customer_name: 'Budi & Ani', phone: '0812',
  wa_number: '6281234567890', last_actual_date: '2026-06-01', source: 'djm', maintenance_due_at: '2026-12-01', next_followup_at: '2026-12-01',
  last_contacted_at: null, view: 'due', overdue: true }

test('jadwal 6 bulan kalender: akhir bulan dan kabisat sama dengan server', () => {
  assert.equal(addMonths('2026-11-19', 6), '2027-05-19')
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28')
  assert.equal(addMonths('2027-08-31', 6), '2028-02-29')
  assert.equal(addMonths('2026-12-31', 6), '2027-06-30')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
})

test('durasi sejak servis terakhir dan ke jatuh tempo', () => {
  const today = '2026-12-30'
  assert.deepEqual(['2026-12-30', '2026-12-28', '2026-11-30', '2026-05-30', '2025-12-30', '2025-10-30', '2022-12-30'].map((date) => sinceText(date, today)),
    ['hari ini', '2 hari lalu', '1 bulan lalu', '7 bulan lalu', '1 tahun lalu', '1 tahun 2 bulan lalu', '4 tahun lalu'])
  assert.deepEqual(['2026-12-30', '2026-12-31', '2027-06-28', '2026-11-20', '2026-12-10', '2030-12-28'].map((date) => dueText(date, today)),
    ['hari ini', '1 hari lagi', '6 bulan lagi', 'lewat 1 bulan', 'lewat 20 hari', '4 tahun lagi'])
})

test('pesan WhatsApp menyebut kendaraan dan tanggal, tautan hanya untuk nomor valid', () => {
  const item = parseReminders({ counts: { due: 1, upcoming: 0, snoozed: 0, inactive: 0 }, items: [row] }).items[0]!
  const url = new URL(whatsappLink(item)!)
  assert.equal(url.origin + url.pathname, 'https://wa.me/6281234567890')
  assert.equal(url.searchParams.get('text'), reminderMessage(item))
  assert.match(reminderMessage(item), /Budi & Ani.*Diant Jaya Motor[\s\S]*Kia Rio \(B 1 OLI\) tercatat pada 1 Juni 2026/)
  assert.match(reminderMessage({ ...item, type: 'timing_belt' }), /^Halo[\s\S]*Ganti timing belt terakhir[\s\S]*pengecekan dan ganti timing belt berikutnya[\s\S]*Jika sudah ganti timing belt,/)
  assert.throws(() => parseReminders({ counts: { due: 1, upcoming: 0, snoozed: 0, inactive: 0 }, items: [{ ...row, maintenance_type: 'aki' }] }))
  assert.match(reminderMessage({ ...item, visitDate: '2026-12-08' }), /rencana kedatangan untuk ganti oli kendaraan Kia Rio \(B 1 OLI\) pada 8 Desember 2026[\s\S]*jadi datang\?/)
  assert.equal(whatsappLink({ ...item, waNumber: null }), null)
  assert.throws(() => parseReminders({ counts: { due: 1, upcoming: 0, snoozed: 0, inactive: 0 }, items: [{ ...row, wa_number: '1?x=' }] }))
})

test('ringkasan Beranda menolak peran lain dan tautan ke luar aplikasi', () => {
  const summary = { role: 'owner', oil_due: 1, oil_items: [], cash_today: '-5000.00', approvals: 2,
    activities: [{ id, title: 'A', subject: 'B', link: '/persetujuan', at: '2026-12-25T01:00:00Z' }] }
  assert.equal(parseSummary(summary, 'owner').role, 'owner')
  assert.throws(() => parseSummary(summary, 'admin'))
  assert.throws(() => parseSummary({ ...summary, activities: [{ ...summary.activities[0], link: '//jahat.test' }] }, 'owner'))
})

test('periode, perubahan, dan sumbu laporan', () => {
  assert.deepEqual(reportRange('today', '2026-12-25'), ['2026-12-25', '2026-12-25'])
  assert.deepEqual(reportRange('7', '2026-12-25'), ['2026-12-19', '2026-12-25'])
  assert.equal(signedCents('-5000.50'), -500050n)
  assert.equal(changeText(150n, 100n), 'Naik 50% dari periode sebelumnya')
  assert.equal(changeText(975n, 1000n), 'Turun 2,5% dari periode sebelumnya')
  assert.equal(changeText(10n, 0n), 'Periode sebelumnya nihil')
  assert.equal(changeText(0n, 0n), 'Sama dengan periode sebelumnya')
  assert.equal(niceMax(0n), 100n)
  assert.equal(niceMax(12_500_000n), 20_000_000n)
  assert.throws(() => parseReport({}))
})

test('laporan tahunan dan CSV: tahun berjalan sampai hari ini, angka polos, rumus dinetralkan', () => {
  assert.deepEqual(reportRange('year-2026', '2026-12-25'), ['2026-01-01', '2026-12-25'])
  assert.deepEqual(reportRange('year-2026', '2027-02-01'), ['2026-01-01', '2026-12-31'])
  assert.deepEqual(reportYears('2028-01-01'), [2028, 2027, 2026])
  const totals = { sales: '1250000.50', cash: '-5000.00', service_sales: '0', counter_sales: '0.05', service_documents: 1, counter_documents: 0, purchases: '0', pkb_in: 0, pkb_done: 0,
    margin: { labor: { sales: '100.00', cost: '0', unknown: '0' }, parts: { sales: '50.00', cost: '80.00', unknown: '10.00' }, counter: { sales: '0', cost: '0', unknown: '0' } } }
  const csv = reportCsv(parseReport({ from: '2026-01-01', to: '2026-12-25', unit: 'month', previous_from: '2025-01-01', previous_to: '2025-12-25', current: totals, previous: totals,
    series: [{ date: '2026-01-01', sales: '1000.00', cash: '0', purchases: '0', labor_margin: '100.00', parts_margin: '-30.00', unknown_cost: '10.00' }], services: [{ name: '=HYPERLINK("x");a', count: 2 }], parts: [{ name: 'Oli', unit: 'liter', qty: '12.5' }] }))
  assert.ok(csv.startsWith('\ufeffLaporan'))
  assert.match(csv, /\r\nPenjualan;1250000,50;1250000,50\r\n/)
  assert.match(csv, /\r\nUang masuk;-5000;/)
  assert.match(csv, /\r\nPenjualan langsung;0,05;/)
  assert.match(csv, /\r\nMargin;70;70\r\nPenjualan tanpa catatan modal;10;10\r\n/)
  assert.match(csv, /\r\nSparepart servis;50;80;-30;-60%\r\nPenjualan langsung;0;0;0;–\r\nTotal;150;80;70;46,6%\r\n/)
  assert.match(csv, /\r\nJanuari 2026;100;-30;70;10\r\n/)
  assert.match(csv, /\r\nJanuari 2026;1000;0;0\r\n/)
  assert.ok(csv.includes(`"'=HYPERLINK(""x"");a";2`))
  assert.match(csv, /Oli;12,5;liter/)
})
