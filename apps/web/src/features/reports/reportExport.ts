import { formatPlainDate } from '../../shared/plainDate.ts'
import { formatRupiahCents } from '../../shared/rupiah.ts'
import { marginPercent, marginTotal, pointLabel } from './reportMath.ts'
import type { MarginPart, OwnerReport } from './reportMath.ts'

export function rangeText(from: string, to: string) {
  return from === to ? formatPlainDate(from) : `${formatPlainDate(from, 'short')} – ${formatPlainDate(to, 'short')}`
}

type Cell = string | number | bigint
export type ReportTable = { title: string; head: string[]; rows: Cell[][] }

export function marginRows({ margin }: OwnerReport['current']): [name: string, part: MarginPart][] {
  return [['Jasa', margin.labor], ['Sparepart servis', margin.parts], ['Penjualan langsung', margin.counter], ['Total', marginTotal(margin)]]
}

/** Isi yang sama untuk CSV dan PDF. bigint = nominal dalam sen. */
export function reportTables({ unit, from, to, previousFrom, previousTo, current, previous, series, services, parts }: OwnerReport): ReportTable[] {
  const whole = marginTotal(current.margin)
  const before = marginTotal(previous.margin)
  return [
    { title: 'Ringkasan', head: ['Keterangan', rangeText(from, to), rangeText(previousFrom, previousTo)], rows: [
      ['Margin', whole.sales - whole.cost, before.sales - before.cost],
      ['Penjualan tanpa catatan modal', whole.unknown, before.unknown],
      ['Penjualan', current.sales, previous.sales],
      ['Penjualan servis', current.serviceSales, previous.serviceSales],
      ['Penjualan langsung', current.counterSales, previous.counterSales],
      ['Uang masuk', current.cash, previous.cash],
      ['Belanja sparepart', current.purchases, previous.purchases],
      ['Kwitansi servis', current.serviceDocuments, previous.serviceDocuments],
      ['Nota penjualan langsung', current.counterDocuments, previous.counterDocuments],
      ['PKB masuk', current.pkbIn, previous.pkbIn],
      ['PKB selesai', current.pkbDone, previous.pkbDone],
    ] },
    { title: 'Margin', head: ['Jenis', 'Penjualan', 'Modal', 'Margin', '%'],
      rows: marginRows(current).map(([name, part]) => [name, part.sales, part.cost, part.sales - part.cost, marginPercent(part)]) },
    { title: unit === 'day' ? 'Margin per hari' : 'Margin per bulan', head: [unit === 'day' ? 'Tanggal' : 'Bulan', 'Jasa', 'Sparepart', 'Total', 'Tanpa modal'],
      rows: series.map((point) => [pointLabel(point.date, unit), point.laborMargin, point.partsMargin, point.margin, point.unknownCost]) },
    { title: unit === 'day' ? 'Per hari' : 'Per bulan', head: [unit === 'day' ? 'Tanggal' : 'Bulan', 'Penjualan', 'Uang masuk', 'Belanja sparepart'],
      rows: series.map((point) => [pointLabel(point.date, unit), point.sales, point.cash, point.purchases]) },
    { title: 'Jasa', head: ['Nama jasa', 'Pekerjaan'], rows: services.map((row) => [row.name, row.count]) },
    { title: 'Sparepart keluar', head: ['Nama sparepart', 'Jumlah', 'Satuan'], rows: parts.map((row) => [row.name, Number(row.qty), row.unit]) },
  ]
}

/** Angka polos dengan koma desimal agar langsung dapat dijumlahkan di Excel berbahasa Indonesia. */
function csvCell(value: Cell) {
  if (typeof value === 'bigint') {
    const digits = (value < 0n ? -value : value).toString().padStart(3, '0')
    const fraction = digits.slice(-2)
    return `${value < 0n ? '-' : ''}${digits.slice(0, -2)}${fraction === '00' ? '' : `,${fraction}`}`
  }
  if (typeof value === 'number') return String(value).replace('.', ',')
  // Nama yang diawali tanda rumus tidak boleh dijalankan spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) && !/^-[\d,]+%$/.test(value) ? `'${value}` : value
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function reportCsv(report: OwnerReport) {
  const lines = [['Laporan Diant Jaya Motor'], ['Periode', rangeText(report.from, report.to)], ['Pembanding', rangeText(report.previousFrom, report.previousTo)]]
    .map((row) => row.map(csvCell).join(';'))
  for (const table of reportTables(report)) {
    lines.push('', csvCell(table.title), table.head.map(csvCell).join(';'), ...table.rows.map((row) => row.map(csvCell).join(';')))
  }
  // BOM membuat Excel membaca huruf non-ASCII dengan benar.
  return `\ufeff${lines.join('\r\n')}\r\n`
}

export function cellText(value: Cell) {
  return typeof value === 'bigint' ? formatRupiahCents(value) : typeof value === 'number' ? value.toLocaleString('id-ID', { maximumFractionDigits: 3 }) : value
}

export function reportFileName({ from, to }: Pick<OwnerReport, 'from' | 'to'>, type: 'csv' | 'pdf') {
  return `laporan-djm-${from}${from === to ? '' : `-sd-${to}`}.${type}`
}
