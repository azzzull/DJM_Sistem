import type { PkbDetail } from './pkbApi.ts'
import type { EstimateJob, QuoteReview } from './pkbEstimationApi.ts'
import { percentOf, toCents } from './discountMath.ts'

type DiscountReview = Pick<QuoteReview, 'status' | 'estimate_ids' | 'line_discounts' | 'discount_type' | 'discount_value'>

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

export type QuoteSheet = ReturnType<typeof quoteSheet>

/**
 * Menyusun isi PDF dari penawaran terbaru setiap pekerjaan; total dihitung dari baris, bukan dari tampilan layar.
 * Item yang ditolak pelanggan tidak ikut dan diskon dari ACC Owner dipotong.
 */
export function quoteSheet(pkb: PkbDetail, jobs: readonly EstimateJob[], reviews: readonly DiscountReview[]) {
  const included: { id: string; quoteId: string; amount: bigint }[] = []
  const sections = jobs.flatMap((job) => {
    const quote = job.quotes[0]
    if (!quote || quote.status === 'superseded') return []
    const offered = quote.lines.filter(({ decision }) => decision?.outcome !== 'rejected')
    if (!offered.length) return []
    included.push(...offered.map((line) => ({ id: line.id, quoteId: quote.id, amount: toCents(line.amount) })))
    const lines = offered.map((line) => ({
      // Dokumen pelanggan hanya memuat nama item dan nominal: tanpa asal harga, alasan custom, merek, atau nomor part.
      label: line.label,
      qty: line.qty.replace(/\.?0+$/, '') + ' ' + line.unit, price: toCents(line.price), amount: toCents(line.amount),
    }))
    return [{ title: job.description, version: quote.version, sentAt: quote.sent_at, lines,
      subtotal: lines.reduce((sum, { amount }) => sum + amount, 0n) }]
  })
  const subtotal = sections.reduce((sum, section) => sum + section.subtotal, 0n)
  const discount = quoteDiscount(included, reviews)
  return { number: pkb.number, customer: pkb.customer, plate: pkb.plate, vehicle: pkb.vehicle, sections,
    subtotal, discount, total: subtotal - discount.item - discount.order }
}

