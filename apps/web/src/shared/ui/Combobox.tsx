import { ChevronDown } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { Ref } from 'react'
import { Input } from './primitives'

export type ComboOption = { id: string; label: string }

export function SearchableCombobox({ ref, id, query, onQuery, options, onSelect, disabled, placeholder, openOnFocus = true, onCancel, ...aria }: {
  ref?: Ref<HTMLInputElement>
  id: string
  query: string
  onQuery: (query: string) => void
  options: readonly ComboOption[]
  onSelect: (id: string) => void
  disabled?: boolean
  placeholder?: string
  openOnFocus?: boolean
  onCancel?: () => void
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-invalid'?: true
  'aria-required'?: boolean
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [activeId, setActiveId] = useState('')
  const expanded = open && !disabled && options.length > 0
  const active = options.findIndex((option) => option.id === activeId)
  const choose = (option: ComboOption) => {
    setOpen(false)
    setActiveId('')
    onSelect(option.id)
  }

  return (
    <div className="grid min-w-0 gap-1">
      <Input {...aria} ref={ref} id={id} role="combobox" aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off" disabled={disabled} placeholder={placeholder} value={query}
        onFocus={() => { if (openOnFocus) setOpen(true) }} onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setActiveId('') }}
        onChange={(event) => { setOpen(true); setActiveId(''); onQuery(event.target.value) }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if ((expanded || onCancel) && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
            setActiveId('')
            onCancel?.()
          } else if (event.key === 'Enter' && expanded && options[active]) {
            event.preventDefault()
            choose(options[active])
          } else if (onCancel && event.key === 'Enter') {
            event.preventDefault()
          } else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            setOpen(true)
            const next = event.key === 'ArrowDown' ? (active + 1) % options.length : (active <= 0 ? options.length - 1 : active - 1)
            const option = options[next]
            if (option) setActiveId(option.id)
            document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' })
          }
        }}
      />
      {expanded && (
        <ul id={listId} role="listbox" aria-label="Pilihan"
          className="card max-h-52 min-w-0 overflow-auto p-1">
          {options.map((option, index) => (
            <li key={option.id} id={`${listId}-${index}`} role="option" aria-selected={active === index}
              className="select-option cursor-pointer" data-highlighted={active === index ? '' : undefined}
              onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
              <span className="wrap-anywhere">{option.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const createId = '__create__'
export type CatalogOption = ComboOption & { search?: readonly (string | null | undefined)[] }

export function CatalogPicker({ id, options, value, onChange, searchLabel, placeholder = 'Pilih opsi', selectedLabel, emptyLabel, onCreate, ...aria }: {
  id: string; options: readonly CatalogOption[]; value: string; onChange: (id: string) => void
  searchLabel: string; placeholder?: string; selectedLabel?: string; emptyLabel?: string
  /** Menawarkan teks yang diketik sebagai pilihan baru bila belum ada yang namanya sama. */
  onCreate?: (name: string) => void
  'aria-describedby'?: string; 'aria-invalid'?: true
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase('id-ID')
  const matches = term ? options.flatMap((option) => {
    const fields = (option.search ?? [option.label]).map((field) => field?.toLocaleLowerCase('id-ID'))
    return fields.some((field) => field?.includes(term)) ? [{ option, exact: fields.includes(term) }] : []
  }).sort((a, b) => Number(b.exact) - Number(a.exact)).map(({ option }) => option) : options

  const name = query.trim().replace(/\s+/g, ' ')
  const shown: ComboOption[] = matches.slice(0, 50)
  if (onCreate && name && !options.some(({ label }) => label.toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID')))
    shown.push({ id: createId, label: `+ Tambah “${name}”` })

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return <div className="grid min-w-0 gap-1" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button {...aria} ref={trigger} id={id} type="button" className="field-control select-trigger wrap-anywhere"
      aria-expanded={open} aria-controls={panelId} onClick={() => {
        if (open) close()
        else {
          setQuery('')
          setOpen(true)
          requestAnimationFrame(() => inputRef.current?.focus())
        }
      }}>
      <span className="min-w-0 text-start">{selectedLabel ?? options.find((option) => option.id === value)?.label ?? placeholder}</span>
      <ChevronDown className="shrink-0" size={16} aria-hidden="true" />
    </button>
    <div id={panelId} hidden={!open} className="min-w-0 rounded-lg border border-line bg-white p-2">
      {open && <>
        <SearchableCombobox ref={inputRef} id={`${panelId}-filter`} aria-label={searchLabel} placeholder={searchLabel}
          query={query} onQuery={setQuery} options={shown} onCancel={close}
          onSelect={(next) => {
            if (next === createId) onCreate?.(name)
            else if (next !== value) onChange(next)
            close()
          }} />
        {!matches.length && <p role="status" className="field-hint py-1">{emptyLabel ?? 'Tidak ada hasil yang sesuai.'}</p>}
        {matches.length > 50 && <p className="field-hint py-1">Gunakan pencarian untuk melihat hasil lainnya.</p>}
      </>}
    </div>
  </div>
}
