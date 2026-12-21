import { rupiahInputCents } from '../../shared/rupiah.ts'

const qtyPattern = /^\d{1,13}(?:[.,]\d{1,3})?$/

/** Jumlah beli dalam seperseribu (> 0), atau null bila tidak valid. */
export function qtyMillis(value: string) {
  const text = value.trim().replace(',', '.')
  if (!qtyPattern.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  const result = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'))
  return result > 0n ? result : null
}

/** Teks jumlah untuk API ("2.5"). */
export function qtyPayload(value: string) {
  return value.trim().replace(',', '.')
}

/** Nominal teks API ("60000.00") → sen. */
export function decimalCents(value: string) {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))
}

/** Subtotal baris dalam sen, dibulatkan seperti kolom amount di server (round(qty × harga, 2)). */
export function lineCents(qtyMilli: bigint, priceCents: bigint) {
  return (qtyMilli * priceCents + 500n) / 1000n
}

export function priceCents(value: string) {
  return value.trim() ? rupiahInputCents(value) : null
}

/**
 * Pratinjau harga modal setelah barang diterima, sama dengan server:
 * (stok lama × modal lama + jumlah × harga beli) ÷ (stok lama + jumlah); modal kosong atau stok ≤ 0 memakai harga beli.
 */
export function averagedCostCents(stockMilli: bigint, costCents: bigint | null, qtyMilli: bigint, buyCents: bigint) {
  if (costCents === null || stockMilli <= 0n) return buyCents
  const numerator = stockMilli * costCents + qtyMilli * buyCents
  const denominator = stockMilli + qtyMilli
  return (2n * numerator + denominator) / (2n * denominator)
}

/** Sen → teks desimal untuk API ("60000.00"). */
export function centsText(cents: bigint) {
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`
}

export type Period = 'month' | 'last-month' | '7' | '30'

/** Rentang tanggal laporan (inklusif) dari tanggal hari ini "YYYY-MM-DD". */
export function periodRange(period: Period, today: string): [string, string] {
  const [year, month] = today.split('-').map(Number) as [number, number]
  const iso = (date: Date) => date.toISOString().slice(0, 10)
  if (period === 'month') return [`${today.slice(0, 7)}-01`, today]
  if (period === 'last-month') return [iso(new Date(Date.UTC(year, month - 2, 1))), iso(new Date(Date.UTC(year, month - 1, 0)))]
  const end = new Date(`${today}T00:00:00Z`)
  return [iso(new Date(end.getTime() - (Number(period) - 1) * 86_400_000)), today]
}
