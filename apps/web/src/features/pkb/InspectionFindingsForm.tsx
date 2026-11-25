import { useId, useRef, useState } from 'react'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics, MechanicOption } from '../mechanics/mechanicApi'
import { DialogShell } from '../../shared/ui/DialogShell'
import { Button, FormField } from '../../shared/ui/primitives'
import type { ServiceJobsApi, WorkshopContext } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { saveFailure } from './workshopSaveFailure'
import type { WorkshopSaveFailure } from './workshopSaveFailure'

const optionalFields = [
  { name: 'parts', label: 'Dugaan komponen' },
  { name: 'repairs', label: 'Rekomendasi perbaikan' },
  { name: 'evidence', label: 'Rujukan bukti', hint: 'Opsional. Catat rujukan foto atau dokumen yang sudah ada.' },
] as const

export function InspectionFindingsForm({ api, pkbId, inspection, allowCorrection, load, onDismiss, onRefresh, onSaved }: {
  api: ServiceJobsApi; pkbId: string; inspection: WorkshopContext['inspection']; allowCorrection: boolean
  load: LoadActiveMechanics; onDismiss: () => void; onRefresh: () => void; onSaved: (recorded: boolean) => void
}) {
  const assigned = inspection?.mechanics ?? []
  const [mechanics, setMechanics] = useState<MechanicOption[]>(() => [...assigned])
  const [findings, setFindings] = useState('')
  const [notes, setNotes] = useState({ parts: '', repairs: '', evidence: '' })
  const [keys] = useState(() => ({ assignment: crypto.randomUUID(), findings: crypto.randomUUID() }))
  const [failure, setFailure] = useState<WorkshopSaveFailure | null>(null)
  const [assignmentSaved, setAssignmentSaved] = useState(false)
  const target = useRef(inspection ? { id: inspection.id, version: inspection.version } : null)
  const firstField = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const command = useCommand()
  const mechanicsChanged = assigned.length !== mechanics.length ||
    assigned.some(({ id }) => !mechanics.some((mechanic) => mechanic.id === id))
  const locked = command.pending || (failure !== null && failure.next !== 'edit')
  const canSubmit = !command.pending && failure?.next !== 'close' && failure?.next !== 'refresh'
  const text = [
    findings.trim(),
    ...optionalFields.filter(({ name }) => notes[name].trim()).map(({ name, label }) => `${label}: ${notes[name].trim()}`),
  ].filter(Boolean).join('\n\n')
  const correction = allowCorrection && mechanicsChanged && !text

  async function save(signal: AbortSignal) {
    if (!assignmentSaved && (!inspection || mechanicsChanged)) {
      const mechanicIds = mechanics.map(({ id }) => id)
      const result = await api.saveTask(pkbId, keys.assignment, target.current
        ? { action: 'edit_inspectors', target: target.current, mechanicIds }
        : { action: 'begin_inspection', mechanicIds }, signal)
      target.current = result
      setAssignmentSaved(true)
    }
    if (text && target.current) {
      await api.saveTask(pkbId, keys.findings, { action: 'record_inspection', target: target.current, text }, signal)
    }
    return Boolean(text)
  }

  return <DialogShell open title="Lakukan Pengecekan" layout="compact" initialFocusRef={firstField}
    onDismiss={assignmentSaved || failure?.next === 'retry' ? onRefresh : onDismiss}
    allowClose={() => !command.pending} footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={(event) => event.currentTarget.closest('dialog')?.close()}>
        {failure?.next === 'close' ? 'Tutup' : 'Batal'}
      </Button>
      {failure?.next === 'refresh' ? <Button onClick={onRefresh}>Muat Ulang</Button>
        : <Button type="submit" form={id} disabled={!canSubmit}>
          {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba Lagi' : correction
            ? 'Simpan Koreksi Pemeriksa' : 'Simpan Hasil Pengecekan'}
        </Button>}
    </>}>
    <form id={id} method="post" className="grid min-w-0 gap-3" aria-busy={command.pending} onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      if (!correction && !findings.trim()) {
        setFailure({ next: 'edit', message: 'Isi temuan pengecekan.' })
        firstField.current?.focus()
        return
      }
      if (!mechanics.length || mechanics.some(({ active }) => active === false)) {
        setFailure({ next: 'edit', message: 'Pilih setidaknya satu mekanik pemeriksa yang aktif.' })
        return
      }
      if (Array.from(text).length > 3000) {
        setFailure({ next: 'edit', message: 'Ringkas hasil pengecekan menjadi maksimal 3.000 karakter.' })
        return
      }
      setFailure(null)
      void command.execute(save, onSaved, (error) => setFailure(saveFailure(error)))
    }}>
      <FormField label="Temuan pengecekan" required={!correction}
        hint={allowCorrection ? 'Untuk koreksi pemeriksa saja, kosongkan bagian hasil pengecekan.' : undefined}>
        {(props) => <textarea {...props} className="field-control" rows={3} ref={firstField}
          required={!correction} maxLength={3000} value={findings} readOnly={locked}
          onChange={(event) => setFindings(event.target.value)} />}
      </FormField>
      {optionalFields.map(({ name, label, ...field }) => <FormField key={name} label={label}
        hint={'hint' in field ? field.hint : 'Opsional.'}>
        {(props) => <textarea {...props} className="field-control" rows={2} maxLength={3000}
          value={notes[name]} readOnly={locked} onChange={(event) => setNotes({ ...notes, [name]: event.target.value })} />}
      </FormField>)}
      <MechanicPicker label="Mekanik pemeriksa" load={load} assigned={assigned} value={mechanics}
        onChange={setMechanics} disabled={locked || assignmentSaved} />
      {failure && <p role="alert" className="field-error wrap-anywhere">
        {assignmentSaved && 'Pemeriksa sudah tersimpan. Hasil pengecekan belum terkonfirmasi. '}{failure.message}
      </p>}
    </form>
  </DialogShell>
}
