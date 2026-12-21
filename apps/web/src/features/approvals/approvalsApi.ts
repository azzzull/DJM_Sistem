import { useMemo, useSyncExternalStore } from 'react'
import { useEffect } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import { ownerInboxEnabled } from './approvalsConfig'

export type InboxPriceRequest = {
  id: string; pkb_id: string; pkb_number: string; job_id: string; job: string; service_id: string; service: string
  general_tariff: string | null; suggested_price: string | null; note: string | null; requester: string; requested_at: string
  official: { tariff: string | null; source: string }
}
export type InboxNonStock = {
  id: string; label: string; qty: string; unit: string; proposed_price: string | null; proposed_cost: string | null
  sourcing: 'direct' | 'order' | null; eta: string | null; created_at: string; version: number
  pkb_id: string; pkb_number: string; job_id: string; job: string; requester: string | null
}
export type InboxProcurement = { id: string; number: string; reason: string; requester: string; created_at: string }
export type Inbox = { price_requests: InboxPriceRequest[]; non_stock: InboxNonStock[]; procurements: InboxProcurement[] }

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

function list<T>(value: unknown, parse: (row: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value)) throw new Error('Respons inbox tidak valid.')
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Respons inbox tidak valid.')
    return parse(item as Record<string, unknown>)
  })
}
const text = (value: unknown) => typeof value === 'string' ? value : (() => { throw new Error('Respons inbox tidak valid.') })()
const maybe = (value: unknown) => value === null || value === undefined ? null : text(value)
const id = (value: unknown) => {
  const result = text(value)
  if (!idPattern.test(result)) throw new Error('Respons inbox tidak valid.')
  return result
}

export function parseInbox(data: unknown): Inbox {
  if (!data || typeof data !== 'object') throw new Error('Respons inbox tidak valid.')
  const row = data as Record<string, unknown>
  return {
    price_requests: list(row.price_requests, (item) => {
      const official = item.official as Record<string, unknown> | null
      return { id: id(item.id), pkb_id: id(item.pkb_id), pkb_number: text(item.pkb_number), job_id: id(item.job_id), job: text(item.job),
        service_id: id(item.service_id), service: text(item.service), general_tariff: maybe(item.general_tariff),
        suggested_price: maybe(item.suggested_price), note: maybe(item.note), requester: text(item.requester),
        requested_at: text(item.requested_at), official: { tariff: maybe(official?.tariff), source: text(official?.source ?? 'UNAVAILABLE') } }
    }),
    non_stock: list(row.non_stock, (item) => ({ id: id(item.id), label: text(item.label), qty: text(item.qty), unit: text(item.unit),
      proposed_price: maybe(item.proposed_price), proposed_cost: maybe(item.proposed_cost),
      sourcing: item.sourcing === 'order' ? 'order' as const : item.sourcing === 'direct' ? 'direct' as const : null, eta: maybe(item.eta), created_at: text(item.created_at), version: Number(item.version),
      pkb_id: id(item.pkb_id), pkb_number: text(item.pkb_number), job_id: id(item.job_id), job: text(item.job), requester: maybe(item.requester) })),
    procurements: list(row.procurements, (item) => ({ id: id(item.id), number: text(item.number), reason: text(item.reason),
      requester: text(item.requester), created_at: text(item.created_at) })),
  }
}

export function inboxTotal(inbox: Inbox) {
  return inbox.price_requests.length + inbox.non_stock.length + inbox.procurements.length
}

function createApprovalsApi(token: string) {
  async function rpc(name: string, args: object, signal?: AbortSignal) {
    if (!supabase) throw new Error('Layanan persetujuan belum tersedia.')
    const query = supabase.schema('public').rpc(name, args).setHeader('Authorization', 'Bearer ' + token)
    if (signal) query.abortSignal(signal)
    const { data, error, status } = await query
    if (error) throw Object.assign(new Error('Permintaan persetujuan gagal.'), { code: error.code, status })
    return data as unknown
  }
  return {
    async inbox(signal: AbortSignal) { return parseInbox(await rpc('djm_owner_inbox', {}, signal)) },
    async count(signal: AbortSignal) {
      const value = await rpc('djm_owner_inbox_count', {}, signal)
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Jumlah persetujuan tidak valid.')
      return value
    },
    async decidePrice(requestId: string, key: string, fields: { decision: 'approve' | 'reject'; basis: 'general' | 'custom' | null
      price: string | null; reason: string }, signal: AbortSignal) {
      await rpc('djm_decide_service_price_request', { p_request_id: requestId, p_key: key, p_decision: fields.decision,
        p_basis: fields.basis, p_price: fields.price, p_reason: fields.reason }, signal)
    },
  }
}
export type ApprovalsApi = ReturnType<typeof createApprovalsApi>

export function useApprovalsApi() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => ownerInboxEnabled && token && supabase ? createApprovalsApi(token) : null, [token])
}

// Hitungan bersama untuk badge navigasi. "baru" berarti jumlah naik sejak Owner terakhir membuka inbox.
const seenKey = 'djm.ownerInbox.seen'
function readSeen() {
  try { return Number(window.localStorage.getItem(seenKey)) || 0 } catch { return 0 }
}
let snapshot = { count: 0, fresh: false }
let seen = readSeen()
const listeners = new Set<() => void>()
function publish(count: number) {
  snapshot = { count, fresh: count > seen }
  listeners.forEach((listener) => listener())
}
export function markInboxSeen(count: number) {
  seen = count
  try { window.localStorage.setItem(seenKey, String(count)) } catch { /* penyimpanan peramban tidak tersedia */ }
  publish(count)
}
export function useInboxBadge() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => snapshot)
}

/** Dipasang sekali di AppShell untuk Owner: memuat jumlah saat masuk, tiap menit, dan saat tab kembali aktif. */
export function useInboxPolling(enabled: boolean) {
  const api = useApprovalsApi()
  useEffect(() => {
    if (!enabled || !api) return
    let controller: AbortController | null = null
    function load() {
      if (document.visibilityState === 'hidden') return
      controller?.abort()
      controller = new AbortController()
      const current = controller
      api!.count(current.signal).then((count) => { if (!current.signal.aborted) publish(count) }, () => undefined)
    }
    load()
    const timer = window.setInterval(load, 60_000)
    document.addEventListener('visibilitychange', load)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      controller?.abort()
    }
  }, [api, enabled])
}
