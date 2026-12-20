import { useLayoutEffect, useState } from 'react'
import type { ComponentProps } from 'react'
import { formatRupiahDraft, formatRupiahInput, parseRupiahInput, rupiahDraftPattern, rupiahInputPattern, rupiahPrefix } from '../rupiah'
import { Input } from './primitives'

type RupiahInputProps = Omit<ComponentProps<typeof Input>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'onFocus' | 'onBlur' | 'onPaste' | 'inputMode' | 'pattern'> & {
  value: string
  onValueChange: (value: string) => void
  draftLocale?: 'id-ID' | 'en-US'
}

export function RupiahInput({ value, onValueChange, draftLocale = 'en-US', ...props }: RupiahInputProps) {
  const [selection, setSelection] = useState<{
    input: HTMLInputElement; caret: number; editing: boolean
  } | null>(null)
  const editing = selection?.editing ?? false
  const draftNotation = editing || (value.endsWith('.') && rupiahDraftPattern.test(value))
  const display = draftNotation ? formatRupiahDraft(value, draftLocale) : formatRupiahInput(value)
  const draftGrouping = draftLocale === 'id-ID' ? '.' : ','
  const grouping = draftNotation ? draftGrouping : '.'

  useLayoutEffect(() => {
    if (selection && document.activeElement === selection.input) {
      selection.input.setSelectionRange(selection.caret, selection.caret)
    }
  }, [selection])

  function ungroup(text: string) {
    const digits = text.replaceAll(grouping, '')
    return grouping === ',' ? digits : digits.replaceAll(',', '.')
  }

  function applyEdit(input: HTMLInputElement, value: string, caret: number) {
    if (!rupiahDraftPattern.test(value)) {
      setSelection({ input, caret: Math.min(caret, display.length), editing })
      return
    }
    const formatted = formatRupiahDraft(value, draftLocale)
    let remaining = caret
    let cursor = 0
    for (; cursor < formatted.length && remaining > 0; cursor++) {
      if (formatted[cursor] !== draftGrouping) remaining--
    }
    onValueChange(value)
    setSelection({ input, caret: cursor, editing: true })
  }

  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
      <span className="subheading" aria-hidden="true">{rupiahPrefix}</span>
      <Input {...props} type="text" inputMode="decimal" pattern={rupiahInputPattern} maxLength={29}
        value={display}
        onPaste={(event) => {
          const input = event.currentTarget
          if (input.readOnly) return
          const pasted = parseRupiahInput(event.clipboardData.getData('text'))
          event.preventDefault()
          if (pasted === null) return
          const start = input.selectionStart ?? input.value.length
          const end = input.selectionEnd ?? start
          const before = ungroup(input.value.slice(0, start)) + pasted
          applyEdit(input, before + ungroup(input.value.slice(end)), before.length)
        }}
        onChange={(event) => {
          const input = event.currentTarget
          const native = event.nativeEvent instanceof InputEvent ? event.nativeEvent : null
          let edited = input.value
          let caret = input.selectionStart ?? edited.length
          if (native?.data === ',' || native?.data === '.') {
            // Preserve the typed decimal independently of the previous grouping notation.
            const before = ungroup(edited.slice(0, caret - 1)) + '.'
            applyEdit(input, before + ungroup(edited.slice(caret)), before.length)
            return
          }
          if (native?.data && native.data.length > 1 && native.data === edited) {
            const replacement = parseRupiahInput(edited) ?? edited
            applyEdit(input, replacement, replacement.length)
            return
          }
          if (display[caret] === grouping && edited === display.slice(0, caret) + display.slice(caret + 1)) {
            // If the browser removed a grouping separator, remove the neighboring digit instead.
            const digit = native?.inputType === 'deleteContentBackward' ? caret - 1
              : native?.inputType === 'deleteContentForward' ? caret : -1
            if (/[0-9]/.test(edited[digit] ?? '')) {
              edited = edited.slice(0, digit) + edited.slice(digit + 1)
              caret = digit
            }
          }
          applyEdit(input, ungroup(edited), ungroup(edited.slice(0, caret)).length)
        }}
        onBlur={() => setSelection(null)} />
    </div>
  )
}
