import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'

declare const __DJM_MATERIAL_PURCHASE_API_ENABLED__: boolean

/** Belanja Material, laporan pembelian, dan notifikasi stok menipis (migration 058). */
export const materialPurchaseEnabled = typeof __DJM_MATERIAL_PURCHASE_API_ENABLED__ !== 'undefined' && __DJM_MATERIAL_PURCHASE_API_ENABLED__
export const materialPurchasePath = '/belanja'

export type PurchaseStatus = 'ordered' | 'received' | 'cancelled'
export const purchaseStatusText: Record<PurchaseStatus, { tone: 'amber' | 'green' | 'neutral'; label: string }> = {
  ordered: { tone: 'amber', label: 'Dipesan' }, received: { tone: 'green', label: 'Diterima' }, cancelled: { tone: 'neutral', label: 'Dibatalkan' },
}

export type MaterialPart = {
  id: string; sku: string; name: string; unit: string; part_number: string | null
  master_status: 'active' | 'pending' | 'draft'; whole_quantity: boolean
  stock: string; minimum: string; unit_cost: string | null; last_cost: string | null
}
export type LowStockPart = Pick<MaterialPart, 'id' | 'sku' | 'name' | 'unit' | 'stock' | 'minimum' | 'unit_cost' | 'last_cost'>
export type PurchaseLine = {
  id: string; sparepart_id: string; sku: string; name: string; product_id: string; unit: string; qty: string; unit_cost: string
  amount: string; new_item: boolean; master_status: string; cost_before: string | null; cost_after: string | null; stock: string
}
export type MaterialPurchase = {
  id: string; number: string; status: PurchaseStatus; purchase_date: string; supplier_id: string | null; supplier_name: string | null
  note: string | null; total: string; version: number; created_by: string | null; created_at: string; received_at: string | null
  received_by: string | null; cancelled_at: string | null; cancel_note: string | null; lines: PurchaseLine[]
}
export type PurchaseBill = {
  id: string; kind: 'material' | 'procurement'; number: string; status: PurchaseStatus; date: string
  supplier_name: string | null; total: string; items: number
}
export type PurchaseReport = {
  from: string; to: string; received_total: string; ordered_total: string
  days: { date: string; total: string; count: number }[]; items: PurchaseBill[]
}
export type NewItem = {
  product_id?: string; product_name?: string; unit?: string; category?: string | null
  brand_id: string | null; series: string | null; specification: string | null; part_number: string | null
  minimum_stock: string; selling_price?: string
}
export type LinePayload = ({ sparepart_id: string } | { new: NewItem }) & { qty: string; unit_cost: string }
export type SaveArgs = {
  id: string | null; version: number | null; status: 'ordered' | 'received'; date: string
  supplier_id: string | null; supplier_name: string | null; note: string | null; lines: LinePayload[]
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const datePattern = /^\d{4}-\d{2}-\d{2}$/
function fail(): never { throw new Error('Respons belanja tidak valid.') }
function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
  return value as Record<string, unknown>
}
function string(value: unknown) { return typeof value === 'string' ? value : fail() }
function nullable<T>(value: unknown, parse: (value: unknown) => T) { return value === null || value === undefined ? null : parse(value) }
function uuid(value: unknown) { const id = string(value); return uuidPattern.test(id) ? id : fail() }
function decimal(value: unknown) { const text = string(value); return /^\d+(?:\.\d{1,3})?$/.test(text) ? text : fail() }
function date(value: unknown) { const text = string(value); return datePattern.test(text) ? text : fail() }
function timestamp(value: unknown) { const text = string(value); return Number.isFinite(Date.parse(text)) ? text : fail() }
function bool(value: unknown) { return typeof value === 'boolean' ? value : fail() }
function count(value: unknown) { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fail() }
function rows<T>(value: unknown, parse: (value: unknown) => T) { return Array.isArray(value) ? value.map(parse) : fail() }
function choice<T extends string>(value: unknown, options: readonly T[]) { return options.includes(value as T) ? value as T : fail() }
const statuses = ['ordered', 'received', 'cancelled'] as const

function lowStock(value: unknown): LowStockPart {
  const row = record(value)
  return { id: uuid(row.id), sku: string(row.sku), name: string(row.name), unit: string(row.unit), stock: decimal(row.stock),
    minimum: decimal(row.minimum), unit_cost: nullable(row.unit_cost, decimal), last_cost: nullable(row.last_cost, decimal) }
}
function part(value: unknown): MaterialPart {
  const row = record(value)
  return { ...lowStock(row), part_number: nullable(row.part_number, string),
    master_status: choice(row.master_status, ['active', 'pending', 'draft'] as const), whole_quantity: bool(row.whole_quantity) }
}
function line(value: unknown): PurchaseLine {
  const row = record(value)
  return { id: uuid(row.id), sparepart_id: uuid(row.sparepart_id), sku: string(row.sku), name: string(row.name), product_id: uuid(row.product_id),
    unit: string(row.unit), qty: decimal(row.qty), unit_cost: decimal(row.unit_cost), amount: decimal(row.amount), new_item: bool(row.new_item),
    master_status: string(row.master_status), cost_before: nullable(row.cost_before, decimal), cost_after: nullable(row.cost_after, decimal),
    stock: string(row.stock) }
}
export function parsePurchase(value: unknown): MaterialPurchase {
  const row = record(value)
  return { id: uuid(row.id), number: string(row.number), status: choice(row.status, statuses), purchase_date: date(row.purchase_date),
    supplier_id: nullable(row.supplier_id, uuid), supplier_name: nullable(row.supplier_name, string), note: nullable(row.note, string),
    total: decimal(row.total), version: count(row.version), created_by: nullable(row.created_by, string), created_at: timestamp(row.created_at),
    received_at: nullable(row.received_at, timestamp), received_by: nullable(row.received_by, string),
    cancelled_at: nullable(row.cancelled_at, timestamp), cancel_note: nullable(row.cancel_note, string), lines: rows(row.lines, line) }
}
function report(value: unknown): PurchaseReport {
  const row = record(value)
  return { from: date(row.from), to: date(row.to), received_total: decimal(row.received_total), ordered_total: decimal(row.ordered_total),
    days: rows(row.days, (entry) => { const day = record(entry); return { date: date(day.date), total: decimal(day.total), count: count(day.count) } }),
    items: rows(row.items, (entry) => {
      const bill = record(entry)
      return { id: uuid(bill.id), kind: choice(bill.kind, ['material', 'procurement'] as const), number: string(bill.number),
        status: choice(bill.status, statuses), date: date(bill.date), supplier_name: nullable(bill.supplier_name, string),
        total: decimal(bill.total), items: count(bill.items) }
    }) }
}

function createMaterialPurchaseApi(token: string) {
  async function rpc(name: string, args: object, signal?: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const query = supabase.schema('public').rpc(name, args).setHeader('Authorization', 'Bearer ' + token)
    if (signal) query.abortSignal(signal)
    const { data, error, status } = await query
    if (error) throw Object.assign(new Error(error.message), { code: error.code, status, details: error.details })
    return data
  }
  return {
    report: async (from: string, to: string, signal: AbortSignal) =>
      report(await rpc('djm_list_material_purchases', { p_from: from, p_to: to }, signal)),
    lowStock: async (signal: AbortSignal) => rows(await rpc('djm_list_low_stock', {}, signal), lowStock),
    parts: async (signal: AbortSignal) => rows(await rpc('djm_list_material_parts', {}, signal), part),
    detail: async (id: string, signal: AbortSignal) => {
      const data = await rpc('djm_get_material_purchase', { p_id: id }, signal)
      return data === null ? null : parsePurchase(data)
    },
    save: async (key: string, args: SaveArgs, signal: AbortSignal) => parsePurchase(await rpc('djm_save_material_purchase', {
      p_request_key: key, p_id: args.id, p_version: args.version, p_status: args.status, p_date: args.date,
      p_supplier_id: args.supplier_id, p_supplier_name: args.supplier_name, p_note: args.note, p_lines: args.lines,
    }, signal)),
    setStatus: async (key: string, purchase: MaterialPurchase, status: 'received' | 'cancelled', note: string | null, signal: AbortSignal) =>
      parsePurchase(await rpc('djm_set_material_purchase_status', {
        p_request_key: key, p_id: purchase.id, p_version: purchase.version, p_status: status, p_note: note,
      }, signal)),
  }
}

export type MaterialPurchaseApi = ReturnType<typeof createMaterialPurchaseApi>

export function useMaterialPurchase() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => createMaterialPurchaseApi(token), [token])
}

export function materialPurchaseError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet lalu coba lagi.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  const details = error && typeof error === 'object' && 'details' in error ? error.details : null
  const message = error instanceof Error ? error.message : ''
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  if (code === '42501') return 'Akses ditolak. Harga jual barang baru hanya ditetapkan Owner.'
  if (code === 'PGRST202') return 'API Belanja Material belum tersedia pada server ini.'
  // Pesan server sudah berbahasa Indonesia dan menyebut barisnya.
  if (typeof details === 'string' && details.startsWith('material_') && message) return message
  switch (code) {
    case 'DJ080': return 'Jumlah oli kemasan harus berupa bilangan bulat.'
    case 'DJ081': case 'DJ060': case '23505': return message || 'Varian barang baru tidak valid atau sudah ada.'
    case '40001': return 'Belanja sudah berubah. Muat ulang halaman.'
    case '23514': return 'Belanja sudah diterima atau dibatalkan.'
    case '55P03': return 'Data sedang diproses petugas lain. Coba lagi dengan isian yang sama.'
    case '22023': case '22P02': return 'Server menolak isian. Periksa kembali formulir.'
    default: return 'Penyimpanan belum terkonfirmasi. Coba lagi dengan isian yang sama.'
  }
}

/** Tanggal lokal Asia/Jakarta (YYYY-MM-DD). */
export function jakartaDate(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function formatPurchaseDate(value: string, weekday = false) {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('id-ID', { ...(weekday && { weekday: 'long' }), day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year!, month! - 1, day!)))
}
