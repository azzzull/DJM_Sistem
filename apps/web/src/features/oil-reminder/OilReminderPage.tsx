import { useCallback, useState } from 'react'
import { BellRing, MessageCircle, NotebookPen, Search } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { formatPlainDate } from '../../shared/plainDate'
import { DatePicker } from '../../shared/ui/DatePicker'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, ButtonLink, Card, FormField, Input } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { jakartaDate } from '../material-purchase/materialPurchaseApi'
import { vehiclePath } from '../master-data/VehicleDirectoryPage'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { OilHistoryView, useRequestKey } from './OilHistory'
import { addDays, addMonths, dueText, maintenanceName, maintenanceOptions, maintenanceTypes, methodText, outcomeText, reminderViews, sinceText, viewText, whatsappLink } from './oilReminder'
import type { ContactMethod, MaintenanceType, Reminder, ReminderView } from './oilReminder'
import { oilReminderError, reminderPageSize, useOilReminder } from './oilReminderApi'
import type { OilReminderApi } from './oilReminderApi'

const emptyText: Record<ReminderView, string> = {
  due: 'Tidak ada pelanggan yang perlu dihubungi', upcoming: 'Belum ada jadwal berikutnya', snoozed: 'Tidak ada janji datang atau pengingat yang ditunda',
  inactive: 'Tidak ada pengingat nonaktif',
}
const methods = Object.entries(methodText).map(([value, label]) => ({ value, label }))
const activeOutcomes = ['visit_agreed', 'not_ready', 'no_response', 'changed_elsewhere', 'outside_date_unknown', 'opt_out'].map((value) => ({ value, label: outcomeText[value]! }))

export default function OilReminderPage() {
  const api = useOilReminder()
  const [params, setParams] = useSearchParams()
  const view = reminderViews.find((item) => item === params.get('daftar')) ?? 'due'
  const [type, setType] = useState<MaintenanceType | 'all'>('all')
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<{ kind: 'respond' | 'history'; item: Reminder } | null>(null)
  const search = query.trim()
  const read = useCallback((signal: AbortSignal) => api.list(view, type, search, offset, signal), [api, view, type, search, offset])
  const { result, retry } = useRead(read, search ? 300 : 0)
  const open = (kind: 'respond' | 'history', item: Reminder) => { setNotice(''); setDialog({ kind, item }) }
  const counts = result.status === 'ready' ? result.data.counts : null
  return <>
    <PageHeader title="Pengingat Servis" description="Jadwal tiap jenis servis dihitung sendiri dari servis terakhirnya." />
    <div className="oil-tabs" role="group" aria-label="Daftar pengingat">
      {reminderViews.map((item) => <button key={item} type="button" aria-pressed={view === item}
        onClick={() => { setOffset(0); setNotice(''); setParams(item === 'due' ? {} : { daftar: item }, { replace: true }) }}>
        {viewText[item]}{counts && <span>{counts[item]}</span>}</button>)}
    </div>
    <div className="toolbar"><div className="search-field">
      <Search size={16} aria-hidden="true" />
      <FormField label="Cari pengingat" labelHidden>{(props) => <Input {...props} type="search" maxLength={80} placeholder="Cari plat, kendaraan, atau pelanggan"
        value={query} onChange={(event) => { setOffset(0); setQuery(event.target.value) }} />}</FormField>
    </div>
      <div className="toolbar-select"><FormField label="Jenis servis" labelHidden>{(props) => <SelectField {...props} value={type}
        options={[{ value: 'all', label: 'Semua jenis servis' }, ...maintenanceOptions]}
        onValueChange={(value) => { setOffset(0); setNotice(''); setType(value as MaintenanceType | 'all') }} />}</FormField></div>
    </div>
    <p role="status" className={notice ? 'notice' : 'sr-only'}>{notice}</p>
    {result.status === 'error' ? <ErrorState title="Pengingat gagal dimuat" description={result.description} onRetry={retry} />
      : result.status !== 'ready' ? <LoadingState label="Memuat pengingat…" />
      : !result.data.items.length ? <Card><EmptyState title={search ? 'Pengingat tidak ditemukan' : emptyText[view]} /></Card>
      : <Card>
        <ReminderList label={viewText[view]} items={result.data.items} onOpen={open} />
        {result.data.counts[view] > reminderPageSize && <Pagination count={result.data.items.length} limit={reminderPageSize} offset={offset}
          total={result.data.counts[view]} maxOffset={result.data.counts[view] - 1} onChange={setOffset} />}
      </Card>}
    {dialog?.kind === 'respond' && <ResponseDialog api={api} item={dialog.item} onClose={() => setDialog(null)} onSaved={(message) => {
      setDialog(null); setNotice(message); setOffset(0); retry()
    }} />}
    {dialog?.kind === 'history' && <HistoryDialog api={api} item={dialog.item} onClose={() => setDialog(null)} />}
  </>
}

const carName = (item: Reminder) => item.plate || item.vehicle || 'Tanpa plat'
/** Satu kendaraan dapat punya beberapa pengingat, jadi tombol menyebut jenisnya. */
const reminderName = (item: Reminder) => `${carName(item)}, ${maintenanceName(item.type)}`

type OpenDialog = (kind: 'respond' | 'history', item: Reminder) => void
const vehicleLine = (item: Reminder) => [item.plate && item.vehicle, item.customer ?? 'Pemilik belum tercatat'].filter(Boolean).join(' · ')
const due = (item: Reminder, today: string) => item.dueDate
  ? <span className={`font-bold ${item.overdue && item.view !== 'inactive' ? 'text-action' : 'text-ink'}`}>{dueText(item.dueDate, today)}</span> : '—'
/** Jadwal kontak hanya disebut bila berbeda dari jatuh temponya, misalnya karena ditunda. */
const contactLine = (item: Reminder) => item.visitDate ? `Janji datang ${formatPlainDate(item.visitDate, 'short')}` : item.nextDate && item.nextDate !== item.dueDate ? `Hubungi ${formatPlainDate(item.nextDate, 'short')}` : null
const invalidNumber = (item: Reminder) => item.view !== 'inactive' && !whatsappLink(item) && <p className="field-hint font-normal">Nomor WhatsApp belum valid</p>

function RowActions({ item, onOpen, compact = false }: { item: Reminder; onOpen: OpenDialog; compact?: boolean }) {
  const link = item.view === 'inactive' ? null : whatsappLink(item)
  const inactive = item.view === 'inactive'
  const size = compact ? ' management-icon-action' : ''
  return <div className="management-row-action flex gap-2">
    {link && <a className={`button button--primary${size}`} href={link} target="_blank" rel="noopener noreferrer" aria-label={`Hubungi pemilik ${reminderName(item)} via WhatsApp`}>
      <MessageCircle size={16} aria-hidden="true" />{!compact && 'WhatsApp'}</a>}
    <Button variant="light" className={size} aria-label={`${inactive ? 'Aktifkan pengingat' : 'Catat respons'} ${reminderName(item)}`} onClick={() => onOpen('respond', item)}>
      {compact ? inactive ? <BellRing size={16} aria-hidden="true" /> : <NotebookPen size={16} aria-hidden="true" /> : inactive ? 'Aktifkan' : 'Catat'}</Button>
  </div>
}

function ReminderList({ label, items, onOpen }: { label: string; items: Reminder[]; onOpen: OpenDialog }) {
  const today = jakartaDate()
  const trigger = (item: Reminder, text: string) => <button type="button" className="management-row-trigger wrap-anywhere text-start font-bold"
    aria-label={`Riwayat ${reminderName(item)}`} onClick={() => onOpen('history', item)}>{text}</button>
  const columns: DataColumn<Reminder>[] = [
    { key: 'vehicle', label: 'Kendaraan', rowHeader: true, render: (item) => <>{trigger(item, carName(item))}
      <p className="subheading wrap-anywhere font-normal">{vehicleLine(item)}</p>{invalidNumber(item)}</> },
    { key: 'type', label: 'Servis', width: '17%', render: (item) => maintenanceTypes[item.type].label },
    { key: 'last', label: 'Terakhir', width: '17%', render: (item) => item.lastDate ? <><strong>{sinceText(item.lastDate, today)}</strong>
      <p className="subheading">{formatPlainDate(item.lastDate, 'short')} · {item.source === 'djm' ? 'DJM' : 'Luar DJM'}</p></> : '—' },
    { key: 'due', label: 'Jatuh tempo', width: '17%', render: (item) => <>{due(item, today)}
      {item.dueDate && <p className="subheading">{formatPlainDate(item.dueDate, 'short')}</p>}
      {contactLine(item) && <p className="subheading">{contactLine(item)}</p>}</> },
    { key: 'action', label: 'Aksi', width: '15rem', render: (item) => <RowActions item={item} onOpen={onOpen} /> },
  ]
  return <ResponsiveDataList label={label} rows={items} columns={columns} renderCard={(item) =>
    <div className="management-list-card relative">
      <div className="min-w-0">
        {trigger(item, `${maintenanceTypes[item.type].label} · ${carName(item)}`)}
        <p className="subheading wrap-anywhere">{vehicleLine(item)}</p>
        <p className="subheading">{due(item, today)}{item.lastDate && ` · terakhir ${sinceText(item.lastDate, today)}`}</p>
        {contactLine(item) && <p className="subheading">{contactLine(item)}</p>}
        {invalidNumber(item)}
      </div>
      <RowActions item={item} onOpen={onOpen} compact />
    </div>} />
}

function ResponseDialog({ api, item, onClose, onSaved }: { api: OilReminderApi; item: Reminder; onClose: () => void; onSaved: (message: string) => void }) {
  const today = jakartaDate()
  const name = maintenanceName(item.type)
  const inactive = item.view === 'inactive'
  const [outcome, setOutcome] = useState(inactive ? 'reactivated' : 'visit_agreed')
  const [method, setMethod] = useState<ContactMethod>('whatsapp')
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  const requestKey = useRequestKey()
  const elsewhere = outcome === 'changed_elsewhere'
  const visit = outcome === 'visit_agreed'
  const dated = outcome !== 'opt_out' && outcome !== 'reactivated'
  const save = () => {
    if (dated && !date) { setError(elsewhere ? `Pilih tanggal ${name}.` : visit ? 'Pilih tanggal datang.' : 'Pilih tanggal kontak berikutnya.'); return }
    setError('')
    void command.execute((signal) => elsewhere
      ? api.recordExternal(requestKey(date, note.trim(), method), item.vehicleId, item.type, date, note.trim(), method, signal)
      : api.followUp(item, outcome, method, dated ? date : null, note.trim(), signal),
    () => onSaved(`Respons ${carName(item)} tersimpan.`), (failure) => setError(oilReminderError(failure)))
  }
  return <DialogShell open layout="popup" title={inactive ? 'Aktifkan kembali pengingat?' : 'Catat respons'}
    description={inactive ? `${reminderName(item)}. Pastikan pelanggan setuju dihubungi lagi.` : [reminderName(item), item.customer].filter(Boolean).join(' · ')}
    onDismiss={onClose} allowClose={() => !command.pending} footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : inactive ? 'Aktifkan' : 'Simpan'}</Button></>}>
    <div className="grid gap-4">
      {!inactive && <FormField label="Respons pelanggan">{(props) => <SelectField {...props} value={outcome} disabled={command.pending} options={activeOutcomes}
        onValueChange={(value) => { setError(''); setOutcome(value); setDate(value === 'no_response' ? addMonths(today, 6) : '') }} />}</FormField>}
      {dated && (elsewhere ? <FormField key="actual" label={`Tanggal ${name}`} required hint={`Jadwal berikutnya ${maintenanceTypes[item.type].interval} dari tanggal ini.`}>
        {(props) => <DatePicker {...props} value={date} max={today} disabled={command.pending} onChange={(value) => { setError(''); setDate(value) }} />}</FormField>
        : <FormField key={visit ? 'visit' : 'next'} label={visit ? 'Tanggal datang' : 'Hubungi lagi tanggal'} required hint={visit ? 'Pengingat muncul lagi di Perlu dihubungi pada tanggal ini.' : outcome === 'no_response' ? 'Bawaan 6 bulan dari hari ini, dapat diubah.' : undefined}>
          {(props) => <DatePicker {...props} value={date} min={visit ? today : addDays(today, 1)} max={addMonths(today, 36)} disabled={command.pending}
            onChange={(value) => { setError(''); setDate(value) }} />}</FormField>)}
      <FormField label="Dihubungi lewat">{(props) => <SelectField {...props} value={method} disabled={command.pending} options={methods}
        onValueChange={(value) => setMethod(value as ContactMethod)} />}</FormField>
      <FormField label="Catatan">{(props) => <textarea {...props} className="field-control" rows={2} maxLength={500} value={note} disabled={command.pending}
        onChange={(event) => setNote(event.target.value)} />}</FormField>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  </DialogShell>
}

function HistoryDialog({ api, item, onClose }: { api: OilReminderApi; item: Reminder; onClose: () => void }) {
  const read = useCallback((signal: AbortSignal) => api.history(item.vehicleId, item.type, signal), [api, item.vehicleId, item.type])
  const { result, retry } = useRead(read)
  return <DialogShell open layout="popup" title={`Riwayat ${reminderName(item)}`} onDismiss={onClose}
    footer={<ButtonLink variant="ghost" to={`${vehiclePath}/${item.vehicleId}`}>Buka Detail Kendaraan</ButtonLink>}>
    {result.status === 'ready' ? <OilHistoryView history={result.data} type={item.type} />
      : result.status === 'error' ? <ErrorState title="Riwayat gagal dimuat" description={result.description} onRetry={retry} />
      : <LoadingState label="Memuat riwayat…" />}
  </DialogShell>
}
