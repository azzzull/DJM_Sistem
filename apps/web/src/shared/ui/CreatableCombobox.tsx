import { useLayoutEffect, useRef, useState } from 'react'
import { SearchableCombobox } from './Combobox'
import type { ComboOption } from './Combobox'
import { Button, FormField, Input } from './primitives'

const createId = '__create__'
const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ')
const foldName = (name: string) => cleanName(name).toLocaleLowerCase('id-ID')

export function CreatableCombobox({ label, options, value, onSelect, onCreate, createLabel, nameLabel,
  focusOnMount, disabled, pending, error, placeholder, required, fieldError }: {
  label: string
  options: readonly ComboOption[]
  value: string
  onSelect: (id: string) => void
  onCreate?: (name: string) => void
  createLabel: string
  nameLabel: string
  focusOnMount?: boolean
  disabled?: boolean
  pending?: boolean
  error?: string
  placeholder?: string
  required?: boolean
  fieldError?: string
}) {
  const [query, setQuery] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const creating = draft !== null
  const name = cleanName(draft ?? query ?? '')
  const isNew = name.length > 0 && !options.some(({ label }) => foldName(label) === foldName(name))
  const matches = options.filter(({ label }) => foldName(label).includes(foldName(query ?? '')))
  const canSave = Boolean(onCreate && isNew && !pending && !disabled)
  const choices = canSave && !creating && query !== null
    ? [...matches, { id: createId, label: `+ Tambah “${name}” ke database` }] : matches

  useLayoutEffect(() => {
    if (focusOnMount) input.current?.focus()
  }, [focusOnMount])

  useLayoutEffect(() => {
    if (creating) nameInput.current?.focus()
  }, [creating])

  function cancel() {
    setDraft(null)
    input.current?.focus()
  }

  function save() {
    if (canSave) onCreate?.(name)
  }

  return (
    <div className="grid min-w-0 gap-2">
      <FormField label={label} required={required} error={fieldError} labelAction={!creating && (
        <Button variant="text" className="field-action" disabled={!onCreate || disabled || pending}
          onClick={() => setDraft(isNew ? name : '')}>{createLabel}</Button>
      )}>
        {(props) => <SearchableCombobox {...props} aria-required={required} ref={input} query={query ?? options.find(({ id }) => id === value)?.label ?? ''}
          options={choices} openOnFocus={false} disabled={disabled || pending} placeholder={placeholder}
          onQuery={(text) => { setDraft(null); setQuery(text.slice(0, 100)) }}
          onSelect={(id) => {
            // Panel nama tetap dibuka supaya status simpan dan kegagalannya terlihat.
            if (id === createId) { setDraft(name); save(); return }
            setDraft(null); setQuery(null); onSelect(id)
          }} />}
      </FormField>
      {creating && (
        <div className="grid min-w-0 gap-1 rounded-lg border border-line p-2">
          <FormField label={nameLabel} required error={error}>
            {(props) => <Input {...props} ref={nameInput} value={draft} maxLength={100} readOnly={pending || disabled}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); save() }
              }} />}
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button variant="text" disabled={pending} onClick={cancel}>Batal</Button>
            <Button variant="light" disabled={!canSave} onClick={save}>{pending && !disabled ? 'Menyimpan…' : 'Simpan'}</Button>
          </div>
        </div>
      )}
    </div>
  )
}
