import { useState } from 'react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { Button, Input, StatusBadge } from '../../shared/ui/primitives'
import { estimateMoney, estimateSum, quantityText } from './PkbEstimationForms'
import type { EstimationFlow } from './PkbEstimationSection'
import { estimationError } from './pkbEstimationApi'
import type { EstimateJob, QuotedLine, QuoteReview, QuoteReviewContext } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import { finalBillEnabled, quoteOwnerReviewEnabled } from './quoteReviewConfig'
import { formatRupiahCents } from '../../shared/rupiah'
import { DiscountFields, useDiscountDraft } from './DiscountEditor'
import type { EditorLine } from './DiscountEditor'
import { toCents } from './discountMath'
import { DeferDialog, DeferredBadge } from './PkbDeferred'
import { useCommand } from './useCommand'

type Phase = 'draft' | 'owner' | 'returned' | 'customer' | 'revise' | 'decided'
const steps = [
  { id: 'draft', label: 'Disusun' },
  { id: 'owner', label: 'ACC Owner' },
  { id: 'customer', label: 'Ke pelanggan' },
  { id: 'decided', label: 'Keputusan' },
] as const

/** Tahap penawaran dari data yang ada. Tanpa ACC Owner (flag mati), penawaran langsung "ke pelanggan". */
export function quotePhase(jobs: readonly EstimateJob[], review: QuoteReviewContext | null, reviewOn: boolean): Phase {
  const lines = jobs.flatMap((job) => job.quotes.filter((quote) => quote.status !== 'superseded').slice(0, 1).flatMap((quote) => quote.lines))
  const pendingLines = lines.some((line) => !line.decision)
  // Item ditolak tidak memerlukan versi baru: bila ada yang disetujui, pekerjaan lanjut dan item ditolak tidak ditagihkan.
  if (lines.length > 0 && !pendingLines) return lines.some((line) => line.decision?.outcome === 'approved') ? 'decided' : 'revise'
  if (!reviewOn || !review) return 'customer'
  const latest = review.reviews[0]
  if (latest?.status === 'pending' && review.unsubmitted.length === 0) return 'owner'
  if (review.unsubmitted.length > 0) return latest?.status === 'returned' ? 'returned' : 'draft'
  return latest?.status === 'returned' ? 'returned' : latest?.status === 'approved' ? 'customer' : 'draft'
}

function Timeline({ phase }: { phase: Phase }) {
  const index = phase === 'draft' ? 0 : phase === 'owner' || phase === 'returned' ? 1 : phase === 'customer' ? 2 : 3
  return <ol className="qs-steps" aria-label="Status penawaran">
    {steps.map((step, position) => <li key={step.id} className="qs-step" data-state={position < index || phase === 'decided' ? 'done' : position === index ? 'current' : 'todo'}
      data-warn={position === index && (phase === 'returned' || phase === 'revise') ? 'true' : undefined} aria-current={position === index ? 'step' : undefined}>
      <span className="qs-dot" aria-hidden="true">{position < index || phase === 'decided' ? '✓' : position + 1}</span>
      <span>{step.id === 'owner' && phase === 'returned' ? 'Dikembalikan' : step.id === 'decided' && phase === 'revise' ? 'Ada yang ditolak' : step.label}</span>
    </li>)}
  </ol>
}

const phaseText: Record<Phase, { tone: 'amber' | 'green' | 'red' | 'neutral'; label: string }> = {
  draft: { tone: 'neutral', label: 'Belum diajukan ke Owner' }, owner: { tone: 'amber', label: 'Menunggu ACC Owner' },
  returned: { tone: 'red', label: 'Dikembalikan Owner' }, revise: { tone: 'red', label: 'Semua item ditolak · perlu revisi' }, customer: { tone: 'green', label: 'Siap dikirim ke pelanggan' },
  decided: { tone: 'green', label: 'Pelanggan sudah memutuskan' },
}

function reviewLines(jobs: readonly EstimateJob[], review: QuoteReview): EditorLine[] {
  return jobs.flatMap((job) => job.quotes.filter((quote) => review.estimate_ids.includes(quote.id)).flatMap((quote) =>
    quote.lines.map((line) => ({ id: line.id, label: [line.label, line.brand].filter(Boolean).join(' '), detail: job.description,
      amount: toCents(line.amount) }))))
}

function OwnerDecision({ flow, pkbId, review, jobs }: { flow: EstimationFlow; pkbId: string; review: QuoteReview; jobs: readonly EstimateJob[] }) {
  const lines = reviewLines(jobs, review)
  const draft = useDiscountDraft(toCents(review.subtotal), lines)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const send = (outcome: 'approved' | 'returned') => {
    if (!flow.api) return
    if (outcome === 'returned' && note.trim().length < 3) { setError('Isi alasan pengembalian minimal 3 karakter.'); return }
    if (outcome === 'approved' && draft.result.error) { setError(draft.result.error); return }
    setError('')
    const discount = outcome === 'approved' ? draft.payload() : { lineDiscounts: [], discountType: null, discountValue: null }
    void command.execute((signal) => flow.api!.decideReview(pkbId, review.id, key, { outcome, ...discount, note: note.trim() || null }, signal),
      () => flow.saved(outcome === 'approved' ? 'Penawaran disetujui Owner. Sekarang dapat dikirim ke pelanggan.' : 'Penawaran dikembalikan ke petugas.'),
      (failure) => setError(estimationError(failure)))
  }
  return <section aria-label="Persetujuan Owner" className="qs-owner">
    <h3 className="font-bold">Persetujuan Owner</h3>
    <fieldset disabled={command.pending} className="grid min-w-0 gap-3 border-0 p-0">
      <legend className="sr-only">Diskon dan catatan</legend>
      <DiscountFields draft={draft} lines={lines} name="discount-kind" lineDiscounts={finalBillEnabled} />
      <label className="grid gap-1 text-sm font-semibold">Catatan (wajib bila dikembalikan)
        <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
    </fieldset>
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
  const phase = quotePhase(quoted, flow.review, reviewOn)
  const version = Math.max(1, ...quoted.map((job) => job.quotes[0]!.version))
  const rejectedJob = quoted.find((job) => job.quotes[0]!.lines.some((line) => line.decision?.outcome === 'rejected'))
  const canAct = Boolean(flow.context?.can_write)
  const subtotal = estimateSum(quoted.map((job) => job.quotes[0]!.total))
  const subtotalRaw = quoted.reduce((sum, job) => sum + toCents(job.quotes[0]!.total), 0n)
  const unsubmitted = flow.review?.unsubmitted ?? []
  const canSubmit = reviewOn && flow.context?.can_write && unsubmitted.length > 0
  // Diskon dari setiap ACC Owner yang mencakup versi penawaran yang sedang tampil (penawaran utama dan tambahan).
  const shownQuotes = new Set(quoted.map((job) => job.quotes[0]!.id))
  const approvedReviews = (flow.review?.reviews ?? []).filter((item) => item.status === 'approved' &&
    item.estimate_ids.some((estimate) => shownQuotes.has(estimate)))
  const lineDiscount = new Map(approvedReviews.flatMap((item) => item.line_discounts.map((entry) => [entry.line_id, entry.amount] as const)))
  const lineDiscountTotal = quoted.flatMap((job) => job.quotes[0]!.lines).reduce((sum, line) => sum + toCents(lineDiscount.get(line.id) ?? '0'), 0n)
  const orderDiscountTotal = approvedReviews.reduce((sum, item) => sum + toCents(item.discount_amount) - toCents(item.line_discount_amount), 0n)
  const singlePercent = approvedReviews.length === 1 && approvedReviews[0]!.discount_type === 'percent' ? approvedReviews[0]!.discount_value : null
  const discounted = lineDiscountTotal + orderDiscountTotal > 0n
  const [deferring, setDeferring] = useState<QuotedLine | null>(null)
  const rejectedCount = quoted.flatMap((job) => job.quotes[0]!.lines).filter((line) => line.decision?.outcome === 'rejected').length
  const deferredByLine = new Map(flow.deferred.map((item) => [item.line_id, item]))
  // Owner tidak menunggu dirinya sendiri: pengajuan yang tertunda tampil sebagai tugas persetujuannya.
  const status = phase === 'owner' && flow.review?.can_decide ? { tone: 'amber' as const, label: 'Perlu persetujuan Anda' } : phaseText[phase]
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
        <div><strong>Diant Jaya Motor</strong><p className="field-hint">PKB {pkb.number} · Penawaran v{version}</p></div>
        <div className="text-end text-sm">{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ')}</div>
      </header>
      <ul className="qs-jobs" aria-label="Penawaran per pekerjaan">
        {quoted.map((job) => {
          const quote = job.quotes[0]!
          return <li key={job.id} className="qs-job">
            <p className="font-semibold wrap-anywhere">{job.description}</p>
            <ul className="qs-lines">
              {quote.lines.map((line) => <li key={line.id} className="qs-line">
                <span className="wrap-anywhere">{[line.label, line.brand, line.part_number].filter(Boolean).join(' ')}
                  {line.kind !== 'labor' && <span className="field-hint"> × {line.qty.replace(/\.0+$/, '')} {line.unit}</span>}
                  {line.sku && <span className="field-hint block">{line.sku}</span>}
                  {line.stock && toCents(line.stock.issued) > 0n && <span className="field-hint block">Keluar bersih {quantityText(line.stock.issued, line.unit)}</span>}
                  {line.decision && <span className="field-hint block">{line.decision.outcome === 'approved' ? 'Disetujui pelanggan' : 'Ditolak pelanggan'}</span>}
                  {lineDiscount.has(line.id) && <span className="field-hint qs-line-discount block">Diskon item − {estimateMoney(lineDiscount.get(line.id)!)}</span>}
                  {finalBillEnabled && line.decision?.outcome === 'rejected' && (deferredByLine.has(line.id)
                    ? <DeferredBadge item={deferredByLine.get(line.id)!} />
                    : canAct && <Button variant="ghost" className="mt-1" onClick={() => setDeferring(line)}>Lain kali</Button>)}</span>
                <span>{estimateMoney(line.amount)}</span>
              </li>)}
            </ul>
          </li>
        })}
      </ul>
      <dl className="qs-totals">
        <div><dt>Subtotal</dt><dd>{subtotal}</dd></div>
        {lineDiscountTotal > 0n && <div><dt>Diskon item</dt><dd>− {formatRupiahCents(lineDiscountTotal)}</dd></div>}
        {orderDiscountTotal > 0n && <div><dt>Diskon{singlePercent ? ` ${Number(singlePercent)}%` : ''}</dt>
          <dd>− {formatRupiahCents(orderDiscountTotal)}</dd></div>}
        <div className="qs-grand"><dt>Total</dt><dd>{discounted ? formatRupiahCents(subtotalRaw - lineDiscountTotal - orderDiscountTotal) : subtotal}</dd></div>
      </dl>
    </article>
    {reviewOn && flow.review?.can_decide && latest?.status === 'pending' &&
      <OwnerDecision flow={flow} pkbId={pkb.id} review={latest} jobs={quoted} />}
    {phase === 'customer' && canAct && <div className="qs-cta">
      <p className="field-hint">{reviewOn ? 'Owner sudah menyetujui. Kirim ke pelanggan, lalu catat jawabannya.' : 'Catat jawaban pelanggan atas penawaran ini.'}</p>
      <Button className="justify-self-start" onClick={() => flow.open({ action: 'decision' })}>Pelanggan Menyetujui Penawaran</Button>
    </div>}
    {phase === 'revise' && canAct && rejectedJob && <div className="qs-cta">
      <p className="qs-note">Ada item yang ditolak pelanggan. Revisi harga atau item{reviewOn ? ', ajukan ke Owner untuk disetujui,' : ''} lalu kirim sebagai versi {version + 1}.</p>
      <Button className="justify-self-start" onClick={() => flow.open({ action: 'quote', job: rejectedJob })}>Revisi Penawaran (v{version + 1})</Button>
    </div>}
    {phase === 'decided' && (rejectedCount === 0
      ? <p className="field-hint">Semua item disetujui pelanggan. Pekerjaan dapat dikerjakan.</p>
      : <p className="field-hint">Pelanggan menyetujui sebagian. Item yang disetujui dapat dikerjakan; {rejectedCount} item ditolak tidak
        ditagihkan{finalBillEnabled ? ' dan dapat ditandai "Lain kali"' : ''}. Revisi penawaran hanya bila harga atau isi item berubah.</p>)}
    {canSubmit && <div className="grid gap-2">
      <Button className="justify-self-start" disabled={command.pending} onClick={submit}>Ajukan ke Owner</Button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>}
    {deferring && <DeferDialog flow={flow} pkbId={pkb.id} line={deferring} onClose={() => setDeferring(null)} />}
    <div className="qs-actions" aria-label="Tindakan penawaran">
      {jobs.map((job) => <div key={job.id} className="min-w-0 empty:hidden">{children(job)}</div>)}
    </div>
  </div>
}
