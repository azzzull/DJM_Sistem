import { useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState } from '../../shared/ui/feedback'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { estimateMoney } from './PkbEstimationForms'
import type { EstimationFlow } from './PkbEstimationSection'
import { estimationError } from './pkbEstimationApi'
import type { DeferredRecommendation, QuotedLine } from './pkbEstimationApi'
import { useCommand } from './useCommand'

const followUps = [
  { months: 1, label: '1 bulan lagi' },
  { months: 3, label: '3 bulan lagi' },
  { months: 6, label: '6 bulan lagi' },
  { months: 0, label: 'Tanpa pengingat' },
] as const

/** Tanggal kalender WIB + n bulan, format YYYY-MM-DD (tanggal akhir bulan disesuaikan). */
export function followUpDate(months: number, now = new Date()) {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now).split('-').map(Number) as [number, number, number]
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, last))
  return target.toISOString().slice(0, 10)
}

export function formatDay(value: string) {
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'))
}

export function DeferredBadge({ item }: { item: DeferredRecommendation }) {
  return <span className="field-hint block"><StatusBadge tone="amber">Lain kali</StatusBadge>
    {item.follow_up_on ? ` Ingatkan ${formatDay(item.follow_up_on)}` : ''}</span>
}

/** Tandai item yang ditolak pelanggan sebagai rekomendasi "lain kali" untuk kunjungan berikutnya. */
export function DeferDialog({ flow, pkbId, line, onClose }: { flow: EstimationFlow; pkbId: string; line: QuotedLine; onClose: () => void }) {
  const [months, setMonths] = useState<number>(3)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const save = () => {
    if (!flow.api) return
    setError('')
    void command.execute((signal) => flow.api!.deferLine(pkbId, key, line.id, months ? followUpDate(months) : null, note.trim() || null, signal),
      () => { onClose(); flow.saved('Item ditandai "lain kali". Akan muncul lagi pada kunjungan berikutnya kendaraan ini.') },
      (failure) => setError(estimationError(failure)))
  }
  return <DialogShell open layout="popup" title="Tandai Lain Kali" onDismiss={onClose} allowClose={() => !command.pending}
    description={[line.label, line.brand].filter(Boolean).join(' ')}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : 'Simpan'}</Button>
    </>}>
    <fieldset disabled={command.pending} className="grid min-w-0 gap-3">
      <legend className="text-sm font-semibold">Ingatkan untuk ditawarkan lagi</legend>
      <div role="radiogroup" aria-label="Pengingat" className="flex flex-wrap gap-2">
        {followUps.map((option) => <label key={option.months} className="qs-radio">
          <input type="radio" name="defer-follow-up" checked={months === option.months} onChange={() => setMonths(option.months)} />{option.label}
        </label>)}
      </div>
      {months > 0 && <p className="field-hint">Pengingat {formatDay(followUpDate(months))}. Follow-up WhatsApp tetap manual.</p>}
      <FormField label="Catatan (opsional)" hint="Mis. kampas rem masih 30%.">{(props) =>
        <Input {...props} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />}</FormField>
    </fieldset>
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
  </DialogShell>
}

type Closing = { item: DeferredRecommendation; outcome: 'done' | 'dismissed' }

/** Kartu ringkasan: rekomendasi "lain kali" kendaraan ini dari PKB sebelumnya. */
export function DeferredCard({ flow, pkbId }: { flow: EstimationFlow; pkbId: string }) {
  const [closing, setClosing] = useState<Closing | null>(null)
  const items = flow.deferred.filter((item) => item.pkb_id !== pkbId)
  if (flow.deferredResult.status === 'error') return <ErrorState title="Rekomendasi tertunda gagal dimuat"
    description={flow.deferredResult.description} onRetry={flow.retryDeferred} />
  if (!items.length) return null
  const canAct = Boolean(flow.context?.can_write)
  return <section aria-label="Rekomendasi tertunda" className="card management-section">
    <header className="card-heading"><h2>Rekomendasi Tertunda</h2><StatusBadge tone="amber">{items.length}</StatusBadge></header>
    <div className="management-section-body grid min-w-0 gap-2">
      <p className="field-hint">Item yang ditunda pelanggan pada kunjungan sebelumnya. Tawarkan lagi bila masih diperlukan.</p>
      <ul className="grid min-w-0 gap-2" aria-label="Daftar rekomendasi tertunda">
        {items.map((item) => <li key={item.id}><Card className="grid min-w-0 gap-1 p-3">
          <p className="font-semibold wrap-anywhere">{item.description}</p>
          <p className="field-hint wrap-anywhere">{item.pkb_number} · {estimateMoney(item.quoted_amount)}
            {item.follow_up_on ? ` · ingatkan ${formatDay(item.follow_up_on)}` : ''}</p>
          {item.note && <p className="text-sm wrap-anywhere">{item.note}</p>}
          {canAct && <div className="flex flex-wrap gap-2">
            <Button variant="light" onClick={() => setClosing({ item, outcome: 'done' })}>Dikerjakan di PKB Ini</Button>
            <Button variant="ghost" onClick={() => setClosing({ item, outcome: 'dismissed' })}>Abaikan</Button>
          </div>}
        </Card></li>)}
      </ul>
    </div>
    {closing && <CloseDeferredDialog flow={flow} pkbId={pkbId} closing={closing} onClose={() => setClosing(null)} />}
  </section>
}

function CloseDeferredDialog({ flow, pkbId, closing, onClose }: { flow: EstimationFlow; pkbId: string; closing: Closing; onClose: () => void }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const done = closing.outcome === 'done'
  const save = () => {
    if (!flow.api) return
    setError('')
    void command.execute((signal) => flow.api!.closeDeferred(closing.item.id, key, closing.outcome, done ? pkbId : null, note.trim() || null, signal),
      () => { onClose(); flow.saved(done ? 'Rekomendasi ditandai dikerjakan di PKB ini.' : 'Rekomendasi diabaikan.') },
      (failure) => setError(estimationError(failure)))
  }
  return <DialogShell open layout="popup" title={done ? 'Dikerjakan di PKB Ini' : 'Abaikan Rekomendasi'} onDismiss={onClose}
    allowClose={() => !command.pending} description={closing.item.description}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : done ? 'Tandai Dikerjakan' : 'Abaikan'}</Button>
    </>}>
    {done && <p className="field-hint">Pastikan pekerjaan dan penawarannya sudah ditambahkan pada PKB ini.</p>}
    <FormField label="Catatan (opsional)">{(props) =>
      <Input {...props} value={note} maxLength={500} disabled={command.pending} onChange={(event) => setNote(event.target.value)} />}</FormField>
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
  </DialogShell>
}
