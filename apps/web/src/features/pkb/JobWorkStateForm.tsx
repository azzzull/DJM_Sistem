import { useEffect, useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { Button, FormField } from '../../shared/ui/primitives'
import { workStateLabels } from './jobWorkState'
import { workStates } from './serviceJobsApi'
import type { ServiceJob, ServiceJobsApi, WorkState } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { saveFailure } from './workshopSaveFailure'
import type { WorkshopSaveFailure } from './workshopSaveFailure'

const hints: Record<WorkState, string> = {
  working: 'Mekanik sedang mengerjakan pekerjaan ini.',
  waiting_parts: 'Pekerjaan berhenti sampai sparepart datang. PKB ikut berstatus Menunggu sparepart.',
  waiting_customer: 'Ada temuan yang perlu persetujuan pelanggan sebelum dilanjutkan.',
  on_hold: 'Berhenti sementara karena alasan lain. Wajib isi catatan.',
}

/** Ubah status pengerjaan satu pekerjaan yang sedang dikerjakan. Sukses hanya setelah server mengonfirmasi. */
export function JobWorkStateForm({ api, pkbId, job, current, onDismiss, onRefresh, onSaved }: {
  api: ServiceJobsApi; pkbId: string; job: ServiceJob
  current: { state: WorkState; note: string | null; version: number } | undefined
  onDismiss: () => void; onRefresh: () => void; onSaved: (state: WorkState) => void
}) {
  const [state, setState] = useState<WorkState>(current?.state ?? 'working')
  const [note, setNote] = useState(current?.note ?? '')
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID())
  const [failure, setFailure] = useState<WorkshopSaveFailure | null>(null)
  const warning = useRef<HTMLParagraphElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const form = useId()
  const group = useId()
  const command = useCommand()
  const text = note.trim()
  const unchanged = state === (current?.state ?? 'working') && (state === 'working' || text === (current?.note ?? ''))
  const canSubmit = Boolean(current) && !command.pending && failure?.next !== 'close' && failure?.next !== 'refresh' && !unchanged &&
    (state !== 'on_hold' || text.length > 0)

  useEffect(() => { if (failure) warning.current?.focus() }, [failure])

  function change(next: () => void) {
    next()
    // Isian berubah setelah gagal: kirim sebagai permintaan baru.
    if (failure?.next === 'retry') setRequestKey(crypto.randomUUID())
    setFailure(null)
  }

  return <DialogShell open title="Ubah Status Pengerjaan" layout="compact" initialFocusRef={cancel}
    onDismiss={failure?.next === 'retry' ? onRefresh : onDismiss} allowClose={() => !command.pending} footer={<>
      <Button ref={cancel} variant="ghost" disabled={command.pending}
        onClick={(event) => event.currentTarget.closest('dialog')?.close()}>{failure?.next === 'close' ? 'Tutup' : 'Batal'}</Button>
      {failure?.next === 'refresh' ? <Button onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
        onRefresh()
      }}>Muat ulang</Button> : <Button type="submit" form={form} disabled={!canSubmit}>
        {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba lagi' : 'Simpan Status'}</Button>}
    </>}>
    <form id={form} method="post" className="grid min-w-0 gap-3" aria-busy={command.pending} onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit || !current) return
      const dialog = event.currentTarget.closest('dialog')
      setFailure(null)
      void command.execute((signal) => api.setWorkState(pkbId, requestKey, { id: job.id, version: current.version }, state,
        state === 'working' ? null : text || null, signal), () => {
        dialog?.close()
        onSaved(state)
      }, (error) => setFailure(saveFailure(error)))
    }}>
      <p className="wrap-anywhere font-semibold">{job.description}</p>
      <fieldset className="grid min-w-0 gap-2" disabled={command.pending}>
        <legend className="mb-1 text-sm font-semibold">Status</legend>
        <div role="radiogroup" aria-label="Status pengerjaan" className="flex min-w-0 flex-wrap gap-2">
          {workStates.map((option) => <label key={option} className="qs-radio">
            <input type="radio" name={group} checked={state === option} onChange={() => change(() => setState(option))} />
            {workStateLabels[option]}</label>)}
        </div>
        <p className="field-hint">{hints[state]}</p>
      </fieldset>
      {state !== 'working' && <FormField label="Catatan" required={state === 'on_hold'}
        hint={state === 'on_hold' ? 'Contoh: menunggu lift kosong, pelanggan minta ditunda.' : 'Opsional. Contoh: kampas dipesan, datang besok.'}>
        {(props) => <textarea {...props} className="field-control" rows={3} maxLength={500} value={note}
          required={state === 'on_hold'} readOnly={command.pending} onChange={(event) => {
            const value = event.target.value
            change(() => setNote(value))
          }} />}
      </FormField>}
      {!current && <p className="field-error">Status terbaru belum dimuat. Muat ulang PKB.</p>}
      {failure && <p role="alert" ref={warning} tabIndex={-1} className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}
