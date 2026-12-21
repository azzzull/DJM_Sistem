import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ClipboardList } from 'lucide-react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { formatWorkshopTimestamp as jobTime } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailSection } from '../../shared/ui/management'
import { Button, Card, ProfileAvatar, StatusBadge } from '../../shared/ui/primitives'
import { MechanicCardInfo } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics, MechanicOption } from '../mechanics/mechanicApi'
import { InspectionFindingsForm } from './InspectionFindingsForm'
import type { ContextualApi } from './contextualApi'
import { OvernightPlan, OvernightPlanUnavailable } from './OvernightPlan'
import { EstimateDialogs, EstimateJobDetails, usePkbEstimationFlow } from './PkbEstimationSection'
import { QuoteBill } from './PkbQuoteBill'
import { DeferredCard } from './PkbDeferred'
import { FinalBillSection } from './PkbFinalBill'
import { finalBillEnabled } from './quoteReviewConfig'
import { JobWorkStateForm } from './JobWorkStateForm'
import { autoWorkState, effectiveWorkState, jobWorkStateEnabled, workStateLabels, workStateTones } from './jobWorkState'
import { hasOpenQuote, hasUndecidedLine, jobStage, jobStep, pkbPhase, pkbPhases, stageHints, stageLabels, stageTones, stepLabels } from './jobFlow'
import type { JobStep, PkbPhase } from './jobFlow'
import { Accordion } from '../../shared/ui/Accordion'
import { ActionMenu } from '../../shared/ui/ActionMenu'
import type { ActionMenuItem } from '../../shared/ui/ActionMenu'
import { pkbStockIssueEnabled } from './pkbEstimationApi'
import { ServiceJobForm } from './ServiceJobForm'
import type { ServiceFormAction } from './ServiceJobForm'
import { custodyLabels, dutyLabels, jobActionLabels, jobPageSize } from './serviceJobsApi'
import type { ServiceJob, ServiceJobsApi, WorkshopContext, WorkshopRecord, WorkshopRecordApi } from './serviceJobsApi'
import { UnifiedWorkshopForm } from './UnifiedWorkshopForm'
import { WorkshopPlanForm } from './WorkshopPlanForm'
import { inspectionSheet } from './inspectionSheet'
import { planQuantity, useWorkshopPlanApi } from './workshopPlanApi'
import type { WorkshopPlan } from './workshopPlanApi'
import { loadOvernightLetterLogo } from './overnightLetter'
import { quoteSheet } from './quoteSheet'
import type { EstimateJob } from './pkbEstimationApi'
import { useCommand } from './useCommand'
import { useRead } from './useRead'
import type { PkbDetail } from './pkbApi'
import { VehicleCustodySection } from './VehicleCustodySection'

declare const __DJM_VEHICLE_OVERNIGHT_API_ENABLED__: boolean

type Dialog = ServiceFormAction | { action: 'inspection' } | { action: 'unified_record' } |
  { action: 'history'; job: ServiceJob } | { action: 'photo'; photoId: string; label: string }

const savedLabels = {
  create: jobActionLabels.create, edit_job: jobActionLabels.edit, start: jobActionLabels.start,
  progress: jobActionLabels.progress, complete: jobActionLabels.complete, assign_job: 'Mekanik pekerjaan disimpan',
} as const

function mechanicNames(mechanics: readonly { name: string }[], legacy?: string | null) {
  return mechanics.map(({ name }) => name).join(', ') || legacy || ''
}

type InspectionMechanicProfile = Pick<MechanicOption, 'name' | 'phone' | 'specialization'> & { id: string | null }
type RecordedInspectors = Pick<WorkshopRecord, 'id' | 'actor' | 'occurredAt'> & { mechanics: readonly InspectionMechanicProfile[] }

function recordedMechanics(mechanics: readonly InspectionMechanicProfile[], legacy: string | null) {
  return mechanics.length || !legacy ? mechanics : [{ id: null, name: legacy, phone: null, specialization: null }]
}

function InspectionMechanicCards({ mechanics, label }: {
  mechanics: readonly InspectionMechanicProfile[]
  label: string
}) {
  return <ul aria-label={label} role="list"
    className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
    {mechanics.map((mechanic) => <li key={mechanic.id ?? mechanic.name} className="min-w-0">
      <Card className="flex h-full min-w-0 items-center gap-3 p-3">
        <ProfileAvatar name={mechanic.name} />
        <MechanicCardInfo mechanic={mechanic} />
      </Card>
    </li>)}
  </ul>
}

function InspectionMechanicHistory({ inspection, records }: {
  inspection?: WorkshopContext['inspection']
  records: RecordedInspectors[]
}) {
  const entries = [
    ...(inspection?.events ?? []).map((event) => ({
      key: `assignment-${event.id}`, actor: event.actor, occurredAt: event.occurredAt,
      label: event.kind === 'begin_inspection' ? 'Pemeriksa' : 'Koreksi pemeriksa',
      mechanics: event.after, previous: event.before,
    })),
    ...records.map((entry) => ({
      key: `record-${entry.id}`, actor: entry.actor, occurredAt: entry.occurredAt,
      label: 'Pemeriksa saat hasil dicatat', mechanics: entry.mechanics, previous: [],
    })),
  ].sort((first, second) => Date.parse(second.occurredAt) - Date.parse(first.occurredAt))
  const current = inspection?.mechanics ?? []
  const latest = entries.find(({ mechanics }) => mechanics.length)?.mechanics ?? current
  if (!entries.length && !current.length) return null

  return <div className="grid min-w-0 gap-2">
    <details className="peer min-w-0 wrap-anywhere">
      <summary className="field-label cursor-pointer">Riwayat Mekanik Pemeriksa</summary>
      {entries.length ? <ol aria-label="Riwayat mekanik pemeriksa" className="mt-2 grid min-w-0 gap-3" role="list">
        {entries.map(({ key, actor, occurredAt, label, mechanics, previous }) => <li key={key} className="grid min-w-0 gap-2">
          <div>
            <p className="field-label">{label}</p>
            <p className="subheading">{[actor, jobTime(occurredAt)].filter(Boolean).join(' · ')}</p>
          </div>
          {mechanics.length ? <InspectionMechanicCards mechanics={mechanics} label="Mekanik pemeriksa" />
            : <p className="subheading">Mekanik pemeriksa belum tercatat.</p>}
          {previous.length > 0 && <div className="grid min-w-0 gap-1">
            <p className="subheading">Sebelumnya</p>
            <InspectionMechanicCards mechanics={previous} label="Mekanik sebelumnya" />
          </div>}
        </li>)}
      </ol> : <div className="mt-2">
        <InspectionMechanicCards mechanics={current} label="Mekanik pemeriksa saat ini" />
      </div>}
    </details>
    {latest.length > 0 && <div className="min-w-0 peer-open:hidden">
      <InspectionMechanicCards mechanics={latest} label="Mekanik pemeriksa terakhir" />
    </div>}
  </div>
}

function MechanicSummary({ mechanics }: { mechanics: WorkshopContext['mechanics'] }) {
  return <details className="grid min-w-0 gap-2">
      <summary className="field-label cursor-pointer">Mekanik Terlibat</summary>
      <ul aria-label="Mekanik terlibat" role="list"
      className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
      {mechanics.map((mechanic) => <li key={mechanic.id} className="min-w-0">
        <Card className="grid h-full min-w-0 gap-2 p-3">
          <div className="flex flex-wrap items-start gap-2">
            <MechanicCardInfo mechanic={mechanic} />
            {!mechanic.active && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
          </div>
          {mechanic.tasks.length ? <ul className="grid min-w-0 gap-1" role="list">
            {mechanic.tasks.map((task) => <li key={`${task.kind}-${task.id}`} className="subheading wrap-anywhere">
              {task.label} · {dutyLabels[task.state]}
            </li>)}
          </ul> : <p className="subheading">Riwayat penugasan PKB</p>}
        </Card>
      </li>)}
      </ul>
  </details>
}

function JobPages({ offset, hasMore, change }: { offset: number; hasMore: boolean; change: (offset: number) => void }) {
  if (offset === 0 && !hasMore) return null
  return <div className="flex flex-wrap items-center gap-2">
    <Button variant="ghost" disabled={offset === 0} onClick={() => change(offset - jobPageSize)}>Sebelumnya</Button>
    <span className="subheading" role="status">Halaman {offset / jobPageSize + 1}</span>
    <Button variant="ghost" disabled={!hasMore} onClick={() => change(offset + jobPageSize)}>Berikutnya</Button>
  </div>
}

function JobHistory({ api, pkbId, job, onDismiss }: {
  api: ServiceJobsApi; pkbId: string; job: ServiceJob; onDismiss: () => void
}) {
  const [offset, setOffset] = useState(0)
  const read = useCallback((signal: AbortSignal) => api.history(pkbId, job.id, offset, signal), [api, pkbId, job.id, offset])
  const { result, retry } = useRead(read)
  const close = useRef<HTMLButtonElement>(null)
  return <DialogShell open title="Riwayat Pekerjaan" layout="compact" onDismiss={onDismiss} initialFocusRef={close}
    footer={<Button ref={close} variant="ghost" onClick={(event) => event.currentTarget.closest('dialog')?.close()}>Tutup</Button>}>
    <div className="grid min-w-0 gap-3">
      <p className="wrap-anywhere">{job.description}</p>
      {result.status === 'loading' && <LoadingState label="Memuat riwayat pekerjaan…" />}
      {result.status === 'error' && <ErrorState title="Riwayat gagal dimuat" description={result.description} onRetry={retry} />}
      {result.status === 'ready' && <>
        {result.data.events.length ? <ol className="grid min-w-0 gap-2" aria-label="Riwayat pekerjaan" role="list">
          {result.data.events.map((event) => <li key={event.version} className="min-w-0">
            <Card className="grid min-w-0 gap-1 wrap-anywhere p-3">
              <h3 className="font-semibold">{jobActionLabels[event.kind]}</h3>
              <p className="subheading">{event.actor} · {jobTime(event.occurredAt)}</p>
              {event.kind === 'edit' && event.previousDescription !== event.description && <>
                <p className="subheading">Sebelumnya {event.previousDescription}</p>
                <p>{event.description}</p>
              </>}
              {mechanicNames(event.mechanics, event.mechanic) &&
                <p className="subheading">Mekanik {mechanicNames(event.mechanics, event.mechanic)}</p>}
              {event.kind === 'edit' && mechanicNames(event.previousMechanics, event.previousMechanic) !== mechanicNames(event.mechanics, event.mechanic) &&
                <p className="subheading">Sebelumnya {mechanicNames(event.previousMechanics, event.previousMechanic) || 'Belum ditugaskan'}</p>}
              {event.note && <p className="whitespace-pre-wrap">{event.note}</p>}
            </Card>
          </li>)}
        </ol> : <EmptyState title="Belum ada riwayat pekerjaan." />}
        <JobPages offset={offset} hasMore={result.data.hasMore} change={setOffset} />
      </>}
    </div>
  </DialogShell>
}

function WorkshopPhoto({ api, pkbId, photoId, label, onDismiss }: {
  api: WorkshopRecordApi; pkbId: string; photoId: string; label: string; onDismiss: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  const read = useCallback((signal: AbortSignal) => api.photo(pkbId, photoId, signal), [api, pkbId, photoId])
  const { result, retry } = useRead(read)
  return <DialogShell open title={label} layout="compact" onDismiss={onDismiss} initialFocusRef={close}
    footer={<Button ref={close} variant="ghost" onClick={(event) => event.currentTarget.closest('dialog')?.close()}>Tutup</Button>}>
    {result.status === 'loading' && <LoadingState label="Memuat foto pengecekan…" />}
    {result.status === 'error' && <ErrorState title="Foto gagal dimuat" description={result.description} onRetry={retry} />}
    {result.status === 'ready' && <img src={result.data} alt={label}
      className="mx-auto max-h-[65dvh] max-w-full object-contain" />}
  </DialogShell>
}

function SavedWorkshopRecord({ entry, renderItem, openPhoto }: {
  entry: WorkshopRecord
  renderItem: (item: WorkshopRecord['items'][number]) => ReactNode
  openPhoto: (photoId: string, label: string) => void
}) {
  const mechanics = mechanicNames(entry.mechanics, entry.legacyMechanic)
  return <Card className="grid min-w-0 gap-2 wrap-anywhere p-3">
    <h3 className="font-semibold">{entry.source === 'direct_request' ? 'Permintaan langsung pelanggan' : 'Hasil pengecekan'}</h3>
    <p className="subheading">{[entry.actor, jobTime(entry.occurredAt)].filter(Boolean).join(' · ')}</p>
    {entry.findings && <p className="whitespace-pre-wrap">{entry.findings}</p>}
    {entry.suspectedComponents && <div>
      <h4 className="field-label">Dugaan komponen bermasalah</h4>
      <p className="whitespace-pre-wrap">{entry.suspectedComponents}</p>
    </div>}
    {mechanics && <p className="subheading">Mekanik pemeriksa {mechanics}</p>}
    {!!entry.items.length && <div className="grid min-w-0 gap-1">
      <h4 className="field-label">{entry.source === 'direct_request' ? 'Pekerjaan yang diminta' : 'Rekomendasi perbaikan'}</h4>
      <ol className="grid min-w-0 list-decimal gap-2 ps-5">
        {entry.items.map((item) => <li className="min-w-0" key={item.id}>{renderItem(item)}</li>)}
      </ol>
    </div>}
    {!!entry.photos.length && <div className="flex min-w-0 flex-wrap gap-2">
      {entry.photos.map((photoId, index) => <Button key={photoId} variant="ghost"
        onClick={() => openPhoto(photoId, `Foto pengecekan ${index + 1}`)}>Lihat Foto {index + 1}</Button>)}
    </div>}
  </Card>
}

function InspectionPdfButton({ pkb, plans, records, api }: {
  pkb: PkbDetail; plans: readonly WorkshopPlan[]; records: readonly WorkshopRecord[]; api: WorkshopRecordApi
}) {
  const { pending, execute } = useCommand()
  const [error, setError] = useState('')
  return <div className="grid min-w-0 justify-items-start gap-1">
    <Button variant="light" disabled={pending} onClick={() => {
      setError('')
      void execute(async (signal) => {
        const sheet = inspectionSheet(pkb, plans, records)
        const [logo, pdf, photos] = await Promise.all([loadOvernightLetterLogo(signal), import('./inspectionPdf'),
          Promise.all(sheet.photoIds.map((photoId) => api.photo(pkb.id, photoId, signal)))])
        pdf.downloadInspectionPdf(sheet, logo, photos, new Date())
        return 'ok'
      }, () => undefined, () => setError('PDF hasil pemeriksaan gagal dibuat. Coba lagi.'))
    }}>{pending ? 'Menyiapkan PDF…' : 'PDF Hasil Pemeriksaan'}</Button>
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>
}

function PlanSummary({ plan }: { plan: WorkshopPlan }) {
  return <div className="plan-summary grid min-w-0 gap-1">
    {plan.finding && <p className="wrap-anywhere whitespace-pre-wrap">{plan.finding}</p>}
    {!!plan.parts.length && <ul className="plan-summary-parts" aria-label="Komponen yang perlu diganti">
      {plan.parts.map((part, index) => <li key={index} className="wrap-anywhere">
        {part.name} <span className="text-muted">× {planQuantity(part.qty)}{part.unit ? ` ${part.unit}` : ''}
        {part.sparepartId ? '' : ' · di luar Master Sparepart'}</span>
      </li>)}
    </ul>}
  </div>
}

type NextStep = { label: string; hint: string; onClick: () => void; disabled?: boolean; jobId?: string }

function QuotePdfButton({ pkb, jobs }: { pkb: PkbDetail; jobs: readonly EstimateJob[] }) {
  const { pending, execute } = useCommand()
  const [error, setError] = useState('')
  return <div className="grid min-w-0 justify-items-start gap-1">
    <Button variant="light" disabled={pending} onClick={() => {
      setError('')
      void execute(async (signal) => {
        const [logo, pdf] = await Promise.all([loadOvernightLetterLogo(signal), import('./quotePdf')])
        pdf.downloadQuotePdf(quoteSheet(pkb, jobs), logo, new Date())
        return 'ok'
      }, () => undefined, () => setError('PDF penawaran gagal dibuat. Coba lagi.'))
    }}>{pending ? 'Menyiapkan PDF…' : 'Unduh PDF Penawaran'}</Button>
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>
}

function PkbProgress({ phase }: { phase: PkbPhase }) {
  const current = pkbPhases.findIndex((item) => item.phase === phase)
  return <ol className="pkb-progress" aria-label="Tahap PKB">
    {pkbPhases.map(({ label }, index) => <li key={label} className="pkb-progress-item"
      aria-current={index === current ? 'step' : undefined} data-done={index < current || phase === 'done' ? 'true' : undefined}>
      <span className="pkb-progress-dot" aria-hidden="true">{index < current || phase === 'done' ? '✓' : index + 1}</span>
      <span className="pkb-progress-label">{label}</span>
    </li>)}
  </ol>
}

const phaseTitles: Record<PkbPhase, string> = {
  intake: 'Tahap Penerimaan', checking: 'Tahap Pengecekan', quote: 'Tahap Penawaran',
  approved: 'Tahap Persiapan Kerja', work: 'Tahap Pengerjaan', done: 'Tahap Selesai',
}

export function ServiceJobsSection({ pkb, api, vehicleInfo, customerSection, getCustomer, loadMechanics, onRefreshPkb }: {
  pkb: PkbDetail; api: ServiceJobsApi; vehicleInfo: ReactNode; customerSection?: ReactNode
  getCustomer?: ContextualApi['getCustomer']; loadMechanics?: LoadActiveMechanics; onRefreshPkb: () => void
}) {
  const { id: pkbId, status } = pkb
  const [offset, setOffset] = useState(0)
  const [inspectionOffset, setInspectionOffset] = useState(0)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [stateJob, setStateJob] = useState<ServiceJob | null>(null)
  const [notice, setNotice] = useState('')
  const [estimationRevision, setEstimationRevision] = useState(0)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const nextTitleId = useId()
  const read = useCallback((signal: AbortSignal) => api.list(pkbId, offset, signal), [api, pkbId, offset])
  const unified = api.unified
  const readUnified = useCallback(async (signal: AbortSignal) => {
    if (!unified) throw new Error('Layanan catatan servis belum aktif.')
    return unified.read(pkbId, inspectionOffset, offset, signal)
  }, [unified, pkbId, inspectionOffset, offset])
  const { result: legacyJobs, retry: retryJobs } = useRead(unified ? null : read)
  const { result: unifiedResult, retry: retryUnified } = useRead(unified ? readUnified : null)
  const result = unified ? unifiedResult : legacyJobs
  const retry = unified ? retryUnified : retryJobs
  const unifiedData = unifiedResult.status === 'ready' ? unifiedResult.data : null
  const readStates = useCallback((signal: AbortSignal) => api.workStates(pkbId, signal), [api, pkbId])
  const { result: statesResult, retry: retryStates } = useRead(jobWorkStateEnabled ? readStates : null)
  const manualStates = new Map((statesResult.status === 'ready' ? statesResult.data : []).map((item) => [item.jobId, item]))
  const readContext = useCallback((signal: AbortSignal) => api.context(pkbId, 0, signal), [api, pkbId])
  const { result: contextResult, retry: retryContext } = useRead(readContext)
  const context = contextResult.status === 'ready' ? contextResult.data : null
  const planApi = useWorkshopPlanApi()
  const readPlans = useCallback((signal: AbortSignal) => planApi!.list(pkbId, signal), [planApi, pkbId])
  const { result: plansResult, retry: retryPlans } = useRead(planApi && unified ? readPlans : null)
  const plans = plansResult.status === 'ready' ? plansResult.data : []
  const plansByJob = new Map(plans.map((plan) => [plan.jobId, plan]))
  const inspection = context?.inspection
  const data = result.status === 'ready' ? result.data : null
  const readInspections = useCallback((signal: AbortSignal) => api.inspections(pkbId, inspectionOffset, signal),
    [api, pkbId, inspectionOffset])
  const { result: inspectionResult, retry: retryInspections } = useRead(unified ? null : readInspections)
  const inspections = inspectionResult.status === 'ready' ? inspectionResult.data : null
  const recordedInspectors = unified
    ? (unifiedData?.records ?? []).filter(({ source }) => source !== 'direct_request').map((entry) => ({
      id: entry.id, actor: entry.actor, occurredAt: entry.occurredAt,
      mechanics: recordedMechanics(entry.mechanics, entry.legacyMechanic),
    }))
    : (inspections?.items ?? []).map((entry) => ({
      id: entry.id, actor: entry.actor, occurredAt: entry.occurredAt,
      mechanics: recordedMechanics(entry.mechanics, entry.mechanic),
    }))
  const jobs = data?.items ?? []
  const hasItems = offset > 0 || jobs.length > 0
  const inspecting = status === 'diagnosing'
  const hasFindings = inspectionOffset > 0 || !!inspections?.items.length ||
    !!unifiedData?.records.some((entry) => entry.source !== 'direct_request')
  // Pekerjaan yang sudah ada (mis. permintaan langsung) berarti pengecekan tidak lagi menahan penambahan pekerjaan.
  const pendingInspection = inspecting && !hasFindings && !hasItems
  const canWrite = Boolean(data?.canWrite)
  const canCheck = Boolean(!unified && canWrite && loadMechanics && context && (status === 'received' || inspecting))
  const recordCount = unified ? unifiedData?.records.length ?? 0 : inspections?.items.length ?? 0

  function refresh() {
    setDialog(null)
    setOffset(0)
    setInspectionOffset(0)
    retry()
    retryInspections()
    retryContext()
    retryStates()
    retryPlans()
    setEstimationRevision((current) => current + 1)
  }
  const flow = usePkbEstimationFlow(pkb, estimationRevision, refresh)
  const estimationReady = Boolean(flow.api && flow.context)
  const canQuote = Boolean(flow.context?.can_write)
  const quotedJobs = (flow.context?.jobs ?? []).filter((estimate) => estimate.quotes.length > 0)
  const estimateById = new Map((flow.context?.jobs ?? []).map((estimate) => [estimate.id, estimate]))

  useEffect(() => { if (notice) noticeRef.current?.focus() }, [notice])

  function open(next: Dialog) {
    setNotice('')
    setDialog(next)
  }

  function plan(job: ServiceJob) {
    const estimate = estimateById.get(job.id)
    const stage = jobStage(job, estimate, estimationReady)
    const step = jobStep(stage, { canWrite, canQuote, undecided: hasUndecidedLine(estimate) && !flow.awaitingOwner })
    return { estimate, stage, step }
  }

  function runStep(job: ServiceJob, step: JobStep) {
    const estimate = estimateById.get(job.id)
    if (step === 'quote' || step === 'revise') {
      if (estimate) flow.open({ action: 'quote', job: estimate })
    } else if (step === 'decision') {
      flow.open({ action: 'decision' })
    } else if (step === 'assign') open({ action: 'assign_job', job })
    else if (step === 'start') open({ action: 'start', job })
    else open({ action: 'complete', job })
  }

  const planned = jobs.map((job) => ({ job, ...plan(job) }))
  const phaseJobs = planned.map(({ job, stage }) => ({ status: job.status, stage }))
  const phase = pkbPhase(status, phaseJobs)
  const openQuote = hasOpenQuote(phaseJobs)
  // Langkah per pekerjaan (mekanik, mulai, selesai) ada di kartu masing-masing agar pekerjaan bisa dikerjakan
  // bertahap atau bersamaan. Kotak Langkah Berikutnya hanya memuat langkah tingkat PKB (penawaran dan keputusan).
  const jobSteps: readonly JobStep[] = ['assign', 'start', 'complete']
  const firstStep = planned.find(({ step }) => step && !jobSteps.includes(step))
  const cardSteps = planned.filter(({ step }) => step && jobSteps.includes(step))
  const doneCount = planned.filter(({ job }) => job.status === 'completed').length
  function workState(job: ServiceJob) {
    if (!jobWorkStateEnabled || job.status !== 'in_progress') return null
    const estimate = estimateById.get(job.id)
    return effectiveWorkState(manualStates.get(job.id), autoWorkState({
      undecidedQuote: hasUndecidedLine(estimate), nonStock: estimate?.non_stock_items ?? [] }))
  }
  // Ringkasan pekerjaan berjalan dikelompokkan per status pengerjaan.
  const running = new Map<string, string[]>()
  for (const { job } of planned) {
    if (job.status !== 'in_progress') continue
    const label = workStateLabels[workState(job)?.state ?? 'working']
    running.set(label, [...running.get(label) ?? [], job.description])
  }
  const next: NextStep | null = (() => {
    if (!canWrite) return null
    if (!hasItems) {
      if (unified) return { label: 'Catat Pengecekan', hint: 'Catat hasil pengecekan atau permintaan pelanggan.',
        disabled: (status === 'received' || inspecting) && !context, onClick: () => open({ action: 'unified_record' }) }
      if (canCheck && !hasFindings) return { label: inspection ? 'Lanjutkan Pengecekan' : 'Catat Pengecekan',
        hint: 'Periksa keluhan pelanggan, lalu catat temuannya.', onClick: () => open({ action: 'inspection' }) }
      if (!pendingInspection) return { label: 'Tambah Rekomendasi', hint: 'Tulis pekerjaan yang perlu dikerjakan.',
        onClick: () => open({ action: 'create' }) }
      return null
    }
    if (!unified && canCheck && !hasFindings) return { label: inspection ? 'Lanjutkan Pengecekan' : 'Catat Pengecekan',
      hint: 'Periksa keluhan pelanggan, lalu catat temuannya.', onClick: () => open({ action: 'inspection' }) }
    if (firstStep?.step) return { label: stepLabels[firstStep.step], hint: firstStep.job.description,
      jobId: firstStep.job.id, onClick: () => runStep(firstStep.job, firstStep.step!) }
    return null
  })()
  const waiting = !next && !cardSteps.length && jobs.length > 0
    ? jobs.map((job) => plan(job).stage).find((stage) => stage !== 'completed') : undefined
  const allDone = !next && jobs.length > 0 && !waiting

  const pkbMenu: ActionMenuItem[] = []
  if (canWrite && unified && hasItems) pkbMenu.push({ key: 'record', label: 'Catat Pengecekan atau Permintaan',
    onSelect: () => open({ action: 'unified_record' }), disabled: (status === 'received' || inspecting) && !context })
  if (canCheck && hasFindings) pkbMenu.push({ key: 'inspection', label: 'Perbarui Pengecekan', onSelect: () => open({ action: 'inspection' }) })
  const short = (text: string) => text.length > 36 ? text.slice(0, 35) + '…' : text
  for (const job of jobs) {
    const { estimate, step } = plan(job)
    const mutable = canWrite && job.status !== 'completed'
    pkbMenu.push({ key: `history-${job.id}`, label: `Riwayat: ${short(job.description)}`, onSelect: () => open({ action: 'history', job }) })
    if (mutable && job.startBlock !== 'approval_required' && loadMechanics && step !== 'assign') {
      pkbMenu.push({ key: `assign-${job.id}`, label: `Atur Mekanik: ${short(job.description)}`, onSelect: () => open({ action: 'assign_job', job }) })
    }
    if (mutable && job.status === 'in_progress' && job.mechanicsReady) {
      pkbMenu.push({ key: `progress-${job.id}`, label: `Catat Progres: ${short(job.description)}`, onSelect: () => open({ action: 'progress', job }) })
    }
    if (estimate && canQuote && job.status !== 'completed' && !estimate.legacy_quote && estimate.quotes.length > 0 && step !== 'revise') {
      pkbMenu.push({ key: `revise-${job.id}`, label: 'Revisi Penawaran PKB', onSelect: () => flow.open({ action: 'quote', job: estimate }) })
    }
  }
  const seen = new Set<string>()
  const menuItems = pkbMenu.filter(({ key }) => key.startsWith('revise-') ? !seen.has('revise') && !!seen.add('revise') : true)

  function renderJob(job: ServiceJob) {
    const { stage, step } = plan(job)
    const inline = step && jobSteps.includes(step) ? step : null
    const mutable = canWrite && job.status !== 'completed'
    const work = stage === 'in_progress' ? workState(job) : null
    const manual = manualStates.get(job.id)
    const canSetState = Boolean(work && mutable && manual)
    const mechanics = job.mechanics.map(({ name, active }) => active ? name : `${name} (nonaktif)`).join(', ')
    return <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <h3 className="min-w-0 flex-1 basis-48 wrap-anywhere whitespace-pre-wrap font-semibold">{job.description}</h3>
        <StatusBadge tone={work ? workStateTones[work.state] : stageTones[stage]}>
          {work ? workStateLabels[work.state] : stageLabels[stage]}</StatusBadge>
      </div>
      {work?.note && <p className="job-work-note wrap-anywhere">{work.note}
        {work.automatic ? ' (otomatis)' : manual?.updatedBy ? ` · ${manual.updatedBy}` : ''}</p>}
      {plansByJob.has(job.id) && <PlanSummary plan={plansByJob.get(job.id)!} />}
      <p className="subheading wrap-anywhere">{mechanics ? `Mekanik ${mechanics} · ` : ''}Dicatat {jobTime(job.createdAt)}
        {job.startedAt && ` · Mulai ${jobTime(job.startedAt)}`}
        {job.completedAt && ` · Selesai ${jobTime(job.completedAt)}`}</p>
      {(inline || canSetState || (mutable && job.descriptionEditable)) && <div className="flex min-w-0 flex-wrap gap-2">
        {inline && <Button className="min-h-11 min-w-0 grow sm:grow-0" variant="primary"
          onClick={() => runStep(job, inline)}>{stepLabels[inline]}</Button>}
        {canSetState && <Button className="min-h-11 min-w-0 grow sm:grow-0" variant="light"
          onClick={() => { setNotice(''); setStateJob(job) }}>Ubah Status</Button>}
        {mutable && job.descriptionEditable && <Button variant="light" onClick={() => open({ action: 'edit_job', job })}>Edit</Button>}
      </div>}
    </div>
  }

  const estimateJobs = (flow.context?.jobs ?? []).filter((estimate) => estimate.quotes.length > 0 ||
    estimate.issues.length > 0 || Boolean(estimate.non_stock_items?.length) || estimate.legacy_quote)
  const addJob = canWrite && !pendingInspection
    ? <Button variant="light" onClick={() => open(unified ? { action: 'unified_record' } : { action: 'create' })}
      disabled={unified && (status === 'received' || inspecting) && !context}>
      {phase === 'work' ? 'Tambah Pekerjaan / Sparepart' : 'Tambah Pekerjaan'}</Button> : undefined

  const custodyPending = Boolean(pkb.handoverRequested && !context?.custody) || context?.custody?.status === 'left'
  const hasHistory = recordCount > 0 || inspectionResult.status === 'error' || !!inspection || !!context?.mechanics.length

  const complaint = <section aria-label="Keluhan pelanggan" className="card complaint-card grid min-w-0 gap-2 p-4 min-[701px]:p-5">
      <h2 className="text-sm font-bold uppercase tracking-wide text-brand">Keluhan pelanggan</h2>
      <p className="complaint-text wrap-anywhere whitespace-pre-wrap">{pkb.complaint || 'Belum ada keluhan tercatat.'}</p>
      <p className="field-hint">Dasar dari daftar pekerjaan di bawah, baik permintaan pelanggan maupun rekomendasi mekanik.</p>
    </section>
  const inspectionPdf = unified && unifiedData && plans.some(({ source }) => source === 'inspection')
    ? <InspectionPdfButton pkb={pkb} plans={plans} records={unifiedData.records} api={unified} /> : undefined
  const jobsAction = addJob && inspectionPdf ? <div className="flex min-w-0 flex-wrap gap-2">{inspectionPdf}{addJob}</div>
    : addJob ?? inspectionPdf
  const jobsSection = <DetailSection title={phase === 'work' ? 'Pengerjaan' : 'Pekerjaan'} action={jobsAction}>
      {result.status === 'loading' && <LoadingState label="Memuat pekerjaan servis…" />}
      {result.status === 'error' && <ErrorState title="Data servis gagal dimuat" description={result.description} onRetry={retry} />}
      {data && (jobs.length ? <>
        {!unified && !pkbStockIssueEnabled && jobs.some(({ startBlock }) => startBlock === 'approval_required') &&
          <p className="field-hint">Estimasi dan persetujuan per item belum tersedia di DJM. Pengerjaan menunggu persetujuan pelanggan.</p>}
        <ul className="grid min-w-0 gap-2" aria-label="Daftar pekerjaan" role="list">
          {jobs.map((job) => <li key={job.id} className="min-w-0">
            <Card className={`min-w-0 p-3 ${next?.jobId === job.id || job.status === 'in_progress' ? 'border-brand' : ''}`}>{renderJob(job)}</Card>
          </li>)}
        </ul>
      </> : <EmptyState icon={ClipboardList} title="Belum ada pekerjaan."
        description={canWrite ? 'Mulai dari Langkah Berikutnya di atas.' : undefined} />)}
      {data && <JobPages offset={offset} hasMore={data.hasMore} change={setOffset} />}
      {phase === 'work' && canWrite && <p className="field-hint">Ada sparepart mendesak yang perlu diganti? Tambahkan sebagai
        pekerjaan tambahan. Penawarannya dibuat dan disetujui pelanggan tanpa menghentikan pekerjaan yang sedang berjalan.</p>}
    </DetailSection>
  const quoteBill = <QuoteBill pkb={pkb} flow={flow} jobs={estimateJobs}>
    {(estimate) => <EstimateJobDetails job={estimate} flow={flow} pkbNumber={pkb.number} actionsOnly />}
  </QuoteBill>
  const pdfButton = quotedJobs.length > 0 ? <QuotePdfButton pkb={pkb} jobs={quotedJobs} /> : undefined
  // Saat pengerjaan, penawaran yang sudah diputuskan dilipat; penawaran tambahan yang masih terbuka tetap tampil.
  const billOn = finalBillEnabled && Boolean(flow.api) && phase === 'done'
  const quoteCollapsed = ((phase === 'work' || phase === 'approved') && !openQuote) || billOn
  const quoteSection = estimateJobs.length === 0 ? null : quoteCollapsed
    ? <Accordion title={billOn ? 'Penawaran' : 'Penawaran Disetujui'} summary={`${quotedJobs.length} pekerjaan`}>
      {pdfButton}{quoteBill}
    </Accordion>
    : <DetailSection title={phase === 'done' ? 'Ringkasan Penawaran' : 'Penawaran'} action={pdfButton}>
      {quoteBill}
    </DetailSection>
  const sections: Record<'complaint' | 'jobs' | 'quote' | 'bill', ReactNode> = {
    complaint, jobs: jobsSection,
    quote: quoteSection,
    bill: billOn ? <DetailSection title="Tagihan Aktual"><FinalBillSection pkb={pkb} flow={flow} revision={estimationRevision} /></DetailSection> : null,
  }
  const order: Record<PkbPhase, readonly (keyof typeof sections)[]> = {
    intake: ['complaint', 'jobs', 'quote'], checking: ['complaint', 'jobs', 'quote'],
    quote: ['quote', 'jobs', 'complaint'], approved: ['jobs', 'quote', 'complaint'],
    work: openQuote ? ['jobs', 'quote', 'complaint'] : ['jobs', 'complaint', 'quote'], done: ['bill', 'quote', 'jobs', 'complaint'],
  }
  const focusKey = billOn ? 'bill' : phase === 'quote' || phase === 'done' ? 'quote' : 'jobs'

  const quoting = flow.selected?.action === 'quote'
  return <>
    <div hidden={quoting}>
    <PkbProgress phase={phase} />
    <div className="pkb-layout">
    <div className="pkb-main" data-phase={phase}>
    <section aria-labelledby={nextTitleId} className="card next-card grid min-w-0 gap-3 border-s-4 border-s-brand p-4 min-[701px]:p-5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={nextTitleId} className="font-bold">Langkah Berikutnya</h2>
        <StatusBadge tone={phase === 'done' ? 'green' : 'blue'}>{phaseTitles[phase]}</StatusBadge>
      </div>
      <p className="subheading wrap-anywhere">{[pkb.plate, pkb.vehicle, pkb.customer].filter(Boolean).join(' · ')}</p>
      <p ref={noticeRef} tabIndex={-1} role="status" className={notice || flow.notice ? 'field-hint wrap-anywhere' : 'sr-only'}>
        {notice || flow.notice}
      </p>
      {canWrite && cardSteps.length > 0 && <div className="grid min-w-0 gap-1">
        {jobs.length > 1 && <p className="font-semibold">{doneCount} dari {jobs.length} pekerjaan selesai</p>}
        {[...running].map(([label, names]) => <p key={label} className="wrap-anywhere">{label}: {names.join(', ')}.</p>)}
      </div>}
      {next ? <>
        <p className="wrap-anywhere text-muted">{next.hint}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button className="min-h-11 min-w-0 grow sm:grow-0" disabled={next.disabled} onClick={next.onClick}>{next.label}</Button>
          <ActionMenu items={menuItems} />
        </div>
      </> : <>
        <p className="wrap-anywhere text-muted">
          {!canWrite ? 'Anda hanya bisa melihat PKB ini.'
            : cardSteps.length > 0 ? 'Mulai dan selesaikan tiap pekerjaan dari daftar pekerjaan, satu per satu atau bersamaan.'
            : allDone ? 'Semua pekerjaan sudah selesai.'
              : waiting ? stageHints[waiting] || 'Menunggu langkah berikutnya.'
                : pendingInspection ? 'Pemeriksa sudah tercatat. Lanjutkan dengan menyimpan hasil pengecekan.'
                  : 'Belum ada langkah yang perlu dikerjakan.'}
        </p>
        {pkbMenu.length > 0 && <div><ActionMenu items={menuItems} /></div>}
      </>}
      {flow.api && flow.result.status === 'loading' && <LoadingState label="Memuat penawaran dan stok…" />}
      {flow.api && flow.result.status === 'error' &&
        <ErrorState title="Penawaran dan stok gagal dimuat" description={flow.result.description} onRetry={flow.retry} />}
    </section>
    {order[phase].map((key) => sections[key] && <div key={key} className="pkb-phase-section"
      data-focus={key === focusKey && sections[key] ? 'true' : undefined}>{sections[key]}</div>)}
    </div>
    <aside className="pkb-rail" aria-label="Ringkasan PKB">
    {customerSection}
    {finalBillEnabled && <DeferredCard flow={flow} pkbId={pkbId} />}
    <DetailSection title="Informasi kendaraan masuk">
      {vehicleInfo}
    </DetailSection>
    <Accordion title="Penitipan Kendaraan" attention={custodyPending}
      badge={context?.custody ? <StatusBadge tone={context.custody.status === 'left' ? 'blue' : 'neutral'}>
        {custodyLabels[context.custody.status]}</StatusBadge> : undefined}>
      {__DJM_VEHICLE_OVERNIGHT_API_ENABLED__ && api.overnight
        ? <OvernightPlan api={api.overnight} pkb={pkb} getCustomer={getCustomer}
            custodyVersion={context?.custody?.version ?? 0} refreshCustody={retryContext} />
        : <OvernightPlanUnavailable />}
      {pkb.handoverRequested && <p className="subheading">Permintaan titipan tercatat saat penerimaan.</p>}
      {contextResult.status === 'loading' && <LoadingState label="Memuat keberadaan kendaraan…" />}
      {contextResult.status === 'error' &&
        <ErrorState title="Data penitipan gagal dimuat" description={contextResult.description} onRetry={retryContext} />}
      <VehicleCustodySection api={api} pkbId={pkbId} data={context} revision={retryContext}
        guided={!!api.overnight?.saveCustodyPlan} />
    </Accordion>
    {hasHistory && <Accordion title="Riwayat" summary={recordCount ? `${recordCount} catatan` : undefined}>
      {inspectionResult.status === 'loading' && <LoadingState label="Memuat hasil pemeriksaan…" />}
      {inspectionResult.status === 'error' &&
        <ErrorState title="Hasil pemeriksaan gagal dimuat" description={inspectionResult.description} onRetry={retryInspections} />}
      {inspections?.items.map((item) => <Card key={item.id} className="grid min-w-0 gap-1 wrap-anywhere p-3">
        <p className="whitespace-pre-wrap">{item.findings}</p>
        <p className="subheading">{[item.actor, jobTime(item.occurredAt)].filter(Boolean).join(' · ')}</p>
        {mechanicNames(item.mechanics, item.mechanic) &&
          <p className="subheading">Mekanik pemeriksa {mechanicNames(item.mechanics, item.mechanic)}</p>}
      </Card>)}
      {inspections && <JobPages offset={inspectionOffset} hasMore={inspections.hasMore} change={setInspectionOffset} />}
      {unifiedData?.records.map((entry) => <SavedWorkshopRecord key={entry.id} entry={entry}
        renderItem={(item) => <>
          <p className="whitespace-pre-wrap">{item.description}</p>
          {plansByJob.has(item.id) && <PlanSummary plan={plansByJob.get(item.id)!} />}
        </>}
        openPhoto={(photoId, label) => open({ action: 'photo', photoId, label })} />)}
      {unifiedData && <JobPages offset={inspectionOffset} hasMore={unifiedData.recordsHasMore} change={setInspectionOffset} />}
      <InspectionMechanicHistory inspection={inspection} records={recordedInspectors} />
      {!!context?.mechanics.length && <MechanicSummary mechanics={context.mechanics} />}
    </Accordion>}
    </aside>
    </div>
    </div>
    {dialog?.action === 'history' && <JobHistory api={api} pkbId={pkbId} job={dialog.job} onDismiss={() => setDialog(null)} />}
    {dialog?.action === 'photo' && unified && <WorkshopPhoto api={unified} pkbId={pkbId} photoId={dialog.photoId}
      label={dialog.label} onDismiss={() => setDialog(null)} />}
    {dialog?.action === 'unified_record' && unified && planApi && <WorkshopPlanForm api={planApi} pkbId={pkbId}
      inspection={inspection ?? null} allowInspection={Boolean(context && (status === 'received' || inspecting))}
      load={loadMechanics} onDismiss={() => setDialog(null)} onRefresh={status === 'received' ? onRefreshPkb : refresh}
      onSaved={(source) => {
        if (source === 'inspection' && status === 'received') onRefreshPkb()
        else {
          setNotice(source === 'inspection' ? 'Hasil pengecekan disimpan.' : 'Permintaan pelanggan disimpan.')
          refresh()
        }
      }} />}
    {dialog?.action === 'unified_record' && unified && !planApi && <UnifiedWorkshopForm api={unified} pkbId={pkbId}
      inspection={inspection ?? null} allowInspection={Boolean(context && (status === 'received' || inspecting))}
      load={loadMechanics} onDismiss={() => setDialog(null)} onRefresh={status === 'received' ? onRefreshPkb : refresh}
      onSaved={(source) => {
        if (source === 'inspection' && status === 'received') onRefreshPkb()
        else {
          setNotice(source === 'inspection' ? 'Hasil pengecekan disimpan.' : 'Permintaan pelanggan disimpan.')
          refresh()
        }
      }} />}
    {dialog?.action === 'inspection' && loadMechanics && <InspectionFindingsForm api={api} pkbId={pkbId}
      inspection={inspection ?? null} allowCorrection={hasFindings} load={loadMechanics}
      onDismiss={() => setDialog(null)} onRefresh={status === 'received' ? onRefreshPkb : refresh}
      onSaved={(recorded) => {
        if (status === 'received') onRefreshPkb()
        else {
          setNotice(recorded ? 'Hasil pengecekan disimpan.' : 'Mekanik pemeriksa diperbarui.')
          refresh()
        }
      }} />}
    {dialog && dialog.action !== 'history' && dialog.action !== 'photo' && dialog.action !== 'inspection' &&
      dialog.action !== 'unified_record' && <ServiceJobForm api={api} pkbId={pkbId}
      selection={dialog} load={loadMechanics} onDismiss={() => setDialog(null)} onRefresh={onRefreshPkb} onSaved={() => {
        setNotice(`${savedLabels[dialog.action]}.`)
        refresh()
      }} />}
    {stateJob && <JobWorkStateForm api={api} pkbId={pkbId} job={stateJob} current={manualStates.get(stateJob.id)}
      onDismiss={() => setStateJob(null)} onRefresh={() => { setStateJob(null); onRefreshPkb(); refresh() }}
      onSaved={(state) => {
        setStateJob(null)
        setNotice(`Status pekerjaan: ${workStateLabels[state]}.`)
        onRefreshPkb()
        refresh()
      }} />}
    <EstimateDialogs flow={flow} pkb={pkb} />
  </>
}
