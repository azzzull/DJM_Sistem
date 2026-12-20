import { useCallback, useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { configurationError, configurationLabel, transmissions, useConfigurations } from './configurationApi'
import type { ConfigurationValues, VehicleConfiguration } from './configurationApi'

const options = Object.entries(transmissions).map(([value, label]) => ({ value, label }))
const textFields = [
  ['engine_type', 'Tipe mesin'], ['engine_code', 'Kode mesin'], ['trim', 'Trim / varian'], ['generation', 'Generasi / seri'],
] as const
const numberFields = [
  ['year_from', 'Tahun awal', 1900, 2200], ['year_to', 'Tahun akhir', 1900, 2200],
  ['displacement_cc', 'Kapasitas mesin (cc)', 1, 50000],
] as const

export function VehicleConfigurationDialog({ model, brand, modelId, onDismiss }: {
  model: string; brand: string; modelId: string; onDismiss: () => void
}) {
  const { api, owner } = useConfigurations()
  const reader = useCallback((signal: AbortSignal) => api!.list(signal, modelId), [api, modelId])
  const read = useRead(api ? reader : null)
  const [edit, setEdit] = useState<VehicleConfiguration | null | undefined>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const key = useRef<{ payload: string; id: string } | null>(null)
  const form = useId()
  const command = useCommand()
  const editing = edit !== undefined

  function choose(next: typeof edit) {
    key.current = null
    setError('')
    setNotice('')
    setEdit(next)
  }

  return <DialogShell open layout="popup" title={editing ? edit ? 'Edit Konfigurasi' : 'Tambah Konfigurasi' : 'Konfigurasi Kendaraan'}
    description={`${brand} ${model}`} allowClose={() => !command.pending} onDismiss={onDismiss}
    footer={editing && <>
      <Button variant="ghost" disabled={command.pending} onClick={() => choose(undefined)}>Batal</Button>
      <Button type="submit" form={form} disabled={command.pending}>{command.pending ? 'Menyimpan…' : 'Simpan'}</Button>
    </>}>
    {editing ? <ConfigurationForm key={edit?.id ?? 'new'} id={form} item={edit} error={error} saving={command.pending}
      onSave={(values) => {
        if (!api) return
        const payload = JSON.stringify(values)
        if (key.current?.payload !== payload) key.current = { payload, id: crypto.randomUUID() }
        const requestKey = key.current.id
        setError('')
        void command.execute((signal) => api.save(requestKey, modelId, edit, values, signal), () => {
          choose(undefined)
          setNotice('Konfigurasi tersimpan.')
          read.retry()
        }, (failure) => setError(configurationError(failure)))
      }} /> : <div className="grid min-w-0 gap-3">
      {notice && <p role="status">{notice}</p>}
      {owner && <Button variant="light" className="justify-self-start" onClick={() => choose(null)}>Tambah Konfigurasi</Button>}
      {read.result.status === 'loading' && <LoadingState label="Memuat konfigurasi…" />}
      {read.result.status === 'error' && <ErrorState title="Konfigurasi gagal dimuat" description={read.result.description} onRetry={read.retry} />}
      {read.result.status === 'ready' && (read.result.data.length ? <ul className="grid min-w-0 gap-2">
        {read.result.data.map((item) => <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-line p-3">
          <span className="min-w-0 grow wrap-anywhere">{configurationLabel(item, false)}</span>
          <StatusBadge tone={item.catalog_active ? 'green' : 'neutral'}>{item.catalog_active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
          {owner && <Button variant="text" onClick={() => choose(item)}>Edit</Button>}
        </li>)}
      </ul> : <p className="field-hint">Belum ada konfigurasi untuk model ini.</p>)}
    </div>}
  </DialogShell>
}

function ConfigurationForm({ id, item, saving, error, onSave }: {
  id: string; item: VehicleConfiguration | null; saving: boolean; error: string; onSave: (values: ConfigurationValues) => void
}) {
  const [transmission, setTransmission] = useState<ConfigurationValues['transmission']>(item?.transmission ?? 'unknown')
  const [validation, setValidation] = useState('')
  const summary = useRef<HTMLParagraphElement>(null)
  const errorText = validation || error
  return <form id={id} method="post" aria-label={item ? 'Edit Konfigurasi' : 'Tambah Konfigurasi'} className="grid min-w-0 gap-3" onSubmit={(event) => {
    event.preventDefault()
    if (saving) return
    const values = new FormData(event.currentTarget)
    const text = (name: string) => String(values.get(name) ?? '').trim() || null
    const number = (name: string) => text(name) === null ? null : Number(text(name))
    const year_from = number('year_from')
    const year_to = number('year_to')
    const configuration = { year_from, year_to, displacement_cc: number('displacement_cc'),
      engine_type: text('engine_type'), engine_code: text('engine_code'), trim: text('trim'),
      generation: text('generation'), transmission, active: values.has('active') }
    const message = year_from && year_to && year_from > year_to ? 'Tahun akhir harus sama atau setelah tahun awal.'
      : Object.entries(configuration).every(([field, value]) => field === 'active' || value === null || value === 'unknown')
        ? 'Isi minimal satu spesifikasi yang diketahui.' : ''
    setValidation(message)
    if (message) { summary.current?.focus(); return }
    onSave(configuration)
  }}>
    <p ref={summary} tabIndex={-1} role="alert" className={errorText ? 'field-error' : 'sr-only'}>{errorText}</p>
    <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-semibold">Spesifikasi kendaraan</legend>
      {numberFields.map(([key, label, min, max]) => <FormField key={key} label={label}>{(props) =>
        <Input {...props} name={key} type="number" inputMode="numeric" min={min} max={max} step={1} defaultValue={item?.[key] ?? ''} />
      }</FormField>)}
      <FormField label="Transmisi">{(props) => <SelectField {...props} value={transmission} options={options}
        onValueChange={(value) => setTransmission(value as ConfigurationValues['transmission'])} />}</FormField>
      {textFields.map(([key, label]) => <FormField key={key} label={label}>{(props) =>
        <Input {...props} name={key} maxLength={100} defaultValue={item?.[key] ?? ''} />
      }</FormField>)}
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" name="active" className="size-5 accent-action" defaultChecked={item?.active ?? true} /> Aktif
      </label>
    </fieldset>
  </form>
}
