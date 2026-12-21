import { useCallback, useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { procurementPath } from '../../app/navigation'
import { formatRupiah, formatRupiahCents } from '../../shared/rupiah'
import { procurementSimpleEnabled } from '../procurement/simpleConfig'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailSection } from '../../shared/ui/management'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { estimationError, priceSourceLabels, usePkbEstimation } from '../pkb/pkbEstimationApi'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { inboxTotal, markInboxSeen, useApprovalsApi } from './approvalsApi'
import { useNotificationsApi } from '../notifications/notificationsApi'
import type { OwnerLink } from '../notifications/notificationsApi'
import type { ApprovalsApi, InboxNonStock, InboxPriceRequest } from './approvalsApi'

const moneyPattern = /^\d{1,16}(?:\.\d{1,2})?$/
function rupiah(value: string) {
  const [whole = '0', fraction = ''] = value.split('.')
  return formatRupiahCents(BigInt(whole + fraction.padEnd(2, '0')))
}
const when = (value: string) => <time dateTime={value}>{formatWorkshopTimestamp(value)}</time>

function ItemCard({ title, children, actions }: { title: ReactNode; children: ReactNode; actions: ReactNode }) {
  return <li className="min-w-0"><Card className="grid min-w-0 gap-2 p-3">
    <div className="grid min-w-0 gap-1 wrap-anywhere">{title}{children}</div>
    <div className="flex min-w-0 flex-wrap gap-2">{actions}</div>
  </Card></li>
}

function PkbLink({ id, number }: { id: string; number: string }) {
  return <Link className="font-bold text-action underline-offset-4 hover:underline" to={'/servis/' + id}>{number}</Link>
}

function PriceDialog({ api, item, onClose, onDone }: { api: ApprovalsApi; item: InboxPriceRequest; onClose: () => void; onDone: () => void }) {
  const form = useId()
  const [key] = useState(() => crypto.randomUUID())
  const [basis, setBasis] = useState<'general' | 'custom'>(item.general_tariff !== null ? 'general' : 'custom')
  const [price, setPrice] = useState(item.suggested_price ?? '')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  function send(decision: 'approve' | 'reject') {
    setError('')
    if (reason.trim().length < 3) { setError('Isi alasan keputusan (minimal 3 karakter).'); return }
    if (decision === 'approve' && basis === 'custom' && !moneyPattern.test(price)) { setError('Isi harga custom dalam Rupiah.'); return }
    void command.execute((signal) => api.decidePrice(item.id, key, { decision,
      basis: decision === 'approve' ? basis : null, price: decision === 'approve' && basis === 'custom' ? price : null,
      reason: reason.trim() }, signal), onDone, (failure) => setError(estimationError(failure)))
  }
  return <DialogShell open layout="popup" title="Tetapkan Harga Jasa" onDismiss={onClose} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button variant="light" disabled={command.pending} onClick={() => send('reject')}>Tolak</Button>
      <Button disabled={command.pending} onClick={() => send('approve')}>{command.pending ? 'Menyimpan…' : 'Setujui'}</Button>
    </>}>
    <form id={form} className="grid min-w-0 gap-3" onSubmit={(event) => event.preventDefault()}>
      <p className="font-semibold wrap-anywhere">{item.service} · {item.job}</p>
      <p className="field-hint">PKB {item.pkb_number} · diminta {item.requester}
        {item.official.tariff !== null ? ` · Tarif saat ini ${rupiah(item.official.tariff)} (${priceSourceLabels[item.official.source] ?? item.official.source})` : ' · Tarif belum tersedia'}</p>
      {item.note && <p className="wrap-anywhere">Catatan Admin: {item.note}</p>}
      <FormField label="Dasar harga" required>{(props) => <SelectField {...props} value={basis}
        onValueChange={(value) => setBasis(value === 'general' ? 'general' : 'custom')}
        options={[...(item.general_tariff !== null ? [{ value: 'general', label: `Tarif umum · ${rupiah(item.general_tariff)}` }] : []),
          { value: 'custom', label: 'Harga custom' }]} required />}</FormField>
      {basis === 'custom' && <FormField label="Harga jasa custom" required>{(props) =>
        <RupiahInput {...props} value={price} onValueChange={setPrice} required />}</FormField>}
      <FormField label="Alasan" hint="Tercatat di riwayat audit, tidak tampil di dokumen pelanggan." required>{(props) =>
        <Input {...props} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required />}</FormField>
      {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    </form>
  </DialogShell>
}

type StockMode = 'approve' | 'reject'
function NonStockDialog({ item, mode, onClose, onDone }: { item: InboxNonStock; mode: StockMode; onClose: () => void; onDone: () => void }) {
  const estimation = usePkbEstimation()
  const [key] = useState(() => crypto.randomUUID())
  const total = item.proposed_price === null ? '' : String(Math.round(Number(item.proposed_price) * Number(item.qty) * 100) / 100)
  const [price, setPrice] = useState(item.proposed_price ?? '')
  const [budget, setBudget] = useState(total)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  function send() {
    setError('')
    if (!estimation) { setError('Layanan estimasi belum tersedia.'); return }
    if (mode === 'reject' && !note.trim()) { setError('Isi alasan penolakan.'); return }
    if (mode === 'approve' && (!moneyPattern.test(price) || (!procurementSimpleEnabled && !moneyPattern.test(budget)))) {
      setError(procurementSimpleEnabled ? 'Isi harga jual dalam Rupiah.' : 'Isi harga jual dan batas anggaran dalam Rupiah.'); return
    }
    if (mode === 'approve' && Number(price) === 0 && !note.trim()) { setError('Isi alasan bila harga gratis.'); return }
    const data: Record<string, string | null> = mode === 'approve'
      ? { selling_price: price, ...(procurementSimpleEnabled ? {} : { budget }), note: note.trim() || null } : { note: note.trim() }
    void command.execute((signal) => estimation.nonStock(item.pkb_id, item.job_id, item, key, mode === 'approve' ? 'authorize' : 'cancel', data, signal),
      onDone, (failure) => setError(estimationError(failure)))
  }
  const margin = item.proposed_cost && moneyPattern.test(price) ? Math.round((Number(price) - Number(item.proposed_cost)) * 100) : null
  return <DialogShell open layout="popup" title={mode === 'approve' ? 'Setujui Harga Barang' : 'Tolak Barang Non-Stok'} onDismiss={onClose}
    allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button disabled={command.pending} onClick={send}>{command.pending ? 'Menyimpan…' : mode === 'approve' ? 'Setujui' : 'Tolak'}</Button>
    </>}>
    <div className="grid min-w-0 gap-3">
      <p className="font-semibold wrap-anywhere">{item.label} · {item.qty} {item.unit}</p>
      <p className="field-hint">PKB {item.pkb_number} · {item.job}{item.requester && ` · diusulkan ${item.requester}`}</p>
      {item.sourcing && <p className="field-hint wrap-anywhere">{[item.sourcing === 'order' ? 'Pesan / inden' : 'Beli langsung',
        item.proposed_cost && `Harga beli ${formatRupiah(Number(item.proposed_cost))} / ${item.unit}`,
        item.eta && `Perkiraan datang ${item.eta.split('-').reverse().join('/')}`].filter(Boolean).join(' · ')}</p>}
      {mode === 'approve' && <>
        <FormField label="Harga jual per satuan" required>{(props) => <RupiahInput {...props} value={price} onValueChange={setPrice} required />}</FormField>
        {margin !== null && <p className="field-hint" role="status">Selisih per satuan {formatRupiahCents(BigInt(margin))}</p>}
        {!procurementSimpleEnabled && <FormField label="Batas anggaran pembelian" required>{(props) =>
          <RupiahInput {...props} value={budget} onValueChange={setBudget} required />}</FormField>}
      </>}
      <FormField label={mode === 'reject' ? 'Alasan' : 'Catatan'} required={mode === 'reject'}>{(props) =>
        <Input {...props} value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />}</FormField>
      {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    </div>
  </DialogShell>
}

const linkGroups: { kind: string; title: string; action: string }[] = [
  { kind: 'quote_review', title: 'Penawaran Servis', action: 'Tinjau Penawaran' },
  { kind: 'final_bill', title: 'Tagihan Aktual', action: 'Tinjau Tagihan' },
  { kind: 'counter_sale', title: 'Nota Penjualan Langsung', action: 'Tinjau Nota' },
  { kind: 'sparepart', title: 'Sparepart Baru', action: 'Tinjau Sparepart' },
]

/** Item yang diputuskan di halamannya sendiri; kartu di sini hanya mengarahkan ke sana. */
function LinkSections({ links }: { links: OwnerLink[] }) {
  return <>{linkGroups.map((group) => {
    const items = links.filter((item) => item.kind === group.kind)
    return items.length > 0 && <DetailSection key={group.kind} title={`${group.title} (${items.length})`}>
      <ul className="grid min-w-0 gap-2" aria-label={`${group.title} menunggu keputusan`} role="list">
        {items.map((item) => <ItemCard key={item.id} title={<strong>{item.subject}</strong>}
          actions={<Link className="button button--primary" to={item.link}>{group.action}</Link>}>
          <p className="subheading">{item.title} · {when(item.created_at)}</p>
          {item.amount !== null && <p>{rupiah(item.amount)}</p>}
        </ItemCard>)}
      </ul>
    </DetailSection>
  })}</>
}

type Combined = Awaited<ReturnType<ApprovalsApi['inbox']>> & { links: OwnerLink[] }

export function ApprovalsPage() {
  const api = useApprovalsApi()
  const notifications = useNotificationsApi()
  const reader = useCallback(async (signal: AbortSignal): Promise<Combined> => {
    const [inbox, links] = await Promise.all([api!.inbox(signal), notifications ? notifications.ownerLinks(signal) : []])
    return { ...inbox, links }
  }, [api, notifications])
  const { result, retry } = useRead(api ? reader : null)
  const [price, setPrice] = useState<InboxPriceRequest | null>(null)
  const [stock, setStock] = useState<{ item: InboxNonStock; mode: StockMode } | null>(null)
  const [notice, setNotice] = useState('')
  const total = result.status === 'ready' ? inboxTotal(result.data) + result.data.links.length : null
  useEffect(() => { if (total !== null) markInboxSeen(total) }, [total])
  const done = (message: string) => { setPrice(null); setStock(null); setNotice(message); retry() }

  return <>
    <PageHeader title="Persetujuan" description="Semua permintaan yang menunggu keputusan Owner." />
    {notice && <p className="field-hint" role="status">{notice}</p>}
    {!api && <ErrorState title="Inbox belum tersedia" description="Fitur persetujuan belum aktif di versi ini." />}
    {api && result.status === 'error' && <ErrorState title="Inbox gagal dimuat" description={result.description} onRetry={retry} />}
    {api && (result.status === 'loading' || result.status === 'idle') && <LoadingState label="Memuat persetujuan…" />}
    {api && result.status === 'ready' && (total === 0 ? <EmptyState title="Tidak ada yang menunggu keputusan" /> : <>
      <LinkSections links={result.data.links} />
      {result.data.price_requests.length > 0 && <DetailSection title={`Harga Jasa (${result.data.price_requests.length})`}>
        <ul className="grid min-w-0 gap-2" aria-label="Permintaan harga jasa" role="list">
          {result.data.price_requests.map((item) => <ItemCard key={item.id}
            title={<strong>{item.service} · {item.job}</strong>}
            actions={<Button onClick={() => setPrice(item)}>Tetapkan Harga</Button>}>
            <p className="subheading"><PkbLink id={item.pkb_id} number={item.pkb_number} /> · {item.requester} · {when(item.requested_at)}</p>
            <p>{item.official.tariff !== null ? `Tarif saat ini ${rupiah(item.official.tariff)} · ${priceSourceLabels[item.official.source] ?? item.official.source}` : 'Tarif belum tersedia'}
              {item.suggested_price !== null && ` · Usulan ${rupiah(item.suggested_price)}`}</p>
            {item.note && <p>Catatan: {item.note}</p>}
          </ItemCard>)}
        </ul>
      </DetailSection>}
      {result.data.non_stock.length > 0 && <DetailSection title={`Barang Non-Stok (${result.data.non_stock.length})`}>
        <ul className="grid min-w-0 gap-2" aria-label="Barang non-stok menunggu keputusan" role="list">
          {result.data.non_stock.map((item) => <ItemCard key={item.id}
            title={<strong>{item.label} · {item.qty} {item.unit}</strong>}
            actions={<>
              <Button onClick={() => setStock({ item, mode: 'approve' })}>Setujui Harga</Button>
              <Button variant="light" onClick={() => setStock({ item, mode: 'reject' })}>Tolak</Button>
              <Link className="button button--ghost" to={'/servis/' + item.pkb_id}>Buka PKB</Link>
            </>}>
            <p className="subheading"><PkbLink id={item.pkb_id} number={item.pkb_number} /> · {item.job}{item.requester && ` · ${item.requester}`} · {when(item.created_at)}</p>
            <p>{item.proposed_price !== null ? `Usulan harga ${rupiah(item.proposed_price)} / ${item.unit}` : <StatusBadge tone="amber">Belum ada usulan harga</StatusBadge>}</p>
          </ItemCard>)}
        </ul>
      </DetailSection>}
      {result.data.procurements.length > 0 && <DetailSection title={`Pengadaan (${result.data.procurements.length})`}>
        <ul className="grid min-w-0 gap-2" aria-label="Pengadaan menunggu keputusan" role="list">
          {result.data.procurements.map((item) => <ItemCard key={item.id}
            title={<strong>{item.number}</strong>}
            actions={<Link className="button button--primary" to={procurementPath + '/' + item.id}>Tinjau</Link>}>
            <p className="subheading">{item.requester} · {when(item.created_at)}</p>
            <p>{item.reason}</p>
          </ItemCard>)}
        </ul>
      </DetailSection>}
    </>)}
    {api && price && <PriceDialog api={api} item={price} onClose={() => setPrice(null)} onDone={() => done('Keputusan harga tersimpan.')} />}
    {stock && <NonStockDialog item={stock.item} mode={stock.mode} onClose={() => setStock(null)}
      onDone={() => done(stock.mode === 'approve' ? 'Harga barang disetujui.' : 'Barang non-stok ditolak.')} />}
  </>
}
