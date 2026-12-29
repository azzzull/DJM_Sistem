import { formatRupiahCents } from '../../shared/rupiah'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { toCents } from '../pkb/discountMath'
import { quantityText } from '../pkb/PkbEstimationForms'
import { methodLabel } from './cashierApi'
import type { CounterSale, PkbCashier } from './cashierApi'
import type { FinalBill } from '../pkb/pkbEstimationApi'
import { flatBill } from '../pkb/quoteSheet'

/** Isi lembar kwitansi/nota yang siap dicetak. Murni (tanpa jsPDF) agar dapat diuji unit. */
export type CashierDocument = {
  title: string
  number: string
  fileName: string
  info: [label: string, value: string][]
  /** Tanpa nominal: jasa borongan, harganya ada di baris Total jasa. */
  lines: { label: string; detail: string; amount: bigint | null; discount: bigint }[]
  totals: [label: string, value: bigint][]
  grand: bigint
  grandLabel: string
  payments: [label: string, value: bigint][]
  note: string
  signatures: [string, string]
}

const safeName = (value: string) => value.replace(/[^a-z0-9_-]+/gi, '-')

export { terbilang } from './terbilang'

function billParts(bill: FinalBill) {
  const { labor, others, cut, net } = flatBill(bill)
  const lineDiscount = toCents(bill.line_discount_amount) - cut
  const orderDiscount = toCents(bill.order_discount_amount)
  const percent = bill.discount_type === 'percent' && bill.discount_value ? ` ${Number(bill.discount_value).toLocaleString('id-ID')}%` : ''
  return {
    lines: [...labor.map((line) => ({ label: line.label, detail: 'Jasa', amount: null, discount: 0n })),
      ...(labor.length ? [{ label: 'Total jasa', detail: '', amount: net, discount: 0n }] : []), ...others.map((line) => {
      const service = line.kind === 'labor' || line.kind === 'external_service'
      return { label: line.label, detail: service ? 'Jasa' : `${quantityText(line.qty, line.unit ?? '')} × ${formatRupiahCents(toCents(line.price))}`,
        amount: toCents(line.amount), discount: toCents(line.discount ?? line.suggested_discount) }
    })],
    totals: [['Subtotal', toCents(bill.subtotal) - cut], ...(lineDiscount > 0n ? [['Diskon item', -lineDiscount] as [string, bigint]] : []),
      ...(orderDiscount > 0n ? [[`Diskon${percent}`, -orderDiscount] as [string, bigint]] : [])] as [string, bigint][],
  }
}

const vehicleText = (pkb: PkbCashier) => [pkb.vehicle, pkb.plate].filter(Boolean).join(', ') || 'Belum tercatat'
const paymentRows = (pkb: PkbCashier) => pkb.payments.map((payment): [string, bigint] => [
  `${payment.kind === 'refund' ? 'Pengembalian' : 'Pembayaran'} ${methodLabel(payment.method)} · ${formatWorkshopTimestamp(payment.received_at)}`,
  payment.kind === 'refund' ? -toCents(payment.amount) : toCents(payment.amount)])

/** Nomor invoice mengikuti PKB dan versi tagihan aktual, mis. INV/PKB-2026-00012/1 (tidak memerlukan nomor baru di server). */
export function invoiceNumber(orderNumber: string, version: number) { return `INV/${orderNumber}/${version}` }

export function invoiceDocument(pkb: PkbCashier): CashierDocument {
  const bill = pkb.bill
  if (!bill || bill.status !== 'approved') throw new Error('Tagihan aktual belum disetujui Owner.')
  const number = invoiceNumber(pkb.order_number, bill.version)
  const paid = toCents(pkb.net_paid)
  const grand = toCents(bill.grand_total)
  return {
    title: 'INVOICE',
    number,
    fileName: `invoice-${safeName(pkb.order_number)}-${bill.version}.pdf`,
    info: [
      ['Nomor invoice', number], ['Tanggal', formatWorkshopTimestamp(bill.decided_at ?? bill.submitted_at)], ['Nomor PKB', pkb.order_number],
      ['Pelanggan', pkb.customer], ['Kendaraan', vehicleText(pkb)],
    ],
    ...billParts(bill),
    grand,
    grandLabel: 'TOTAL TAGIHAN',
    payments: [...paymentRows(pkb), ['Sisa tagihan', grand - paid]],
    note: paid >= grand ? 'Tagihan ini sudah lunas. Kwitansi diterbitkan sebagai bukti pembayaran.'
      : `Mohon lakukan pembayaran sebesar sisa tagihan. Kwitansi diterbitkan setelah tagihan PKB ${pkb.order_number} lunas.`,
    signatures: ['Pelanggan', 'Hormat kami'],
  }
}

export function receiptDocument(pkb: PkbCashier): CashierDocument {
  const receipt = pkb.receipt
  if (!receipt) throw new Error('Kwitansi belum terbit.')
  return {
    title: 'KWITANSI SERVIS',
    number: receipt.number,
    fileName: `kwitansi-${safeName(receipt.number)}.pdf`,
    info: [
      ['Nomor kwitansi', receipt.number], ['Tanggal', formatWorkshopTimestamp(receipt.issued_at)], ['Nomor PKB', pkb.order_number],
      ['Pelanggan', pkb.customer], ['Kendaraan', vehicleText(pkb)],
    ],
    ...billParts(receipt.bill),
    grand: toCents(receipt.total),
    grandLabel: 'TOTAL DIBAYAR',
    payments: paymentRows(pkb),
    note: `Telah diterima dari ${pkb.customer} untuk pembayaran servis kendaraan sesuai PKB ${pkb.order_number}. Lunas.`,
    signatures: ['Pelanggan', `Kasir${receipt.issued_by ? ` (${receipt.issued_by})` : ''}`],
  }
}

export function saleDocument(sale: CounterSale): CashierDocument {
  if (sale.status !== 'paid' || !sale.sale_number || !sale.paid_at || !sale.payment_method) throw new Error('Nota belum lunas.')
  const lineDiscount = toCents(sale.line_discount_amount)
  const orderDiscount = toCents(sale.order_discount_amount)
  const percent = sale.discount_type === 'percent' && sale.discount_value ? ` ${Number(sale.discount_value).toLocaleString('id-ID')}%` : ''
  const payments: [string, bigint][] = [[`Pembayaran ${methodLabel(sale.payment_method)}${sale.payment_reference ? ` · ${sale.payment_reference}` : ''}`, toCents(sale.grand_total)]]
  if (sale.cash_tendered) payments.push(['Uang diterima', toCents(sale.cash_tendered)])
  if (sale.change && toCents(sale.change) > 0n) payments.push(['Kembalian', toCents(sale.change)])
  return {
    title: 'NOTA PENJUALAN',
    number: sale.sale_number,
    fileName: `nota-${safeName(sale.sale_number)}.pdf`,
    info: [
      ['Nomor nota', sale.sale_number], ['Tanggal', formatWorkshopTimestamp(sale.paid_at)],
      ['Pembeli', sale.buyer_name ?? 'Umum'], ...(sale.buyer_phone ? [['Telepon', sale.buyer_phone] as [string, string]] : []),
    ],
    lines: sale.lines.map((line) => ({ label: line.label, detail: `${line.sku} · ${quantityText(line.qty, line.unit)} × ${formatRupiahCents(toCents(line.price))}`,
      amount: toCents(line.amount), discount: toCents(line.discount) })),
    totals: [['Subtotal', toCents(sale.subtotal)], ...(lineDiscount > 0n ? [['Diskon item', -lineDiscount] as [string, bigint]] : []),
      ...(orderDiscount > 0n ? [[`Diskon${percent}`, -orderDiscount] as [string, bigint]] : [])],
    grand: toCents(sale.grand_total),
    grandLabel: 'TOTAL',
    payments,
    note: 'Barang yang sudah dibeli dan dibayar lunas. Simpan nota ini sebagai bukti pembelian.',
    signatures: ['Pembeli', `Kasir${sale.paid_by ? ` (${sale.paid_by})` : ''}`],
  }
}
