import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import { parseConfiguration } from '../vehicle-catalog/configurationApi'
import type { VehicleConfiguration } from '../vehicle-catalog/configurationApi'
import { registeredConfigurationEnabled } from '../vehicle-catalog/registeredConfiguration'

declare const __DJM_PKB_STOCK_ISSUE_API_ENABLED__: boolean
declare const __DJM_PKB_COMPLETION_API_ENABLED__: boolean
export const pkbStockIssueEnabled = __DJM_PKB_STOCK_ISSUE_API_ENABLED__
export const pkbCompletionEnabled = __DJM_PKB_COMPLETION_API_ENABLED__

export const approvalChannels = { whatsapp: 'WhatsApp', phone: 'Telepon', in_person: 'Tatap muka', other: 'Lainnya' } as const
type Channel = keyof typeof approvalChannels
type QuoteKind = 'labor' | 'part' | 'non_stock'
export type QuoteLineInput = { kind: QuoteKind; ref: string; qty: string; expected_price: string; fitment_confirmed?: boolean
  custom_price?: string; custom_reason?: string; price_request_id?: string }
export type NonStockAction = 'add' | 'authorize' | 'adjust_budget' | 'adjust_price' | 'adjust_cost' | 'buy' | 'install' | 'cancel' | 'return'
export type NonStockItem = {
  id: string; label: string; qty: string; unit: string; version: number
  state: 'proposed' | 'authorized' | 'purchased' | 'installed' | 'cancelled' | 'returned'
  selling_price: string | null; proposed_price?: string | null; budget: string | null; unit_cost: string | null; refund: string | null
  seller: string | null; purchase_date: string | null; purchase_reference: string | null
  audit: { action: string; at: string; actor: string | null; note: string | null }[]
}
export type ActualPartInput = { line_id: string; qty: string; stock_revision: string; fitment_confirmed?: true }
type Decision = { outcome: 'approved' | 'rejected'; channel: Channel; confirmed_at: string; actor: string | null; evidence_reference: string | null }
type Stock = { physical: string; available: string; revision: string; rack: string; issued: string; remaining: string }
export type QuotedLine = {
  id: string; kind: QuoteKind; reference_id: string; label: string; qty: string; unit: string; price: string; amount: string
  sku: string | null; brand: string | null; part_number: string | null; verified_fit: boolean
  price_source?: string | null; price_reason?: string | null
  context_fitment_confirmed?: boolean; requires_issue_fitment?: boolean; whole_quantity?: boolean
  decision: Decision | null; stock: Stock | null
}
export type Quote = {
  id: string; version: number; status: 'sent' | 'accepted' | 'rejected' | 'superseded'
  sent_at: string; channel: Channel; configuration_id: string | null; total: string; lines: QuotedLine[]
}
type Movement = { id: string; qty: string; at: string; actor: string | null }
export type Issue = Movement & {
  line_id: string; sku: string; label: string; unit: string; stock_revision: string; returnable: string
  whole_quantity?: boolean
  returns: (Movement & { note: string })[]
}
export const priceSourceLabels: Record<string, string> = {
  CONFIGURATION_SPECIFIC: 'Tarif Khusus Konfigurasi', MODEL_SPECIFIC: 'Tarif Default Model', GENERAL: 'Tarif Umum', OWNER_CUSTOM: 'Harga Custom Owner',
}
export type PriceRequest = {
  id: string; service_id: string; status: 'pending' | 'approved' | 'rejected'; suggested_price: string | null; note: string | null
  price: string | null; basis: 'general' | 'custom' | null; reason: string | null; requester: string; decided_by: string | null
  requested_at: string; decided_at: string | null
}
export type EstimateJob = {
  id: string; description: string; status: 'planned' | 'in_progress' | 'completed'; version: number
  work_approved: boolean; legacy_quote: boolean; mechanics: { name: string }[]; quotes: Quote[]; issues: Issue[]
  non_stock_items?: NonStockItem[]; price_requests?: PriceRequest[]
}
export type QuoteReview = {
  id: string; status: 'pending' | 'approved' | 'returned'; subtotal: string; discount_type: 'percent' | 'amount' | null
  discount_value: string | null; discount_amount: string; grand_total: string; submitted_at: string; submitted_by: string | null
  decided_at: string | null; decided_by: string | null; note: string | null; estimate_ids: string[]
}
export type QuoteReviewContext = { pkb_id: string; required: boolean; can_decide: boolean; reviews: QuoteReview[]; unsubmitted: string[] }
export type ReviewDecision = { outcome: 'approved' | 'returned'; discountType: 'percent' | 'amount' | null; discountValue: string | null; note: string | null }
export type EstimateContext = { pkb_id: string; model_id: string | null; year: number | null; can_write: boolean; jobs: EstimateJob[]
  vehicle_id?: string; brand_id?: string | null; configuration?: VehicleConfiguration | null }

function invalid(): never { throw new Error('Respons estimasi PKB tidak valid.') }
function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}
function rows<T>(value: unknown, parse: (item: unknown) => T) { return Array.isArray(value) ? value.map(parse) : invalid() }
function string(value: unknown) { return typeof value === 'string' ? value : invalid() }
function uuid(value: unknown) {
  const id = string(value)
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ? id : invalid()
}
function integer(value: unknown) { return typeof value === 'number' && Number.isSafeInteger(value) ? value : invalid() }
function boolean(value: unknown) { return typeof value === 'boolean' ? value : invalid() }
function nullable<T>(value: unknown, parse: (value: unknown) => T) { return value === null ? null : parse(value) }
function numeric(value: unknown) {
  const amount = string(value)
  return /^\d+(?:\.\d{1,3})?$/.test(amount) ? amount : invalid()
}
function timestamp(value: unknown) {
  const date = string(value)
  return Number.isFinite(Date.parse(date)) ? date : invalid()
}
function choice<T extends string>(value: unknown, allowed: readonly T[]): T {
  const selected = allowed.find((item) => item === value)
  return selected ?? invalid()
}
const channel = (value: unknown) => choice(value, Object.keys(approvalChannels) as Channel[])

function decision(value: unknown): Decision {
  const row = record(value)
  return { outcome: choice(row.outcome, ['approved', 'rejected']), channel: channel(row.channel),
    confirmed_at: timestamp(row.confirmed_at), actor: nullable(row.actor, string), evidence_reference: nullable(row.evidence_reference, string) }
}
function stock(value: unknown): Stock {
  const row = record(value)
  return { physical: numeric(row.physical), available: numeric(row.available), revision: numeric(row.revision),
    rack: string(row.rack), issued: numeric(row.issued), remaining: numeric(row.remaining) }
}
function line(value: unknown): QuotedLine {
  const row = record(value)
  return { id: uuid(row.id), kind: choice(row.kind, ['labor', 'part', 'non_stock']), reference_id: uuid(row.reference_id), label: string(row.label),
    qty: numeric(row.qty), unit: string(row.unit), price: numeric(row.price), amount: numeric(row.amount),
    price_source: row.price_source === undefined ? null : nullable(row.price_source, string),
    price_reason: row.price_reason === undefined ? null : nullable(row.price_reason, string),
    sku: nullable(row.sku, string), brand: nullable(row.brand, string), part_number: nullable(row.part_number, string),
    verified_fit: boolean(row.verified_fit), decision: nullable(row.decision, decision), stock: nullable(row.stock, stock),
    context_fitment_confirmed: row.context_fitment_confirmed === true, requires_issue_fitment: row.requires_issue_fitment === true,
    whole_quantity: row.whole_quantity === true }
}
function priceRequest(value: unknown): PriceRequest {
  const row = record(value)
  return { id: uuid(row.id), service_id: uuid(row.service_id), status: choice(row.status, ['pending', 'approved', 'rejected']),
    suggested_price: nullable(row.suggested_price, numeric), note: nullable(row.note, string), price: nullable(row.price, numeric),
    basis: nullable(row.basis, (item) => choice(item, ['general', 'custom'])), reason: nullable(row.reason, string),
    requester: string(row.requester), decided_by: nullable(row.decided_by, string), requested_at: timestamp(row.requested_at),
    decided_at: nullable(row.decided_at, timestamp) }
}
function nonStockItem(value: unknown): NonStockItem {
  const row = record(value)
  return { id: uuid(row.id), label: string(row.label), qty: numeric(row.qty), unit: string(row.unit), version: integer(row.version),
    state: choice(row.state, ['proposed', 'authorized', 'purchased', 'installed', 'cancelled', 'returned']),
    selling_price: nullable(row.selling_price, numeric),
    proposed_price: row.proposed_price === undefined ? null : nullable(row.proposed_price, numeric), budget: nullable(row.budget, numeric),
    unit_cost: nullable(row.unit_cost, numeric), refund: nullable(row.refund, numeric),
    seller: nullable(row.seller, string), purchase_date: nullable(row.purchase_date, string),
    purchase_reference: nullable(row.purchase_reference, string), audit: rows(row.audit, (item) => {
      const event = record(item)
      return { action: string(event.action), at: timestamp(event.at), actor: nullable(event.actor, string), note: nullable(event.note, string) }
    }) }
}
function quote(value: unknown): Quote {
  const row = record(value)
  return { id: uuid(row.id), version: integer(row.version), status: choice(row.status, ['sent', 'accepted', 'rejected', 'superseded']),
    sent_at: timestamp(row.sent_at), channel: channel(row.channel), configuration_id: nullable(row.configuration_id, uuid),
    total: numeric(row.total), lines: rows(row.lines, line) }
}
function movement(row: Record<string, unknown>): Movement {
  return { id: uuid(row.id), qty: numeric(row.qty), at: timestamp(row.at), actor: nullable(row.actor, string) }
}
function issue(value: unknown): Issue {
  const row = record(value)
  return { ...movement(row), line_id: uuid(row.line_id), sku: string(row.sku), label: string(row.label), unit: string(row.unit),
    stock_revision: numeric(row.stock_revision), returnable: numeric(row.returnable), whole_quantity: row.whole_quantity === true,
    returns: rows(row.returns, (item) => {
      const result = record(item)
      return { ...movement(result), note: string(result.note) }
    }) }
}
function job(value: unknown): EstimateJob {
  const row = record(value)
  return { id: uuid(row.id), description: string(row.description), status: choice(row.status, ['planned', 'in_progress', 'completed']),
    version: integer(row.version), work_approved: boolean(row.work_approved), legacy_quote: boolean(row.legacy_quote),
    mechanics: rows(row.mechanics, (item) => ({ name: string(record(item).name) })),
    quotes: rows(row.quotes, quote), issues: rows(row.issues, issue),
    non_stock_items: row.non_stock_items === undefined ? undefined : rows(row.non_stock_items, nonStockItem),
    price_requests: row.price_requests === undefined ? undefined : rows(row.price_requests, priceRequest) }
}

function quoteReview(value: unknown): QuoteReview {
  const row = record(value)
  return { id: uuid(row.id), status: choice(row.status, ['pending', 'approved', 'returned']), subtotal: numeric(row.subtotal),
    discount_type: nullable(row.discount_type, (item) => choice(item, ['percent', 'amount'])),
    discount_value: nullable(row.discount_value, numeric), discount_amount: numeric(row.discount_amount),
    grand_total: numeric(row.grand_total), submitted_at: timestamp(row.submitted_at), submitted_by: nullable(row.submitted_by, string),
    decided_at: nullable(row.decided_at, timestamp), decided_by: nullable(row.decided_by, string), note: nullable(row.note, string),
    estimate_ids: rows(row.estimate_ids, uuid) }
}

function createApi(token: string) {
  async function rpc(name: string, args: object, signal: AbortSignal) {
    if (!supabase) throw new Error('Layanan estimasi belum tersedia.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', 'Bearer ' + token).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan PKB gagal.'), { code: error.code, status, details: error.details })
    return record(data)
  }
  return {
    async load(pkbId: string, signal: AbortSignal): Promise<EstimateContext> {
      const row = await rpc('djm_get_pkb_estimation', { p_pkb_id: pkbId }, signal)
      if (row.pkb_id !== pkbId) invalid()
      return { pkb_id: pkbId, model_id: nullable(row.model_id, uuid), year: nullable(row.year, integer),
        can_write: boolean(row.can_write), jobs: rows(row.jobs, job),
        ...(registeredConfigurationEnabled ? { vehicle_id: uuid(row.vehicle_id), brand_id: nullable(row.brand_id, uuid),
          configuration: nullable(row.configuration, parseConfiguration) } : {}) }
    },
    async issueEstimate(pkbId: string, target: EstimateJob, requestKey: string, fields: {
      channel: string; configurationId: string | null; lines: QuoteLineInput[]
    }, signal: AbortSignal) {
      const response = await rpc('djm_issue_pkb_estimate', {
        p_pkb_id: pkbId, p_job_id: target.id, p_expected_job_version: target.version, p_previous_id: target.quotes[0]?.id ?? null,
        p_request_key: requestKey, p_channel: fields.channel, p_configuration_id: fields.configurationId, p_lines: fields.lines,
      }, signal)
      return uuid(response.id)
    },
    async loadReview(pkbId: string, signal: AbortSignal): Promise<QuoteReviewContext> {
      const row = await rpc('djm_get_pkb_quote_review', { p_pkb_id: pkbId }, signal)
      if (row.pkb_id !== pkbId) invalid()
      return { pkb_id: pkbId, required: boolean(row.required), can_decide: boolean(row.can_decide),
        reviews: rows(row.reviews, quoteReview), unsubmitted: rows(row.unsubmitted, uuid) }
    },
    async submitReview(pkbId: string, requestKey: string, estimateIds: string[], signal: AbortSignal) {
      const row = await rpc('djm_submit_pkb_quote_review', { p_pkb_id: pkbId, p_request_key: requestKey, p_estimate_ids: estimateIds }, signal)
      return uuid(row.id)
    },
    async decideReview(pkbId: string, reviewId: string, requestKey: string, fields: ReviewDecision, signal: AbortSignal) {
      const row = await rpc('djm_decide_pkb_quote_review', { p_pkb_id: pkbId, p_review_id: reviewId, p_request_key: requestKey,
        p_outcome: fields.outcome, p_discount_type: fields.discountType, p_discount_value: fields.discountValue, p_note: fields.note }, signal)
      if (row.id !== reviewId) invalid()
      return reviewId
    },
    async decide(pkbId: string, lineId: string, requestKey: string, fields: {
      outcome: string; channel: string; at: string; evidence: string | null
    }, signal: AbortSignal) {
      const response = await rpc('djm_record_pkb_estimate_decision', {
        p_pkb_id: pkbId, p_line_id: lineId, p_request_key: requestKey, p_outcome: fields.outcome, p_channel: fields.channel,
        p_confirmed_at: fields.at, p_evidence_reference: fields.evidence,
      }, signal)
      if (response.line_id !== lineId) invalid()
      return uuid(response.id)
    },
    async requestPrice(pkbId: string, jobId: string, serviceId: string, key: string, fields: { suggested: string | null; note: string | null },
      signal: AbortSignal) {
      const row = await rpc('djm_request_service_price', { p_pkb_id: pkbId, p_job_id: jobId, p_service_id: serviceId, p_key: key,
        p_suggested: fields.suggested, p_note: fields.note }, signal)
      return uuid(row.id)
    },
    async nonStock(pkbId: string, jobId: string, item: Pick<NonStockItem, 'id' | 'version'> | undefined, key: string,
      action: NonStockAction, data: Record<string, string | null>, signal: AbortSignal) {
      const row = await rpc('djm_save_pkb_non_stock', { p_pkb_id: pkbId, p_job_id: jobId, p_id: item?.id ?? null,
        p_version: item?.version ?? null, p_key: key, p_action: action, p_data: data }, signal)
      if (item && row.id !== item.id) invalid()
      return uuid(row.id)
    },
    async complete(pkbId: string, job: { id: string; version: number }, requestKey: string,
      quoteId: string | null, note: string, actual: ActualPartInput[], signal: AbortSignal) {
      const row = await rpc('djm_complete_pkb_job', { p_pkb_id: pkbId, p_request_key: requestKey, p_job_id: job.id,
        p_expected_version: job.version, p_estimate_id: quoteId, p_note: note || null, p_actual: actual }, signal)
      if (row.pkb_id !== pkbId || row.job_id !== job.id || row.version !== job.version + 1 || row.status !== 'completed') invalid()
      return row
    },
    async post(pkbId: string, lineId: string, requestKey: string, fields: {
      quantity: string; revision: string; note: string | null; originalId: string | null; fitmentConfirmed?: boolean
    }, signal: AbortSignal) {
      const response = await rpc('djm_post_pkb_stock', {
        p_pkb_id: pkbId, p_line_id: lineId, p_original_issue_id: fields.originalId, p_request_key: requestKey,
        p_quantity: fields.quantity, p_stock_revision: fields.revision, p_note: fields.note,
        ...(fields.fitmentConfirmed ? { p_fitment_confirmed: true } : {}),
      }, signal)
      uuid(response.movement_id)
      return uuid(response.id)
    },
  }
}

export function usePkbEstimation() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => token && pkbStockIssueEnabled ? createApi(token) : null, [token])
}
export type EstimateApi = NonNullable<ReturnType<typeof usePkbEstimation>>

export function estimationError(error: unknown) {
  if (!(error instanceof Error)) return 'Penyimpanan belum terkonfirmasi. Ulangi dengan isian yang sama.'
  if ('status' in error && error.status === 401) return 'Sesi tidak berlaku. Masuk kembali.'
  if (!('code' in error)) return error.message
  switch (error.code) {
    case '40001': return 'Data atau harga resmi berubah. Tutup dialog dan muat ulang.'
    case '42501': return 'Akses ditolak. Periksa peran atau sesi staf.'
    case 'DJ090': return 'Penawaran harus disetujui Owner sebelum keputusan pelanggan dicatat.'
    case 'DJ089': return 'Persetujuan harga Owner tidak berlaku lagi. Muat ulang dan minta ulang harga.'
    case 'DJ070': return 'Harga perlu ditetapkan Owner di Master Data.'
    case 'DJ071': return 'Pekerjaan dan item harus disetujui pelanggan.'
    case 'DJ072': return 'Kuantitas melebihi sisa yang boleh dikeluarkan atau dikembalikan.'
    case 'DJ073': return 'Stok fisik tidak mencukupi atau satuan SKU berubah.'
    case 'DJ074': return 'PKB atau pekerjaan sudah selesai.'
    case 'DJ075': return 'Pekerjaan memiliki penawaran historis.'
    case 'DJ076': return 'Konfigurasi kendaraan berubah atau tidak sesuai PKB. Tutup dialog dan muat ulang.'
    case 'DJ077': return 'Catat retur aktual sebelum mengganti atau mengurangi SKU yang sudah dikeluarkan.'
    case 'DJ078': return 'SKU ini memiliki pengeluaran historis dari tagihan PKB.'
    case 'DJ079': return 'Konfirmasi kecocokan SKU untuk PKB ini. Revisi penawaran jika kecocokan belum tercatat saat persetujuan.'
    case 'DJ080': return 'Jumlah oli kemasan harus berupa bilangan bulat.'
    case 'DJ086': return 'SKU tidak cocok untuk kendaraan ini. Ganti SKU pada penawaran.'
    case 'DJ087': return 'Periksa status, ACC pelanggan, pemasangan, atau retur barang non-stok.'
    case 'DJ088': return 'Spesifikasi fluida harus terverifikasi untuk konfigurasi kendaraan ini.'
    case '22023': return 'Periksa isian, waktu persetujuan, dan permintaan simpan sebelumnya.'
    default: return 'Penyimpanan belum terkonfirmasi. Ulangi dengan isian yang sama.'
  }
}
