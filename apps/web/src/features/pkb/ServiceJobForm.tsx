import { useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { Button, FormField } from '../../shared/ui/primitives'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics, MechanicOption } from '../mechanics/mechanicApi'
import type { ServiceJob, ServiceJobsApi } from './serviceJobsApi'
import { useCommand } from './useCommand'

import { saveFailure } from './workshopSaveFailure'
import type { WorkshopSaveFailure } from './workshopSaveFailure'

const titles = {
  create: 'Tambah Rekomendasi', edit_job: 'Edit Rekomendasi', assign_job: 'Atur Mekanik Pekerjaan',
  start: 'Mulai Pengerjaan', progress: 'Catat Progres',
  complete: 'Selesaikan Pekerjaan',
} as const

type JobAction = 'edit_job' | 'assign_job' | 'start' | 'progress' | 'complete'
export type ServiceFormAction =
  | { action: 'create' }
  | { action: JobAction; job: ServiceJob }

export function ServiceJobForm({ api, pkbId, selection, load, onDismiss, onRefresh, onSaved }: {
  api: ServiceJobsApi; pkbId: string; selection: ServiceFormAction; load?: LoadActiveMechanics
  onDismiss: () => void; onRefresh: () => void; onSaved: () => void
}) {
  const { action } = selection
  const job = 'job' in selection ? selection.job : null
  const assigned = job?.mechanics ?? []
  const [mechanics, setMechanics] = useState<MechanicOption[]>(() => [...assigned])
  const describing = action === 'create' || action === 'edit_job'
  const picking = action === 'assign_job'
  const mandatory = job?.status === 'in_progress'
  const [value, setValue] = useState(action === 'edit_job' ? job?.description ?? '' : '')
  const [requestKey] = useState(() => crypto.randomUUID())
  const [failure, setFailure] = useState<WorkshopSaveFailure | null>(null)
  const firstField = useRef<HTMLTextAreaElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const form = useId()
  const command = useCommand()
  const locked = command.pending || (failure !== null && failure.next !== 'edit')
  const canSubmit = !command.pending && failure?.next !== 'close' && failure?.next !== 'refresh' &&
    (picking ? !!load && (!mandatory || mechanics.length > 0) && mechanics.every((item) => item.active !== false)
      : action === 'start' || !!value.trim())
  const label = describing ? 'Deskripsi rekomendasi'
    : action === 'complete' ? 'Catatan penyelesaian' : 'Catatan progres'

  async function save(signal: AbortSignal) {
    const text = value.trim()
    const mechanicIds = mechanics.map(({ id }) => id)
    switch (selection.action) {
      case 'assign_job':
        return api.saveTask(pkbId, requestKey, { action: selection.action, target: selection.job, mechanicIds }, signal)
      case 'edit_job':
        return api.saveTask(pkbId, requestKey, { action: selection.action, target: selection.job, text }, signal)
      case 'create':
        return api.save(pkbId, requestKey, { action: selection.action, description: text }, signal)
      case 'start':
        return api.save(pkbId, requestKey, { action: selection.action, job: selection.job }, signal)
      case 'progress':
      case 'complete':
        return api.save(pkbId, requestKey, { action: selection.action, job: selection.job, note: text }, signal)
    }
  }

  return <DialogShell open title={titles[action]} layout={action === 'start' ? 'popup' : 'compact'}
    initialFocusRef={picking || action === 'start' ? cancel : firstField}
    onDismiss={failure?.next === 'retry' ? onRefresh : onDismiss} allowClose={() => !command.pending} footer={<>
      <Button ref={cancel} variant="ghost" disabled={command.pending} onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
      }}>{failure?.next === 'close' ? 'Tutup' : 'Batal'}</Button>
      {failure?.next === 'refresh' ? <Button onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
        onRefresh()
      }}>Muat ulang</Button> : <Button type="submit" form={form} disabled={!canSubmit}>
        {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba lagi' : action === 'start' ? 'Mulai' : 'Simpan'}
      </Button>}
    </>}>
    <form id={form} method="post" className="grid min-w-0 gap-3" aria-busy={command.pending} onKeyDown={(event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.name === 'mechanic_id')
        event.preventDefault()
    }} onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      const dialog = event.currentTarget.closest('dialog')
      setFailure(null)
      void command.execute(save, () => {
        dialog?.close()
        onSaved()
      }, (error) => setFailure(saveFailure(error)))
    }}>
      {job && !describing && <p className="wrap-anywhere">{job.description}</p>}
      {picking ? <MechanicPicker load={load} assigned={assigned} value={mechanics} onChange={setMechanics} disabled={locked} />
        : action === 'start' ? <p className="subheading">Mulai pekerjaan ini?</p>
        : <FormField label={label} required>
          {(props) => <textarea {...props} className="field-control" rows={describing ? 3 : 4}
            ref={firstField} required maxLength={describing ? 500 : 3000}
            value={value} readOnly={locked} onChange={(event) => setValue(event.target.value)} />}
        </FormField>}
      {failure && <p role="alert" className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}
