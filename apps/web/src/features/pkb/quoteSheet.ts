import type { PkbDetail } from './pkbApi.ts'
import type { EstimateJob } from './pkbEstimationApi.ts'

function cents(value: string) {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}
export type QuoteSheet = ReturnType<typeof quoteSheet>

/** Menyusun isi PDF dari penawaran terbaru setiap pekerjaan; total dihitung dari baris, bukan dari tampilan layar. */
export function quoteSheet(pkb: PkbDetail, jobs: readonly EstimateJob[]) {
  const sections = jobs.flatMap((job) => {
    const quote = job.quotes[0]
    if (!quote || quote.status === 'superseded') return []
    const lines = quote.lines.map((line) => ({
      // Dokumen pelanggan hanya memuat nama item dan nominal: tanpa asal harga, alasan custom, merek, atau nomor part.
      label: line.label,
      qty: line.qty.replace(/\.?0+$/, '') + ' ' + line.unit, price: cents(line.price), amount: cents(line.amount),
    }))
    return [{ title: job.description, version: quote.version, sentAt: quote.sent_at, lines,
      subtotal: lines.reduce((sum, { amount }) => sum + amount, 0n) }]
  })
  return { number: pkb.number, customer: pkb.customer, plate: pkb.plate, vehicle: pkb.vehicle, sections,
    total: sections.reduce((sum, { subtotal }) => sum + subtotal, 0n) }
}

