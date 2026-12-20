import { useState } from 'react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { Button, Input, StatusBadge } from '../../shared/ui/primitives'
import { estimateMoney, estimateSum } from './PkbEstimationForms'
import type { EstimationFlow } from './PkbEstimationSection'
import { estimationError } from './pkbEstimationApi'
import type { EstimateJob, QuoteReview } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import { quoteOwnerReviewEnabled } from './quoteReviewConfig'
import { useCommand } from './useCommand'

type Phase = 'draft' | 'owner' | 'returned' | 'customer' | 'decided'
const steps = [
  { id: 'draft', label: 'Disusun' },
  { id: 'owner', label: 'ACC Owner' },
  { id: 'customer', label: 'Ke pelanggan' },
  { id: 'decided', label: 'Keputusan' },
] as const

function cents(value: string) {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2))
}

/** Tahap penawaran dari data yang ada. Tanpa ACC Owner (flag mati), penawaran langsung "ke pelanggan". */
export function quotePhase(jobs: readonly EstimateJob[], review: QuoteReview | null, reviewOn: boolean): Phase {
  const lines = jobs.flatMap((job) => job.quotes.filter((quote) => quote.status !== 'superseded').flatMap((quote) => quote.lines))
  if (lines.length > 0 && lines.every((line) => line.decision)) return 'decided'
  if (!reviewOn) return 'customer'
  if (!review || review.status === 'returned') return review ? 'returned' : 'draft'
  return review.status === 'pending' ? 'owner' : 'customer'
}

function Timeline({ phase }: { phase: Phase }) {
  const index = phase === 'draft' ? 0 : phase === 'owner' || phase === 'returned' ? 1 : phase === 'customer' ? 2 : 3
  return <ol className="qs-steps" aria-label="Status penawaran">
    {steps.map((step, position) => <li key={step.id} className="qs-step" data-state={position < index || phase === 'decided' ? 'done' : position === index ? 'current' : 'todo'}
      data-warn={position === index && phase === 'returned' ? 'true' : undefined} aria-current={position === index ? 'step' : undefined}>
      <span className="qs-dot" aria-hidden="true">{position < index || phase === 'decided' ? '✓' : position + 1}</span>
      <span>{step.id === 'owner' && phase === 'returned' ? 'Dikembalikan' : step.label}</span>
    </li>)}
  </ol>
}

const phaseText: Record<Phase, { tone: 'amber' | 'green' | 'red' | 'neutral'; label: string }> = {
  draft: { tone: 'neutral', label: 'Belum diajukan ke Owner' }, owner: { tone: 'amber', label: 'Menunggu ACC Owner' },
  returned: { tone: 'red', label: 'Dikembalikan Owner' }, customer: { tone: 'green', label: 'Siap dikirim ke pelanggan' },
  decided: { tone: 'green', label: 'Pelanggan sudah memutuskan' },
}

function OwnerDecision({ flow, pkbId, review, subtotal }: { flow: EstimationFlow; pkbId: string; review: QuoteReview; subtotal: string }) {
  const [kind, setKind] = useState<'none' | 'percent' | 'amount'>('none')
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const base = cents(subtotal)
  const number = Number(value.replace(',', '.'))
  const valid = kind === 'none' || (value !== '' && Number.isFinite(number) && number >= 0 && (kind === 'percent' ? number <= 100 : BigInt(Math.round(number * 100)) <= base))
  const discount = kind === 'none' || !valid ? 0n : kind === 'percent' ? BigInt(Math.round(Number(base) * number / 100)) : BigInt(Math.round(number * 100))
  const total = estimateSum([String(Number(base - discount) / 100)])
  const send = (outcome: 'approved' | 'returned') => {
    if (!flow.api) return
    if (outcome === 'returned' && note.trim().length < 3) { setError('Isi alasan pengembalian minimal 3 karakter.'); return }
    if (outcome === 'approved' && !valid) { setError('Diskon tidak valid. Persen maksimal 100, nominal tidak boleh melebihi subtotal.'); return }
    setError('')
    void command.execute((signal) => flow.api!.decideReview(pkbId, review.id, key, {
      outcome, discountType: outcome === 'approved' && kind !== 'none' ? kind : null,
      discountValue: outcome === 'approved' && kind !== 'none' ? value.replace(',', '.') : null, note: note.trim() || null }, signal),
    () => flow.saved(outcome === 'approved' ? 'Penawaran disetujui Owner. Sekarang dapat dikirim ke pelanggan.' : 'Penawaran dikembalikan ke petugas.'),
    (failure) => setError(estimationError(failure)))
  }
  return <section aria-label="Persetujuan Owner" className="qs-owner">
    <h3 className="font-bold">Persetujuan Owner</h3>
    <fieldset className="qs-discount">
      <legend className="text-sm font-semibold">Diskon untuk seluruh penawaran</legend>
      <div role="radiogroup" aria-label="Jenis diskon" className="flex flex-wrap gap-2">
        {([['none', 'Tanpa diskon'], ['percent', 'Persen (%)'], ['amount', 'Nominal (Rp)']] as const).map(([id, label]) =>
          <label key={id} className="qs-radio"><input type="radio" name="discount-kind" checked={kind === id}
            onChange={() => { setKind(id); setValue('') }} />{label}</label>)}
      </div>
      {kind !== 'none' && <label className="grid gap-1 text-sm font-semibold">{kind === 'percent' ? 'Persentase diskon' : 'Nominal diskon'}
        <Input inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} /></label>}
    </fieldset>
    <p className="qs-preview" role="status">Total setelah diskon: <strong>{total}</strong></p>
    <label className="grid gap-1 text-sm font-semibold">Catatan (wajib bila dikembalikan)
      <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={command.pending} onClick={() => send('approved')}>Setujui &amp; Teruskan ke Pelanggan</Button>
      <Button variant="light" disabled={command.pending} onClick={() => send('returned')}>Kembalikan</Button>
    </div>
  </section>
}

/** Tahap 3 PKB: lembar penawaran (bill) dengan status ACC Owner → pelanggan. */
export function QuoteBill({ pkb, flow, jobs, children }: {
  pkb: PkbDetail; flow: EstimationFlow; jobs: readonly EstimateJob[]; children: (job: EstimateJob) => React.ReactNode
}) {
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const reviewOn = quoteOwnerReviewEnabled && flow.review !== null
  const quoted = jobs.filter((job) => job.quotes.length > 0)
  const latest = flow.review?.reviews[0] ?? null
  const phase = quotePhase(quoted, latest, reviewOn)
  const subtotal = estimateSum(quoted.map((job) => job.quotes[0]!.total))
  const subtotalRaw = quoted.reduce((sum, job) => sum + cents(job.quotes[0]!.total), 0n)
  const rawSubtotal = String(Number(subtotalRaw) / 100)
  const unsubmitted = flow.review?.unsubmitted ?? []
  const canSubmit = reviewOn && flow.context?.can_write && unsubmitted.length > 0 && (!latest || latest.status !== 'pending')
  const discounted = latest?.status === 'approved' && cents(latest.discount_amount) > 0n
  const status = phaseText[phase]
  const submit = () => {
    if (!flow.api) return
    setError('')
    void command.execute((signal) => flow.api!.submitReview(pkb.id, key, unsubmitted, signal),
      () => flow.saved('Penawaran diajukan ke Owner untuk disetujui.'), (failure) => setError(estimationError(failure)))
  }
  return <div className="qs">
    <div className="qs-head">
      <Timeline phase={phase} />
      <StatusBadge tone={status.tone}>{reviewOn || phase === 'decided' ? status.label : 'Penawaran tercatat'}</StatusBadge>
    </div>
    {reviewOn && latest?.status === 'returned' && <p role="alert" className="qs-note">Dikembalikan Owner{latest.note ? ': ' + latest.note : '.'} Revisi penawaran lalu ajukan ulang.</p>}
    {reviewOn && latest?.status === 'approved' && <p className="field-hint">Disetujui Owner{latest.decided_by ? ' (' + latest.decided_by + ')' : ''}
      {latest.decided_at ? ' · ' + formatWorkshopTimestamp(latest.decided_at) : ''}. Kirim ke pelanggan lalu catat keputusannya.</p>}
    {reviewOn && latest?.status === 'pending' && !flow.review?.can_decide && <p className="field-hint">Menunggu Owner menyetujui dan menentukan diskon.</p>}
    <article className="qb-quote-paper qs-paper" aria-label="Lembar penawaran">
      <header>
        <div><strong>Diant Jaya Motor</strong><p className="field-hint">PKB {pkb.number}</p></div>
        <div className="text-end text-sm">{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ')}</div>
      </header>
      <ul className="qs-jobs" aria-label="Penawaran per pekerjaan">
        {quoted.map((job) => {
          const quote = job.quotes[0]!
          return <li key={job.id} className="qs-job">
            <p className="font-semibold wrap-anywhere">{job.description}</p>
            <ul className="qs-lines">
              {quote.lines.map((line) => <li key={line.id} className="qs-line">
                <span className="wrap-anywhere">{line.label}{line.kind !== 'labor' && <span className="field-hint"> × {line.qty.replace(/\.0+$/, '')} {line.unit}</span>}</span>
                <span>{estimateMoney(line.amount)}</span>
              </li>)}
            </ul>
          </li>
        })}
      </ul>
      <dl className="qs-totals">
        <div><dt>Subtotal</dt><dd>{subtotal}</dd></div>
        {discounted && latest && <div><dt>Diskon{latest.discount_type === 'percent' && latest.discount_value ? ` ${Number(latest.discount_value)}%` : ''}</dt>
          <dd>− {estimateMoney(latest.discount_amount)}</dd></div>}
        <div className="qs-grand"><dt>Total</dt><dd>{discounted && latest ? estimateMoney(latest.grand_total) : subtotal}</dd></div>
      </dl>
    </article>
    {reviewOn && flow.review?.can_decide && latest?.status === 'pending' &&
      <OwnerDecision flow={flow} pkbId={pkb.id} review={latest} subtotal={rawSubtotal} />}
    {canSubmit && <div className="grid gap-2">
      <Button className="justify-self-start" disabled={command.pending} onClick={submit}>Ajukan ke Owner</Button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>}
    <details className="qs-detail" open>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Rincian, keputusan pelanggan, dan sparepart per pekerjaan</summary>
      <ul className="grid min-w-0 gap-3" aria-label="Penawaran per pekerjaan">
        {jobs.map((job) => <li key={job.id} className="min-w-0"><div className="card grid min-w-0 gap-2 p-3">
          <h3 className="font-semibold wrap-anywhere">{job.description}</h3>{children(job)}</div></li>)}
      </ul>
    </details>
  </div>
}
