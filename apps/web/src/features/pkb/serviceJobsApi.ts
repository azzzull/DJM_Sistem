import { pkbIdPattern } from '../../app/navigation'
import { custodyItems } from './overnightCustody'
import type { CustodyItem, OvernightCustodyDetails } from './overnightCustody'

declare const __DJM_VEHICLE_OVERNIGHT_API_ENABLED__: boolean
declare const __DJM_VEHICLE_CUSTODY_FLOW_ENABLED__: boolean
declare const __DJM_WORKSHOP_RECORD_API_ENABLED__: boolean

export const jobStatusLabels = { planned: 'Usulan', in_progress: 'Dikerjakan', completed: 'Selesai' } as const
export const jobActionLabels = {
  create: 'Rekomendasi disimpan', edit: 'Perubahan disimpan', diagnosis: 'Temuan diagnosis', inspection: 'Hasil pengecekan disimpan',
  start: 'Pekerjaan dimulai', progress: 'Progres dicatat', complete: 'Pekerjaan diselesaikan',
} as const

type JobStatus = keyof typeof jobStatusLabels
export type JobAction = keyof typeof jobActionLabels

export type JobCommand =
  | { action: 'create'; description: string }
  | ({ job: ServiceJob } & (
    | { action: 'progress' | 'complete'; note: string }
    | { action: 'start' }
  ))

function invalid(): never { throw new Error('Respons pekerjaan servis tidak valid.') }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid()
  return value as Record<string, unknown>
}
function text(value: unknown) { return typeof value === 'string' ? value : invalid() }
function nullableText(value: unknown) { return value === null ? null : text(value) }
function uuid(value: unknown) {
  const id = text(value)
  return pkbIdPattern.test(id) ? id : invalid()
}
function bool(value: unknown) { return typeof value === 'boolean' ? value : invalid() }
function version(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : invalid()
}
function date(value: unknown) {
  const timestamp = text(value)
  return Number.isFinite(Date.parse(timestamp)) ? timestamp : invalid()
}
function nullableDate(value: unknown) { return value === null ? null : date(value) }
function status(value: unknown): JobStatus {
  const state = text(value)
  return Object.hasOwn(jobStatusLabels, state) ? state as JobStatus : invalid()
}
function rows<T>(value: unknown, parse: (item: unknown) => T, limit = Infinity) {
  return Array.isArray(value) && value.length <= limit ? value.map(parse) : invalid()
}

function mechanic(value: unknown) {
  const row = record(value)
  return { id: uuid(row.id), name: text(row.name), phone: nullableText(row.phone),
    specialization: nullableText(row.specialization), active: bool(row.active) }
}

function job(value: unknown) {
  const row = record(value)
  const block = row.start_block
  if (block !== null && block !== 'approval_required' && block !== 'mechanic_required') return invalid()
  return {
    id: uuid(row.id), description: text(row.description), status: status(row.status), version: version(row.version),
    descriptionEditable: bool(row.description_editable), startBlock: block,
    createdAt: date(row.created_at), startedAt: nullableDate(row.started_at), completedAt: nullableDate(row.completed_at),
    mechanics: rows(row.mechanics, mechanic), mechanicsReady: bool(row.mechanics_ready),
  }
}

export type ServiceJob = ReturnType<typeof job>

function event(value: unknown) {
  const row = record(value)
  const kind = text(row.kind)
  if (!Object.hasOwn(jobActionLabels, kind)) return invalid()
  return { version: version(row.version), kind: kind as JobAction, actor: text(row.actor_name),
    occurredAt: date(row.occurred_at), note: nullableText(row.note), description: text(row.description),
    mechanic: nullableText(row.mechanic_name), previousDescription: nullableText(row.previous_description),
    previousMechanic: nullableText(row.previous_mechanic_name),
    mechanics: rows(row.mechanics, mechanic), previousMechanics: rows(row.previous_mechanics, mechanic) }
}

function inspection(value: unknown) {
  const row = record(value)
  return { id: uuid(row.id), findings: text(row.findings), occurredAt: date(row.occurred_at),
    actor: nullableText(row.actor_name), mechanic: nullableText(row.mechanic_name), mechanics: rows(row.mechanics, mechanic) }
}

export const custodyLabels = { unknown: 'Belum tercatat', left: 'Ditinggal di bengkel', picked_up: 'Diambil pelanggan' } as const
export type CustodyStatus = keyof typeof custodyLabels
type TaskTarget = { id: string; version: number }
export type WorkshopCommand =
  | { action: 'begin_inspection'; mechanicIds: readonly string[] }
  | { action: 'edit_inspectors' | 'assign_job'; target: TaskTarget; mechanicIds: readonly string[] }
  | { action: 'record_inspection' | 'edit_job'; target: TaskTarget; text: string }
export type CustodyDraft = { status: CustodyStatus; actualAt: string | null; expectedAt: string | null; reason: string | null }

function custodyState(value: unknown): CustodyStatus {
  const key = text(value)
  return Object.hasOwn(custodyLabels, key) ? key as CustodyStatus : invalid()
}

function custodyEvent(value: unknown) {
  const row = record(value)
  return { version: version(row.version), status: custodyState(row.status), reason: nullableText(row.reason),
    actualAt: nullableDate(row.actual_at), expectedAt: nullableDate(row.expected_at), actor: text(row.actor_name),
    recordedAt: date(row.recorded_at) }
}
export type CustodyEvent = ReturnType<typeof custodyEvent>

export const overnightOptions = {
  undecided: 'Belum dipastikan', overnight: 'Ya, menginap di bengkel', take_home: 'Tidak, kendaraan dibawa pulang',
} as const
export type OvernightStatus = keyof typeof overnightOptions
export type OvernightCustodyDraft = OvernightCustodyDetails & {
  status: OvernightStatus; actualAt: string | null; expectedAt: string | null; notes: string | null
}

function overnightStatus(value: unknown): OvernightStatus {
  const key = text(value)
  return Object.hasOwn(overnightOptions, key) ? key as OvernightStatus : invalid()
}

function listCustodyItems(value: unknown) {
  return rows(value, (item) => {
    const key = text(item)
    return Object.hasOwn(custodyItems, key) ? key as CustodyItem : invalid()
  }, Object.keys(custodyItems).length)
}

function custodyDetails(value: unknown): OvernightCustodyDetails {
  const details = record(value)
  return { items: listCustodyItems(details.items), conditionNote: nullableText(details.condition_note),
    otherItems: nullableText(details.other_items) }
}

export const dutyLabels = { assigned: 'Ditugaskan', recorded: 'Kegiatan tercatat',
  removed: 'Penugasan dilepas', legacy: 'Penugasan terdahulu' } as const

function duty(value: unknown) {
  const row = record(value)
  const state = text(row.state)
  if (!Object.hasOwn(dutyLabels, state) || (row.kind !== 'job' && row.kind !== 'inspection')) return invalid()
  return { id: uuid(row.id), kind: row.kind, label: text(row.label), state: state as keyof typeof dutyLabels }
}

function inspectionEvent(value: unknown) {
  const row = record(value)
  if (row.kind !== 'begin_inspection' && row.kind !== 'edit_inspectors') return invalid()
  return { id: version(row.id), kind: row.kind, actor: text(row.actor_name), occurredAt: date(row.occurred_at),
    before: rows(row.before, mechanic), after: rows(row.after, mechanic) }
}

function activeInspection(value: unknown) {
  const row = record(value)
  return { id: uuid(row.id), version: version(row.version), mechanics: rows(row.mechanics, mechanic),
    events: rows(row.events, inspectionEvent) }
}

export const jobPageSize = 20
export const workshopRecordLimits = { items: 20, photos: 5, photoBytes: 262_144 } as const
export type WorkshopRecordSource = 'inspection' | 'direct_request'
export type WorkshopRecordDraft = {
  source: WorkshopRecordSource
  inspection: { id: string; version: number } | null
  findings: string | null
  suspectedComponents: string | null
  mechanicIds: string[]
  items: string[]
  photos: string[]
}

function workshopRecord(value: unknown) {
  const row = record(value)
  if (row.source !== 'inspection' && row.source !== 'direct_request' && row.source !== 'legacy') return invalid()
  return {
    id: uuid(row.id), source: row.source, occurredAt: date(row.occurred_at),
    findings: nullableText(row.findings), suspectedComponents: nullableText(row.suspected_components),
    actor: nullableText(row.actor_name), mechanics: rows(row.mechanics, mechanic), legacyMechanic: nullableText(row.mechanic_name),
    items: rows(row.items, (value) => {
      const item = record(value)
      return { id: uuid(item.id), description: text(item.description), needsEstimate: bool(item.needs_estimate) }
    }, workshopRecordLimits.items),
    photos: rows(row.photos, uuid, workshopRecordLimits.photos),
  }
}

export type WorkshopRecord = ReturnType<typeof workshopRecord>

export const workStates = ['working', 'waiting_parts', 'waiting_customer', 'on_hold'] as const
export type WorkState = typeof workStates[number]
function workState(value: unknown) {
  const row = record(value)
  if (typeof row.work_state !== 'string' || !(workStates as readonly string[]).includes(row.work_state)) return invalid()
  return { jobId: uuid(row.job_id), version: version(row.version), state: row.work_state as WorkState,
    note: nullableText(row.note), updatedAt: nullableDate(row.updated_at), updatedBy: nullableText(row.updated_by) }
}
export type JobWorkState = ReturnType<typeof workState>

export function serviceJobsApi(rpc: (name: string, args: object, signal: AbortSignal) => Promise<unknown>) {
  return {
    async workStates(pkbId: string, signal: AbortSignal) {
      return rows(await rpc('djm_list_service_job_states', { p_pkb_id: pkbId }, signal), workState)
    },
    async setWorkState(pkbId: string, key: string, job: { id: string; version: number }, state: WorkState, note: string | null,
      signal: AbortSignal) {
      const row = record(await rpc('djm_set_service_job_state', { p_pkb_id: pkbId, p_request_key: key, p_job_id: job.id,
        p_expected_version: job.version, p_state: state, p_note: note }, signal))
      if (uuid(row.pkb_id) !== pkbId || uuid(row.job_id) !== job.id || version(row.version) !== job.version + 1 ||
        row.work_state !== state) return invalid()
    },
    unified: __DJM_WORKSHOP_RECORD_API_ENABLED__ ? {
      async read(pkbId: string, recordOffset: number, jobOffset: number, signal: AbortSignal) {
        const row = record(await rpc('djm_list_workshop_records', {
          p_pkb_id: pkbId, p_offset: recordOffset, p_job_offset: jobOffset,
        }, signal))
        if (uuid(row.pkb_id) !== pkbId) return invalid()
        return {
          items: rows(row.items, job, jobPageSize), canWrite: bool(row.can_write), hasMore: bool(row.has_more),
          records: rows(row.records, workshopRecord, jobPageSize), recordsHasMore: bool(row.records_has_more),
          linkedJobIds: rows(row.linked_job_ids, uuid, jobPageSize),
        }
      },
      async save(pkbId: string, key: string, draft: WorkshopRecordDraft, signal: AbortSignal) {
        const row = record(await rpc('djm_save_workshop_record', {
          p_pkb_id: pkbId, p_request_key: key, p_source: draft.source,
          p_inspection_id: draft.inspection?.id ?? null, p_inspection_version: draft.inspection?.version ?? null,
          p_findings: draft.findings, p_suspected_components: draft.suspectedComponents,
          p_mechanic_ids: draft.mechanicIds, p_items: draft.items, p_photos: draft.photos,
        }, signal))
        const ids = rows(row.job_ids, uuid, workshopRecordLimits.items)
        if (uuid(row.pkb_id) !== pkbId || ids.length !== draft.items.length || new Set(ids).size !== ids.length) return invalid()
        return uuid(row.record_id)
      },
      async photo(pkbId: string, photoId: string, signal: AbortSignal) {
        const row = record(await rpc('djm_get_workshop_photo', { p_pkb_id: pkbId, p_photo_id: photoId }, signal))
        const jpeg = text(row.jpeg)
        if (uuid(row.pkb_id) !== pkbId || uuid(row.photo_id) !== photoId ||
          jpeg.length > 4 * Math.ceil(workshopRecordLimits.photoBytes / 3) ||
          !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(jpeg) || jpeg.length % 4 !== 0) return invalid()
        return `data:image/jpeg;base64,${jpeg}`
      },
    } : undefined,
    overnight: __DJM_VEHICLE_OVERNIGHT_API_ENABLED__ ? {
      async read(pkbId: string, signal: AbortSignal) {
        const readRpc = __DJM_VEHICLE_CUSTODY_FLOW_ENABLED__ ? 'djm_get_vehicle_overnight_custody' : 'djm_get_vehicle_overnight'
        const row = record(await rpc(readRpc, { p_pkb_id: pkbId }, signal))
        const status = overnightStatus(row.status)
        const planVersion = row.version === 0 ? 0 : version(row.version)
        const custodyVersion = row.custody_version === 0 ? 0 : version(row.custody_version)
        const reconfirm = bool(row.reconfirm)
        const letter = row.letter === null ? null : record(row.letter)
        const custody = row.custody == null ? null : custodyEvent(row.custody)
        const details = row.details == null ? null : custodyDetails(row.details)
        if (uuid(row.pkb_id) !== pkbId || (planVersion === 0 && status !== 'undecided') ||
          (letter && (status !== 'overnight' || reconfirm || custodyVersion === 0)) ||
          (__DJM_VEHICLE_CUSTODY_FLOW_ENABLED__ && (custody?.version ?? 0) !== custodyVersion)) return invalid()
        return { status, version: planVersion, custodyVersion, reconfirm, custody, details,
          letter: letter && { actualAt: date(letter.actual_at), staff: text(letter.staff),
            conditionNote: nullableText(letter.condition_note), notes: nullableText(letter.notes ?? null),
            expectedAt: nullableDate(letter.expected_at ?? null), vin: nullableText(letter.vin ?? null),
            engineNumber: nullableText(letter.engine_number ?? null),
            items: letter.items == null ? null : listCustodyItems(letter.items),
            otherItems: nullableText(letter.other_items ?? null) } }
      },
      async save(pkbId: string, key: string, plan: { version: number; custodyVersion: number },
        status: OvernightStatus, signal: AbortSignal) {
        const row = record(await rpc('djm_save_vehicle_overnight', {
          p_pkb_id: pkbId, p_request_key: key, p_expected_version: plan.version,
          p_expected_custody_version: plan.custodyVersion, p_status: status,
        }, signal))
        if (uuid(row.pkb_id) !== pkbId || overnightStatus(row.status) !== status ||
          version(row.version) !== plan.version + 1) return invalid()
      },
      saveCustodyPlan: __DJM_VEHICLE_CUSTODY_FLOW_ENABLED__ ? async (
        pkbId: string, key: string, plan: { version: number; custodyVersion: number },
        draft: OvernightCustodyDraft, signal: AbortSignal,
      ) => {
        const row = record(await rpc('djm_save_vehicle_overnight_custody', {
          p_pkb_id: pkbId, p_request_key: key, p_expected_version: plan.version,
          p_expected_custody_version: plan.custodyVersion, p_status: draft.status, p_actual_at: draft.actualAt,
          p_expected_at: draft.expectedAt, p_notes: draft.notes, p_condition_note: draft.conditionNote,
          p_items: draft.items, p_other_items: draft.otherItems,
        }, signal))
        if (uuid(row.pkb_id) !== pkbId || overnightStatus(row.status) !== draft.status ||
          version(row.version) !== plan.version + 1 ||
          row.custody_version !== plan.custodyVersion + (draft.actualAt ? 1 : 0)) return invalid()
      } : null,
    } : null,
    async context(pkbId: string, custodyOffset: number, signal: AbortSignal) {
      const row = record(await rpc('djm_get_workshop_context', { p_pkb_id: pkbId, p_custody_offset: custodyOffset }, signal))
      if (uuid(row.pkb_id) !== pkbId) return invalid()
      const handover = row.legacy_handover === null ? null : record(row.legacy_handover)
      return {
        inspection: row.inspection === null ? null : activeInspection(row.inspection),
        mechanics: rows(row.mechanics, (item) => ({ ...mechanic(item), tasks: rows(record(item).tasks, duty) })),
        custody: row.custody === null ? null : custodyEvent(row.custody),
        custodyHistory: rows(row.custody_history, custodyEvent, jobPageSize), custodyHasMore: bool(row.custody_has_more),
        legacyHandover: handover && { receivedAt: date(handover.received_at), releasedAt: nullableDate(handover.released_at) },
      }
    },
    async saveTask(pkbId: string, key: string, command: WorkshopCommand, signal: AbortSignal) {
      const target = 'target' in command ? command.target : null
      const row = record(await rpc('djm_save_workshop_task', {
        p_pkb_id: pkbId, p_request_key: key, p_action: command.action, p_task_id: target?.id ?? null,
        p_expected_version: target?.version ?? null,
        p_mechanic_ids: 'mechanicIds' in command ? command.mechanicIds : null,
        p_text: 'text' in command ? command.text : null,
      }, signal))
      const id = uuid(row.task_id)
      const savedVersion = version(row.version)
      if (uuid(row.pkb_id) !== pkbId || (target && id !== target.id) ||
        savedVersion !== (target?.version ?? 0) + 1) return invalid()
      if (command.action === 'record_inspection') uuid(row.diagnosis_id)
      return { id, version: savedVersion }
    },
    async saveCustody(pkbId: string, key: string, expectedVersion: number, draft: CustodyDraft, signal: AbortSignal) {
      const row = record(await rpc('djm_record_vehicle_custody', {
        p_pkb_id: pkbId, p_request_key: key, p_expected_version: expectedVersion, p_status: draft.status,
        p_actual_at: draft.actualAt, p_reason: draft.reason, p_expected_at: draft.expectedAt,
      }, signal))
      if (uuid(row.pkb_id) !== pkbId || custodyState(row.status) !== draft.status ||
        version(row.version) !== expectedVersion + 1) return invalid()
    },
    async inspections(pkbId: string, offset: number, signal: AbortSignal) {
      const row = record(await rpc('djm_get_service_job', {
        p_pkb_id: pkbId, p_job_id: null, p_offset: offset, p_limit: jobPageSize,
      }, signal))
      if (uuid(row.pkb_id) !== pkbId) return invalid()
      return { items: rows(row.inspections, inspection, jobPageSize), hasMore: bool(row.has_more) }
    },
    async list(pkbId: string, offset: number, signal: AbortSignal) {
      const row = record(await rpc('djm_list_service_jobs', { p_pkb_id: pkbId, p_offset: offset, p_limit: jobPageSize }, signal))
      if (uuid(row.pkb_id) !== pkbId) return invalid()
      return { items: rows(row.items, job, jobPageSize), canWrite: bool(row.can_write), hasMore: bool(row.has_more) }
    },
    async history(pkbId: string, jobId: string, offset: number, signal: AbortSignal) {
      const row = record(await rpc('djm_get_service_job', {
        p_pkb_id: pkbId, p_job_id: jobId, p_offset: offset, p_limit: jobPageSize,
      }, signal))
      if (uuid(row.pkb_id) !== pkbId || uuid(row.job_id) !== jobId) return invalid()
      return { events: rows(row.events, event, jobPageSize), hasMore: bool(row.has_more) }
    },
    async save(pkbId: string, key: string, command: JobCommand, signal: AbortSignal) {
      const current = 'job' in command ? command.job : null
      const row = record(await rpc('djm_save_service_job', {
        p_pkb_id: pkbId, p_request_key: key, p_action: command.action,
        p_job_id: current?.id ?? null, p_expected_version: current?.version ?? null,
        p_description: 'description' in command ? command.description : null,
        p_assignment_id: null,
        p_note: 'note' in command ? command.note : null,
      }, signal))
      if (uuid(row.pkb_id) !== pkbId) return invalid()
      const jobId = uuid(row.job_id)
      const nextStatus = command.action === 'start' ? 'in_progress' : command.action === 'complete' ? 'completed' : current?.status ?? 'planned'
      if ((current && jobId !== current.id) ||
        status(row.status) !== nextStatus || version(row.version) !== (current?.version ?? 0) + 1) return invalid()
    },
  }
}

export type OvernightApi = NonNullable<ServiceJobsApi['overnight']>

export type ServiceJobsApi = ReturnType<typeof serviceJobsApi>
export type WorkshopRecordApi = NonNullable<ServiceJobsApi['unified']>
export type WorkshopContext = Awaited<ReturnType<ServiceJobsApi['context']>>
