import { useCallback, useState } from 'react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { Button, ButtonLink, StatusBadge } from '../../shared/ui/primitives'
import { useCurrentStaff } from '../auth/AuthProvider'
import { workshopPartsEnabled } from '../inventory-master/workshopParts'
import { phaseAEnabled, procurementForPart } from '../procurement/procurementPrefill'
import { stockAmount, stockMillis } from '../inventory-stock/StockQuantityInput'
import { DecisionForm, estimateMoney, nonStockActions, NonStockForm, PkbStockForm, quantityText, QuoteForm } from './PkbEstimationForms'
import type { StockSelection } from './PkbEstimationForms'
import { approvalChannels, pkbCompletionEnabled, priceSourceLabels, usePkbEstimation } from './pkbEstimationApi'
import type { EstimateJob, NonStockAction, NonStockItem, Quote, QuotedLine } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import { ownerInboxEnabled } from '../approvals/approvalsConfig'
import { useRead } from './useRead'
import { finalBillEnabled, quoteOwnerReviewEnabled } from './quoteReviewConfig'
import { procurementSimpleEnabled } from '../procurement/simpleConfig'

type NonStockSelection = { action: 'non-stock'; job: EstimateJob; operation: NonStockAction; item?: NonStockItem }
export type EstimateSelection = { action: 'quote'; job: EstimateJob } | { action: 'decision' } |
  StockSelection | NonStockSelection

/** State bersama untuk penawaran, keputusan pelanggan, dan sparepart PKB. Dipakai kartu pekerjaan dan tombol Langkah Berikutnya. */
export function usePkbEstimationFlow(pkb: PkbDetail, revision: number, onSaved: () => void) {
  const api = usePkbEstimation()
  const owner = useCurrentStaff()?.role === 'owner'
  const reader = useCallback((signal: AbortSignal) => api!.load(pkb.id, signal), [api, pkb.id])
  const { result, retry } = useRead(api ? reader : null, 0, revision)
  const reviewReader = useCallback((signal: AbortSignal) => api!.loadReview(pkb.id, signal), [api, pkb.id])
  const { result: reviewResult, retry: retryReview } = useRead(api && quoteOwnerReviewEnabled ? reviewReader : null, 0, revision)
  const review = reviewResult.status === 'ready' ? reviewResult.data : null
  const [selected, setSelected] = useState<EstimateSelection | null>(null)
  const [notice, setNotice] = useState('')
  const close = () => setSelected(null)
  const saved = (message: string) => {
    close()
    setNotice(message)
    onSaved()
  }
  const open = (selection: EstimateSelection) => {
    setNotice('')
    setSelected(selection)
  }
  const context = result.status === 'ready' ? result.data : null
  // 048: rekomendasi "lain kali" milik kendaraan PKB ini (termasuk dari PKB sebelumnya).
  const vehicleId = context?.vehicle_id ?? null
  const deferredReader = useCallback((signal: AbortSignal) => api!.listDeferred(vehicleId!, false, signal), [api, vehicleId])
  const { result: deferredResult, retry: retryDeferred } = useRead(api && finalBillEnabled && vehicleId ? deferredReader : null, 0, revision)
  const deferred = deferredResult.status === 'ready' ? deferredResult.data : []
  // Keputusan pelanggan baru boleh dicatat setelah Owner menyetujui (bila ACC Owner aktif dan diwajibkan).
  const awaitingOwner = Boolean(review?.required) && (review!.unsubmitted.length > 0 || review!.reviews[0]?.status !== 'approved')
  return { api, awaitingOwner, owner, result, retry, context, review, reviewResult, retryReview, selected, notice, open, close, saved,
    deferred, deferredResult, retryDeferred }
}
export type EstimationFlow = ReturnType<typeof usePkbEstimationFlow>

/** Penawaran terbaru yang masih punya item belum diputuskan, dari semua pekerjaan PKB. */
export function pendingQuotes(context: { jobs: EstimateJob[] }) {
  return context.jobs.filter((job) => job.status !== 'completed' && job.quotes[0]?.status === 'sent' && job.quotes[0].lines.some(({ decision }) => !decision))
    .map((job) => ({ job, quote: job.quotes[0]! }))
}

export function EstimateDialogs({ flow, pkb }: { flow: EstimationFlow; pkb: PkbDetail }) {
  const { api, context, selected, close, saved } = flow
  if (!api) return null
  return <>
    {context && selected?.action === 'quote' && <QuoteForm api={api} context={context} job={selected.job} pkbNumber={pkb.number}
      vehicleLabel={[pkb.plate, pkb.vehicle, pkb.customer].filter(Boolean).join(' · ')} onClose={close} onSaved={saved} />}
    {selected?.action === 'decision' && context && <DecisionForm api={api} pkbId={pkb.id}
      pending={pendingQuotes(context)} onClose={close} onSaved={saved} />}
    {selected?.action === 'non-stock' && <NonStockForm api={api} pkbId={pkb.id} job={selected.job} item={selected.item}
      action={selected.operation} onClose={close} onSaved={saved} />}
    {(selected?.action === 'issue' || selected?.action === 'return') &&
      <PkbStockForm api={api} pkb={pkb} selection={selected} onClose={close} onSaved={saved} />}
  </>
}

/** Isi kartu pekerjaan: barang non-stok, penawaran terbaru, serta riwayat versi dan barang keluar. */
export function EstimateJobDetails({ job, flow, pkbNumber, actionsOnly }: { job: EstimateJob; flow: EstimationFlow; pkbNumber: string; actionsOnly?: boolean }) {
  const { context, owner, open } = flow
  const latest = job.quotes[0]
  const editable = Boolean(context?.can_write) && job.status !== 'completed'
  return <>
    {job.legacy_quote && <p className="field-hint">Pekerjaan memakai penawaran lama.</p>}
    {phaseAEnabled && job.non_stock_items && !job.legacy_quote && job.non_stock_items.length > 0 &&
      <NonStockItems job={job} items={job.non_stock_items} editable={editable} owner={owner}
        onAction={(operation, item) => open({ action: 'non-stock', job, operation, item })} />}
    {latest && <QuoteDetails quote={latest} pkbNumber={pkbNumber} completed={pkbCompletionEnabled && job.status === 'completed'}
      decide={editable && !flow.awaitingOwner && latest.status === 'sent' ? () => open({ action: 'decision' }) : undefined}
      issue={editable && job.work_approved ? (line) => open({ action: 'issue', job, line }) : undefined} actionsOnly={actionsOnly} />}
    {!actionsOnly && job.quotes.length > 1 && <details className="grid min-w-0 gap-2">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Penawaran sebelumnya</summary>
      <div className="grid min-w-0 gap-3">
        {job.quotes.slice(1).map((quote) => <QuoteDetails key={quote.id} quote={quote} />)}
      </div>
    </details>}
    {job.issues.length > 0 && <details className="grid min-w-0 gap-2">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Barang keluar dan retur</summary>
      <ul className="grid min-w-0 gap-2" aria-label="Pengeluaran sparepart">
        {job.issues.map((issue) => <li key={issue.id} className="grid min-w-0 gap-2 border-t border-line pt-2">
          <p className="font-semibold wrap-anywhere">{issue.sku} · {issue.label} · {quantityText(issue.qty, issue.unit)}</p>
          <p className="field-hint wrap-anywhere">{formatWorkshopTimestamp(issue.at)}{issue.actor && ' · ' + issue.actor}</p>
          {issue.returns.length > 0 && <ul aria-label="Retur untuk pengeluaran ini" className="grid min-w-0 gap-1">
            {issue.returns.map((returned) => <li key={returned.id} className="text-sm wrap-anywhere">
              {quantityText(returned.qty, issue.unit)} kembali · {formatWorkshopTimestamp(returned.at)}
              {returned.actor && ' · ' + returned.actor} · {returned.note}
            </li>)}
          </ul>}
          {stockMillis(issue.returnable) > 0n && <Button variant="light" className="justify-self-start"
            onClick={() => open({ action: 'return', job, issue })}>Catat Retur</Button>}
        </li>)}
      </ul>
    </details>}
  </>
}

const nonStockStates = { proposed: 'Menunggu ACC Owner', authorized: 'ACC Owner tercatat', purchased: 'Dibeli',
  installed: 'Terpasang', cancelled: 'Dibatalkan', returned: 'Diretur ke penjual' } as const

function NonStockItems({ job, items, editable, owner, onAction }: {
  job: EstimateJob; items: NonStockItem[]; editable: boolean; owner: boolean
  onAction: (action: NonStockAction, item?: NonStockItem) => void
}) {
  return <div className="grid min-w-0 gap-2">
    {items.length > 0 && <ul aria-label="Barang Non-Stok" className="grid min-w-0 gap-2">
      {items.map((item) => {
        const line = job.quotes[0]?.lines.find((line) => line.kind === 'non_stock' && line.reference_id === item.id)
        const approved = line?.decision?.outcome === 'approved'
        const actions: NonStockAction[] = []
        if (editable && owner && item.state === 'proposed') actions.push('authorize')
        const ordered = Boolean(item.ordered_at)
        if (editable && owner && item.state === 'authorized' && !procurementSimpleEnabled) actions.push('adjust_budget')
        if (ownerInboxEnabled && editable && owner && item.state === 'authorized') actions.push('adjust_price')
        if (ownerInboxEnabled && editable && owner && (item.state === 'purchased' || item.state === 'installed')) actions.push('adjust_cost')
        if (procurementSimpleEnabled && editable && approved && item.state === 'authorized' && item.sourcing === 'order' && !ordered) actions.push('order')
        if (editable && approved && item.state === 'authorized') actions.push('buy')
        if (editable && approved && item.state === 'purchased' && job.status === 'in_progress') actions.push('install')
        if (job.status !== 'completed' && (item.state === 'proposed' || item.state === 'authorized')) actions.push('cancel')
        if (job.status !== 'completed' && (item.state === 'purchased' || item.state === 'installed')) actions.push('return')
        return <li key={item.id} className="grid min-w-0 gap-2 rounded-lg border border-line p-2">
          <p className="font-semibold wrap-anywhere">{item.label} · {quantityText(item.qty, item.unit)}</p>
          <p className="field-hint">{item.state === 'authorized' && ordered ? 'Dipesan · menunggu barang datang' : nonStockStates[item.state]}
            {item.state === 'authorized' && !approved && (line ? ' · Menunggu ACC pelanggan' : job.quotes[0]
              ? ` · Belum masuk penawaran v${job.quotes[0].version}, pilih Revisi Penawaran PKB` : ' · Otomatis masuk saat penawaran disusun')}
            {procurementSimpleEnabled && item.sourcing && ` · ${item.sourcing === 'order' ? 'Pesan / inden' : 'Beli langsung'}`}
            {item.eta && item.state === 'authorized' && ` · perkiraan datang ${item.eta.split('-').reverse().join('/')}`}</p>
          {item.proposed_cost != null && item.state === 'proposed' && <p className="field-hint">Harga beli {estimateMoney(item.proposed_cost)} / {item.unit}</p>}
          {item.state === 'proposed' && item.proposed_price != null && <p className="field-hint">Usulan harga {estimateMoney(item.proposed_price)} / {item.unit} · menunggu Owner</p>}
          {item.selling_price !== null && <p className="field-hint">Harga jual {estimateMoney(item.selling_price)} / {item.unit}
            {item.budget !== null && !procurementSimpleEnabled && ` · Batas anggaran ${estimateMoney(item.budget)}`}</p>}
          {item.unit_cost !== null && <p className="field-hint wrap-anywhere">{[item.seller, item.purchase_date, item.purchase_reference,
            `Harga beli ${estimateMoney(item.unit_cost)} / ${item.unit}`].filter(Boolean).join(' · ')}</p>}
          {item.refund !== null && <p className="field-hint">Dana dikembalikan {estimateMoney(item.refund)}</p>}
          {item.audit.length > 0 && <details>
            <summary className="min-h-11 cursor-pointer py-2 text-sm">Riwayat barang</summary>
            <ul>{item.audit.map((event) => <li key={`${event.at}-${event.action}`} className="field-hint wrap-anywhere">
              {[nonStockActions[event.action.replace('pkb_non_stock_', '') as NonStockAction], formatWorkshopTimestamp(event.at),
                event.actor, event.note].filter(Boolean).join(' · ')}
            </li>)}</ul>
          </details>}
          {actions.length > 0 && <div className="flex min-w-0 flex-wrap gap-2">{actions.map((action) =>
            <Button key={action} variant="light" onClick={() => onAction(action, item)}>
              {action === 'buy' && procurementSimpleEnabled ? (ordered ? 'Barang Datang' : 'Catat Pembelian') : nonStockActions[action]}</Button>)}</div>}
        </li>
      })}
    </ul>}
  </div>
}

function QuoteDetails({ quote, decide, issue, pkbNumber, completed, actionsOnly }: {
  quote: Quote; decide?: () => void; issue?: (line: QuotedLine) => void; pkbNumber?: string; completed?: boolean; actionsOnly?: boolean
}) {
  if (actionsOnly) {
    // Rincian harga sudah ada di lembar penawaran; di sini hanya tindakan yang masih bisa dilakukan.
    const lines = quote.lines.filter((line) => {
      const remaining = (line.stock && stockMillis(line.stock.remaining) > 0n) ?? false
      return Boolean(issue) && line.decision?.outcome === 'approved' && remaining
    })
    return <div className="grid min-w-0 gap-2 empty:hidden">
      {lines.map((line) => {
        const available = (line.stock && stockMillis(line.stock.available) > 0n) ?? false
        const shortage = line.stock ? stockMillis(line.stock.remaining) - stockMillis(line.stock.available) : 0n
        const name = [line.label, line.brand, line.part_number].filter(Boolean).join(' ')
        return <div key={line.id} className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 grow text-sm wrap-anywhere">{name}{line.stock && !completed && <span className="field-hint"> · Sisa {quantityText(line.stock.remaining, line.unit)} · Rak {line.stock.rack || '—'}</span>}</span>
          {pkbCompletionEnabled ? available && <details>
            <summary className="min-h-11 cursor-pointer py-2 text-sm">Pengeluaran sebelum selesai</summary>
            <Button variant="light" onClick={() => issue!(line)}>Keluarkan Sparepart</Button>
          </details> : <Button variant="light" disabled={!available} onClick={() => issue!(line)}>Keluarkan Sparepart</Button>}
          {workshopPartsEnabled && shortage > 0n && <ButtonLink variant="ghost"
            to={procurementForPart(line.reference_id, stockAmount(shortage, false), pkbNumber ?? '', true)}>Pembelian Langsung</ButtonLink>}
        </div>
      })}
    </div>
  }
  return <div className="grid min-w-0 gap-2">
    <p className="font-semibold wrap-anywhere">{'Penawaran v' + quote.version + ' · ' + estimateMoney(quote.total)}</p>
    <p className="field-hint wrap-anywhere">{approvalChannels[quote.channel]} · {formatWorkshopTimestamp(quote.sent_at)}
      {quote.status === 'superseded' && ' · Digantikan revisi'}</p>
    {decide && quote.lines.some(({ decision }) => !decision) && <Button variant="light" className="justify-self-start"
      onClick={decide}>Catat Keputusan</Button>}
    <ul className="grid min-w-0 gap-2" aria-label={'Item penawaran versi ' + quote.version}>
      {quote.lines.map((line) => {
        const approved = line.decision?.outcome === 'approved'
        const available = (line.stock && stockMillis(line.stock.available) > 0n) ?? false
        const hasRemaining = (line.stock && stockMillis(line.stock.remaining) > 0n) ?? false
        const shortage = line.stock ? stockMillis(line.stock.remaining) - stockMillis(line.stock.available) : 0n
        return <li key={line.id} className="grid min-w-0 gap-1 rounded-lg border border-line p-2">
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <p className="min-w-0 grow font-semibold wrap-anywhere">{[line.label, line.sku, line.brand, line.part_number].filter(Boolean).join(' · ')}</p>
            <StatusBadge tone={approved ? 'green' : line.decision ? 'red' : 'amber'}>
              {approved ? 'Disetujui' : line.decision ? 'Ditolak' : 'Menunggu'}
            </StatusBadge>
          </div>
          <p className="text-sm wrap-anywhere">{quantityText(line.qty, line.unit)} × {estimateMoney(line.price)} = {estimateMoney(line.amount)}</p>
          {line.kind === 'non_stock' && <p className="field-hint">Barang Non-Stok</p>}
          {line.price_source && <p className="field-hint wrap-anywhere">Asal harga (internal): {priceSourceLabels[line.price_source] ?? line.price_source}
            {line.price_reason && ' · ' + line.price_reason}</p>}
          {line.decision && <p className="field-hint wrap-anywhere">
            {[approvalChannels[line.decision.channel], formatWorkshopTimestamp(line.decision.confirmed_at),
              line.decision.actor, line.decision.evidence_reference].filter(Boolean).join(' · ')}
          </p>}
          {line.kind === 'part' && <p className="field-hint">{quote.configuration_id && line.verified_fit
            ? 'Fitment terverifikasi' : line.context_fitment_confirmed ? 'Kecocokan dikonfirmasi petugas untuk penawaran ini'
              : 'Kecocokan kendaraan belum terverifikasi'}</p>}
          {line.stock && <p className="field-hint wrap-anywhere">Keluar bersih {quantityText(line.stock.issued, line.unit)}
            {!completed && ` · Sisa ${quantityText(line.stock.remaining, line.unit)} · Rak ${line.stock.rack || '—'}`}</p>}
          {issue && approved && hasRemaining && (pkbCompletionEnabled ? available && <details>
            <summary className="min-h-11 cursor-pointer py-2 text-sm">Pengeluaran sebelum selesai</summary>
            <Button variant="light" onClick={() => issue(line)}>Keluarkan Sparepart</Button>
          </details> : <Button variant="light" className="justify-self-start" disabled={!available}
            onClick={() => issue(line)}>Keluarkan Sparepart</Button>)}
          {workshopPartsEnabled && issue && approved && shortage > 0n && <ButtonLink
            variant="ghost" className="justify-self-start" to={procurementForPart(line.reference_id, stockAmount(shortage, false), pkbNumber, true)}>
            Pembelian Langsung
          </ButtonLink>}
        </li>
      })}
    </ul>
  </div>
}
