import { useState } from 'react'
import type { ReactNode } from 'react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { Button, Input, StatusBadge } from '../../shared/ui/primitives'
import { estimateMoney, quantityText } from './PkbEstimationForms'
import type { EstimationFlow } from './PkbEstimationSection'
import { approvalChannels, estimationError } from './pkbEstimationApi'
import type { EstimateJob, QuotedLine, QuoteReview } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import type { ReviewGate } from './jobFlow'
import { formatRupiahCents } from '../../shared/rupiah'
import { BillTotals, DiscountFields, useDiscountDraft } from './DiscountEditor'
import type { DiscountDraft, EditorLine } from './DiscountEditor'
import { toCents } from './discountMath'
import { quoteDiscount } from './quoteSheet'
import { DeferDialog, DeferredBadge } from './PkbDeferred'
import { useCommand } from './useCommand'

type Phase = 'draft' | 'owner' | 'returned' | 'customer' | 'revise' | 'decided'
const gatePhase: Record<ReviewGate, Phase> = { submit: 'draft', wait: 'owner', decide: 'owner', returned: 'returned' }

/** Tahap penawaran dari data yang ada. Tanpa ACC Owner, penawaran langsung "ke pelanggan". */
function quotePhase(jobs: readonly EstimateJob[], gate: ReviewGate | null): Phase {
  const lines = jobs.flatMap((job) => job.quotes.filter((quote) => quote.status !== 'superseded').slice(0, 1).flatMap((quote) => quote.lines))
  const pendingLines = lines.some((line) => !line.decision)
  // Item ditolak tidak memerlukan versi baru: bila ada yang disetujui, pekerjaan lanjut dan item ditolak tidak ditagihkan.
  if (lines.length > 0 && !pendingLines) return lines.some((line) => line.decision?.outcome === 'approved') ? 'decided' : 'revise'
  return gate ? gatePhase[gate] : 'customer'
}

const phaseText: Record<Phase, { tone: 'amber' | 'green' | 'red' | 'neutral'; label: string }> = {
  draft: { tone: 'neutral', label: 'Belum diajukan ke Owner' }, owner: { tone: 'amber', label: 'Menunggu ACC Owner' },
  returned: { tone: 'red', label: 'Dikembalikan Owner' }, revise: { tone: 'red', label: 'Semua item ditolak' }, customer: { tone: 'green', label: 'Siap dikirim ke pelanggan' },
  decided: { tone: 'green', label: 'Pelanggan sudah memutuskan' },
}

function reviewLines(jobs: readonly EstimateJob[], review: QuoteReview): EditorLine[] {
  return jobs.flatMap((job) => job.quotes.filter((quote) => review.estimate_ids.includes(quote.id)).flatMap((quote) =>
    quote.lines.map((line) => ({ id: line.id, label: [line.label, line.brand].filter(Boolean).join(' '), detail: job.description,
      amount: toCents(line.amount), labor: line.kind === 'labor' }))))
}

/** Owner mengisi diskon lebih dulu; bon di bawahnya langsung menampilkan hasil yang akan diterima pelanggan. */
function OwnerDecision({ flow, pkbId, review, jobs, paper }: {
  flow: EstimationFlow; pkbId: string; review: QuoteReview; jobs: readonly EstimateJob[]; paper: (draft: DiscountDraft) => ReactNode
}) {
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
    // Hanya penawaran yang benar-benar tampil di lembar.
    const estimateIds = jobs.map((job) => job.quotes[0]!.id).filter((id) => review.estimate_ids.includes(id))
    void command.execute((signal) => flow.api!.decideReview(pkbId, review.id, key, { outcome, ...discount, estimateIds, note: note.trim() || null }, signal),
      () => flow.saved(outcome === 'approved' ? 'Penawaran disetujui. Sekarang dapat dikirim ke pelanggan.' : 'Penawaran dikembalikan ke petugas.'),
      (failure) => setError(estimationError(failure)))
  }
  return <section aria-label="Persetujuan Owner" className="qs-owner">
    <h3>Diskon</h3>
    <fieldset disabled={command.pending} className="grid min-w-0 gap-5 border-0 p-0">
      <legend className="sr-only">Diskon dan catatan</legend>
      <DiscountFields draft={draft} lines={lines} name="discount-kind" lineDiscounts />
      {paper(draft)}
      <label className="grid gap-1 text-sm font-semibold">{flow.owner ? 'Catatan (wajib bila dikembalikan)' : 'Catatan, misalnya sudah dikonfirmasi Owner lewat telepon'}
        <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
    </fieldset>
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={command.pending} onClick={() => send('approved')}>Setujui &amp; Teruskan ke Pelanggan</Button>
      <Button variant="light" disabled={command.pending} onClick={() => send('returned')}>Kembalikan</Button>
    </div>
  </section>
}

/** Pengajuan ACC: dipakai tombol Langkah Berikutnya dan Beri Diskon. */
export function useSubmitReview(flow: EstimationFlow, pkbId: string) {
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const { pending, execute } = useCommand()
  const submit = () => {
    const { api, review } = flow
    if (!api || !review) return
    setError('')
    void execute((signal) => api.submitReview(pkbId, key, review.unsubmitted, signal),
      () => flow.saved(review.can_decide ? 'Isi diskon di penawaran, lalu setujui.' : 'Penawaran diajukan ke Owner untuk disetujui.'),
      (failure) => setError(estimationError(failure)))
  }
  return { submit, pending, error }
}

/** Tahap 3 PKB: lembar penawaran (bill) dengan status ACC Owner → pelanggan. */
export function QuoteBill({ pkb, flow, jobs, children }: {
  pkb: PkbDetail; flow: EstimationFlow; jobs: readonly EstimateJob[]; children: (job: EstimateJob) => ReactNode
}) {
  const { submit, pending: submitting, error } = useSubmitReview(flow, pkb.id)
  const reviewOn = flow.review !== null
  const quoted = jobs.filter((job) => job.quotes.length > 0)
  const latest = flow.review?.reviews[0] ?? null
  const phase = quotePhase(quoted, flow.gate)
  const version = Math.max(1, ...quoted.map((job) => job.quotes[0]!.version))
  const canAct = Boolean(flow.context?.can_write)
  const subtotalRaw = quoted.reduce((sum, job) => sum + toCents(job.quotes[0]!.total), 0n)
  // Tanpa ACC Owner, pengajuan hanya dipakai untuk memberi diskon sebelum penawaran dikirim.
  const canDiscount = phase === 'customer' && canAct && flow.review?.can_decide && flow.review.unsubmitted.length > 0
  // Diskon dari setiap ACC Owner yang mencakup versi penawaran yang sedang tampil (penawaran utama dan tambahan).
  const shownQuotes = new Set(quoted.map((job) => job.quotes[0]!.id))
  const approvedReviews = (flow.review?.reviews ?? []).filter((item) => item.status === 'approved' &&
    item.estimate_ids.some((estimate) => shownQuotes.has(estimate)))
  const lineDiscount = new Map(approvedReviews.flatMap((item) => item.line_discounts.map((entry) => [entry.line_id, entry.amount] as const)))
  // Diskon total dihitung ulang dari baris yang masih tampil; bagian versi yang sudah direvisi tidak ikut.
  const shownDiscount = quoteDiscount(quoted.flatMap((job) => job.quotes[0]!.lines.map((line) => (
    { id: line.id, quoteId: job.quotes[0]!.id, amount: toCents(line.amount) }))), approvedReviews)
  const singlePercent = approvedReviews.length === 1 && [...shownQuotes].every((estimate) => approvedReviews[0]!.estimate_ids.includes(estimate)) && approvedReviews[0]!.discount_type === 'percent' ? approvedReviews[0]!.discount_value : null
  const [deferring, setDeferring] = useState<QuotedLine | null>(null)
  const rejectedCount = quoted.flatMap((job) => job.quotes[0]!.lines).filter((line) => line.decision?.outcome === 'rejected').length
  const deferredByLine = new Map(flow.deferred.map((item) => [item.line_id, item]))
  // Owner tidak menunggu dirinya sendiri: pengajuan yang tertunda tampil sebagai tugas persetujuannya.
  const status = phase === 'owner' && flow.review?.can_decide ? { tone: 'amber' as const, label: 'Perlu persetujuan Anda' } : phaseText[phase]
  const itemDiscount = (id: string, draft?: DiscountDraft) => toCents(lineDiscount.get(id) ?? '0') + (draft?.lineCents(id) ?? 0n)
  const paper = (draft?: DiscountDraft) => (
  <article className="qb-quote-paper qs-paper" aria-label="Lembar penawaran">
    <header>
      <div><strong>Diant Jaya Motor</strong><p className="field-hint">{pkb.number} · Penawaran v{version}</p></div>
      <div className="text-end text-sm">{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ')}</div>
    </header>
    <ul className="qs-jobs" aria-label="Penawaran per pekerjaan">
      {quoted.map((job) => {
        const quote = job.quotes[0]!
        return <li key={job.id} className="qs-job">
          <p className="font-semibold wrap-anywhere">{job.description}</p>
          <ul className="qs-lines">
            {quote.lines.map((line) => <li key={line.id} className="qs-line">
              <span className="wrap-anywhere">{line.kind === 'labor' && line.label === job.description ? 'Jasa' : [line.label, line.brand, line.part_number].filter(Boolean).join(' ')}
                {line.kind !== 'labor' && <span className="field-hint"> × {line.qty.replace(/\.0+$/, '')} {line.unit}</span>}
                {line.sku && <span className="field-hint block">{line.sku}</span>}
                {line.stock && toCents(line.stock.issued) > 0n && <span className="field-hint block">Keluar bersih {quantityText(line.stock.issued, line.unit)}</span>}
                {line.decision && <span className="field-hint block">{line.decision.outcome === 'approved' ? 'Disetujui pelanggan' : 'Ditolak pelanggan'}
                  {line.decision.evidence_reference && ' · ' + [line.decision.evidence_reference, approvalChannels[line.decision.channel],
                    formatWorkshopTimestamp(line.decision.confirmed_at), line.decision.actor && 'dicatat ' + line.decision.actor].filter(Boolean).join(' · ')}</span>}
                {itemDiscount(line.id, draft) > 0n && <span className="field-hint qs-line-discount block">Diskon item − {formatRupiahCents(itemDiscount(line.id, draft))}</span>}
                {(line.decision?.outcome === 'rejected') && (deferredByLine.has(line.id)
                  ? <DeferredBadge item={deferredByLine.get(line.id)!} />
                  : canAct && <Button variant="ghost" className="mt-1" onClick={() => setDeferring(line)}>Lain kali</Button>)}</span>
              <span>{estimateMoney(line.amount)}</span>
            </li>)}
          </ul>
        </li>
      })}
    </ul>
    <BillTotals subtotal={subtotalRaw} lineDiscount={shownDiscount.item} orderDiscount={shownDiscount.order}
      orderLabel={singlePercent ? ` ${Number(singlePercent)}%` : ''} draft={draft} />
  </article>
  )
  const deciding = reviewOn && flow.review?.can_decide && latest?.status === 'pending' ? latest : null
  return <div className="qs">
    <div className="qs-head">
      <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
    </div>
    {reviewOn && latest?.status === 'returned' && <p role="alert" className="qs-note">Dikembalikan Owner{latest.note ? ': ' + latest.note : '.'} Revisi penawaran lalu ajukan ulang.</p>}
    {reviewOn && latest?.status === 'approved' && <p className="field-hint">Di-ACC {latest.decided_by ?? 'Owner'}
      {latest.decided_at ? ' · ' + formatWorkshopTimestamp(latest.decided_at) : ''}. Kirim ke pelanggan lalu catat keputusannya.</p>}
    {reviewOn && latest?.status === 'pending' && !flow.review?.can_decide && <p className="field-hint">Menunggu Owner menyetujui dan menentukan diskon.</p>}
    {deciding ? <OwnerDecision flow={flow} pkbId={pkb.id} review={deciding} jobs={quoted} paper={paper} /> : paper()}
    {phase === 'decided' && (rejectedCount === 0
      ? <p className="field-hint">Semua item disetujui pelanggan. Pekerjaan dapat dikerjakan.</p>
      : <p className="field-hint">Pelanggan menyetujui sebagian. Item yang disetujui dapat dikerjakan; {rejectedCount} item ditolak tidak
        ditagihkan{' dan dapat ditandai "Lain kali"'}. Revisi penawaran hanya bila harga atau isi item berubah.</p>)}
    {canDiscount && <div className="grid gap-2">
      <Button variant="light" className="justify-self-start" disabled={submitting} onClick={submit}>Beri Diskon</Button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>}
    {deferring && <DeferDialog flow={flow} pkbId={pkb.id} line={deferring} onClose={() => setDeferring(null)} />}
    <div className="qs-actions" aria-label="Tindakan penawaran">
      {jobs.map((job) => <div key={job.id} className="min-w-0 empty:hidden">{children(job)}</div>)}
    </div>
  </div>
}
