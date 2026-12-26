import { useId, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { DayPicker } from '@daypicker/react'
import { format } from 'date-fns'
import { id as locale } from 'date-fns/locale/id'
import { CalendarDays } from 'lucide-react'
import { DialogShell } from './DialogShell'
import { Button } from './primitives'

type DatePickerProps = Pick<ComponentProps<'button'>, 'id' | 'aria-describedby' | 'aria-invalid' | 'aria-label' | 'disabled'> & {
  /** Nama input tersembunyi untuk form tanpa state (nilai `yyyy-MM-dd`). */
  name?: string
  /** Mode terkontrol: nilai `yyyy-MM-dd` atau string kosong. */
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  /** Batas bawah/atas `yyyy-MM-dd`, inklusif. */
  min?: string
  max?: string
  /** Tampilkan tombol Kosongkan bila tanggal boleh tidak diisi. */
  optional?: boolean
  placeholder?: string
}

const popoverSupported = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype
const pickerTitle = 'Pilih tanggal'
const workshopDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Mengubah `yyyy-MM-dd` menjadi tanggal lokal tanpa pergeseran zona waktu. */
export function parseDateValue(value: string | undefined | null) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '')
  if (!parts) return undefined
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))
  return format(date, 'yyyy-MM-dd') === value ? date : undefined
}

export function formatDateValue(date: Date) {
  return format(date, 'yyyy-MM-dd')
}

/** Pemilih tanggal bersama: tampilan sama dengan DateTimePicker, tanpa jam. */
export function DatePicker({
  name, value, defaultValue = '', onChange, min, max, optional = false, placeholder = 'Pilih tanggal',
  id, 'aria-describedby': description, disabled, ...buttonProps
}: DatePickerProps) {
  const popupId = useId()
  const popup = useRef<HTMLDivElement>(null)
  const [own, setOwn] = useState(defaultValue)
  const [open, setOpen] = useState(false)
  const current = value ?? own
  const selected = parseDateValue(current)
  const lower = parseDateValue(min)
  const upper = parseDateValue(max)
  const displayId = `${popupId}-value`
  const titleId = `${popupId}-title`
  // Hari ini mengikuti kalender bengkel (WIB), bukan zona waktu perangkat.
  const todayValue = workshopDay.format(new Date())
  const today = parseDateValue(todayValue) ?? new Date()
  const todayAllowed = (!min || todayValue >= min) && (!max || todayValue <= max)
  const close = () => { if (popoverSupported) popup.current?.hidePopover(); else setOpen(false) }
  const commit = (next: string) => {
    if (value === undefined) setOwn(next)
    onChange?.(next)
    close()
  }
  const calendar = <div className="date-time-panel">
    <DayPicker mode="single" autoFocus locale={locale} today={today} defaultMonth={selected ?? (todayAllowed ? today : lower ?? upper)}
      selected={selected} onSelect={(day) => { if (day) commit(formatDateValue(day)) }}
      disabled={[...(lower ? [{ before: lower }] : []), ...(upper ? [{ after: upper }] : [])]}
      startMonth={lower} endMonth={upper}
      labels={{
        labelNav: () => 'Navigasi kalender',
        labelPrevious: () => 'Bulan sebelumnya',
        labelNext: () => 'Bulan berikutnya',
        labelDayButton: (day, modifiers) => [format(day, 'EEEE, d MMMM yyyy', { locale }),
          modifiers.today && 'Hari ini', modifiers.selected && 'Terpilih'].filter(Boolean).join(', '),
      }} />
  </div>
  const actions = <>
    {optional && current && <Button variant="text" onClick={() => commit('')}>Kosongkan</Button>}
    {todayAllowed && <Button variant="ghost" onClick={() => commit(todayValue)}>Hari ini</Button>}
    <Button variant="ghost" onClick={close}>Batal</Button>
  </>

  return <>
    {name && <input type="hidden" name={name} value={current} />}
    <button {...buttonProps} id={id} type="button" disabled={disabled} className="field-control date-time-trigger"
      aria-haspopup="dialog" aria-expanded={open} aria-describedby={[description, displayId].filter(Boolean).join(' ')}
      popoverTarget={popoverSupported ? popupId : undefined} onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true })
        if (!popoverSupported) setOpen(true)
      }}>
      <span id={displayId} className={selected ? undefined : 'text-muted'}>
        {selected ? format(selected, 'd MMM yyyy', { locale }) : placeholder}
      </span>
      <CalendarDays size={16} aria-hidden="true" />
    </button>
    {popoverSupported ? (
      <div ref={popup} id={popupId} popover="auto" role="dialog" aria-labelledby={titleId}
        className="date-time-popover" onToggle={(event) => setOpen(event.newState === 'open')}>
        <h2 id={titleId} className="field-label">{pickerTitle}</h2>
        {open && calendar}
        {open && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    ) : open && (
      <DialogShell open title={pickerTitle} layout="compact" lightDismiss onDismiss={close} footer={actions}>
        {calendar}
      </DialogShell>
    )}
  </>
}
