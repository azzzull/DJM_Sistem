import { formatRupiahCents } from '../../shared/rupiah'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { toCents } from '../pkb/discountMath'
import { quantityText } from '../pkb/PkbEstimationForms'
import { methodLabel } from './cashierApi'
import type { CounterSale, PkbCashier } from './cashierApi'
import type { FinalBill } from '../pkb/pkbEstimationApi'
import { flatBill } from '../pkb/quoteSheet'
import type { QuoteSheet } from '../pkb/quoteSheet'
import { kilometerText } from '../pkb/inspectionSheet'

/** Isi lembar kwitansi/nota yang siap dicetak. Murni (tanpa jsPDF) agar dapat diuji unit. */
export type CashierDocument = {
  title: string
  number: string
  fileName: string
  /** Kiri: pelanggan dan kendaraan. Kanan: nomor dan tanggal dokumen. */
  info: { left: [label: string, value: string][]; right: [label: string, value: string][] }
  /** Keluhan saat penerimaan; null pada nota penjualan. */
  complaint: string | null
  /** `amount` null: jasa borongan, harganya hanya ada di total kelompok. `total` null: total kelompok tidak ditulis. */
  groups: { title: string; lines: { label: string; detail: string; /** Jumlah dan harga satuan untuk lampiran sparepart. */ unit?: [qty: string, price: string]; amount: bigint | null; discount: bigint }[]; total: bigint | null }[]
  totals: [label: string, value: bigint][]
  grand: bigint
  grandLabel: string
  payments: [label: string, value: bigint][]
  note: string
  /** Tulis nomor rekening bengkel (invoice). */
  payTo?: boolean
  signatures: [string, string]
}

const safeName = (value: string) => value.replace(/[^a-z0-9_-]+/gi, '-')

export { terbilang } from './terbilang'

type DocumentLine = CashierDocument['groups'][number]['lines'][number]
const unitPrice = (qty: string, unit: string, price: string): [string, string] => [quantityText(qty, unit), formatRupiahCents(toCents(price))]
const priceDetail = (qty: string, unit: string, price: string) => unitPrice(qty, unit, price).join(' × ')
const complaintText = (value: string | undefined) => value?.replace(/\s+/g, ' ').trim() || 'Tidak ada keluhan tercatat'
/** Jasa hampir selalu satu; jumlahnya hanya ditulis bila lebih. */
const serviceDetail = (qty: string, unit: string, price: string) => Number(qty) === 1 ? '' : priceDetail(qty, unit, price)

function billParts(bill: FinalBill) {
  const { labor, others, cut, net } = flatBill(bill)
  const lineDiscount = toCents(bill.line_discount_amount) - cut
  const orderDiscount = toCents(bill.order_discount_amount)
  const percent = bill.discount_type === 'percent' && bill.discount_value ? ` ${Number(bill.discount_value).toLocaleString('id-ID')}%` : ''
  const isService = (line: FinalBill['lines'][number]) => line.kind === 'labor' || line.kind === 'external_service'
  const sum = (lines: FinalBill['lines']) => lines.reduce((total, line) => total + toCents(line.amount), 0n)
  const row = (line: FinalBill['lines'][number]): DocumentLine => ({ label: line.label,
    detail: (isService(line) ? serviceDetail : priceDetail)(line.qty, line.unit ?? '', line.price), unit: unitPrice(line.qty, line.unit ?? '', line.price),
    amount: toCents(line.amount), discount: toCents(line.discount ?? line.suggested_discount) })
  const services = others.filter(isService)
  const parts = others.filter((line) => !isService(line))
  return {
    groups: [
      { title: 'Jasa', lines: [...labor.map((line): DocumentLine => ({ label: line.label, detail: '', amount: null, discount: 0n })), ...services.map(row)], total: net + sum(services) },
      { title: 'Sparepart', lines: parts.map(row), total: sum(parts) },
    ].filter((group) => group.lines.length),
    totals: [['Subtotal', toCents(bill.subtotal) - cut], ...(lineDiscount > 0n ? [['Diskon item', -lineDiscount] as [string, bigint]] : []),
      ...(orderDiscount > 0n ? [[`Diskon${percent}`, -orderDiscount] as [string, bigint]] : [])] as [string, bigint][],
  }
}

const customerRows = (customer: string, phone: string | null, vehicle: string | null, plate: string | null): [string, string][] => [
  ['Pelanggan', customer || 'Belum tercatat'], ['Telepon', phone ?? 'Belum tercatat'],
  ['Mobil', vehicle || 'Belum tercatat'], ['Nomor polisi', plate || 'Belum tercatat']]
const paymentRows = (pkb: PkbCashier) => pkb.payments.map((payment): [string, bigint] => [
  `${payment.kind === 'refund' ? 'Pengembalian' : 'Pembayaran'} ${methodLabel(payment.method)} · ${formatWorkshopTimestamp(payment.received_at)}`,
  payment.kind === 'refund' ? -toCents(payment.amount) : toCents(payment.amount)])

/** Nomor invoice mengikuti PKB dan versi tagihan aktual, mis. INV/PKB-2026-00012/1 (tidak memerlukan nomor baru di server). */
export function invoiceNumber(orderNumber: string, version: number) { return `INV/${orderNumber}/${version}` }

export function invoiceDocument(pkb: PkbCashier, complaint: string): CashierDocument {
  const bill = pkb.bill
  if (!bill || bill.status !== 'approved') throw new Error('Tagihan aktual belum disetujui Owner.')
  const number = invoiceNumber(pkb.order_number, bill.version)
  const paid = toCents(pkb.net_paid)
  const grand = toCents(bill.grand_total)
  return {
    title: 'INVOICE',
    number,
    fileName: `invoice-${safeName(pkb.order_number)}-${bill.version}.pdf`,
    info: { left: customerRows(pkb.customer, pkb.customer_phone, pkb.vehicle, pkb.plate), right: [
      ['Nomor invoice', number], ['Tanggal', formatWorkshopTimestamp(bill.decided_at ?? bill.submitted_at)], ['Nomor PKB', pkb.order_number],
      ['Kilometer', kilometerText(pkb.odometer_km)]] },
    complaint: complaintText(complaint),
    ...billParts(bill),
    grand,
    grandLabel: 'TOTAL TAGIHAN',
    payments: [...paymentRows(pkb), ['Sisa tagihan', grand - paid]],
    note: paid >= grand ? 'Tagihan ini sudah lunas. Kwitansi diterbitkan sebagai bukti pembayaran.'
      : `Mohon lakukan pembayaran sebesar sisa tagihan. Kwitansi diterbitkan setelah tagihan ${pkb.order_number} lunas.`,
    payTo: true,
    signatures: ['Pelanggan', 'Hormat kami'],
  }
}

export function receiptDocument(pkb: PkbCashier, complaint: string): CashierDocument {
  const receipt = pkb.receipt
  if (!receipt) throw new Error('Kwitansi belum terbit.')
  return {
    title: 'KWITANSI SERVIS',
    number: receipt.number,
    fileName: `kwitansi-${safeName(receipt.number)}.pdf`,
    info: { left: customerRows(pkb.customer, pkb.customer_phone, pkb.vehicle, pkb.plate), right: [
      ['Nomor kwitansi', receipt.number], ['Tanggal', formatWorkshopTimestamp(receipt.issued_at)], ['Nomor PKB', pkb.order_number],
      ['Kilometer', kilometerText(pkb.odometer_km)]] },
    complaint: complaintText(complaint),
    ...billParts(receipt.bill),
    grand: toCents(receipt.total),
    grandLabel: 'TOTAL DIBAYAR',
    payments: paymentRows(pkb),
    note: `Telah diterima dari ${pkb.customer} untuk pembayaran servis kendaraan sesuai ${pkb.order_number}. Lunas.`,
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
    info: { left: [['Pembeli', sale.buyer_name ?? 'Umum'], ...(sale.buyer_phone ? [['Telepon', sale.buyer_phone] as [string, string]] : [])],
      right: [['Nomor nota', sale.sale_number], ['Tanggal', formatWorkshopTimestamp(sale.paid_at)]] },
    complaint: null,
    groups: [{ title: 'Sparepart', total: null, lines: sale.lines.map((line) => ({ label: line.label, detail: `${line.sku} · ${priceDetail(line.qty, line.unit, line.price)}`, unit: unitPrice(line.qty, line.unit, line.price),
      amount: toCents(line.amount), discount: toCents(line.discount) })) }],
    totals: [['Subtotal', toCents(sale.subtotal)], ...(lineDiscount > 0n ? [['Diskon item', -lineDiscount] as [string, bigint]] : []),
      ...(orderDiscount > 0n ? [[`Diskon${percent}`, -orderDiscount] as [string, bigint]] : [])],
    grand: toCents(sale.grand_total),
    grandLabel: 'TOTAL',
    payments,
    note: 'Barang yang sudah dibeli dan dibayar lunas. Simpan nota ini sebagai bukti pembelian.',
    signatures: ['Pembeli', `Kasir${sale.paid_by ? ` (${sale.paid_by})` : ''}`],
  }
}

export function quoteDocument(sheet: QuoteSheet, at: Date): CashierDocument {
  return {
    title: 'PENAWARAN SERVIS',
    number: sheet.number,
    fileName: `penawaran-${safeName(sheet.number)}.pdf`,
    info: { left: customerRows(sheet.customer, sheet.phone, sheet.vehicle, sheet.plate),
      right: [['Nomor PKB', sheet.number], ['Tanggal', formatWorkshopTimestamp(at.toISOString())], ['Kilometer', kilometerText(sheet.odometerKm)]] },
    complaint: complaintText(sheet.complaint),
    groups: sheet.sections.map(({ title, lines, total }) => ({ title, total, lines: lines.map((line) => ({ label: line.label,
      detail: line.priced ? (line.service ? serviceDetail : priceDetail)(line.qty, line.unit, line.price) : '', unit: unitPrice(line.qty, line.unit, line.price),
      amount: line.priced ? line.amount : null, discount: 0n })) })),
    totals: sheet.subtotal === sheet.total ? [] : [['Subtotal', sheet.subtotal],
      ...(sheet.discount.item > 0n ? [['Diskon item', -sheet.discount.item] as [string, bigint]] : []),
      ...(sheet.discount.order > 0n ? [['Diskon total', -sheet.discount.order] as [string, bigint]] : [])],
    grand: sheet.total,
    grandLabel: 'TOTAL PENAWARAN',
    payments: [],
    note: 'Pekerjaan dimulai setelah pelanggan menyetujui penawaran ini.',
    signatures: ['Pelanggan', 'Hormat kami'],
  }
}
