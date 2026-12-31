import { useCallback, useEffect, useState } from 'react'
import { formatRupiahCents } from '../../shared/rupiah'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, ButtonLink, Input, StatusBadge } from '../../shared/ui/primitives'
import { useCashierApi } from '../cashier/cashierApi'
import { invoiceDocument, invoiceNumber } from '../cashier/cashierDocument'
import { PrintButton } from '../cashier/PrintButton'
import { BillTotals, DiscountFields, useDiscountDraft } from './DiscountEditor'
import type { DiscountDraft, EditorLine } from './DiscountEditor'
import { centsValue, toCents } from './discountMath'
import { estimateMoney, quantityText } from './PkbEstimationForms'
import type { EstimationFlow } from './PkbEstimationSection'
import { estimationError } from './pkbEstimationApi'
import type { FinalBill, FinalBillContext, FinalBillLine } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import { flatBill } from './quoteSheet'
import { useCommand } from './useCommand'
import { useRead } from './useRead'

const kindLabels: Record<FinalBillLine['kind'], string> = { labor: 'Jasa', part: 'Sparepart', external_service: 'Jasa luar', non_stock: 'Non-stok' }
const statusText: Record<FinalBill['status'], { tone: 'amber' | 'green' | 'red'; label: string }> = {
  pending: { tone: 'amber', label: 'Menunggu ACC Owner' }, approved: { tone: 'green', label: 'Disetujui' },
  returned: { tone: 'red', label: 'Dikembalikan Owner' },
}

function qty(line: FinalBillLine) {
  return line.kind === 'labor' || line.kind === 'external_service' ? '' : quantityText(line.qty, line.unit ?? '')
}

/** Lembar tagihan: dipakai untuk pratinjau dan tagihan yang sudah diajukan. */
export function BillPaper({ pkb, lines, totals, title, draft, laborFlat = false }: {
  pkb: Pick<PkbDetail, 'number' | 'plate' | 'vehicle'>; lines: readonly FinalBillLine[]; title: string
  totals: { subtotal: bigint; lineDiscount?: bigint; orderDiscount?: bigint; orderLabel?: string }; draft?: DiscountDraft; laborFlat?: boolean
}) {
  const { labor, others, cut, net } = flatBill({ lines: [...lines], labor_flat: laborFlat })
  return <article className="qb-quote-paper qs-paper" aria-label={title}>
    <header>
      <div><strong>Diant Jaya Motor</strong><p className="field-hint">{pkb.number} · {title}</p></div>
      <div className="text-end text-sm">{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ')}</div>
    </header>
    <ul className="qs-lines" aria-label="Item tagihan">
      {labor.map((line) => <li key={line.line_id} className="qs-line"><span className="min-w-0 wrap-anywhere">{line.label}</span></li>)}
      {labor.length > 0 && <li className="qs-line font-semibold"><span>Total jasa</span><span>{formatRupiahCents(net)}</span></li>}
      {others.map((line) => {
        const discount = draft ? draft.lineCents(line.line_id) : toCents(line.discount ?? line.suggested_discount)
        const reduced = toCents(line.qty) < toCents(line.quoted_qty)
        return <li key={line.line_id} className="qs-line">
          <span className="min-w-0 wrap-anywhere">{line.label}
            <span className="field-hint block">{kindLabels[line.kind]}{qty(line) && ` · ${qty(line)} × ${estimateMoney(line.price)}`}
              {reduced && ` · disetujui ${quantityText(line.quoted_qty, line.unit ?? '')}`}</span>
            {discount > 0n && <span className="field-hint qs-line-discount block">Diskon item − {formatRupiahCents(discount)}</span>}</span>
          <span>{estimateMoney(line.amount)}</span>
        </li>
      })}
    </ul>
    <BillTotals {...totals} subtotal={totals.subtotal - cut} lineDiscount={(totals.lineDiscount ?? 0n) - cut} total="Total tagihan" draft={draft} />
  </article>
}

export function billTotals(bill: FinalBill) {
  return { subtotal: toCents(bill.subtotal), lineDiscount: toCents(bill.line_discount_amount), orderDiscount: toCents(bill.order_discount_amount),
    orderLabel: bill.discount_type === 'percent' && bill.discount_value ? ` ${Number(bill.discount_value)}%` : undefined }
}

function OwnerBillDecision({ flow, pkb, bill, onSaved }: { flow: EstimationFlow; pkb: PkbDetail; bill: FinalBill; onSaved: (message: string) => void }) {
  const lines: EditorLine[] = bill.lines.map((line) => ({ id: line.line_id, label: line.label, detail: kindLabels[line.kind],
    amount: toCents(line.amount), labor: line.kind === 'labor' }))
  // Penawaran borongan diteruskan: harga keseluruhan jasa yang terpakai menjadi isian awal.
  const wasFlat = flow.review?.reviews.some((review) => review.status === 'approved' && review.labor_flat) && lines.some((line) => line.labor)
  const draft = useDiscountDraft(toCents(bill.subtotal), lines, {
    laborFlat: wasFlat ? centsValue(flatBill({ ...bill, labor_flat: true }).net) : undefined,
    lines: Object.fromEntries(bill.lines.map((line) => [line.line_id, toCents(line.discount ?? line.suggested_discount)])),
    kind: toCents(bill.order_discount_amount) > 0n ? 'amount' : 'none',
    value: toCents(bill.order_discount_amount) > 0n ? bill.order_discount_amount : '',
  })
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
    void command.execute((signal) => flow.api!.decideFinalBill(pkb.id, bill.id, key, { outcome, ...discount, note: note.trim() || null }, signal),
      () => onSaved(outcome === 'approved' ? 'Tagihan aktual disetujui dan siap dikirim ke pelanggan.' : 'Tagihan dikembalikan ke petugas.'),
      (failure) => setError(estimationError(failure)))
  }
  return <section aria-label="Persetujuan tagihan" className="qs-owner">
    <h3>Diskon</h3>
    <p className="field-hint -mt-4">Diskon terisi dari ACC penawaran (diskon item disesuaikan dengan jumlah terpakai). Ubah bila perlu.</p>
    <fieldset disabled={command.pending} className="grid min-w-0 gap-5 border-0 p-0">
      <legend className="sr-only">Diskon dan catatan tagihan</legend>
      <DiscountFields draft={draft} lines={lines} name="bill-discount-kind" />
      <BillPaper pkb={pkb} lines={bill.lines} title={`Tagihan aktual v${bill.version}`} totals={{ subtotal: toCents(bill.subtotal) }} draft={draft} />
      <label className="grid gap-1 text-sm font-semibold">{flow.owner ? 'Catatan (wajib bila dikembalikan)' : 'Catatan, misalnya sudah dikonfirmasi Owner lewat telepon'}
        <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
    </fieldset>
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={command.pending} onClick={() => send('approved')}>Setujui Tagihan</Button>
      <Button variant="light" disabled={command.pending} onClick={() => send('returned')}>Kembalikan</Button>
    </div>
  </section>
}

/** Tagihan sudah di-ACC: cetak invoice dan lanjut pelunasan di halaman Kasir. */
function BillActions({ pkb }: { pkb: PkbDetail }) {
  const cashier = useCashierApi()
  if (!cashier) return null
  return <div className="flex flex-wrap items-start gap-2">
    <ButtonLink to={`/kasir?tab=servis&id=${pkb.id}`}>Bayar / Pelunasan di Kasir</ButtonLink>
    <PrintButton name="Invoice" build={async (signal) => invoiceDocument(await cashier.getPkb(pkb.id, signal), pkb.complaint)} />
  </div>
}

export type BillState = { status: FinalBill['status'] | 'none'; ready: boolean; canDecide: boolean }

/** Tagihan aktual (048): item disetujui × pemakaian nyata, diajukan ke Owner setelah semua pekerjaan selesai. */
export function FinalBillSection({ pkb, flow, revision, onBill }: {
  pkb: PkbDetail; flow: EstimationFlow; revision: number; onBill: (bill: BillState) => void
}) {
  const [localRevision, setLocalRevision] = useState(0)
  const reader = useCallback((signal: AbortSignal) => flow.api!.loadFinalBill(pkb.id, signal), [flow.api, pkb.id])
  const { result, retry } = useRead(flow.api ? reader : null, 0, revision + localRevision)
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const loaded = result.status === 'ready' ? result.data : null
  useEffect(() => {
    if (loaded) onBill({ status: loaded.bills[0]?.status ?? 'none', ready: loaded.ready, canDecide: loaded.can_decide })
  }, [loaded, onBill])
  if (result.status === 'error') return <ErrorState title="Tagihan aktual gagal dimuat" description={result.description} onRetry={retry} />
  if (result.status !== 'ready') return <LoadingState label="Memuat tagihan aktual…" />
  const data: FinalBillContext = result.data
  const latest = data.bills[0] ?? null
  const canWrite = Boolean(flow.context?.can_write)
  const saved = (message: string) => { setLocalRevision((value) => value + 1); flow.saved(message) }
  const canSubmit = canWrite && data.ready && (!latest || latest.status === 'returned') && data.preview.lines.length > 0
  const submit = () => {
    if (!flow.api) return
    setError('')
    void command.execute((signal) => flow.api!.submitFinalBill(pkb.id, key, signal),
      () => { setKey(crypto.randomUUID()); saved(data.can_decide ? 'Tagihan aktual dibuat. Periksa diskon, lalu setujui.' : 'Tagihan aktual diajukan ke Owner.') }, (failure) => setError(estimationError(failure)))
  }
  const preview = data.preview
  const showPreview = !latest || latest.status === 'returned'
  const deciding = latest?.status === 'pending' && data.can_decide
  return <div className="qs">
    <div className="qs-head">
      <p className="field-hint">Hanya item yang disetujui pelanggan dan benar-benar terpakai. Item ditolak tidak ikut ditagihkan.</p>
      {latest && <StatusBadge tone={statusText[latest.status].tone}>{statusText[latest.status].label}</StatusBadge>}
    </div>
    {latest?.status === 'returned' && <p role="alert" className="qs-note">Dikembalikan Owner{latest.note ? ': ' + latest.note : '.'} Perbaiki
      pemakaian atau pekerjaan bila perlu, lalu ajukan ulang.</p>}
    {!data.ready && <p className="field-hint">Tagihan dapat diajukan setelah semua pekerjaan selesai ({data.open_jobs} belum selesai).
      Di bawah ini perkiraan sementara.</p>}
    {showPreview ? preview.lines.length > 0
      ? <BillPaper pkb={pkb} lines={preview.lines} title="Perkiraan tagihan aktual" totals={{ subtotal: toCents(preview.subtotal),
        lineDiscount: toCents(preview.suggested_line_discount), orderDiscount: toCents(preview.suggested_order_discount) }} />
      : <p className="field-hint">Belum ada item disetujui yang terpakai.</p>
      : !deciding && <BillPaper pkb={pkb} lines={latest!.lines} title={`Tagihan aktual v${latest!.version}`} totals={billTotals(latest!)} laborFlat={latest!.labor_flat} />}
    {latest?.status === 'pending' && (deciding
      ? <OwnerBillDecision key={latest.id} flow={flow} pkb={pkb} bill={latest} onSaved={saved} />
      : <p className="field-hint">Diajukan {latest.submitted_by ? latest.submitted_by + ' · ' : ''}{formatWorkshopTimestamp(latest.submitted_at)}.
        Menunggu Owner menyetujui dan menetapkan diskon akhir.</p>)}
    {latest?.status === 'approved' && <p className="field-hint">Disetujui {latest.decided_by ?? 'Owner'}
      {latest.decided_at ? ' · ' + formatWorkshopTimestamp(latest.decided_at) : ''}. Invoice {invoiceNumber(pkb.number, latest.version)} siap
      dikirim ke pelanggan.</p>}
    {latest?.status === 'approved' && <BillActions pkb={pkb} />}
    {canSubmit && <div className="grid gap-2">
      <Button className="justify-self-start" disabled={command.pending} onClick={submit}>
        {command.pending ? 'Mengajukan…' : data.can_decide && !flow.owner ? 'Buat Tagihan' : latest ? `Ajukan Ulang ke Owner (v${latest.version + 1})` : 'Ajukan Tagihan ke Owner'}</Button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>}
  </div>
}
