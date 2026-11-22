import { useId, useState } from 'react'
import type { Ref } from 'react'
import { Input } from './primitives'

export type ComboOption = { id: string; label: string }

export function SearchableCombobox({ ref, id, query, onQuery, options, onSelect, disabled, placeholder, openOnFocus = true, ...aria }: {
  ref?: Ref<HTMLInputElement>
  id: string
  query: string
  onQuery: (query: string) => void
  options: readonly ComboOption[]
  onSelect: (id: string) => void
  disabled?: boolean
  placeholder?: string
  openOnFocus?: boolean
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
          if (expanded && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
            setActiveId('')
          } else if (event.key === 'Enter' && expanded && options[active]) {
            event.preventDefault()
            choose(options[active])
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
