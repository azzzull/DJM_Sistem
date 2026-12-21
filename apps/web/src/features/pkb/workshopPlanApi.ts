import { useMemo } from 'react'
import { pkbIdPattern } from '../../app/navigation'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import type { WorkshopRecordSource } from './serviceJobsApi'

declare const __DJM_WORKSHOP_PLAN_API_ENABLED__: boolean
/** Catat Pengecekan per rekomendasi (Master Jasa + komponen), PDF Hasil Pemeriksaan, isian awal penawaran (migration 057). */
export const workshopPlanEnabled = typeof __DJM_WORKSHOP_PLAN_API_ENABLED__ !== 'undefined' && __DJM_WORKSHOP_PLAN_API_ENABLED__

export const workshopPlanLimits = { groups: 20, parts: 30, finding: 1500, summary: 1000, label: 200 } as const

/** Komponen pada rekomendasi: SKU Master Sparepart atau nama bebas (pengingat). */
export type PlanPartDraft = { sparepartId: string; qty: string } | { label: string; qty: string }
export type PlanGroupDraft = { serviceId: string; finding: string | null; parts: PlanPartDraft[] }
export type WorkshopPlanDraft = {
  source: WorkshopRecordSource
  inspection: { id: string; version: number } | null
  summary: string | null
  mechanicIds: string[]
  groups: PlanGroupDraft[]
  photos: string[]
}

function invalid(): never { throw new Error('Respons rencana pekerjaan tidak valid.') }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid()
  return value as Record<string, unknown>
}
function text(value: unknown) { return typeof value === 'string' ? value : invalid() }
function nullableText(value: unknown) { return value === null || value === undefined ? null : text(value) }
function uuid(value: unknown) {
  const id = text(value)
  return pkbIdPattern.test(id) ? id : invalid()
}
function qty(value: unknown) {
  const amount = text(value)
  return /^\d{1,12}(\.\d{1,3})?$/.test(amount) ? amount : invalid()
}

function planPart(value: unknown) {
  const row = record(value)
  return { sparepartId: row.sparepart_id === null ? null : uuid(row.sparepart_id), sku: nullableText(row.sku),
    name: text(row.name), unit: nullableText(row.unit), qty: qty(row.qty) }
}

function plan(value: unknown) {
  const row = record(value)
  if (row.source !== 'inspection' && row.source !== 'direct_request') return invalid()
  const service = record(row.service)
  const parts = row.parts
  if (!Array.isArray(parts) || parts.length > workshopPlanLimits.parts) return invalid()
  return {
    jobId: uuid(row.job_id), recordId: uuid(row.record_id), source: row.source as WorkshopRecordSource,
    recordedAt: text(row.recorded_at), finding: nullableText(row.finding), summary: nullableText(row.summary),
    service: { id: uuid(service.id), code: nullableText(service.code), name: text(service.name),
      category: nullableText(service.category) },
    parts: parts.map(planPart),
  }
}

export type WorkshopPlan = ReturnType<typeof plan>
export type WorkshopPlanPart = WorkshopPlan['parts'][number]

/** Bentuk jumlah tampilan: "2" untuk 2.000, "1,5" untuk 1.500. */
export function planQuantity(value: string) {
  const [whole, fraction = ''] = value.split('.')
  const rest = fraction.replace(/0+$/, '')
  return rest ? `${whole},${rest}` : whole
}

function createApi(token: string) {
  async function rpc(name: string, args: object, signal: AbortSignal): Promise<unknown> {
    if (!supabase || !token || !workshopPlanEnabled) throw new Error('Layanan rekomendasi belum tersedia.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${token}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan rekomendasi gagal.'), { code: error.code, details: error.details, status })
    return data
  }
  return {
    async list(pkbId: string, signal: AbortSignal) {
      const rows = await rpc('djm_list_workshop_plans', { p_pkb_id: pkbId }, signal)
      return Array.isArray(rows) ? rows.map(plan) : invalid()
    },
    async save(pkbId: string, key: string, draft: WorkshopPlanDraft, signal: AbortSignal) {
      const row = record(await rpc('djm_save_workshop_record_plan', {
        p_pkb_id: pkbId, p_request_key: key, p_source: draft.source,
        p_inspection_id: draft.inspection?.id ?? null, p_inspection_version: draft.inspection?.version ?? null,
        p_summary: draft.summary, p_mechanic_ids: draft.mechanicIds, p_photos: draft.photos,
        p_groups: draft.groups.map((group) => ({
          service_id: group.serviceId, finding: group.finding,
          parts: group.parts.map((part) => 'sparepartId' in part
            ? { sparepart_id: part.sparepartId, qty: part.qty } : { label: part.label, qty: part.qty }),
        })),
      }, signal))
      const ids = Array.isArray(row.job_ids) ? row.job_ids.map(uuid) : invalid()
      if (uuid(row.pkb_id) !== pkbId || ids.length !== draft.groups.length || new Set(ids).size !== ids.length) return invalid()
      return uuid(row.record_id)
    },
  }
}

export type WorkshopPlanApi = ReturnType<typeof createApi>

export function useWorkshopPlanApi() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => token && workshopPlanEnabled ? createApi(token) : null, [token])
}
