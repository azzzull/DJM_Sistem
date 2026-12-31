import { useId, useRef, useState } from 'react'
import { Plus, Wrench } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { mechanicWriteError, useMechanicManagement } from './mechanicApi'
import type { LoadActiveMechanics, MechanicOption } from './mechanicApi'

export function MechanicCardInfo({ mechanic }: { mechanic: Pick<MechanicOption, 'name' | 'phone' | 'specialization'> }) {
  return <span className="grid min-w-0 flex-1 wrap-anywhere">
    <span className="font-semibold">{mechanic.name}</span>
    {mechanic.specialization && <span className="subheading">{mechanic.specialization}</span>}
    {mechanic.phone && <span className="subheading">Tel. {mechanic.phone}</span>}
  </span>
}

function AddMechanic({ existing, onSaved, onClose }: {
  existing: readonly MechanicOption[]; onSaved: (mechanic: MechanicOption) => void; onClose: () => void
}) {
  const { api } = useMechanicManagement()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const request = useRef<{ key: string; name: string } | null>(null)
  const command = useCommand()
  function save() {
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!api || command.pending) return
    if (!clean) return setError('Isi nama mekanik.')
    if (existing.some((item) => item.name.toLocaleLowerCase('id-ID') === clean.toLocaleLowerCase('id-ID')))
      return setError('Mekanik ini sudah ada. Pilih dari daftar.')
    if (request.current?.name !== clean) request.current = { key: crypto.randomUUID(), name: clean }
    const { key } = request.current
    setError('')
    void command.execute((signal) => api.create({ name: clean, phone: '', specialization: '' }, key, signal), onSaved,
      (failure) => setError(mechanicWriteError(failure)))
  }
  return <div role="group" aria-label="Mekanik baru" className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
    <FormField label="Nama mekanik baru" required error={error} hint="Telepon dan spesialisasi bisa dilengkapi di Master Data.">
      {(props) => <Input {...props} autoFocus value={name} maxLength={120} autoComplete="off" readOnly={command.pending}
        onChange={(event) => { setError(''); setName(event.target.value) }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); save() } }} />}
    </FormField>
    <div className="flex flex-wrap gap-2">
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : 'Simpan Mekanik'}</Button>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
    </div>
  </div>
}

export function MechanicPicker({ load, value, assigned = [], onChange, disabled = false, label = 'Mekanik' }: {
  load?: LoadActiveMechanics
  value: readonly MechanicOption[]
  assigned?: readonly MechanicOption[]
  onChange: (selected: MechanicOption[]) => void
  disabled?: boolean
  label?: string
}) {
  const id = useId()
  const [adding, setAdding] = useState(false)
  const { result, retry } = useRead(load ?? null)
  const eligible = result.status === 'ready' ? result.data : []
  const activeIds = new Set(eligible.map(({ id }) => id))
  const options = new Map(eligible.map((mechanic) => [mechanic.id, mechanic]))
  for (const mechanic of [...assigned, ...value]) {
    if (!options.has(mechanic.id)) options.set(mechanic.id, mechanic)
  }
  const chosenIds = new Set(value.map(({ id }) => id))

  return <section aria-labelledby={id} className="grid min-w-0 gap-2">
    <h3 id={id} className="field-label">{label}</h3>
    {result.status === 'idle' && <p className="field-hint">Daftar mekanik belum terhubung.</p>}
    {result.status === 'loading' && <LoadingState label="Memuat mekanik aktif…" />}
    {result.status === 'error' && <ErrorState title="Mekanik gagal dimuat" description={result.description}
      retryLabel="Coba lagi" onRetry={disabled ? undefined : retry} />}
    {result.status === 'ready' && eligible.length === 0 && <EmptyState icon={Wrench} title="Belum ada mekanik aktif" />}
    {options.size > 0 && <fieldset aria-labelledby={id} disabled={disabled}
      className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
      {[...options.values()].map((mechanic) => {
        const checked = chosenIds.has(mechanic.id)
        const eligible = activeIds.has(mechanic.id)
        const inactive = mechanic.active === false || (result.status === 'ready' && !eligible)
        return <label key={mechanic.id}
          className="card flex min-h-14 min-w-0 cursor-pointer flex-wrap items-center gap-3 p-3 hover:border-action has-checked:border-action has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-action has-disabled:cursor-not-allowed">
          <input type="checkbox" name="mechanic_id" value={mechanic.id} checked={checked} aria-label={mechanic.name}
            disabled={!checked && !eligible} className="size-4 shrink-0 accent-action" onChange={(event) =>
              onChange(event.target.checked ? [...value, mechanic] : value.filter(({ id }) => id !== mechanic.id))} />
          <MechanicCardInfo mechanic={mechanic} />
          {inactive && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
        </label>
      })}
    </fieldset>}
    {result.status === 'ready' && !disabled && (adding ? <AddMechanic existing={eligible} onClose={() => setAdding(false)}
      onSaved={(mechanic) => { onChange([...value, mechanic]); setAdding(false); retry() }} />
      : <Button variant="text" className="justify-self-start" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> Tambah Mekanik</Button>)}
  </section>
}
