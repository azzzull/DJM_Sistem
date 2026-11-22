import { useCallback, useRef, useState } from 'react'
import { SearchableCombobox } from '../../shared/ui/Combobox'
import { Button, FormField } from '../../shared/ui/primitives'
import { useRead } from '../pkb/useRead'
import type { MechanicOption, SearchActiveMechanics } from './mechanicApi'

function optionLabel(mechanic: MechanicOption) {
  return [mechanic.name, mechanic.specialization, mechanic.phone].filter(Boolean).join(' · ')
}

export function MechanicPicker({ search, value, onChange }: {
  search?: SearchActiveMechanics
  value: readonly MechanicOption[]
  onChange: (selected: MechanicOption[]) => void
}) {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const read = useCallback((signal: AbortSignal) => {
    if (!search) throw new Error('API mekanik belum tersedia.')
    return search(query.trim(), signal)
  }, [search, query])
  const { result, retry } = useRead(search ? read : null, query.trim() ? 250 : 0)
  const available = result.status === 'ready'
    ? result.data.items.filter((item) => !value.some(({ id }) => item.id === id)) : []

  function select(id: string) {
    const selected = available.find((item) => item.id === id)
    if (!selected) return
    onChange([...value, selected])
    setQuery('')
  }

  const hint = result.status === 'idle' ? 'Daftar mekanik belum terhubung.'
    : result.status === 'error' ? result.description
    : result.status === 'loading' ? 'Memuat mekanik aktif…'
    : !result.data.total ? (query.trim() ? 'Tidak ada mekanik aktif yang cocok.' : 'Belum ada mekanik aktif.')
    : result.data.total > result.data.items.length ? 'Persempit pencarian untuk melihat hasil lainnya.'
    : !available.length ? 'Semua hasil sudah dipilih.' : undefined

  return <div className="grid min-w-0 gap-2">
    <FormField label="Mekanik" hint={hint}>
      {(props) => <SearchableCombobox {...props} ref={input} query={query} onQuery={(next) => setQuery(next.slice(0, 120))}
        options={available.map((item) => ({ id: item.id, label: optionLabel(item) }))} onSelect={select}
        placeholder="Cari mekanik aktif" disabled={!search} />}
    </FormField>
    <span className="sr-only" role="status">{hint}</span>
    {result.status === 'error' && <Button variant="text" className="justify-self-start" onClick={() => {
      input.current?.focus()
      retry()
    }}>Coba lagi</Button>}
    {value.length > 0 && <ul className="grid min-w-0 gap-1" aria-label="Mekanik terpilih" role="list">
      {value.map((item) => <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
        <input type="hidden" name="mechanic_id" value={item.id} />
        <span className="min-w-0 wrap-anywhere">{optionLabel(item)}</span>
        <Button variant="text" aria-label={`Hapus pilihan ${optionLabel(item)}`} onClick={() => {
          input.current?.focus()
          onChange(value.filter(({ id }) => id !== item.id))
        }}>Hapus</Button>
      </li>)}
    </ul>}
  </div>
}
