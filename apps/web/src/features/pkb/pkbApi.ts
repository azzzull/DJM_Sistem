import { useMemo } from 'react'
import { useAccessToken } from '../auth/AuthProvider'
import type { AccessToken } from '../auth/session-state'
import { supabase } from '../auth/supabase'
import { pkbIdPattern } from '../../app/navigation'
import type { Role } from '../../app/navigation'
import type { PkbDraft } from './pkbDraft'
import { serviceJobsApi } from './serviceJobsApi'

export const pkbStatusLabels = {
  received: 'Diterima',
  diagnosing: 'Diagnosis',
  awaiting_customer_approval: 'Menunggu persetujuan pelanggan',
  approved: 'Disetujui',
  in_progress: 'Sedang dikerjakan',
  waiting_parts: 'Menunggu sparepart',
  on_hold: 'Ditunda',
  quality_check: 'Pemeriksaan akhir',
  ready_for_pickup: 'Siap diambil',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
} as const
export type PkbStatus = keyof typeof pkbStatusLabels

/** Warna badge status PKB: kuning = menunggu pihak lain, hijau = siap/selesai, merah = dibatalkan, biru = proses bengkel. */
export function pkbStatusTone(status: PkbStatus): 'blue' | 'amber' | 'green' | 'red' | 'neutral' {
  if (status === 'ready_for_pickup' || status === 'completed') return 'green'
  if (status === 'awaiting_customer_approval' || status === 'waiting_parts' || status === 'on_hold') return 'amber'
  if (status === 'cancelled') return 'red'
  if (status === 'received') return 'neutral'
  return 'blue'
}

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Respons PKB tidak valid.')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Respons teks PKB tidak valid.')
  return value
}

function nullableText(value: unknown) { return value === null ? null : text(value) }

function uuid(value: unknown) {
  const id = text(value)
  if (!pkbIdPattern.test(id)) throw new Error('ID PKB tidak valid.')
  return id
}

function strings(value: unknown) {
  if (!Array.isArray(value)) throw new Error('Rincian PKB tidak valid.')
  return value.map(text)
}

function summary(value: unknown) {
  const row = record(value)
  const checkedInAt = text(row.checked_in_at)
  const status = text(row.status)
  if (!Object.hasOwn(pkbStatusLabels, status) || !Number.isFinite(Date.parse(checkedInAt)) ||
    typeof row.handover_requested !== 'boolean') throw new Error('Ringkasan PKB tidak valid.')
  return { id: uuid(row.id), number: text(row.order_number), status: status as PkbStatus, checkedInAt,
    customer: text(row.customer), plate: nullableText(row.plate), vehicle: nullableText(row.vehicle),
    handoverRequested: row.handover_requested }
}

export type PkbSummary = ReturnType<typeof summary>

export type DashboardPkbCounts = Partial<Record<'checkedInToday' | 'inProgress' | 'awaitingCustomer' | 'active', number>>

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Jumlah PKB tidak valid.')
  return value
}

function publicApi(token: AccessToken) {
  async function rpc(name: string, args: object, signal: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${await token()}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan PKB gagal.'), { code: error.code, details: error.details, status })
    return data
  }

  return {
    jobs: serviceJobsApi(rpc),
    async recent(signal: AbortSignal): Promise<PkbSummary[]> {
      const rows = await rpc('djm_list_recent_pkb', {}, signal)
      if (!Array.isArray(rows) || rows.length > 5) throw new Error('Daftar PKB terbaru tidak valid.')
      return rows.map(summary)
    },
    async dashboardKpis(role: Role, signal: AbortSignal): Promise<DashboardPkbCounts> {
      const row = record(await rpc('djm_get_dashboard_pkb_kpis', {}, signal))
      if (row.role !== role) throw new Error('Peran pada ringkasan PKB tidak sesuai.')
      if (role === 'owner') return { active: count(row.active) }
      return {
        checkedInToday: count(row.checked_in_today), inProgress: count(row.in_progress),
        awaitingCustomer: count(row.awaiting_customer_approval),
      }
    },
    async create(draft: PkbDraft, requestKey: string, signal: AbortSignal) {
      const result = record(await rpc('djm_create_service_order', {
        p_request_key: requestKey, p_customer_id: draft.customerId, p_vehicle_id: draft.vehicleId,
        p_checked_in_at: draft.checkedInAt, p_odometer_km: draft.odometerKm,
        p_complaint: draft.complaint || null, p_note: draft.note || null,
        p_handover_requested: false, p_mechanic_ids: [],
      }, signal))
      const number = text(result.order_number)
      if (!number.trim() || result.status !== 'received') throw new Error('Penyimpanan PKB belum terkonfirmasi.')
      return { id: uuid(result.pkb_id), number }
    },
    async detail(id: string, signal: AbortSignal) {
      const row = record(await rpc('djm_get_service_order', { p_pkb_id: id }, signal))
      const base = summary(row)
      const odometerKm = row.odometer_km
      if (base.id !== id || (odometerKm !== null &&
        (typeof odometerKm !== 'number' || !Number.isSafeInteger(odometerKm) || odometerKm < 0))) {
        throw new Error('Detail PKB tidak valid.')
      }
      return { ...base, odometerKm, customerPhone: row.customer_phone === undefined ? null : nullableText(row.customer_phone), complaint: text(row.complaint), note: nullableText(row.note),
        customerId: row.customer_id === undefined ? null : uuid(row.customer_id),
        entrustedItems: strings(row.entrusted_items), creator: nullableText(row.created_by_name) }
    },
    async cancel(id: string, requestKey: string, note: string, signal: AbortSignal) {
      const row = record(await rpc('djm_cancel_pkb', { p_pkb_id: id, p_request_key: requestKey, p_note: note }, signal))
      if (row.pkb_id !== id || row.status !== 'cancelled') throw new Error('Pembatalan PKB belum terkonfirmasi.')
    },
    async listScoped(scope: 'active' | 'history', query: string, limit: number, offset: number, signal: AbortSignal) {
      const row = record(await rpc('djm_list_pkb_scoped', { p_scope: scope, p_query: query, p_limit: limit, p_offset: offset }, signal))
      if (!Array.isArray(row.items) || row.items.length > limit || typeof row.total !== 'number' ||
        !Number.isSafeInteger(row.total) || row.total < row.items.length) throw new Error('Daftar PKB tidak valid.')
      return { items: row.items.map(summary), total: row.total }
    },
    async overnight(signal: AbortSignal) {
      const row = record(await rpc('djm_list_overnight_vehicles', {}, signal))
      const lastClose = text(row.last_close)
      if (!Array.isArray(row.items) || !Number.isFinite(Date.parse(lastClose))) throw new Error('Daftar kendaraan menginap tidak valid.')
      return { lastClose, total: count(row.total), items: row.items.map((item) => ({ ...summary(item), nights: count(record(item).nights) })) }
    },
    async list(query: string, status: PkbStatus | '', limit: number, offset: number, signal: AbortSignal) {
      const row = record(await rpc('djm_list_pkb', { p_query: query, p_status: status, p_limit: limit, p_offset: offset }, signal))
      if (!Array.isArray(row.items) || row.items.length > limit || typeof row.total !== 'number' ||
        !Number.isSafeInteger(row.total) || row.total < row.items.length) throw new Error('Daftar PKB tidak valid.')
      return { items: row.items.map(summary), total: row.total }
    },
  }
}

export type PkbApi = ReturnType<typeof publicApi>
export type PkbDetail = Awaited<ReturnType<PkbApi['detail']>>

export function usePkbApi() {
  const token = useAccessToken()
  return useMemo(() => token && supabase ? publicApi(token) : null, [token])
}
