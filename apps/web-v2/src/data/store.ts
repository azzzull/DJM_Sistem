import { useSyncExternalStore } from 'react'
import { seed } from './seed.ts'
import type { Custody, CustodyKey, Job, JobStage, Part, Pkb, PkbStatus, Procurement, QuoteLine, Role, State, Vehicle } from './types.ts'

const KEY = 'djm-v2-state'
const SESSION = 'djm-v2-session'

function load(): State {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as State
  } catch { /* abaikan */ }
  return seed()
}

let state: State = load()
const listeners = new Set<() => void>()

function commit(next: State) {
  state = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* abaikan */ }
  listeners.forEach((fn) => fn())
}
function update(fn: (draft: State) => void) {
  const draft = structuredClone(state)
  fn(draft)
  commit(draft)
}

export function useData<T>(select: (s: State) => T): T {
  const snapshot = useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => state)
  return select(snapshot)
}
export const getState = () => state
export function resetData() { commit(seed()) }

// ---- Sesi -----------------------------------------------------------------
export type Session = { role: Role; name: string }
let session: Session | null = (() => { try { return JSON.parse(localStorage.getItem(SESSION) ?? 'null') as Session | null } catch { return null } })()
const sessionListeners = new Set<() => void>()
export function useSession() {
  return useSyncExternalStore((fn) => { sessionListeners.add(fn); return () => { sessionListeners.delete(fn) } }, () => session)
}
export function signIn(next: Session | null) {
  session = next
  try { localStorage.setItem(SESSION, JSON.stringify(next)) } catch { /* abaikan */ }
  sessionListeners.forEach((fn) => fn())
}

// ---- Turunan --------------------------------------------------------------
export function pkbStatus(p: Pkb): PkbStatus {
  const stages = p.jobs.map((j) => j.stage)
  if (stages.length === 0) return p.inspections.length ? 'diagnosing' : 'received'
  if (stages.every((s) => s === 'done' || s === 'rejected')) return stages.some((s) => s === 'done') ? 'completed' : 'diagnosing'
  if (stages.includes('in_progress')) return 'in_progress'
  if (stages.includes('ready') || stages.includes('pick_mechanic')) return 'approved'
  if (stages.includes('awaiting_customer')) return 'awaiting'
  return 'diagnosing'
}
export const statusLabels: Record<PkbStatus, string> = {
  received: 'Diterima', diagnosing: 'Pengecekan', awaiting: 'Menunggu pelanggan', approved: 'Disetujui', in_progress: 'Dikerjakan', completed: 'Selesai',
}
export const stageLabels: Record<JobStage, string> = {
  need_quote: 'Perlu penawaran', awaiting_customer: 'Menunggu pelanggan', rejected: 'Ditolak pelanggan', pick_mechanic: 'Pilih mekanik',
  ready: 'Siap dikerjakan', in_progress: 'Sedang dikerjakan', done: 'Selesai',
}
export const stageTone: Record<JobStage, string> = {
  need_quote: 'badge-warn', awaiting_customer: 'badge-info', rejected: 'badge-red', pick_mechanic: 'badge-warn', ready: 'badge-ok', in_progress: 'badge-info', done: 'badge',
}
export type Step = 'quote' | 'revise' | 'decide' | 'assign' | 'start' | 'complete'
export const stepLabels: Record<Step, string> = {
  quote: 'Buat Penawaran', revise: 'Revisi Penawaran', decide: 'Catat Keputusan Pelanggan', assign: 'Pilih Mekanik', start: 'Mulai Pengerjaan', complete: 'Selesaikan Pekerjaan',
}
export function jobStep(j: Job): Step | null {
  switch (j.stage) {
    case 'need_quote': return 'quote'
    case 'rejected': return 'revise'
    case 'awaiting_customer': return 'decide'
    case 'pick_mechanic': return 'assign'
    case 'ready': return 'start'
    case 'in_progress': return 'complete'
    default: return null
  }
}
export const jobTotal = (j: Job) => j.lines.reduce((sum, l) => sum + l.qty * l.price, 0)
export const pkbTotal = (p: Pkb) => p.jobs.filter((j) => j.lines.length && j.stage !== 'rejected').reduce((sum, j) => sum + jobTotal(j), 0)
export function inboxCount(s: State) {
  let n = s.procurements.filter((p) => p.status === 'pending').length
  for (const p of s.pkbs) for (const j of p.jobs) {
    n += j.priceRequests.filter((r) => r.state === 'pending').length + j.nonStock.filter((x) => x.state === 'proposed').length
  }
  return n
}
export function partFit(part: Part, vehicle: Vehicle | undefined): 'universal' | 'ok' | 'unknown' {
  if (part.universal) return 'universal'
  if (vehicle && part.fits.includes(vehicle.model)) return 'ok'
  return 'unknown'
}
export function servicePrice(svc: { generalTariff: number | null; modelTariffs: { model: string; price: number }[] }, vehicle: Vehicle | undefined) {
  const model = vehicle ? svc.modelTariffs.find((t) => t.model === vehicle.model) : undefined
  if (model) return { price: model.price, source: 'model' as const }
  if (svc.generalTariff !== null) return { price: svc.generalTariff, source: 'umum' as const }
  return { price: null, source: null }
}

// ---- Aksi (nama mengikuti RPC yang akan dipakai nanti) -----------------------
const nextId = (prefix: string) => { state = { ...state, seq: state.seq + 1 }; return `${prefix}${state.seq}` }
const staff = () => session?.name ?? 'Staf'

export const api = {
  /** djm_create_pkb */
  createPkb(input: { customerId: string; vehicleId: string; km: number | null; checkedInAt: string; complaint: string; note: string; custody: Partial<Custody> | null }) {
    const id = nextId('pkb')
    update((s) => {
      const no = String(143 + s.pkbs.length - 4).padStart(4, '0')
      const custody: Custody = { plan: 'undecided', status: 'unknown', actualAt: null, expectedAt: null, notes: '', condition: '', items: [], other: '', history: [], ...input.custody }
      if (input.custody && custody.plan === 'overnight') {
        custody.status = 'left'
        custody.actualAt = custody.actualAt ?? input.checkedInAt
        custody.history = [{ status: 'left', at: custody.actualAt, by: staff(), note: 'Ditinggal' }]
      }
      s.pkbs.unshift({ id, number: `PKB-${no}`, customerId: input.customerId, vehicleId: input.vehicleId, km: input.km, checkedInAt: input.checkedInAt,
        complaint: input.complaint, note: input.note, custody, jobs: [], inspections: [], createdBy: staff(), cancelled: false })
      const v = s.vehicles.find((x) => x.id === input.vehicleId)
      if (v && input.km !== null) v.lastKm = input.km
    })
    return id
  },
  /** djm_save_vehicle_overnight_custody */
  saveCustody(pkbId: string, patch: Partial<Custody> & { dropOff?: boolean; pickUp?: boolean; pickedAt?: string }) {
    update((s) => {
      const p = s.pkbs.find((x) => x.id === pkbId); if (!p) return
      const { dropOff, pickUp, pickedAt, ...rest } = patch
      Object.assign(p.custody, rest)
      if (dropOff) { p.custody.status = 'left'; p.custody.history.unshift({ status: 'left', at: p.custody.actualAt ?? new Date().toISOString(), by: staff(), note: 'Ditinggal' }) }
      if (pickUp) { p.custody.status = 'picked_up'; p.custody.plan = 'take_home'; p.custody.history.unshift({ status: 'picked_up', at: pickedAt ?? new Date().toISOString(), by: staff(), note: 'Diambil pelanggan' }) }
    })
  },
  /** djm_save_workshop_record */
  recordInspection(pkbId: string, input: { source: 'inspection' | 'direct_request'; findings: string; suspect: string; items: string[]; mechanics: string[] }) {
    update((s) => {
      const p = s.pkbs.find((x) => x.id === pkbId); if (!p) return
      p.inspections.unshift({ id: `ins${s.seq++}`, ...input, at: new Date().toISOString(), by: staff() })
      for (const desc of input.items) p.jobs.push({ id: `j${s.seq++}`, desc, stage: 'need_quote', mechanics: [], lines: [], nonStock: [], priceRequests: [],
        quoteNo: null, quoteChannel: null, quoteAt: null, note: '', createdAt: new Date().toISOString(), startedAt: null, completedAt: null })
    })
  },
  addJob(pkbId: string, desc: string) {
    update((s) => {
      const p = s.pkbs.find((x) => x.id === pkbId); if (!p) return
      p.jobs.push({ id: `j${s.seq++}`, desc, stage: 'need_quote', mechanics: [], lines: [], nonStock: [], priceRequests: [], quoteNo: null, quoteChannel: null,
        quoteAt: null, note: '', createdAt: new Date().toISOString(), startedAt: null, completedAt: null })
    })
  },
  /** djm_request_service_price */
  requestPrice(pkbId: string, jobId: string, serviceId: string, note: string) {
    update((s) => {
      const j = s.pkbs.find((x) => x.id === pkbId)?.jobs.find((x) => x.id === jobId); if (!j) return
      if (j.priceRequests.some((r) => r.serviceId === serviceId && r.state === 'pending')) return
      j.priceRequests.push({ id: `pr${s.seq++}`, serviceId, note, state: 'pending', price: null, reason: '', by: staff(), at: new Date().toISOString() })
    })
  },
  /** djm_decide_service_price_request */
  decidePrice(pkbId: string, jobId: string, requestId: string, price: number, reason: string) {
    update((s) => {
      const j = s.pkbs.find((x) => x.id === pkbId)?.jobs.find((x) => x.id === jobId); const r = j?.priceRequests.find((x) => x.id === requestId)
      if (!r) return
      r.state = 'decided'; r.price = price; r.reason = reason
    })
  },
  /** djm_save_pkb_non_stock (add) */
  addNonStock(pkbId: string, jobId: string, item: { label: string; qty: number; unit: string; proposed: number | null }) {
    update((s) => {
      const j = s.pkbs.find((x) => x.id === pkbId)?.jobs.find((x) => x.id === jobId); if (!j) return
      j.nonStock.push({ id: `ns${s.seq++}`, ...item, price: null, state: 'proposed' })
    })
  },
  /** djm_save_pkb_non_stock (authorize / cancel) */
  decideNonStock(pkbId: string, jobId: string, itemId: string, decision: { price: number } | 'cancel') {
    update((s) => {
      const it = s.pkbs.find((x) => x.id === pkbId)?.jobs.find((x) => x.id === jobId)?.nonStock.find((x) => x.id === itemId); if (!it) return
      if (decision === 'cancel') it.state = 'cancelled'
      else { it.state = 'authorized'; it.price = decision.price }
    })
  },
  /** djm_issue_pkb_estimate: satu penawaran untuk seluruh PKB */
  issueQuote(pkbId: string, linesByJob: Record<string, QuoteLine[]>, channel: string) {
    update((s) => {
      const p = s.pkbs.find((x) => x.id === pkbId); if (!p) return
      const no = `Q-${p.number.slice(4)}`; const at = new Date().toISOString()
      for (const j of p.jobs) {
        const lines = linesByJob[j.id]
        if (!lines || !lines.length || !['need_quote', 'rejected', 'awaiting_customer'].includes(j.stage)) continue
        j.lines = lines; j.quoteNo = no; j.quoteChannel = channel; j.quoteAt = at; j.stage = 'awaiting_customer'
      }
    })
  },
  /** djm_decide_pkb_estimate */
  decideQuote(pkbId: string, jobIds: string[], decision: 'approved' | 'rejected') {
    update((s) => {
      const p = s.pkbs.find((x) => x.id === pkbId); if (!p) return
      for (const j of p.jobs) if (jobIds.includes(j.id)) j.stage = decision === 'approved' ? 'pick_mechanic' : 'rejected'
    })
  },
  assignMechanics(pkbId: string, jobId: string, mechanics: string[]) {
    update((s) => {
      const j = s.pkbs.find((x) => x.id === pkbId)?.jobs.find((x) => x.id === jobId); if (!j) return
      j.mechanics = mechanics; if (j.stage === 'pick_mechanic') j.stage = 'ready'
    })
  },
  startJob(pkbId: string, jobId: string) {
    update((s) => {
      const j = s.pkbs.find((x) => x.id === pkbId)?.jobs.find((x) => x.id === jobId); if (!j) return
      j.stage = 'in_progress'; j.startedAt = new Date().toISOString()
    })
  },
  /** djm_complete_pkb_job: mengurangi stok sparepart terpakai */
  completeJob(pkbId: string, jobId: string, used: Record<string, number>) {
    update((s) => {
      const p = s.pkbs.find((x) => x.id === pkbId); const j = p?.jobs.find((x) => x.id === jobId); if (!p || !j) return
      j.stage = 'done'; j.completedAt = new Date().toISOString()
      for (const [lineId, qty] of Object.entries(used)) {
        const line = j.lines.find((l) => l.id === lineId); const part = s.parts.find((x) => x.id === line?.refId)
        if (!line || !part || qty <= 0) continue
        s.movements.unshift({ id: `mv${s.seq++}`, partId: part.id, kind: 'out_service', qty: -qty, before: part.stock, after: part.stock - qty, ref: p.number, at: new Date().toISOString() })
        part.stock -= qty
      }
    })
  },
  /** djm_record_inventory_opname */
  opname(partId: string, physical: number, reason: string) {
    update((s) => {
      const part = s.parts.find((x) => x.id === partId); if (!part) return
      const diff = physical - part.stock
      s.movements.unshift({ id: `mv${s.seq++}`, partId, kind: 'opname', qty: diff, before: part.stock, after: physical, ref: reason, at: new Date().toISOString() })
      part.stock = physical
    })
  },
  /** djm_set_sparepart_universal */
  setUniversal(partId: string, universal: boolean) {
    update((s) => { const p = s.parts.find((x) => x.id === partId); if (p) p.universal = universal })
  },
  /** djm_create_procurement */
  createProcurement(input: Pick<Procurement, 'type' | 'pkbId' | 'reason' | 'lines' | 'estimate' | 'supplier' | 'limit'>) {
    const id = nextId('pr-')
    update((s) => {
      s.procurements.unshift({ id, number: `PR-${String(32 + s.procurements.length - 1).padStart(4, '0')}`, ...input, status: 'pending',
        decisionNote: '', by: staff(), at: new Date().toISOString(), purchase: null, receipt: null })
    })
    return id
  },
  decideProcurement(id: string, decision: 'approved' | 'rejected', note: string, limit: number | null) {
    update((s) => { const p = s.procurements.find((x) => x.id === id); if (p) { p.status = decision; p.decisionNote = note; if (limit !== null) p.limit = limit } })
  },
  recordPurchase(id: string, purchase: NonNullable<Procurement['purchase']>) {
    update((s) => { const p = s.procurements.find((x) => x.id === id); if (p) { p.purchase = purchase; p.status = 'purchased' } })
  },
  receiveGoods(id: string, receipt: NonNullable<Procurement['receipt']>) {
    update((s) => {
      const p = s.procurements.find((x) => x.id === id); if (!p) return
      p.receipt = receipt; p.status = 'received'
      for (const line of p.lines) {
        const part = s.parts.find((x) => x.id === line.partId); const qty = receipt.qty[line.id] ?? line.qty
        if (!part) continue
        s.movements.unshift({ id: `mv${s.seq++}`, partId: part.id, kind: 'in_purchase', qty, before: part.stock, after: part.stock + qty, ref: p.number, at: receipt.at })
        part.stock += qty
      }
    })
  },
  /** Master data generik */
  upsert<K extends 'customers' | 'vehicles' | 'mechanics' | 'services' | 'parts' | 'racks' | 'suppliers'>(kind: K, row: State[K][number]) {
    update((s) => {
      const list = s[kind] as { id: string }[]
      const i = list.findIndex((x) => x.id === row.id)
      if (i >= 0) list[i] = row; else list.unshift(row)
    })
  },
  newId(prefix: string) { return nextId(prefix) },
  addCatalog(brandName: string, modelName: string, config: string) {
    update((s) => {
      let b = s.catalog.find((x) => x.name.toLowerCase() === brandName.toLowerCase())
      if (!b) { b = { id: `b${s.seq++}`, name: brandName, models: [] }; s.catalog.push(b) }
      let m = b.models.find((x) => x.name.toLowerCase() === modelName.toLowerCase())
      if (!m) { m = { id: `mo${s.seq++}`, name: modelName, configs: [] }; b.models.push(m) }
      if (config && !m.configs.includes(config)) m.configs.push(config)
    })
  },
}
export type { CustodyKey }
