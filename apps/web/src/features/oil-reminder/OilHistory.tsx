import { useCallback, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Link } from 'react-router'
import { formatPlainDate } from '../../shared/plainDate'
import { DatePicker } from '../../shared/ui/DatePicker'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailSection } from '../../shared/ui/management'
import { Button, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { jakartaDate } from '../material-purchase/materialPurchaseApi'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { maintenanceName, maintenanceOptions, maintenanceTypes, methodText, outcomeText, viewText } from './oilReminder'
import type { MaintenanceType, OilEvent, OilHistory as History } from './oilReminder'
import { oilReminderError, useOilReminder } from './oilReminderApi'
import type { OilReminderApi } from './oilReminderApi'

/** Kunci tetap sama selama isian sama, sehingga kirim ulang tidak mencatat dua kali. */
export function useRequestKey() {
  const request = useRef<{ key: string; body: string } | null>(null)
  return (...values: unknown[]) => {
    const body = JSON.stringify(values)
    if (request.current?.body !== body) request.current = { key: crypto.randomUUID(), body }
    return request.current.key
  }
}

export function OilHistoryView({ history, type, onCorrect }: { history: History; type: MaintenanceType; onCorrect?: (event: OilEvent) => void }) {
  const { schedule, events, followups } = history
  const { label } = maintenanceTypes[type]
  const name = maintenanceName(type)
  return <div className="grid min-w-0 gap-4">
    <dl className="cashier-meta">
      <div><dt>{label} terakhir</dt><dd>{schedule?.lastDate ? formatPlainDate(schedule.lastDate) : 'Belum tercatat'}</dd></div>
      <div><dt>Jatuh tempo berikutnya</dt><dd>{schedule?.dueDate ? formatPlainDate(schedule.dueDate) : '—'}</dd></div>
      {schedule && <div><dt>Pengingat</dt><dd>{schedule.visitDate ? 'Janji datang' : viewText[schedule.view]}{schedule.nextDate && ` · ${formatPlainDate(schedule.nextDate)}`}</dd></div>}
    </dl>
    <section className="grid min-w-0 gap-2" aria-label={`Riwayat ${name}`}>
      <h3 className="belanja-title">Riwayat {name}</h3>
      {!events.length ? <p className="subheading">Belum ada catatan {name}.</p> : <ul className="oil-records">
        {events.map((event) => <li key={event.id}>
          <div className="min-w-0">
            <strong className={event.voided ? 'line-through' : undefined}>{formatPlainDate(event.date)}</strong>
            <p className="field-hint">{event.source === 'djm' ? <>Servis DJM{event.pkbId && <> · <Link className="underline" to={`/servis/${event.pkbId}`}>{event.pkbNumber}</Link></>}</>
              : 'Di luar DJM, info pelanggan'}{event.recordedBy && ` · ${event.recordedBy}`}</p>
            {event.note && <p className="field-hint">{event.note}</p>}
          </div>
          {event.voided ? <StatusBadge>Dibatalkan</StatusBadge>
            : onCorrect && <Button variant="ghost" aria-label={`Koreksi ${name} ${formatPlainDate(event.date)}`} onClick={() => onCorrect(event)}>Koreksi</Button>}
        </li>)}
      </ul>}
    </section>
    {followups.length > 0 && <section className="grid min-w-0 gap-2" aria-label="Riwayat kontak">
      <h3 className="belanja-title">Riwayat kontak</h3>
      <ul className="oil-records">{followups.map((log) => <li key={log.id}>
        <div className="min-w-0">
          <strong>{outcomeText[log.outcome] ?? log.outcome}</strong>
          <p className="field-hint">{[formatWorkshopTimestamp(log.at), methodText[log.method as keyof typeof methodText] ?? log.method, log.customer, log.actor && `oleh ${log.actor}`].filter(Boolean).join(' · ')}</p>
          {log.nextDate && <p className="field-hint">Kontak berikutnya {formatPlainDate(log.nextDate)}</p>}
          {log.note && <p className="field-hint">{log.note}</p>}
        </div>
      </li>)}</ul>
    </section>}
  </div>
}

function RecordDialog({ api, vehicleId, type, onClose, onSaved }: { api: OilReminderApi; vehicleId: string; type: MaintenanceType; onClose: () => void; onSaved: (message: string) => void }) {
  const name = maintenanceName(type)
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  const requestKey = useRequestKey()
  const save = () => {
    if (!date) { setError(`Pilih tanggal ${name}.`); return }
    setError('')
    void command.execute((signal) => api.recordExternal(requestKey(date, note.trim()), vehicleId, type, date, note.trim(), null, signal),
      () => onSaved(`${maintenanceTypes[type].label} tercatat.`), (failure) => setError(oilReminderError(failure)))
  }
  return <DialogShell open layout="popup" title={`Catat ${name} di luar DJM`} description={`Jadwal berikutnya dihitung ${maintenanceTypes[type].interval} dari ${name} terbaru.`}
    onDismiss={onClose} allowClose={() => !command.pending} footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : 'Simpan'}</Button></>}>
    <div className="grid gap-4">
      <FormField label={`Tanggal ${name}`} required>{(props) => <DatePicker {...props} value={date} max={jakartaDate()} disabled={command.pending}
        onChange={(value) => { setError(''); setDate(value) }} />}</FormField>
      <FormField label="Catatan">{(props) => <Input {...props} maxLength={250} value={note} disabled={command.pending} onChange={(event) => setNote(event.target.value)} />}</FormField>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  </DialogShell>
}

function CorrectDialog({ api, event, type, onClose, onSaved }: { api: OilReminderApi; event: OilEvent; type: MaintenanceType; onClose: () => void; onSaved: (message: string) => void }) {
  const [date, setDate] = useState(event.date)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  const requestKey = useRequestKey()
  const send = (next: string | null) => {
    if (!reason.trim()) { setError('Isi alasan koreksi.'); return }
    if (next === event.date) { setError('Pilih tanggal yang benar, atau batalkan catatan.'); return }
    setError('')
    void command.execute((signal) => api.correct(requestKey(next, reason.trim()), event.id, next, reason.trim(), signal),
      () => onSaved(next ? `Tanggal ${maintenanceName(type)} dikoreksi.` : `Catatan ${maintenanceName(type)} dibatalkan.`), (failure) => setError(oilReminderError(failure)))
  }
  return <DialogShell open layout="popup" title={`Koreksi catatan ${maintenanceName(type)}`}
    description={`Tercatat ${formatPlainDate(event.date)}. Catatan lama tetap tersimpan di riwayat dan jadwal dihitung ulang.`}
    onDismiss={onClose} allowClose={() => !command.pending} footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={() => send(null)}>Batalkan Catatan</Button>
      <Button disabled={command.pending} onClick={() => send(date)}>{command.pending ? 'Menyimpan…' : 'Simpan Tanggal'}</Button></>}>
    <div className="grid gap-4">
      <FormField label="Tanggal yang benar">{(props) => <DatePicker {...props} value={date} max={jakartaDate()} disabled={command.pending}
        onChange={(value) => { setError(''); setDate(value) }} />}</FormField>
      <FormField label="Alasan" required>{(props) => <Input {...props} maxLength={250} value={reason} disabled={command.pending}
        onChange={(input) => { setError(''); setReason(input.target.value) }} />}</FormField>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  </DialogShell>
}

/** Bagian "Servis berkala" pada Detail Kendaraan: satu jenis pada satu waktu. */
export function VehicleOilSection({ vehicleId, active }: { vehicleId: string; active: boolean }) {
  const api = useOilReminder()
  const [type, setType] = useState<MaintenanceType>('engine_oil')
  const [dialog, setDialog] = useState<'record' | OilEvent | null>(null)
  const [notice, setNotice] = useState('')
  const read = useCallback((signal: AbortSignal) => api.history(vehicleId, type, signal), [api, vehicleId, type])
  const { result, retry } = useRead(read)
  const close = () => setDialog(null)
  const saved = (message: string) => { close(); setNotice(message); retry() }
  return <DetailSection title="Servis berkala" action={active && result.status === 'ready' && <Button variant="ghost" onClick={() => { setNotice(''); setDialog('record') }}>
    <Plus size={16} aria-hidden="true" />Catat dari luar DJM</Button>}>
    <p role="status" className={notice ? 'notice' : 'sr-only'}>{notice}</p>
    <div className="mb-4"><FormField label="Jenis servis">{(props) => <SelectField {...props} value={type} options={maintenanceOptions}
      onValueChange={(value) => { setNotice(''); setType(value as MaintenanceType) }} />}</FormField></div>
    {result.status === 'ready' ? <OilHistoryView history={result.data} type={type} onCorrect={(event) => { setNotice(''); setDialog(event) }} />
      : result.status === 'error' ? <ErrorState title={`Riwayat ${maintenanceName(type)} gagal dimuat`} description={result.description} onRetry={retry} />
      : <LoadingState label={`Memuat riwayat ${maintenanceName(type)}…`} />}
    {dialog === 'record' ? <RecordDialog api={api} vehicleId={vehicleId} type={type} onClose={close} onSaved={saved} />
      : dialog && <CorrectDialog api={api} event={dialog} type={type} onClose={close} onSaved={saved} />}
  </DetailSection>
}
