import { useMemo } from 'react'
import { useAccessToken } from '../auth/AuthProvider'
import type { AccessToken } from '../auth/session-state'
import { supabase } from '../auth/supabase'
import { finalBill } from '../pkb/pkbEstimationApi'
import type { FinalBill } from '../pkb/pkbEstimationApi'
import { pkbStatusLabels } from '../pkb/pkbApi'
import type { PkbStatus } from '../pkb/pkbApi'

export type PaymentMethod = 'cash' | 'transfer' | 'qris' | 'other'
export const paymentMethods: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Tunai' }, { value: 'transfer', label: 'Transfer' }, { value: 'qris', label: 'QRIS' }, { value: 'other', label: 'Lainnya' },
]
export const methodLabel = (method: PaymentMethod) => paymentMethods.find((item) => item.value === method)!.label

export type SaleStatus = 'pending' | 'approved' | 'rejected' | 'paid' | 'cancelled'
export type SalePart = { id: string; sku: string; name: string; brand: string | null; part_number: string | null; unit: string; price: string; stock: string
  /** 055: nama lengkap "Barang - Merek Seri - Spek". */
  display_name?: string }
export type SaleLine = { line_no: number; sparepart_id: string; sku: string; label: string; unit: string; qty: string; price: string; amount: string; discount: string; stock: string }
export type CounterSale = {
  id: string; status: SaleStatus; sale_number: string | null; buyer_name: string | null; buyer_phone: string | null; note: string | null
  subtotal: string; line_discount_amount: string; discount_type: 'percent' | 'amount' | null; discount_value: string | null
  order_discount_amount: string; grand_total: string; created_at: string; created_by: string | null; decided_at: string | null; decided_by: string | null
  decision_note: string | null; payment_method: PaymentMethod | null; payment_reference: string | null; cash_tendered: string | null
  change: string | null; paid_at: string | null; paid_by: string | null; lines: SaleLine[]; can_decide: boolean
  /** Pembatalan Owner (060); null pada server tanpa 060. */
  cancelled_at: string | null; cancelled_by: string | null; cancel_note: string | null
}
export type SaleSummary = { id: string; status: SaleStatus; sale_number: string | null; buyer_name: string | null; subtotal: string; grand_total: string; created_at: string; lines: number }
export type PkbPayment = { id: string; kind: 'payment' | 'refund'; amount: string; method: PaymentMethod; reference: string | null
  note: string | null; received_at: string; received_by: string | null }
export type PkbReceipt = { id: string; number: string; total: string; issued_at: string; issued_by: string | null; bill: FinalBill }
export type PkbCashier = {
  pkb_id: string; order_number: string; status: PkbStatus; customer: string; plate: string | null; vehicle: string | null
  customer_phone: string | null; odometer_km: number | null
  bill: FinalBill | null; net_paid: string; balance: string | null; payments: PkbPayment[]; receipt: PkbReceipt | null
  can_pay: boolean; can_release: boolean
}
export type CashierPkbSummary = { pkb_id: string; order_number: string; status: PkbStatus; customer: string; plate: string | null
  bill_status: FinalBill['status'] | null; grand_total: string | null; net_paid: string; balance: string | null; receipt_number: string | null }

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function fail(): never { throw new Error('Respons kasir tidak valid.') }
function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
  return value as Record<string, unknown>
}
function string(value: unknown) { return typeof value === 'string' ? value : fail() }
function nullable<T>(value: unknown, parse: (value: unknown) => T) { return value === null || value === undefined ? null : parse(value) }
function uuid(value: unknown) { const id = string(value); return uuidPattern.test(id) ? id : fail() }
/** Nominal dari API sebagai teks desimal, boleh negatif (sisa tagihan saat lebih bayar). */
function money(value: unknown) { const text = string(value); return /^-?\d+(?:\.\d{1,3})?$/.test(text) ? text : fail() }
function timestamp(value: unknown) { const text = string(value); return Number.isFinite(Date.parse(text)) ? text : fail() }
function bool(value: unknown) { return typeof value === 'boolean' ? value : fail() }
function choice<T extends string>(value: unknown, options: readonly T[]) { return options.includes(value as T) ? value as T : fail() }
function rows<T>(value: unknown, parse: (value: unknown) => T) { return Array.isArray(value) ? value.map(parse) : fail() }
function count(value: unknown) { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fail() }
const saleStatuses = ['pending', 'approved', 'rejected', 'paid', 'cancelled'] as const
const methods = ['cash', 'transfer', 'qris', 'other'] as const
function pkbStatus(value: unknown) { return choice(value, Object.keys(pkbStatusLabels) as PkbStatus[]) }

function salePart(value: unknown): SalePart {
  const row = record(value)
  return { id: uuid(row.id), sku: string(row.sku), name: string(row.name), brand: nullable(row.brand, string),
    part_number: nullable(row.part_number, string), unit: string(row.unit), price: money(row.price), stock: money(row.stock),
    ...(row.display_name !== undefined && { display_name: string(row.display_name) }) }
}
function saleLine(value: unknown): SaleLine {
  const row = record(value)
  return { line_no: count(row.line_no), sparepart_id: uuid(row.sparepart_id), sku: string(row.sku), label: string(row.label),
    unit: string(row.unit), qty: money(row.qty), price: money(row.price), amount: money(row.amount),
    discount: row.discount === undefined ? '0.00' : money(row.discount), stock: money(row.stock) }
}
/** Diskon Owner (052). Server tanpa 052 tidak mengirim kolom ini: total = subtotal. */
function saleDiscount(row: Record<string, unknown>) {
  if (row.grand_total === undefined) {
    return { line_discount_amount: '0.00', discount_type: null, discount_value: null, order_discount_amount: '0.00', grand_total: money(row.subtotal) }
  }
  return { line_discount_amount: money(row.line_discount_amount), order_discount_amount: money(row.order_discount_amount),
    discount_type: nullable(row.discount_type, (item) => choice(item, ['percent', 'amount'] as const)),
    discount_value: nullable(row.discount_value, money), grand_total: money(row.grand_total) }
}
function sale(value: unknown): CounterSale {
  const row = record(value)
  return { id: uuid(row.id), status: choice(row.status, saleStatuses), sale_number: nullable(row.sale_number, string),
    buyer_name: nullable(row.buyer_name, string), buyer_phone: nullable(row.buyer_phone, string), note: nullable(row.note, string),
    subtotal: money(row.subtotal), ...saleDiscount(row), created_at: timestamp(row.created_at), created_by: nullable(row.created_by, string),
    decided_at: nullable(row.decided_at, timestamp), decided_by: nullable(row.decided_by, string), decision_note: nullable(row.decision_note, string),
    payment_method: nullable(row.payment_method, (item) => choice(item, methods)), payment_reference: nullable(row.payment_reference, string),
    cash_tendered: nullable(row.cash_tendered, money), change: nullable(row.change, money), paid_at: nullable(row.paid_at, timestamp),
    paid_by: nullable(row.paid_by, string), lines: rows(row.lines, saleLine), can_decide: bool(row.can_decide),
    cancelled_at: nullable(row.cancelled_at, timestamp), cancelled_by: nullable(row.cancelled_by, string), cancel_note: nullable(row.cancel_note, string) }
}
function saleSummary(value: unknown): SaleSummary {
  const row = record(value)
  return { id: uuid(row.id), status: choice(row.status, saleStatuses), sale_number: nullable(row.sale_number, string),
    buyer_name: nullable(row.buyer_name, string), subtotal: money(row.subtotal),
    grand_total: row.grand_total === undefined ? money(row.subtotal) : money(row.grand_total), created_at: timestamp(row.created_at), lines: count(row.lines) }
}
function payment(value: unknown): PkbPayment {
  const row = record(value)
  return { id: uuid(row.id), kind: choice(row.kind, ['payment', 'refund'] as const), amount: money(row.amount), method: choice(row.method, methods),
    reference: nullable(row.reference, string), note: nullable(row.note, string), received_at: timestamp(row.received_at),
    received_by: nullable(row.received_by, string) }
}
function receipt(value: unknown): PkbReceipt {
  const row = record(value)
  return { id: uuid(row.id), number: string(row.number), total: money(row.total), issued_at: timestamp(row.issued_at),
    issued_by: nullable(row.issued_by, string), bill: finalBill(row.bill) }
}
function pkbCashier(value: unknown): PkbCashier {
  const row = record(value)
  return { pkb_id: uuid(row.pkb_id), order_number: string(row.order_number), status: pkbStatus(row.status), customer: string(row.customer),
    plate: nullable(row.plate, string), vehicle: nullable(row.vehicle, string), customer_phone: nullable(row.customer_phone, string),
    odometer_km: nullable(row.odometer_km, count), bill: nullable(row.bill, finalBill),
    net_paid: money(row.net_paid), balance: nullable(row.balance, money), payments: rows(row.payments, payment),
    receipt: nullable(row.receipt, receipt), can_pay: bool(row.can_pay), can_release: bool(row.can_release) }
}
function cashierSummary(value: unknown): CashierPkbSummary {
  const row = record(value)
  return { pkb_id: uuid(row.pkb_id), order_number: string(row.order_number), status: pkbStatus(row.status), customer: string(row.customer),
    plate: nullable(row.plate, string), bill_status: nullable(row.bill_status, (item) => choice(item, ['pending', 'approved', 'returned'] as const)),
    grand_total: nullable(row.grand_total, money), net_paid: money(row.net_paid), balance: nullable(row.balance, money),
    receipt_number: nullable(row.receipt_number, string) }
}
function page<T>(value: unknown, parse: (value: unknown) => T, limit: number) {
  const row = record(value)
  const items = rows(row.items, parse)
  const total = count(row.total)
  if (items.length > limit || total < items.length) fail()
  return { row, items, total }
}

function publicApi(token: AccessToken) {
  async function rpc(name: string, args: object, signal: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${await token()}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan kasir gagal.'), { code: error.code, details: error.details, status })
    return data
  }
  return {
    async searchParts(query: string, signal: AbortSignal) {
      return rows(record(await rpc('djm_search_sale_spareparts', { p_query: query, p_limit: 20 }, signal)).items, salePart)
    },
    async listSales(status: SaleStatus | null, query: string, limit: number, offset: number, signal: AbortSignal) {
      const { row, items, total } = page(await rpc('djm_list_counter_sales', { p_status: status, p_query: query, p_limit: limit, p_offset: offset }, signal), saleSummary, limit)
      return { items, total, pending: count(row.pending), canDecide: bool(row.can_decide) }
    },
    async getSale(id: string, signal: AbortSignal) { return sale(await rpc('djm_get_counter_sale', { p_sale_id: id }, signal)) },
    async createSale(key: string, buyer: { name: string; phone: string; note: string }, lines: { sparepart_id: string; qty: string }[], signal: AbortSignal) {
      const row = record(await rpc('djm_create_counter_sale', { p_request_key: key, p_buyer_name: buyer.name || null,
        p_buyer_phone: buyer.phone || null, p_note: buyer.note || null, p_lines: lines }, signal))
      return uuid(row.id)
    },
    async decideSale(id: string, key: string, outcome: 'approved' | 'rejected', note: string | null, discount: {
      lineDiscounts: { line_id: string; amount: string }[]; discountType: 'percent' | 'amount' | null; discountValue: string | null
    }, signal: AbortSignal) {
      await rpc('djm_decide_counter_sale', { p_sale_id: id, p_request_key: key, p_outcome: outcome, p_note: note,
        p_line_discounts: discount.lineDiscounts, p_discount_type: discount.discountType, p_discount_value: discount.discountValue }, signal)
    },
    async cancelSale(id: string, key: string, note: string, signal: AbortSignal) {
      await rpc('djm_cancel_counter_sale', { p_sale_id: id, p_request_key: key, p_note: note }, signal)
    },
    async paySale(id: string, key: string, method: PaymentMethod, reference: string | null, tendered: string | null, signal: AbortSignal) {
      const row = record(await rpc('djm_pay_counter_sale', { p_sale_id: id, p_request_key: key, p_method: method,
        p_reference: reference, p_cash_tendered: tendered }, signal))
      return string(row.sale_number)
    },
    async listPkbs(query: string, limit: number, offset: number, signal: AbortSignal) {
      const { items, total } = page(await rpc('djm_list_cashier_pkbs', { p_query: query, p_limit: limit, p_offset: offset }, signal), cashierSummary, limit)
      return { items, total }
    },
    async getPkb(id: string, signal: AbortSignal) { return pkbCashier(await rpc('djm_get_pkb_cashier', { p_pkb_id: id }, signal)) },
    async recordPayment(id: string, key: string, input: { kind: 'payment' | 'refund'; amount: string; method: PaymentMethod; reference: string | null; note: string | null }, signal: AbortSignal) {
      const row = record(await rpc('djm_record_pkb_payment', { p_pkb_id: id, p_request_key: key, p_kind: input.kind, p_amount: input.amount,
        p_method: input.method, p_reference: input.reference, p_note: input.note }, signal))
      return { receiptNumber: nullable(row.receipt_number, string) }
    },
    async issueReceipt(id: string, key: string, signal: AbortSignal) {
      return string(record(await rpc('djm_issue_pkb_receipt', { p_pkb_id: id, p_request_key: key }, signal)).receipt_number)
    },
    async releaseVehicle(id: string, key: string, note: string | null, signal: AbortSignal) {
      await rpc('djm_release_pkb_vehicle', { p_pkb_id: id, p_request_key: key, p_note: note }, signal)
    },
  }
}

export type CashierApi = ReturnType<typeof publicApi>

export function useCashierApi() {
  const token = useAccessToken()
  return useMemo(() => token && supabase ? publicApi(token) : null, [token])
}

const details: Record<string, string> = {
  stock_insufficient: 'Stok tidak mencukupi. Kurangi jumlah atau periksa stok.',
  part_unavailable: 'Sparepart tidak aktif atau belum memiliki harga jual.',
  lines_invalid: 'Periksa barang dan jumlahnya.',
  lines_duplicate: 'Sparepart yang sama tercantum dua kali.',
  phone_invalid: 'Nomor telepon tidak valid (6–15 digit).',
  buyer_invalid: 'Nama atau catatan terlalu panjang.',
  decision_invalid: 'Isi alasan.',
  discount_invalid: 'Periksa diskon: diskon item maksimal nilai item, diskon total maksimal sisa setelah diskon item.',
  below_cost: 'Diskon membuat harga di bawah modal, atau modal barang belum diisi. Kurangi diskon, atau minta Owner yang menyetujui.',
  sale_decided: 'Nota sudah diputuskan. Muat ulang.',
  sale_not_approved: 'Nota belum disetujui Owner.',
  sale_paid: 'Nota sudah lunas.',
  tendered_invalid: 'Uang diterima kurang dari total.',
  amount_invalid: 'Nominal tidak valid.',
  method_invalid: 'Pilih metode pembayaran.',
  reference_invalid: 'Referensi terlalu panjang.',
  kind_invalid: 'Jenis pembayaran tidak valid.',
  pkb_closed: 'PKB sudah selesai atau dibatalkan.',
  receipt_issued: 'Kwitansi sudah terbit. Muat ulang.',
  payment_exceeds_balance: 'Pembayaran melebihi sisa tagihan.',
  refund_exceeds: 'Pengembalian dana melebihi kelebihan bayar.',
  jobs_open: 'Masih ada pekerjaan yang belum selesai. Selesaikan dulu, atau minta Owner menyerahkan kendaraan.',
  not_settled: 'Tagihan belum di-ACC Owner atau pembayaran belum sama dengan total.',
  not_paid: 'Kendaraan dapat diserahkan setelah tagihan lunas.',
  request_mismatch: 'Permintaan simpan sebelumnya berbeda. Tutup dialog dan ulangi.',
}

/**
 * Tidak ada jawaban pasti dari server: simpanan mungkin sudah masuk, jadi kirim ulang harus memakai isian dan kunci yang sama.
 * Bila sudah terkunci, hanya penolakan aturan kasir (`details`) yang membuka kunci; sesi habis atau server sibuk
 * tidak membuktikan percobaan sebelumnya gagal.
 */
export function cashierUnconfirmed(error: unknown, locked: boolean) {
  const failure = (error ?? {}) as { code?: unknown; details?: unknown; status?: unknown }
  if (typeof failure.details === 'string' && Object.hasOwn(details, failure.details)) return false
  return locked || (!failure.code && failure.status !== 401)
}

export function cashierError(error: unknown) {
  if (!(error instanceof Error)) return 'Penyimpanan belum terkonfirmasi. Ulangi dengan isian yang sama.'
  if ('status' in error && error.status === 401) return 'Sesi tidak berlaku. Masuk kembali.'
  if ('details' in error && typeof error.details === 'string' && details[error.details]) return details[error.details]!
  if ('code' in error) {
    if (error.code === '42501') return 'Akses ditolak. Periksa peran staf.'
    if (error.code === 'P0002') return 'Data tidak ditemukan.'
    if (error.code === 'PGRST202') return 'Fitur kasir belum tersedia di server (migration 051/060).'
  }
  return 'Penyimpanan belum terkonfirmasi. Ulangi dengan isian yang sama.'
}
