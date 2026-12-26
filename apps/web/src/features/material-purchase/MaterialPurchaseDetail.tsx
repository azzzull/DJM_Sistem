import { useCallback, useRef, useState } from 'react'
import { PackageCheck, Pencil, XCircle } from 'lucide-react'
import { useLocation } from 'react-router'
import { formatRupiahCents } from '../../shared/rupiah'
import { DialogShell } from '../../shared/ui/DialogShell'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageBackLink } from '../../shared/ui/PageBackLink'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, ButtonLink, Card, FormField, StatusBadge } from '../../shared/ui/primitives'
import { quantityText } from '../pkb/PkbEstimationForms'
import { useAuth } from '../auth/AuthProvider'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { formatPurchaseDate, materialPurchaseError, materialPurchasePath, purchaseStatusText, useMaterialPurchase } from './materialPurchaseApi'
import type { MaterialPurchase, MaterialPurchaseApi } from './materialPurchaseApi'
import { decimalCents } from './materialPurchaseMath'

const money = (value: string) => formatRupiahCents(decimalCents(value))

type PurchaseAction = 'received' | 'cancelled' | 'voided'

export default function MaterialPurchaseDetail({ id }: { id: string }) {
  const api = useMaterialPurchase()
  const { state } = useAuth()
  const owner = state.status === 'authenticated' && state.staff.role === 'owner'
  const location = useLocation()
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState(() => (location.state as { saved?: boolean } | null)?.saved ? 'Belanja tersimpan.' : '')
  const [action, setAction] = useState<PurchaseAction | null>(null)
  const read = useCallback((signal: AbortSignal) => api.detail(id, signal), [api, id])
  const { result, retry } = useRead(read, 0, revision)
  const back = <PageBackLink to={materialPurchasePath}>Belanja Material</PageBackLink>
  if (result.status === 'idle' || result.status === 'loading') return <>{back}<LoadingState label="Memuat belanja…" /></>
  if (result.status === 'error') return <>{back}<Card className="p-4"><ErrorState title="Belanja gagal dimuat" description={result.description} onRetry={retry} /></Card></>
  const purchase = result.data
  if (!purchase) return <>{back}<Card className="p-4"><ErrorState title="Belanja tidak ditemukan" /></Card></>
  const status = purchaseStatusText[purchase.status]
  const pendingNew = purchase.lines.some((line) => line.master_status === 'pending' || line.master_status === 'draft')

  return <>
    {back}
    <PageHeader title={purchase.number} description={`${formatPurchaseDate(purchase.purchase_date, true)} · ${purchase.supplier_name ?? 'Toko tidak dicatat'}`}
      action={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>} />
    {notice && <p role="status" className="belanja-notice">{notice}</p>}
    <div className="grid min-w-0 gap-4">
      <Card className="grid min-w-0 gap-3 p-4 sm:p-5">
        <h2 className="belanja-title">Barang ({purchase.lines.length})</h2>
        <ul className="belanja-detail-lines">
          {purchase.lines.map((line) => <li key={line.id}>
            <div className="min-w-0">
              <strong className="wrap-anywhere">{line.name}</strong>
              <p className="field-hint">{line.sku} · {quantityText(line.qty, line.unit)} × {money(line.unit_cost)}</p>
              {line.new_item && <StatusBadge tone={line.master_status === 'active' ? 'green' : 'amber'}>
                {line.master_status === 'active' ? 'Barang baru · Aktif' : 'Barang baru · menunggu harga Owner'}</StatusBadge>}
              {purchase.status === 'received' && line.cost_after !== null && line.cost_before !== line.cost_after && <p className="field-hint">
                Modal {line.cost_before === null ? 'baru' : `${money(line.cost_before)} →`} {money(line.cost_after)}</p>}
            </div>
            <span className="belanja-amount">{money(line.amount)}</span>
          </li>)}
        </ul>
        <p className="belanja-total"><span>Total</span><strong>{money(purchase.total)}</strong></p>
      </Card>
      <Card className="p-4 sm:p-5">
        <dl className="cashier-meta">
          <div><dt>Dicatat</dt><dd>{[purchase.created_by, formatWorkshopTimestamp(purchase.created_at)].filter(Boolean).join(' · ')}</dd></div>
          {purchase.received_at && <div><dt>Diterima</dt><dd>{[purchase.received_by, formatWorkshopTimestamp(purchase.received_at)].filter(Boolean).join(' · ')}</dd></div>}
          {purchase.cancelled_at && <div><dt>Dibatalkan</dt><dd>{formatWorkshopTimestamp(purchase.cancelled_at)} · {purchase.cancel_note}</dd></div>}
          {purchase.note && <div><dt>Catatan</dt><dd>{purchase.note}</dd></div>}
        </dl>
        {pendingNew && purchase.status !== 'cancelled' && <p className="field-hint mt-3">
          Barang baru menunggu Owner menetapkan harga jual di Master Sparepart. Stoknya sudah tercatat bila belanja diterima.</p>}
      </Card>
      {purchase.status === 'ordered' && <div className="action-bar">
        <Button onClick={() => { setNotice(''); setAction('received') }}><PackageCheck size={17} aria-hidden="true" />Terima Barang</Button>
        <ButtonLink variant="ghost" to={`${materialPurchasePath}/${purchase.id}/ubah`}><Pencil size={16} aria-hidden="true" />Ubah</ButtonLink>
        <Button variant="light" onClick={() => { setNotice(''); setAction('cancelled') }}><XCircle size={16} aria-hidden="true" />Batalkan</Button>
      </div>}
      {purchase.status === 'received' && owner && <div className="action-bar">
        <Button variant="light" onClick={() => { setNotice(''); setAction('voided') }}><XCircle size={16} aria-hidden="true" />Batalkan Belanja</Button>
      </div>}
    </div>
    {action && <StatusDialog api={api} purchase={purchase} action={action} onDismiss={() => setAction(null)} onSaved={(message) => {
      setAction(null)
      setNotice(message)
      setRevision((value) => value + 1)
    }} />}
  </>
}

function StatusDialog({ api, purchase, action, onDismiss, onSaved }: {
  api: MaterialPurchaseApi; purchase: MaterialPurchase; action: PurchaseAction; onDismiss: () => void; onSaved: (message: string) => void
}) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const request = useRef<{ key: string; body: string } | null>(null)
  const command = useCommand()
  const receiving = action === 'received'
  const send = () => {
    if (!receiving && note.trim().length < 3) { setError('Isi alasan pembatalan minimal 3 karakter.'); return }
    const body = JSON.stringify([action, note.trim()])
    if (request.current?.body !== body) request.current = { key: crypto.randomUUID(), body }
    const key = request.current.key
    setError('')
    void command.execute((signal) => action === 'voided' ? api.voidReceived(key, purchase, note.trim(), signal)
      : api.setStatus(key, purchase, action, receiving ? null : note.trim(), signal),
      () => onSaved(receiving ? 'Barang diterima. Stok dan harga modal sudah diperbarui.' : action === 'voided' ? 'Belanja dibatalkan. Stok dan harga modal sudah dikembalikan.' : 'Belanja dibatalkan.'),
      (failure) => setError(materialPurchaseError(failure)))
  }
  return <DialogShell open layout="popup" title={receiving ? 'Terima barang?' : 'Batalkan belanja?'}
    description={receiving ? `${purchase.lines.length} barang · ${money(purchase.total)}. Stok bertambah sesuai jumlah di nota.`
      : action === 'voided' ? 'Stok barang di nota ini dikurangi dan harga modal dihitung ulang. Belanja yang dibatalkan tidak dihitung di laporan.'
        : 'Stok tidak berubah. Belanja yang dibatalkan tidak dihitung di laporan.'}
    onDismiss={onDismiss} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onDismiss}>Kembali</Button>
      <Button disabled={command.pending} onClick={send}>{command.pending ? 'Menyimpan…' : receiving ? 'Terima Barang' : 'Batalkan Belanja'}</Button>
    </>}>
    {!receiving && <FormField label="Alasan" required>{(props) => <textarea {...props} className="field-control" rows={3} maxLength={500}
      value={note} disabled={command.pending} onChange={(event) => { setError(''); setNote(event.target.value) }} />}</FormField>}
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}
