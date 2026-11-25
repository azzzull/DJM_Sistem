import { useId, useState } from 'react'
import type { ComponentProps } from 'react'
import { DayPicker } from '@daypicker/react'
import { id as locale } from 'date-fns/locale/id'
import { CalendarDays } from 'lucide-react'
import { dateTimeInZone, formatDateTime, withClockTime } from './dateTime'
import { DialogShell } from './DialogShell'
import { Button, FormField, Input } from './primitives'

type DateTimePickerProps = Pick<ComponentProps<'button'>, 'id' | 'aria-describedby' | 'aria-invalid'> & {
  name: string
  timeZone: string
  optional?: boolean
  initialValue?: string | null
}

const popoverSupported = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype
const pickerTitle = 'Pilih tanggal dan waktu'

function editDateTime(date: Date) {
  return { day: date, hour: String(date.getHours()).padStart(2, '0'), minute: String(date.getMinutes()).padStart(2, '0') }
}

export function DateTimePicker({ name, timeZone, id, optional = false, initialValue, 'aria-describedby': description, ...buttonProps }: DateTimePickerProps) {
  const popupId = useId()
  const [value, setValue] = useState(() => initialValue ? dateTimeInZone(timeZone, new Date(initialValue))
    : optional ? null : dateTimeInZone(timeZone))
  const [draft, setDraft] = useState(() => editDateTime(value ?? dateTimeInZone(timeZone)))
  const [open, setOpen] = useState(false)
  const next = withClockTime(draft.day, draft.hour, draft.minute, timeZone)
  const displayId = `${popupId}-value`
  const titleId = `${popupId}-title`
  const closeProps = popoverSupported
    ? { popoverTarget: popupId, popoverTargetAction: 'hide' as const }
    : {}
  const close = () => { if (!popoverSupported) setOpen(false) }
  const controls = (
    <div className="date-time-panel">
      <DayPicker mode="single" required autoFocus locale={locale} timeZone={timeZone}
        defaultMonth={draft.day} selected={draft.day} onSelect={(day) => setDraft((current) => ({ ...current, day }))}
        labels={{
          labelNav: () => 'Navigasi kalender',
          labelPrevious: () => 'Bulan sebelumnya',
          labelNext: () => 'Bulan berikutnya',
          labelDayButton: (day, modifiers, options, dateLib) => {
            const text = dateLib?.format(day, 'EEEE, d MMMM yyyy', options) ?? formatDateTime(day, true)
            return [text, modifiers.today && 'Hari ini', modifiers.selected && 'Terpilih'].filter(Boolean).join(', ')
          },
        }} />
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <FormField label="Jam (00–23)">
          {(props) => <Input {...props} type="text" inputMode="numeric" maxLength={2}
            value={draft.hour} onChange={(event) => setDraft((current) => ({ ...current, hour: event.target.value }))} />}
        </FormField>
        <FormField label="Menit (00–59)">
          {(props) => <Input {...props} type="text" inputMode="numeric" maxLength={2}
            value={draft.minute} onChange={(event) => setDraft((current) => ({ ...current, minute: event.target.value }))} />}
        </FormField>
      </div>
      {!next && <p role="status" className="field-error">Isi jam 00–23 dan menit 00–59.</p>}
    </div>
  )
  const actions = <>
    <Button variant="ghost" {...closeProps} onClick={close}>Batal</Button>
    {optional && value && <Button variant="text" {...closeProps} onClick={() => {
      setValue(null)
      close()
    }}>Kosongkan</Button>}
    <Button disabled={!next} {...closeProps} onClick={() => {
      if (next) setValue(next)
      close()
    }}>Terapkan</Button>
  </>

  return (
    <>
      <input type="hidden" name={name} value={value ? formatDateTime(value) : ''} />
      <button {...buttonProps} id={id} type="button" className="field-control date-time-trigger"
        aria-haspopup="dialog" aria-expanded={open} aria-describedby={[description, displayId].filter(Boolean).join(' ')}
        popoverTarget={popoverSupported ? popupId : undefined} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setDraft(editDateTime(value ?? dateTimeInZone(timeZone)))
          if (!popoverSupported) setOpen(true)
        }}>
        <span id={displayId}>{value ? formatDateTime(value, true) : 'Pilih tanggal dan waktu'}</span>
        <CalendarDays size={17} aria-hidden="true" />
      </button>
      {popoverSupported ? (
        <div id={popupId} popover="auto" role="dialog" aria-labelledby={titleId}
          className="date-time-popover" onToggle={(event) => setOpen(event.newState === 'open')}>
          <h2 id={titleId} className="field-label">Pilih tanggal dan waktu</h2>
          {open && controls}
          {open && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
        </div>
      ) : open && (
        <DialogShell open title={pickerTitle} layout="compact" lightDismiss onDismiss={close} footer={actions}>
          {controls}
        </DialogShell>
      )}
    </>
  )
}
