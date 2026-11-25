import { useId, useRef, useState } from 'react'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics, MechanicOption } from '../mechanics/mechanicApi'
import { DialogShell } from '../../shared/ui/DialogShell'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { workshopRecordLimits } from './serviceJobsApi'
import type { WorkshopContext, WorkshopRecordApi, WorkshopRecordDraft, WorkshopRecordSource } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { prepareWorkshopPhoto, WorkshopPhotoError, workshopPhotoInputBytes, workshopPhotoTypes } from './workshopPhoto'
import { saveFailure } from './workshopSaveFailure'
import type { WorkshopSaveFailure } from './workshopSaveFailure'

export function UnifiedWorkshopForm({ api, pkbId, inspection, allowInspection, load, onDismiss, onRefresh, onSaved }: {
  api: WorkshopRecordApi; pkbId: string; inspection: WorkshopContext['inspection']; allowInspection: boolean
  load?: LoadActiveMechanics; onDismiss: () => void; onRefresh: () => void; onSaved: (source: WorkshopRecordSource) => void
}) {
  const inspectable = allowInspection && Boolean(load)
  const [source, setSource] = useState<WorkshopRecordSource>(inspectable ? 'inspection' : 'direct_request')
  const actual = source === 'inspection'
  const [mechanics, setMechanics] = useState<MechanicOption[]>(() => [...(inspection?.mechanics ?? [])])
  const [findings, setFindings] = useState('')
  const [suspect, setSuspect] = useState('')
  const [items, setItems] = useState(() => [{ id: crypto.randomUUID(), description: '' }])
  const [photos, setPhotos] = useState<{ id: string; file: File }[]>([])
  const [failure, setFailure] = useState<WorkshopSaveFailure | null>(null)
  const attempt = useRef<{ key: string; draft: WorkshopRecordDraft } | null>(null)
  const initialFocus = useRef<HTMLInputElement>(null)
  const recommendation = useRef<HTMLDivElement>(null)
  const id = useId()
  const command = useCommand()
  const locked = command.pending || (failure !== null && failure.next !== 'edit')
  const canSubmit = !command.pending && failure?.next !== 'close' && failure?.next !== 'refresh'

  async function save(signal: AbortSignal) {
    if (!attempt.current) {
      const evidence: string[] = []
      if (actual) {
        for (const { file } of photos) evidence.push(await prepareWorkshopPhoto(file, signal))
      }
      attempt.current = {
        key: crypto.randomUUID(),
        draft: {
          source, inspection: actual && inspection ? { id: inspection.id, version: inspection.version } : null,
          findings: actual ? findings.trim() : null, suspectedComponents: actual ? suspect.trim() || null : null,
          mechanicIds: actual ? mechanics.map(({ id }) => id) : [],
          items: items.map(({ description }) => description.trim()).filter(Boolean), photos: evidence,
        },
      }
    }
    return api.save(pkbId, attempt.current.key, attempt.current.draft, signal)
  }

  function addPhotos(list: FileList | null) {
    const next = Array.from(list ?? [])
    if (photos.length + next.length > workshopRecordLimits.photos) {
      setFailure({ next: 'edit', message: 'Pilih maksimal lima foto per pengecekan.' })
      return
    }
    if (next.some((file) => !workshopPhotoTypes.includes(file.type) || file.size > workshopPhotoInputBytes || file.size === 0)) {
      setFailure({ next: 'edit', message: 'Pilih foto JPEG, PNG, atau WebP dengan ukuran maksimal 12 MB per berkas.' })
      return
    }
    setFailure(null)
    setPhotos([...photos, ...next.map((file) => ({ id: crypto.randomUUID(), file }))])
  }

  return <DialogShell open title="Record Pengecekan" layout="compact"
    initialFocusRef={inspectable ? initialFocus : undefined}
    onDismiss={failure?.next === 'retry' && attempt.current ? onRefresh : onDismiss}
    allowClose={() => !command.pending} footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={(event) => event.currentTarget.closest('dialog')?.close()}>
        {failure?.next === 'close' ? 'Tutup' : 'Batal'}
      </Button>
      {failure?.next === 'refresh' ? <Button onClick={onRefresh}>Muat Ulang</Button>
        : <Button type="submit" form={id} disabled={!canSubmit}>
          {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba Lagi' : 'Simpan Hasil Pengecekan'}
        </Button>}
    </>}>
    <form id={id} method="post" className="grid min-w-0 gap-4" aria-busy={command.pending} onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      const descriptions = items.map(({ description }) => description.trim())
      if ((!actual && !descriptions.some(Boolean)) || (items.length > 1 && descriptions.some((value) => !value))) {
        setFailure({ next: 'edit', message: 'Isi setiap item rekomendasi atau hapus item yang masih kosong.' })
        recommendation.current?.querySelector<HTMLInputElement>('input:invalid, input')?.focus()
        return
      }
      if (actual && (!findings.trim() || !mechanics.length || mechanics.some(({ active }) => active === false))) {
        setFailure({ next: 'edit', message: 'Isi temuan dan pilih setidaknya satu mekanik pemeriksa yang aktif.' })
        return
      }
      setFailure(null)
      void command.execute(save, () => onSaved(source), (error) => {
        const issue = error instanceof WorkshopPhotoError ? { next: 'edit' as const, message: error.message } : saveFailure(error)
        if (issue.next === 'edit') attempt.current = null
        setFailure(issue)
      })
    }}>
      {inspectable ? <fieldset disabled={locked} className="grid min-w-0 gap-2">
        <legend className="field-label">Sumber catatan</legend>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed">
          <input ref={initialFocus} type="radio" name="source" checked={actual}
            className="size-4 accent-action enabled:cursor-pointer disabled:cursor-not-allowed"
            onChange={() => setSource('inspection')} /> Hasil pengecekan
        </label>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed">
          <input type="radio" name="source" checked={!actual}
            className="size-4 accent-action enabled:cursor-pointer disabled:cursor-not-allowed"
            onChange={() => setSource('direct_request')} /> Permintaan langsung pelanggan
        </label>
      </fieldset> : <p className="field-label">Permintaan langsung pelanggan</p>}
      {actual && <>
        <FormField label="Temuan pengecekan" required>
          {(props) => <textarea {...props} name="findings" className="field-control" rows={3}
            required maxLength={3000} value={findings} readOnly={locked} onChange={(event) => setFindings(event.target.value)} />}
        </FormField>
        <FormField label="Dugaan komponen bermasalah" hint="Opsional. Jelaskan komponen yang dicurigai dan alasannya.">
          {(props) => <textarea {...props} name="suspected_components" className="field-control" rows={2}
            maxLength={1500} value={suspect} readOnly={locked} onChange={(event) => setSuspect(event.target.value)} />}
        </FormField>
      </>}
      <fieldset disabled={locked} className="grid min-w-0 gap-2">
        <legend className="field-label">{actual ? 'Rekomendasi perbaikan' : 'Pekerjaan yang diminta'}</legend>
        <div className="grid min-w-0 gap-2" ref={recommendation}>
          {items.map(({ id: itemId, description }, index) => <div key={itemId} className="grid min-w-0 gap-1">
            <FormField label={`Item ${index + 1}`} required={!actual || items.length > 1}>
              {(props) => <Input {...props} name="recommendation" required={!actual || items.length > 1}
                maxLength={500} value={description} onChange={(event) =>
                  setItems(items.map((item) => item.id === itemId ? { ...item, description: event.target.value } : item))} />}
            </FormField>
            <Button variant="text" className="justify-self-start" onClick={() => setItems(items.filter(({ id }) => id !== itemId))}>
              Hapus item {index + 1}
            </Button>
          </div>)}
        </div>
        <Button variant="ghost" className="justify-self-start" disabled={items.length >= workshopRecordLimits.items}
          onClick={() => setItems([...items, { id: crypto.randomUUID(), description: '' }])}>Tambah Item</Button>
      </fieldset>
      {actual && <>
        <FormField label="Bukti foto" hint="Opsional. Maksimal lima foto JPEG, PNG, atau WebP.">
          {(props) => <input {...props} name="photos" type="file" multiple accept={workshopPhotoTypes.join(',')}
            className="field-control w-full min-w-0" disabled={locked || photos.length >= workshopRecordLimits.photos}
            onChange={(event) => { addPhotos(event.currentTarget.files); event.currentTarget.value = '' }} />}
        </FormField>
        {!!photos.length && <ul aria-label="Foto terpilih" role="list" className="grid min-w-0 gap-1">
          {photos.map(({ id: photoId, file }, index) => <li key={photoId} className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 wrap-anywhere">{file.name}</span>
            <Button variant="text" disabled={locked} onClick={() => setPhotos(photos.filter(({ id }) => id !== photoId))}>
              Hapus foto {index + 1}
            </Button>
          </li>)}
        </ul>}
        <MechanicPicker label="Mekanik pemeriksa" load={load} assigned={inspection?.mechanics} value={mechanics}
          onChange={setMechanics} disabled={locked} />
      </>}
      {failure && <p role="alert" className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}
