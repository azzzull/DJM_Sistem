import { decimalCents, periodRange } from '../material-purchase/materialPurchaseMath.ts'
import type { Period } from '../material-purchase/materialPurchaseMath.ts'
import { count, day, list, money, record, text } from '../oil-reminder/oilReminder.ts'

export type ReportPeriod = Period | 'today'
export type ReportTotals = {
  sales: bigint; cash: bigint; serviceSales: bigint; counterSales: bigint; serviceDocuments: number; counterDocuments: number
  purchases: bigint; pkbIn: number; pkbDone: number
}
export type ReportDay = { date: string; sales: bigint; cash: bigint }
export type OwnerReport = {
  from: string; to: string; previousFrom: string; previousTo: string; current: ReportTotals; previous: ReportTotals; days: ReportDay[]
  services: { name: string; count: number }[]; parts: { name: string; unit: string; qty: string }[]
}

export function reportRange(period: ReportPeriod, today: string): [string, string] {
  return period === 'today' ? [today, today] : periodRange(period, today)
}

/** Uang masuk dapat negatif bila pengembalian melebihi penerimaan hari itu. */
export function signedCents(value: string) {
  return value.startsWith('-') ? -decimalCents(value.slice(1)) : decimalCents(value)
}
const cents = (value: unknown) => signedCents(money(value))

function totals(value: unknown): ReportTotals {
  const row = record(value)
  return { sales: cents(row.sales), cash: cents(row.cash), serviceSales: cents(row.service_sales), counterSales: cents(row.counter_sales),
    serviceDocuments: count(row.service_documents), counterDocuments: count(row.counter_documents), purchases: cents(row.purchases),
    pkbIn: count(row.pkb_in), pkbDone: count(row.pkb_done) }
}

export function parseReport(value: unknown): OwnerReport {
  const row = record(value)
  return { from: day(row.from), to: day(row.to), previousFrom: day(row.previous_from), previousTo: day(row.previous_to),
    current: totals(row.current), previous: totals(row.previous),
    days: list(row.days, (value) => { const item = record(value); return { date: day(item.date), sales: cents(item.sales), cash: cents(item.cash) } }),
    services: list(row.services, (value) => { const item = record(value); return { name: text(item.name), count: count(item.count) } }),
    parts: list(row.parts, (value) => { const item = record(value); return { name: text(item.name), unit: text(item.unit), qty: text(item.qty) } }) }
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
