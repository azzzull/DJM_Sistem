import { decimalCents, periodRange } from '../material-purchase/materialPurchaseMath.ts'
import type { Period } from '../material-purchase/materialPurchaseMath.ts'
import { count, day, fail, list, money, record, text } from '../oil-reminder/oilReminder.ts'

export type ReportUnit = 'day' | 'month'
export type ReportPeriod = Period | 'today' | `year-${number}`
/** `sales` hanya baris yang modalnya tercatat; `unknown` = penjualan yang modalnya tidak tercatat, tidak ikut margin. */
export type MarginPart = { sales: bigint; cost: bigint; unknown: bigint }
export type ReportMargin = { labor: MarginPart; parts: MarginPart; counter: MarginPart }
export type ReportTotals = {
  margin: ReportMargin
  sales: bigint; cash: bigint; serviceSales: bigint; counterSales: bigint; serviceDocuments: number; counterDocuments: number
  purchases: bigint; pkbIn: number; pkbDone: number
}
/** Satu titik grafik: satu hari, atau satu bulan (tanggal 1) pada laporan tahunan. */
export type ReportPoint = { date: string; sales: bigint; cash: bigint; purchases: bigint; laborMargin: bigint; partsMargin: bigint; margin: bigint; unknownCost: bigint }
export type OwnerReport = {
  from: string; to: string; unit: ReportUnit; previousFrom: string; previousTo: string; current: ReportTotals; previous: ReportTotals; series: ReportPoint[]
  services: { name: string; count: number }[]; parts: { name: string; unit: string; qty: string }[]
}

/** Tahun pertama aplikasi dipakai; pilihan tahun bertambah sendiri setiap pergantian tahun. */
const firstYear = 2026

export function reportYears(today: string) {
  const current = Number(today.slice(0, 4))
  return Array.from({ length: Math.max(1, current - firstYear + 1) }, (_, index) => current - index)
}

export function reportUnit(period: ReportPeriod): ReportUnit { return period.startsWith('year-') ? 'month' : 'day' }

/** Tahun berjalan berhenti di hari ini, sehingga pembandingnya tanggal yang sama tahun lalu. */
export function reportRange(period: ReportPeriod, today: string): [string, string] {
  if (period.startsWith('year-')) {
    const year = period.slice(5)
    return [`${year}-01-01`, today.startsWith(year) ? today : `${year}-12-31`]
  }
  return period === 'today' ? [today, today] : periodRange(period as Period, today)
}

/** Uang masuk dapat negatif bila pengembalian melebihi penerimaan hari itu. */
export function signedCents(value: string) {
  return value.startsWith('-') ? -decimalCents(value.slice(1)) : decimalCents(value)
}
const cents = (value: unknown) => signedCents(money(value))

function marginPart(value: unknown): MarginPart {
  const row = record(value)
  return { sales: cents(row.sales), cost: cents(row.cost), unknown: cents(row.unknown) }
}

/** Margin seluruh jenis penjualan. */
export function marginTotal({ labor, parts, counter }: ReportMargin): MarginPart {
  return { sales: labor.sales + parts.sales + counter.sales, cost: labor.cost + parts.cost + counter.cost, unknown: labor.unknown + parts.unknown + counter.unknown }
}

export function marginPercent({ sales, cost }: MarginPart) {
  return sales > 0n ? `${(Number((sales - cost) * 1000n / sales) / 10).toLocaleString('id-ID')}%` : '–'
}

function totals(value: unknown): ReportTotals {
  const row = record(value)
  const margin = record(row.margin)
  return { margin: { labor: marginPart(margin.labor), parts: marginPart(margin.parts), counter: marginPart(margin.counter) },
    sales: cents(row.sales), cash: cents(row.cash), serviceSales: cents(row.service_sales), counterSales: cents(row.counter_sales),
    serviceDocuments: count(row.service_documents), counterDocuments: count(row.counter_documents), purchases: cents(row.purchases),
    pkbIn: count(row.pkb_in), pkbDone: count(row.pkb_done) }
}

export function parseReport(value: unknown): OwnerReport {
  const row = record(value)
  return { from: day(row.from), to: day(row.to), unit: row.unit === 'day' || row.unit === 'month' ? row.unit : fail(), previousFrom: day(row.previous_from), previousTo: day(row.previous_to),
    current: totals(row.current), previous: totals(row.previous),
    series: list(row.series, (value) => { 
      const item = record(value)
      const laborMargin = cents(item.labor_margin)
      const partsMargin = cents(item.parts_margin)
      return { date: day(item.date), sales: cents(item.sales), cash: cents(item.cash), purchases: cents(item.purchases),
        laborMargin, partsMargin, margin: laborMargin + partsMargin, unknownCost: cents(item.unknown_cost) }
    }),
    services: list(row.services, (value) => { const item = record(value); return { name: text(item.name), count: count(item.count) } }),
    parts: list(row.parts, (value) => { const item = record(value); return { name: text(item.name), unit: text(item.unit), qty: text(item.qty) } }) }
}

/** "24 Desember 2026" / "24 Des" untuk hari, "Desember 2026" / "Des" untuk bulan. */
export function pointLabel(date: string, unit: ReportUnit, short = false) {
  return new Intl.DateTimeFormat('id-ID', { ...(unit === 'day' && { day: 'numeric' }), month: short ? 'short' : 'long', ...(!short && { year: 'numeric' }), timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`))
}

/** Perubahan terhadap periode sebelumnya. Tanpa pembanding positif, persentase tidak bermakna. */
export function changeText(current: bigint, previous: bigint) {
  if (current === previous) return 'Sama dengan periode sebelumnya'
  if (previous <= 0n) return previous === 0n ? 'Periode sebelumnya nihil' : 'Periode sebelumnya minus'
  const permille = Number((current - previous) * 1000n / previous)
  const percent = Math.abs(permille) >= 100 ? Math.round(Math.abs(permille) / 10) : Math.abs(permille) / 10
  if (!percent) return 'Hampir sama dengan periode sebelumnya'
  return `${permille > 0 ? 'Naik' : 'Turun'} ${percent.toLocaleString('id-ID')}% dari periode sebelumnya`
}

/** Batas atas sumbu: 1, 2, atau 5 × 10ⁿ rupiah terdekat di atas nilai (dalam sen). */
export function niceMax(value: bigint) {
  let step = 100n
  for (;;) {
    for (const factor of [1n, 2n, 5n]) if (step * factor >= value) return step * factor
    step *= 10n
  }
}
