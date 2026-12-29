import type { PkbDetail } from './pkbApi.ts'
import type { EstimateJob, FinalBill, QuoteReview } from './pkbEstimationApi.ts'
import { percentOf, toCents } from './discountMath.ts'

type DiscountReview = Pick<QuoteReview, 'status' | 'estimate_ids' | 'line_discounts' | 'discount_type' | 'discount_value' | 'labor_flat'>

/**
 * Diskon Owner untuk baris yang masih berlaku (item ditolak tidak ikut). Diskon total dihitung per ACC dari sisa
 * setelah diskon item, sama dengan `djm.pkb_final_bill_suggested_order_discount`.
 */
export function quoteDiscount(lines: readonly { id: string; quoteId: string; amount: bigint }[], reviews: readonly DiscountReview[]) {
  let item = 0n
  let order = 0n
  for (const review of reviews) {
    if (review.status !== 'approved') continue
    const discounts = new Map(review.line_discounts.map((entry) => [entry.line_id, toCents(entry.amount)]))
    let reviewItem = 0n
    let net = 0n
    for (const line of lines) {
      if (!review.estimate_ids.includes(line.quoteId)) continue
      const discount = discounts.get(line.id) ?? 0n
      reviewItem += discount
      net += line.amount - discount
    }
    item += reviewItem
    if (review.discount_type === 'percent') order += percentOf(net, review.discount_value ?? '') ?? 0n
    else if (review.discount_type === 'amount') {
      const value = toCents(review.discount_value ?? '')
      order += value < net ? value : net
    }
  }
  return { item, order }
}

/** Jasa borongan pada tagihan: nama jasa tanpa harga, satu harga keseluruhan, dan potongannya tidak disebut sebagai diskon. */
export function flatBill(bill: Pick<FinalBill, 'lines' | 'labor_flat'>) {
  const labor = bill.labor_flat ? bill.lines.filter((line) => line.kind === 'labor') : []
  const cut = labor.reduce((sum, line) => sum + toCents(line.discount ?? line.suggested_discount), 0n)
  return { labor, others: bill.lines.filter((line) => !labor.includes(line)), cut,
    net: labor.reduce((sum, line) => sum + toCents(line.amount), 0n) - cut }
}

export type QuoteSheet = ReturnType<typeof quoteSheet>

/**
 * Menyusun isi PDF dari penawaran terbaru setiap pekerjaan; total dihitung dari baris, bukan dari tampilan layar.
 * Item yang ditolak pelanggan tidak ikut dan diskon dari ACC Owner dipotong.
 */
export function quoteSheet(pkb: PkbDetail, jobs: readonly EstimateJob[], reviews: readonly DiscountReview[]) {
  const flat = reviews.filter((review) => review.status === 'approved' && review.labor_flat)
  const flatCuts = new Map(flat.flatMap((review) => review.line_discounts.map((entry) => [entry.line_id, toCents(entry.amount)] as const)))
  let labor: bigint | null = null
  let laborCut = 0n
  const included: { id: string; quoteId: string; amount: bigint }[] = []
  const sections = jobs.flatMap((job) => {
    const quote = job.quotes[0]
    if (!quote || quote.status === 'superseded') return []
    const offered = quote.lines.filter(({ decision }) => decision?.outcome !== 'rejected')
    if (!offered.length) return []
    included.push(...offered.map((line) => ({ id: line.id, quoteId: quote.id, amount: toCents(line.amount) })))
    const isFlat = flat.some((review) => review.estimate_ids.includes(quote.id))
    for (const line of offered) {
      if (!isFlat || line.kind !== 'labor') continue
      const cut = flatCuts.get(line.id) ?? 0n
      laborCut += cut
      labor = (labor ?? 0n) + toCents(line.amount) - cut
    }
    const lines = offered.map((line) => ({
      priced: !isFlat || line.kind !== 'labor',
      // Dokumen pelanggan hanya memuat nama item dan nominal: tanpa asal harga, alasan custom, merek, atau nomor part.
      label: line.label,
      qty: line.qty.replace(/\.?0+$/, '') + ' ' + line.unit, price: toCents(line.price), amount: toCents(line.amount),
    }))
    return [{ title: job.description, version: quote.version, sentAt: quote.sent_at, lines,
      subtotal: lines.reduce((sum, { amount, priced }) => priced ? sum + amount : sum, 0n) }]
  })
  const subtotal = sections.reduce((sum, section) => sum + section.subtotal, labor ?? 0n)
  const all = quoteDiscount(included, reviews)
  const discount = { ...all, item: all.item - laborCut }
  return { number: pkb.number, customer: pkb.customer, plate: pkb.plate, vehicle: pkb.vehicle, sections,
    /** Harga keseluruhan jasa borongan; null bila harga jasa ditulis per baris. */
    labor, subtotal, discount, total: subtotal - discount.item - discount.order }
}

