import { useCallback, useId, useRef, useState } from 'react'
import { DateTimePicker } from '../../shared/ui/DateTimePicker'
import { DialogShell } from '../../shared/ui/DialogShell'
import { SelectField } from '../../shared/ui/SelectField'
import { formatWorkshopTimestamp, workshopTimeZone } from '../../shared/ui/dateTime'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, Card, FormField, StatusBadge } from '../../shared/ui/primitives'
import { saveFailure } from './workshopSaveFailure'
import { custodyDate } from './overnightCustody'
import { custodyLabels, jobPageSize } from './serviceJobsApi'
import type { CustodyEvent, CustodyStatus, ServiceJobsApi, WorkshopContext } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { useRead } from './useRead'

function CustodyFields({ event }: { event: CustodyEvent }) {
  return <>
    {event.actualAt && <p className="subheading">{event.status === 'left' ? 'Ditinggal' : 'Diambil'} {formatWorkshopTimestamp(event.actualAt)}</p>}
    {event.expectedAt && <p className="subheading">Perkiraan selesai {formatWorkshopTimestamp(event.expectedAt)}</p>}
    {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
    <p className="subheading">Dicatat oleh {event.actor} · {formatWorkshopTimestamp(event.recordedAt)}</p>
  </>
}

function CustodyHistory({ api, pkbId, close }: { api: ServiceJobsApi; pkbId: string; close: () => void }) {
  const [offset, setOffset] = useState(0)
  const read = useCallback((signal: AbortSignal) => api.context(pkbId, offset, signal), [api, pkbId, offset])
  const { result, retry } = useRead(read)
  return <DialogShell title="Riwayat Keberadaan Kendaraan" open layout="compact" onDismiss={close}
    footer={<Button variant="ghost" onClick={(event) => event.currentTarget.closest('dialog')?.close()}>Tutup</Button>}>
    {result.status === 'loading' && <LoadingState label="Memuat riwayat kendaraan…" />}
    {result.status === 'error' && <ErrorState title="Riwayat gagal dimuat" description={result.description} onRetry={retry} />}
    {result.status === 'ready' && <div className="grid min-w-0 gap-2">
      <ol className="grid min-w-0 gap-2" aria-label="Perubahan keberadaan kendaraan" role="list">
        {result.data.custodyHistory.map((event) => <li key={event.version} className="min-w-0">
          <Card className="grid min-w-0 gap-1 wrap-anywhere p-3">
            <p className="font-semibold">{custodyLabels[event.status]}</p>
            <CustodyFields event={event} />
          </Card>
        </li>)}
      </ol>
      {(offset > 0 || result.data.custodyHasMore) && <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" disabled={offset === 0} onClick={() => setOffset(offset - jobPageSize)}>Sebelumnya</Button>
        <Button variant="ghost" disabled={!result.data.custodyHasMore} onClick={() => setOffset(offset + jobPageSize)}>Berikutnya</Button>
      </div>}
    </div>}
  </DialogShell>
}

function CustodyForm({ api, pkbId, current, close, refresh, saved }: {
  api: ServiceJobsApi; pkbId: string; current: CustodyEvent | null; close: () => void; refresh: () => void; saved: () => void
}) {
  const [status, setStatus] = useState<CustodyStatus>(current?.status ?? 'unknown')
  const [failure, setFailure] = useState<ReturnType<typeof saveFailure> | null>(null)
  const [key] = useState(() => crypto.randomUUID())
  const form = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  const command = useCommand()
  const locked = command.pending || (failure !== null && failure.next !== 'edit')
  const canSubmit = !command.pending && failure?.next !== 'close' && failure?.next !== 'refresh' && (!!current || status !== 'unknown')

  return <DialogShell title="Catat Keberadaan Aktual" open layout="compact" initialFocusRef={cancel}
    onDismiss={failure?.next === 'retry' ? refresh : close} allowClose={() => !command.pending} footer={<>
      <Button ref={cancel} variant="ghost" disabled={command.pending} onClick={(event) => event.currentTarget.closest('dialog')?.close()}>
        {failure?.next === 'close' ? 'Tutup' : 'Batal'}
      </Button>
      {failure?.next === 'refresh' ? <Button onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
        refresh()
      }}>Muat ulang</Button> : <Button type="submit" form={form} disabled={!canSubmit}>
        {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba lagi' : 'Simpan'}
      </Button>}
    </>}>
    <form id={form} method="post" aria-busy={command.pending} className="grid min-w-0 gap-3" onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      const source = new FormData(event.currentTarget)
      const actualAt = custodyDate(source, 'actual_at', current?.status === status ? current.actualAt : null)
      const expectedAt = custodyDate(source, 'expected_at', current?.expectedAt)
      if (actualAt === undefined || expectedAt === undefined) {
        setFailure({ next: 'edit', message: 'Pilih tanggal dan waktu yang valid.' })
        return
      }
      const reason = String(source.get('reason') ?? '').trim() || null
      const dialog = event.currentTarget.closest('dialog')
      setFailure(null)
      void command.execute((signal) => api.saveCustody(pkbId, key, current?.version ?? 0,
        { status, actualAt, expectedAt, reason }, signal), () => {
        dialog?.close()
        saved()
      }, (error) => setFailure(saveFailure(error)))
    }}>
      <FormField label="Keberadaan aktual" required>
        {(props) => <SelectField {...props} value={status} onValueChange={(value) => setStatus(value as CustodyStatus)}
          options={Object.entries(custodyLabels).map(([value, label]) => ({ value, label }))} disabled={locked} />}
      </FormField>
      <fieldset className="grid min-w-0 gap-3" inert={locked}>
        {status !== 'unknown' && <FormField label={status === 'left' ? 'Waktu ditinggal' : 'Waktu diambil'} hint="Opsional, waktu WIB.">
          {(props) => <DateTimePicker key={status} {...props} optional name="actual_at" timeZone={workshopTimeZone}
            initialValue={current?.status === status ? current.actualAt : null} />}
        </FormField>}
        {status === 'left' && <>
          <FormField label="Alasan ditinggal" hint="Opsional.">
            {(props) => <textarea {...props} className="field-control" name="reason" rows={2} maxLength={1000} defaultValue={current?.reason ?? ''} />}
          </FormField>
          <FormField label="Perkiraan selesai" hint="Opsional, waktu WIB.">
            {(props) => <DateTimePicker {...props} optional name="expected_at" timeZone={workshopTimeZone}
              initialValue={current?.expectedAt} />}
          </FormField>
        </>}
      </fieldset>
      {failure && <p role="alert" className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}

export function VehicleCustodySection({ api, pkbId, data, revision, guided = false }: {
  api: ServiceJobsApi; pkbId: string; data: WorkshopContext | null; revision: () => void; guided?: boolean
}) {
  const [dialog, setDialog] = useState<'edit' | 'history' | null>(null)
  const [notice, setNotice] = useState('')
  const close = () => setDialog(null)
  const refresh = () => { close(); revision() }
  if (!data) return null
  const legacyHistory = data.legacyHandover && <p className="subheading">
    Riwayat serah terima · Diterima {formatWorkshopTimestamp(data.legacyHandover.receivedAt)}
    {data.legacyHandover.releasedAt && ` · Diserahkan ${formatWorkshopTimestamp(data.legacyHandover.releasedAt)}`}
  </p>
  const history = data.custody && <div>
    <Button variant="text" onClick={() => setDialog('history')}>Lihat Riwayat Keberadaan</Button>
  </div>
  const historyDialog = dialog === 'history' &&
    <CustodyHistory api={api} pkbId={pkbId} close={close} />
  if (guided) return <div className="grid min-w-0 gap-2 wrap-anywhere">
    {data.custody && <>
      <div><StatusBadge tone={data.custody.status === 'left' ? 'blue' : 'neutral'}>
        {custodyLabels[data.custody.status]}
      </StatusBadge></div>
      <CustodyFields event={data.custody} />
    </>}
    {history}
    {legacyHistory}
    {historyDialog}
  </div>
  return <section aria-label="Keberadaan aktual" className="grid min-w-0 gap-2 wrap-anywhere">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h3 className="field-label">Keberadaan aktual</h3>
      <p role="status" className={notice ? 'field-hint' : 'sr-only'}>{notice}</p>
      <StatusBadge tone={data.custody?.status === 'left' ? 'blue' : 'neutral'}>
        {custodyLabels[data.custody?.status ?? 'unknown']}
      </StatusBadge>
      <Button variant="ghost" onClick={() => { setNotice(''); setDialog('edit') }}>
        {data.custody ? 'Perbarui Keberadaan' : 'Catat Titip atau Pengambilan'}
      </Button>
    </div>
    {data.custody && <CustodyFields event={data.custody} />}
    {history}
    {legacyHistory}
    {dialog === 'edit' && <CustodyForm api={api} pkbId={pkbId} current={data.custody} close={close}
      refresh={refresh} saved={() => { setNotice('Keberadaan kendaraan disimpan.'); refresh() }} />}
    {historyDialog}
  </section>
}
