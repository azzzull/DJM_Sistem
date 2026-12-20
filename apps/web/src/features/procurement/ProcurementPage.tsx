import { ChevronRight } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { procurementPath, sparepartMasterPath } from '../../app/navigation'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, ButtonLink, Card, StatusBadge } from '../../shared/ui/primitives'
import { useCurrentStaff } from '../auth/AuthProvider'
import { InventoryFields } from '../inventory-master/InventoryUi'
import { useRead } from '../pkb/useRead'
import { sparepartVariantEnabled } from '../inventory-master/sparepartVariant'
import { procurementVariantText } from './ProcurementPartPicker'
import { readProcurementPrefill } from './procurementPrefill'
import { workshopPartsEnabled } from '../inventory-master/workshopParts'
import { DecisionForm, PurchaseForm, ReceivingForm, RequestForm, showMoney, showQty } from './ProcurementForms'
import { evidenceExtensions, procurementError, procurementStatuses, useProcurement } from './procurementApi'
import type { Procurement, ProcurementApi, ProcurementStatus } from './procurementApi'

type Mode = 'detail' | 'revisi' | 'pembelian' | 'penerimaan'

const tones = { pending: 'amber', approved: 'blue', rejected: 'red', purchased: 'blue', partial: 'amber', received: 'green' } as const
const link = (id: string, suffix = '') => procurementPath + '/' + id + suffix
const date = (value: string) => <time dateTime={value}>{formatWorkshopTimestamp(value)}</time>
const detailLinkClass = 'font-bold text-action underline-offset-4 hover:underline wrap-anywhere'

function Badge({ status }: { status: ProcurementStatus }) {
  return <StatusBadge tone={tones[status]}>{procurementStatuses[status]}</StatusBadge>
}

type ListRow = Awaited<ReturnType<ProcurementApi['list']>>['rows'][number]
const columns: DataColumn<ListRow>[] = [
  { key: 'request', label: 'Pengajuan', rowHeader: true, width: '30%', render: (row) =>
    <><Link className="management-row-link" to={link(row.id)}>{row.number}</Link><p className="wrap-anywhere">{row.reason}</p></> },
  { key: 'status', label: 'Status', width: '22%', render: (row) => <Badge status={row.status} /> },
  { key: 'supplier', label: 'Supplier', render: (row) => <span className="wrap-anywhere">{row.supplier ?? 'Belum ditentukan'}</span> },
  { key: 'submitted', label: 'Dibuat oleh', render: (row) => <span className="wrap-anywhere">{row.requester}</span> },
]

function Directory({ api }: { api: ProcurementApi }) {
  const [offset, setOffset] = useState(0)
  const reader = useCallback((signal: AbortSignal) => api.list(offset, signal), [api, offset])
  const { result, retry } = useRead(reader)

  return <>
    <PageHeader title="Pengadaan" action={<ButtonLink to={procurementPath + '/baru'}>Buat Permintaan Pembelian</ButtonLink>} />
    {result.status === 'error' && <ErrorState title="Pengadaan gagal dimuat" description={result.description} onRetry={retry} />}
    {(result.status === 'loading' || result.status === 'idle') && <LoadingState label="Memuat pengadaan…" />}
    {result.status === 'ready' && <Card className="management-panel">
      {result.data.rows.length ? <ResponsiveDataList label="Daftar pengadaan" rows={result.data.rows} columns={columns}
        renderCard={(row) => <Link to={link(row.id)} className="management-list-card">
          <div className="grid min-w-0 gap-1 wrap-anywhere">
            <div className="flex min-w-0 flex-wrap items-baseline gap-2">
              <strong>{row.number}</strong><Badge status={row.status} />
            </div>
            <span>{row.reason}</span>
            <span className="subheading">{row.supplier ?? 'Supplier belum ditentukan'} · {row.requester}</span>
          </div>
          <ChevronRight size={18} aria-hidden="true" />
        </Link>} /> : <EmptyState title="Belum ada pengajuan pengadaan" />}
      {(offset > 0 || result.data.has_more) && <nav className="flex flex-wrap gap-2 p-3" aria-label="Halaman pengadaan">
        <Button variant="ghost" disabled={!offset} onClick={() => setOffset(offset - 30)}>Halaman sebelumnya</Button>
        <Button variant="ghost" disabled={!result.data.has_more} onClick={() => setOffset(offset + 30)}>Halaman berikutnya</Button>
      </nav>}
    </Card>}
  </>
}

function EvidenceDownload({ item, api }: { item: NonNullable<Procurement['purchase']>; api: ProcurementApi }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function download() {
    setBusy(true)
    setError('')
    try {
      const file = await api.evidence(item.id)
      if (!file || !Object.hasOwn(evidenceExtensions, file.type)) throw new Error('Lampiran tidak tersedia.')
      const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: file.type }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = item.number + '.' + evidenceExtensions[file.type]
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
    } catch (failure) {
      setError(procurementError(failure))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Button variant="ghost" disabled={busy} onClick={() => void download()}>{busy ? 'Menyiapkan lampiran…' : 'Unduh bukti pembelian'}</Button>
    {error && <p className="field-error" role="alert">{error}</p>}
  </>
}

function RequestDetails({ item }: { item: Procurement }) {
  return <DetailSection title="Pengajuan dan ACC">
    <InventoryFields values={[
      ['Status', <Badge status={item.decision} />],
      ['Versi', item.version],
      ['Diajukan oleh', item.requester],
      ['Tanggal pengajuan awal', date(item.created_at)],
      ['Supplier diajukan', item.supplier],
      ['PKB terkait', item.pkb && <Link className={detailLinkClass} to={'/servis/' + item.pkb.id}>{item.pkb.number}</Link>],
      ['Alasan', item.reason],
      ['Catatan pengajuan', item.note],
      ['Perkiraan pembelian', item.estimated !== null ? showMoney(item.estimated) : null],
      ['Batas anggaran', item.budget !== null ? showMoney(item.budget) : null],
      ['Petugas pembelian', item.buyer],
      ['Petugas penerimaan', item.receiver],
      ['Diputuskan oleh', item.decided_by],
      ['Waktu keputusan', item.decided_at && date(item.decided_at)],
      [item.decision === 'rejected' ? 'Alasan penolakan' : 'Catatan keputusan', item.decision_note],
    ]} />
  </DetailSection>
}

function Items({ item }: { item: Procurement }) {
  return <DetailSection title={item.purchase ? 'Barang dan sisa penerimaan' : 'Sparepart yang diajukan'}>
    <ul className="grid min-w-0 gap-3" aria-label="Barang pengadaan" role="list">
      {item.items.map((line) => <li key={line.id} className="min-w-0 rounded-lg border border-line p-3 wrap-anywhere">
        <Link to={sparepartMasterPath + '/' + line.sparepart_id} className={detailLinkClass}>{line.name}</Link>
        <p className="subheading mb-2">{sparepartVariantEnabled ? procurementVariantText(line) : line.sku}</p>
        <InventoryFields values={[
          ['Diajukan', showQty(line.requested, line.unit)],
          ...(item.purchase ? [
            ['Dibeli', line.purchased === null ? 'Tidak dibeli' : showQty(line.purchased, line.unit)],
            ['Diterima', showQty(line.received, line.unit)],
            ['Sisa penerimaan', showQty(line.outstanding, line.unit)],
            ['Rak utama', line.rack ?? 'Belum ditetapkan'],
            ['Harga beli per satuan', line.unit_price !== null ? showMoney(line.unit_price) : null],
            ['Nilai pembelian', line.amount !== null ? showMoney(line.amount) : null],
          ] as [string, string | null][] : []),
        ]} />
      </li>)}
    </ul>
  </DetailSection>
}

function ReceiptHistory({ item }: { item: Procurement }) {
  return <DetailSection title="Riwayat penerimaan">
    {!item.receipts.length ? <EmptyState title="Belum ada penerimaan barang" /> :
      <ul className="grid min-w-0 gap-3" role="list">
        {item.receipts.map((receipt) => <li key={receipt.id} className="min-w-0 rounded-lg border border-line p-3 wrap-anywhere">
          <h3 className="font-semibold">{receipt.number}</h3>
          <p className="subheading">{date(receipt.at)} · {receipt.receiver}</p>
          <ul className="my-2 grid gap-1" role="list">
            {receipt.items.map((row) => <li key={row.id}>
              <Link className={detailLinkClass} to={'/stok/' + row.sparepart_id}>{row.name}</Link>
              {sparepartVariantEnabled && <div className="subheading">{procurementVariantText(row)}</div>}
              {' · ' + showQty(row.qty, row.unit) + ' · Rak ' + (row.rack ?? 'Belum ditetapkan')}
            </li>)}
          </ul>
          {receipt.note && <p>{receipt.note}</p>}
        </li>)}
      </ul>}
  </DetailSection>
}

function RequestDetail({ item, api, notice, onSaved }: { item: Procurement; api: ProcurementApi; notice: string; onSaved: (message: string) => void }) {
  const purchase = item.purchase
  return <>
    <DetailHeader title="Detail Pengadaan" description={item.number} backTo={procurementPath} backLabel="Kembali ke Pengadaan"
      action={<Badge status={item.status} />} />
    {notice && <Card className="p-3" role="status">{notice}</Card>}
    <div className="grid min-w-0 gap-4">
      {(item.can_buy || item.can_receive || item.can_revise) && <div className="flex flex-wrap gap-2">
        {item.can_buy && <ButtonLink to={link(item.id, '/pembelian')}>Catat pembelian</ButtonLink>}
        {item.can_receive && <ButtonLink to={link(item.id, '/penerimaan')}>Terima barang</ButtonLink>}
        {item.can_revise && <ButtonLink variant="ghost" to={link(item.id, '/revisi')}>Revisi pengajuan</ButtonLink>}
      </div>}
      <RequestDetails item={item} />
      <Items item={item} />
      {item.can_decide && <DetailSection title="Keputusan Owner">
        <DecisionForm item={item} api={api} onSaved={onSaved} />
      </DetailSection>}
      {purchase && <>
        <DetailSection title="Realisasi pembelian">
          <InventoryFields values={[
            ['Nomor pembelian', purchase.number], ['Supplier aktual', purchase.supplier],
            ['Pembeli aktual', purchase.buyer], ['Tanggal pembelian', <time dateTime={purchase.date}>{purchase.date.split('-').reverse().join('/')}</time>],
            ['Nomor nota / invoice', purchase.reference], ['Total pembelian', purchase.total !== null ? showMoney(purchase.total) : null],
            ['Catatan pembelian', purchase.note], ['Alasan selisih', purchase.deviation],
          ]} />
          {purchase.has_evidence && <EvidenceDownload item={purchase} api={api} />}
        </DetailSection>
        <ReceiptHistory item={item} />
      </>}
      {item.versions.length > 0 && <DetailSection title="Riwayat versi pengajuan">
        <ul className="grid gap-3" role="list">
          {item.versions.map((version) => <li key={version.version} className="rounded-lg border border-line p-3 wrap-anywhere">
            <div className="mb-2 flex flex-wrap items-center gap-2"><strong>Versi {version.version}</strong><Badge status={version.decision} /></div>
            <InventoryFields values={[
              ['Diajukan', <>{version.submitted_by} · {date(version.submitted_at)}</>],
              ['Keputusan', version.decided_at && <>{version.decided_by} · {date(version.decided_at)}</>],
              ['Catatan keputusan', version.decision_note],
              ['Anggaran disetujui', version.budget !== null ? showMoney(version.budget) : null],
              ['Sparepart', version.items.map((line) => [line.name, sparepartVariantEnabled && procurementVariantText(line),
                showQty(line.qty, line.unit)].filter(Boolean).join(' · ')).join(', ')],
            ]} />
          </li>)}
        </ul>
      </DetailSection>}
    </div>
  </>
}

function DetailRoute({ api, id, mode, ownerId }: { api: ProcurementApi; id: string; mode: Mode; ownerId: string | null }) {
  const reader = useCallback((signal: AbortSignal) => api.detail(id, signal), [api, id])
  const { result, retry } = useRead(reader)
  const navigate = useNavigate()
  const location = useLocation()
  const [message, setMessage] = useState('')
  const notice = message || (typeof location.state?.message === 'string' ? location.state.message : '')
  const title = { detail: 'Detail Pengadaan', revisi: 'Revisi Pengajuan', pembelian: 'Catat Pembelian', penerimaan: 'Penerimaan Barang' }[mode]
  const onSaved = (message: string) => void navigate(link(id), { state: { message }, replace: true })

  if (result.status === 'ready' && result.data && mode === 'detail') {
    return <RequestDetail item={result.data} api={api} notice={notice} onSaved={(text) => { setMessage(text); retry() }} />
  }
  const item = result.status === 'ready' ? result.data : null
  return <>
    <DetailHeader title={title} description={item?.number} backTo={item ? link(id) : procurementPath}
      backLabel={item ? 'Kembali ke Detail Pengadaan' : 'Kembali ke Pengadaan'} />
    {result.status === 'error' && <ErrorState title="Pengadaan gagal dimuat" description={result.description} onRetry={retry} />}
    {(result.status === 'loading' || result.status === 'idle') && <LoadingState label="Memuat pengadaan…" />}
    {result.status === 'ready' && !item && <Card><EmptyState title="Pengajuan tidak ditemukan atau akses terbatas" /></Card>}
    {item && (mode === 'revisi' && item.can_revise ? <RequestForm api={api} ownerId={ownerId} item={item} />
      : mode === 'pembelian' && item.can_buy ? <PurchaseForm api={api} item={item} onSaved={onSaved} />
      : mode === 'penerimaan' && item.can_receive ? <ReceivingForm api={api} item={item} onSaved={onSaved} />
      : <Card><EmptyState title="Aksi ini tidak tersedia" description="Periksa status dan penugasan pada Detail Pengadaan."
        action={<ButtonLink variant="ghost" to={link(id)}>Buka Detail Pengadaan</ButtonLink>} /></Card>)}
  </>
}

export default function ProcurementPage({ id, mode }: { id?: string; mode?: 'baru' | Mode }) {
  const { search } = useLocation()
  const api = useProcurement()
  const staff = useCurrentStaff()
  const ownerId = staff?.role === 'owner' ? staff.user_id : null
  if (id) return <DetailRoute api={api} id={id} mode={mode === 'baru' ? 'detail' : mode ?? 'detail'} ownerId={ownerId} />
  if (mode === 'baru') {
    const prefill = workshopPartsEnabled ? readProcurementPrefill(search) : null
    return <>
      <DetailHeader title={prefill?.direct && prefill.pkb ? 'Pembelian Langsung' : 'Permintaan Pembelian'}
        backTo={procurementPath} backLabel="Kembali ke Pengadaan" />
      <RequestForm key={search} api={api} ownerId={ownerId} prefill={prefill} />
    </>
  }
  return <Directory api={api} />
}

