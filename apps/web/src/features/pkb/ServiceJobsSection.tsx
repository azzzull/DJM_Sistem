import { useCallback, useEffect, useRef, useState } from 'react'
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
import { ServiceJobForm } from './ServiceJobForm'
import type { ServiceFormAction } from './ServiceJobForm'
import { dutyLabels, jobActionLabels, jobPageSize, jobStatusLabels } from './serviceJobsApi'
import type { ServiceJob, ServiceJobsApi, WorkshopContext, WorkshopRecord, WorkshopRecordApi } from './serviceJobsApi'
import { UnifiedWorkshopForm } from './UnifiedWorkshopForm'
import { useRead } from './useRead'
import { pkbStatusLabels } from './pkbApi'
import type { PkbDetail } from './pkbApi'
import { VehicleCustodySection } from './VehicleCustodySection'

declare const __DJM_VEHICLE_OVERNIGHT_API_ENABLED__: boolean

type Dialog = ServiceFormAction | { action: 'inspection' } | { action: 'unified_record' } |
  { action: 'history'; job: ServiceJob } | { action: 'photo'; photoId: string; label: string }
const badgeTone = { planned: 'neutral', in_progress: 'blue', completed: 'green' } as const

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
  return <DetailSection title="Ringkasan Servis">
    <details className="grid min-w-0 gap-2">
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
  </DetailSection>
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

export function ServiceJobsSection({ pkb, api, vehicleInfo, getCustomer, loadMechanics, onRefreshPkb }: {
  pkb: PkbDetail; api: ServiceJobsApi; vehicleInfo: ReactNode; getCustomer?: ContextualApi['getCustomer']
  loadMechanics?: LoadActiveMechanics; onRefreshPkb: () => void
}) {
  const { id: pkbId, status } = pkb
  const [offset, setOffset] = useState(0)
  const [inspectionOffset, setInspectionOffset] = useState(0)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState('')
  const noticeRef = useRef<HTMLParagraphElement>(null)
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
  const readContext = useCallback((signal: AbortSignal) => api.context(pkbId, 0, signal), [api, pkbId])
  const { result: contextResult, retry: retryContext } = useRead(readContext)
  const context = contextResult.status === 'ready' ? contextResult.data : null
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
  const proposals = data?.items.filter((job) => job.startBlock === 'approval_required') ?? []
  const groupedJobs = new Set(unifiedData?.records.flatMap((entry) => entry.items.map(({ id }) => id)))
  const separateProposals = proposals.filter(({ id }) => !groupedJobs.has(id))
  const work = data?.items.filter((job) => job.startBlock !== 'approval_required') ?? []
  const hasItems = offset > 0 || !!data?.items.length
  const inspecting = status === 'diagnosing'
  const hasFindings = inspectionOffset > 0 || !!inspections?.items.length ||
    !!unifiedData?.records.some((entry) => entry.source !== 'direct_request')
  const pendingInspection = inspecting && !hasFindings
  const showPropose = Boolean(!unified && data?.canWrite && !pendingInspection)
  const canCheck = Boolean(!unified && data?.canWrite && loadMechanics && context && (status === 'received' || inspecting))

  useEffect(() => { if (notice) noticeRef.current?.focus() }, [notice])

  function open(next: Dialog) {
    setNotice('')
    setDialog(next)
  }
  function refresh() {
    setDialog(null)
    setOffset(0)
    setInspectionOffset(0)
    retry()
    retryInspections()
    retryContext()
  }

  function renderJob(job: ServiceJob) {
        const mutable = data?.canWrite && job.status !== 'completed'
        const proposal = job.startBlock === 'approval_required'
        return <div className="grid min-w-0 gap-2">
              <div className="flex min-w-0 flex-wrap items-start gap-2">
                <h3 className="min-w-0 flex-1 basis-48 wrap-anywhere whitespace-pre-wrap font-semibold">{job.description}</h3>
                <StatusBadge tone={badgeTone[job.status]}>{job.status === 'planned' && !proposal
                  ? 'Disetujui' : jobStatusLabels[job.status]}</StatusBadge>
              </div>
              {unified && proposal && <p className="field-hint">Menunggu estimasi dan persetujuan pelanggan.</p>}
              <p className="subheading wrap-anywhere">Dicatat {jobTime(job.createdAt)}
                {job.startedAt && ` · Mulai ${jobTime(job.startedAt)}`}
                {job.completedAt && ` · Selesai ${jobTime(job.completedAt)}`}</p>
              {job.mechanics.length ? <ul className="grid min-w-0 gap-1" aria-label="Mekanik pekerjaan" role="list">
                {job.mechanics.map((mechanic) => <li key={mechanic.id} className="min-w-0">
                  <div className="flex flex-wrap items-start gap-2">
                    <MechanicCardInfo mechanic={mechanic} />
                    {!mechanic.active && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
                  </div>
                </li>)}
              </ul> : !proposal && <p className="subheading">Belum ada mekanik pekerjaan.</p>}
              {mutable && (job.startBlock === 'mechanic_required' || (job.status === 'in_progress' && !job.mechanicsReady)) &&
                <p className="field-hint wrap-anywhere">Pilih mekanik aktif pada pekerjaan ini untuk melanjutkan.</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="text" onClick={() => open({ action: 'history', job })}>Lihat Riwayat</Button>
                {mutable && job.descriptionEditable &&
                  <Button variant="text" onClick={() => open({ action: 'edit_job', job })}>Edit Rekomendasi</Button>}
                {mutable && !proposal && loadMechanics &&
                  <Button variant="ghost" onClick={() => open({ action: 'assign_job', job })}>Atur Mekanik Pekerjaan</Button>}
                {mutable && job.status === 'planned' && !job.startBlock &&
                  <Button onClick={() => open({ action: 'start', job })}>Mulai Pengerjaan</Button>}
                {mutable && job.status === 'in_progress' && job.mechanicsReady && <>
                  <Button variant="ghost" onClick={() => open({ action: 'progress', job })}>Catat Progres</Button>
                  <Button variant="ghost" onClick={() => open({ action: 'complete', job })}>Selesaikan Pekerjaan</Button>
                </>}
              </div>
        </div>
  }

  function renderJobs(items: ServiceJob[], label: string) {
    return <ul className="grid min-w-0 gap-2" aria-label={label} role="list">
      {items.map((job) => <li key={job.id} className="min-w-0">
        <Card className="min-w-0 p-3">{renderJob(job)}</Card>
      </li>)}
    </ul>
  }

  return <>
    <DetailSection title="Informasi kendaraan masuk">
      {vehicleInfo}
    </DetailSection>
    <DetailSection title="Tahap Servis" action={<StatusBadge tone="blue">
      {inspecting ? 'Pengecekan' : pkbStatusLabels[status]}
    </StatusBadge>}>
      <p ref={noticeRef} tabIndex={-1} role="status" className={notice ? 'field-hint wrap-anywhere' : 'sr-only'}>{notice}</p>
      {unified && data?.canWrite && <Button className="justify-self-start"
        disabled={(status === 'received' || inspecting) && !context} onClick={() => open({ action: 'unified_record' })}>
        Record Pengecekan
      </Button>}
      {!unified && data?.canWrite && <div className="grid min-w-0 gap-2">
        {status === 'received' && !hasItems &&
          <p>Lakukan pengecekan jika keluhan perlu ditelusuri. Untuk permintaan yang sudah jelas, langsung tambahkan rekomendasi pekerjaan.</p>}
        {inspecting && inspection && pendingInspection && <p>Pemeriksa sudah tercatat. Lanjutkan dengan menyimpan hasil pengecekan.</p>}
        {inspecting && hasFindings && !hasItems && <p>Tinjau hasil pengecekan, lalu tambahkan rekomendasi pekerjaan sesuai temuan.</p>}
        <div className="flex flex-wrap items-center gap-2">
          {canCheck && !hasFindings && <Button variant={pendingInspection ? 'primary' : 'ghost'}
            onClick={() => open({ action: 'inspection' })}>{inspection ? 'Lanjutkan Pengecekan' : 'Lakukan Pengecekan'}</Button>}
          {showPropose && !hasItems && <Button onClick={() => open({ action: 'create' })}>Tambah Rekomendasi</Button>}
        </div>
      </div>}
    </DetailSection>
    <DetailSection title="Penitipan Kendaraan">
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
    </DetailSection>
    {(inspection || hasFindings || inspectionResult.status === 'error' || !!unifiedData?.records.length) &&
      <DetailSection title={unified ? 'Catatan Pengecekan dan Permintaan' : 'Hasil Pengecekan'}
      action={canCheck && hasFindings &&
        <Button variant="ghost" onClick={() => open({ action: 'inspection' })}>Perbarui Pengecekan</Button>}>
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
        renderItem={(item) => {
          const proposal = proposals.find(({ id }) => id === item.id)
          return proposal ? renderJob(proposal) : <>
            <p className="whitespace-pre-wrap">{item.description}</p>
            {item.needsEstimate && <p className="field-hint">Menunggu estimasi dan persetujuan pelanggan.</p>}
          </>
        }} openPhoto={(photoId, label) => open({ action: 'photo', photoId, label })} />)}
      {unifiedData && <JobPages offset={inspectionOffset} hasMore={unifiedData.recordsHasMore} change={setInspectionOffset} />}
      <InspectionMechanicHistory inspection={inspection} records={recordedInspectors} />
    </DetailSection>}
    {(!unifiedData || separateProposals.length > 0 || data?.hasMore || offset > 0 || !groupedJobs.size) &&
      <DetailSection title="Rekomendasi Pekerjaan" action={showPropose && hasItems &&
      <Button variant="ghost" onClick={() => open({ action: 'create' })}>Tambah Rekomendasi</Button>}>
      {result.status === 'loading' && <LoadingState label="Memuat rekomendasi dan pengerjaan servis…" />}
      {result.status === 'error' && <ErrorState title="Data servis gagal dimuat" description={result.description} onRetry={retry} />}
      {data && (separateProposals.length ? <>
        {!unified && <p className="field-hint">Estimasi dan persetujuan per item belum tersedia di DJM. Pengerjaan menunggu persetujuan pelanggan.</p>}
        {renderJobs(separateProposals, 'Daftar rekomendasi pekerjaan')}
      </> : !work.length && !groupedJobs.size && <EmptyState icon={ClipboardList} title="Belum ada rekomendasi pekerjaan." />)}
      {data && <JobPages offset={offset} hasMore={data.hasMore} change={setOffset} />}
    </DetailSection>}
    {work.length > 0 && <DetailSection title="Pengerjaan Servis">{renderJobs(work, 'Daftar pengerjaan servis')}</DetailSection>}
    {!!context?.mechanics.length && <MechanicSummary mechanics={context.mechanics} />}
    {dialog?.action === 'history' && <JobHistory api={api} pkbId={pkbId} job={dialog.job} onDismiss={() => setDialog(null)} />}
    {dialog?.action === 'photo' && unified && <WorkshopPhoto api={unified} pkbId={pkbId} photoId={dialog.photoId}
      label={dialog.label} onDismiss={() => setDialog(null)} />}
    {dialog?.action === 'unified_record' && unified && <UnifiedWorkshopForm api={unified} pkbId={pkbId}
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
  </>
}
