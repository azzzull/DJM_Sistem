import { useCallback, useId, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { formatRupiahCents } from '../../shared/rupiah'
import { SearchableCombobox } from '../../shared/ui/Combobox'
import { PageBackButton } from '../../shared/ui/PageBackLink'
import { DialogShell } from '../../shared/ui/DialogShell'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { useCurrentStaff } from '../auth/AuthProvider'
import { StockQuantityInput } from '../inventory-stock/StockQuantityInput'
import { BillTotals, DiscountFields, useDiscountDraft } from '../pkb/DiscountEditor'
import type { EditorLine } from '../pkb/DiscountEditor'
import { centsValue, toCents } from '../pkb/discountMath'
import { quantityText } from '../pkb/PkbEstimationForms'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { cashierError, cashierUnconfirmed, methodLabel } from './cashierApi'
import type { CashierApi, CounterSale, SalePart, SaleStatus, SaleSummary } from './cashierApi'
import { saleDocument } from './cashierDocument'
import { PartCodes } from '../inventory-master/InventoryUi'
import { money } from './money'
import { PrintButton } from './PrintButton'
import { CheckoutPanel } from './Checkout'

const pageSize = 20
const maxOffset = 2147483620
export const saleStatusText: Record<SaleStatus, { tone: 'amber' | 'green' | 'red' | 'blue' | 'neutral'; label: string }> = {
  pending: { tone: 'amber', label: 'Menunggu ACC Owner' }, approved: { tone: 'blue', label: 'Siap dibayar' },
  rejected: { tone: 'red', label: 'Ditolak' }, paid: { tone: 'green', label: 'Lunas' },
  cancelled: { tone: 'neutral', label: 'Dibatalkan' },
}
const qtyPattern = /^\d{1,10}(?:[.,]\d{1,3})?$/

/** Jumlah dalam seperseribu agar subtotal dihitung tanpa galat pecahan. */
function milli(value: string) {
  const text = value.trim().replace(',', '.')
  if (!qtyPattern.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  const result = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'))
  return result > 0n ? result : null
}
const lineCents = (price: string, qty: bigint) => (toCents(price) * qty + 500n) / 1000n

export function CounterSaleList({ api, query, status, revision, onOpen, onPending }: {
  api: CashierApi; query: string; status: SaleStatus | null; revision: number; onOpen: (id: string) => void
  onPending: (count: number, canDecide: boolean) => void
}) {
  const [offset, setOffset] = useState(0)
  const read = useCallback(async (signal: AbortSignal) => {
    const data = await api.listSales(status, query, pageSize, offset, signal)
    onPending(data.pending, data.canDecide)
    return data
  }, [api, status, query, offset, onPending])
  const { result, retry } = useRead(read, query ? 250 : 0, revision)
  if (result.status === 'idle' || result.status === 'loading') return <LoadingState label="Memuat nota…" />
  if (result.status === 'error') return <ErrorState title="Nota gagal dimuat" description={result.description} onRetry={retry} />
  if (!result.data.items.length) return <EmptyState title={offset ? 'Halaman hasil kosong' : 'Belum ada nota'}
    description={offset ? undefined : 'Buat nota untuk pembeli sparepart tanpa servis.'}
    action={offset > 0 && <Button variant="ghost" onClick={() => setOffset(0)}>Ke halaman pertama</Button>} />
  const name = (row: SaleSummary) => row.sale_number ?? 'Belum bernomor'
  const columns: DataColumn<SaleSummary>[] = [
    { key: 'number', label: 'Nota', rowHeader: true, render: (row) => <button type="button" className="management-row-link"
      onClick={() => onOpen(row.id)} aria-label={`Buka nota ${row.buyer_name ?? name(row)}`}>{name(row)}</button> },
    { key: 'buyer', label: 'Pembeli', render: (row) => row.buyer_name ?? 'Umum' },
    { key: 'time', label: 'Dibuat', render: (row) => formatWorkshopTimestamp(row.created_at) },
    { key: 'total', label: 'Total', render: (row) => `${money(row.grand_total)} · ${row.lines} barang` },
    { key: 'status', label: 'Status', render: (row) => <StatusBadge tone={saleStatusText[row.status].tone}>{saleStatusText[row.status].label}</StatusBadge> },
  ]
  return <>
    <ResponsiveDataList label="Daftar nota" rows={result.data.items} columns={columns} renderCard={(row) =>
      <button type="button" onClick={() => onOpen(row.id)} className="management-list-card management-list-compact pkb-list-card cashier-card">
        <div className="min-w-0"><strong>{row.buyer_name ?? 'Pembeli umum'}</strong>
          <p className="subheading">{name(row)} · {money(row.grand_total)}</p>
          <p className="subheading">{formatWorkshopTimestamp(row.created_at)}</p></div>
        <StatusBadge tone={saleStatusText[row.status].tone}>{saleStatusText[row.status].label}</StatusBadge>
      </button>} />
    <Pagination offset={offset} limit={pageSize} count={result.data.items.length} total={result.data.total} maxOffset={maxOffset} onChange={setOffset} />
  </>
}

type DraftLine = { part: SalePart; qty: string }

export function NewSaleDialog({ api, onDismiss, onSaved }: { api: CashierApi; onDismiss: (unconfirmed: boolean) => void; onSaved: (id: string) => void }) {
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [lines, setLines] = useState<DraftLine[]>([])
  const [buyer, setBuyer] = useState({ name: '', phone: '', note: '' })
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [locked, setLocked] = useState(false)
  const command = useCommand()
  const term = query.trim()
  const read = useCallback((signal: AbortSignal) => api.searchParts(term, signal), [api, term])
  const search = useRead(term.length >= 2 ? read : null, 250)
  const parts = search.result.status === 'ready' ? search.result.data : []
  const changed = () => { setKey(crypto.randomUUID()); setError('') }
  const add = (id: string) => {
    const part = parts.find((item) => item.id === id)
    if (!part) return
    setQuery('')
    changed()
    setLines((current) => current.some((line) => line.part.id === id) ? current : [...current, { part, qty: '1' }])
  }
  const total = lines.reduce((sum, line) => sum + lineCents(line.part.price, milli(line.qty) ?? 0n), 0n)
  const submit = () => {
    if (!lines.length) { setError('Tambahkan minimal satu sparepart.'); return }
    for (const line of lines) {
      const qty = milli(line.qty)
      if (qty === null) { setError(`Jumlah ${(line.part.display_name ?? line.part.name)} tidak valid.`); return }
      if (qty > (milli(line.part.stock) ?? 0n)) { setError(`Stok ${(line.part.display_name ?? line.part.name)} hanya ${quantityText(line.part.stock, line.part.unit)}.`); return }
    }
    const phone = buyer.phone.replace(/[\s.-]/g, '')
    if (phone && !/^\+?\d{6,15}$/.test(phone)) { setError('Nomor telepon tidak valid (6–15 digit).'); return }
    void command.execute((signal) => api.createSale(key, { name: buyer.name.trim(), phone, note: buyer.note.trim() },
      lines.map((line) => ({ sparepart_id: line.part.id, qty: line.qty.trim().replace(',', '.') })), signal),
    onSaved, (failure) => { setLocked(cashierUnconfirmed(failure, locked)); setError(cashierError(failure)) })
  }
  return <DialogShell open layout="sheet" title="Nota Penjualan Langsung" description="Nota diajukan ke Owner. Stok berkurang saat Owner menyetujui."
    onDismiss={() => onDismiss(locked)} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={() => onDismiss(locked)}>Batal</Button>
      <Button disabled={command.pending} onClick={submit}>{command.pending ? 'Mengajukan…' : 'Ajukan ke Owner'}</Button>
    </>}>
    <fieldset disabled={command.pending || locked} className="grid min-w-0 gap-3 border-0 p-0">
      <legend className="sr-only">Isi nota</legend>
      <div className="form-field">
        <label className="field-label" htmlFor={searchId}>Cari sparepart</label>
        <SearchableCombobox id={searchId} query={query} onQuery={setQuery} onSelect={add} placeholder="Nama, SKU, atau nomor part"
          options={parts.map((part) => ({ id: part.id, label: `${part.display_name ?? `${part.name}${part.brand ? ` · ${part.brand}` : ''}`} · ${money(part.price)} · stok ${quantityText(part.stock, part.unit)}` }))} />
        {term.length >= 2 && search.result.status === 'loading' && <p className="field-hint" role="status">Mencari…</p>}
        {term.length >= 2 && search.result.status === 'ready' && !parts.length && <p className="field-hint" role="status">Sparepart tidak ditemukan atau belum memiliki harga jual.</p>}
        {search.result.status === 'error' && <p className="field-error" role="alert">{search.result.description}</p>}
      </div>
      {lines.length > 0 && <ul className="cashier-lines" aria-label="Barang di nota">
        {lines.map((line, index) => {
          const qty = milli(line.qty)
          return <li key={line.part.id}>
            <div className="min-w-0"><strong className="wrap-anywhere">{(line.part.display_name ?? line.part.name)}</strong>
              <p className="field-hint"><PartCodes item={line.part} /> · {money(line.part.price)} / {line.part.unit} · stok {quantityText(line.part.stock, line.part.unit)}</p></div>
            <div className="cashier-line-controls">
              <FormField label={`Jumlah ${(line.part.display_name ?? line.part.name)}`} labelHidden>
                {(props) => <StockQuantityInput {...props} label={`Jumlah ${(line.part.display_name ?? line.part.name)}`} value={line.qty} positive
                  aria-invalid={qty === null ? true : undefined}
                  onValueChange={(value) => { changed(); setLines((current) => current.map((item, at) => at === index ? { ...item, qty: value } : item)) }} />}
              </FormField>
              <span className="font-semibold">{qty === null ? '—' : formatRupiahCents(lineCents(line.part.price, qty))}</span>
              <Button variant="ghost" className="icon-button" aria-label={`Hapus ${(line.part.display_name ?? line.part.name)}`}
                onClick={() => { changed(); setLines((current) => current.filter((_, at) => at !== index)) }}><Trash2 size={16} aria-hidden="true" /></Button>
            </div>
          </li>
        })}
      </ul>}
      <p className="cashier-total"><span>Total</span><strong>{formatRupiahCents(total)}</strong></p>
      <FormField label="Nama pembeli" hint="Opsional.">
        {(props) => <Input {...props} value={buyer.name} maxLength={120} autoComplete="off"
          onChange={(event) => { changed(); setBuyer({ ...buyer, name: event.target.value }) }} />}
      </FormField>
      <FormField label="Nomor telepon" hint="Opsional.">
        {(props) => <Input {...props} type="tel" inputMode="tel" value={buyer.phone} maxLength={20} autoComplete="off"
          onChange={(event) => { changed(); setBuyer({ ...buyer, phone: event.target.value }) }} />}
      </FormField>
      <FormField label="Catatan">
        {(props) => <Input {...props} value={buyer.note} maxLength={500}
          onChange={(event) => { changed(); setBuyer({ ...buyer, note: event.target.value }) }} />}
      </FormField>
    </fieldset>
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}

function DecideDialog({ api, sale, onDismiss, onSaved }: { api: CashierApi; sale: CounterSale; onDismiss: () => void; onSaved: (message: string) => void }) {
  const lines: EditorLine[] = sale.lines.map((line) => ({ id: line.sparepart_id, label: line.label,
    detail: `${quantityText(line.qty, line.unit)} × ${money(line.price)}`, amount: toCents(line.amount) }))
  const draft = useDiscountDraft(toCents(sale.subtotal), lines)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const request = useRef<{ key: string; body: string } | null>(null)
  const command = useCommand()
  const send = (outcome: 'approved' | 'rejected') => {
    if (outcome === 'rejected' && note.trim().length < 3) { setError('Isi alasan penolakan minimal 3 karakter.'); return }
    if (outcome === 'approved' && draft.result.error) { setError(draft.result.error); return }
    setError('')
    const discount = outcome === 'approved' ? draft.payload() : { lineDiscounts: [], discountType: null, discountValue: null }
    // Kunci baru bila isi berubah; kunci sama untuk mengulang permintaan yang identik (replay aman).
    const body = JSON.stringify([outcome, note.trim(), discount])
    if (request.current?.body !== body) request.current = { key: crypto.randomUUID(), body }
    const key = request.current.key
    void command.execute((signal) => api.decideSale(sale.id, key, outcome, note.trim() || null, discount, signal),
      () => onSaved(outcome === 'approved'
        ? `Nota disetujui${draft.result.grand < toCents(sale.subtotal) ? ` dengan total ${formatRupiahCents(draft.result.grand)}` : ''}. Stok sudah dikurangi; nota siap dibayar.`
        : 'Nota ditolak.'),
      (failure) => setError(cashierError(failure)))
  }
  return <DialogShell open layout="sheet" title="Keputusan Nota" description={`${sale.buyer_name ?? 'Pembeli umum'} · ${money(sale.subtotal)}`}
    onDismiss={onDismiss} allowClose={() => !command.pending}
    footer={<>
      <Button variant="light" disabled={command.pending} onClick={() => send('rejected')}>Tolak</Button>
      <Button disabled={command.pending} onClick={() => send('approved')}>{command.pending ? 'Menyimpan…' : 'Setujui'}</Button>
    </>}>
    <fieldset disabled={command.pending} className="grid min-w-0 gap-5 border-0 p-0" onChange={() => setError('')}>
      <legend className="sr-only">Diskon dan catatan nota</legend>
      <p className="field-hint">Diskon opsional. Menyetujui akan langsung mengurangi stok sesuai jumlah di nota.</p>
      <DiscountFields draft={draft} lines={lines} name="sale-discount-kind" />
      <article className="qb-quote-paper" aria-label="Nota setelah diskon">
        <ul className="qs-lines">{lines.map((line) => <li key={line.id} className="qs-line">
          <span className="min-w-0 wrap-anywhere">{line.label}
            {line.detail && <span className="field-hint block">{line.detail}</span>}
            {draft.lineCents(line.id) > 0n && <span className="field-hint qs-line-discount block">Diskon item − {formatRupiahCents(draft.lineCents(line.id))}</span>}</span>
          <span>{formatRupiahCents(line.amount)}</span>
        </li>)}</ul>
        <BillTotals subtotal={draft.subtotal} draft={draft} />
      </article>
      <FormField label="Catatan (wajib bila ditolak)" hint="Misalnya: sudah dikonfirmasi Owner lewat telepon.">
        {(props) => <Input {...props} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />}
      </FormField>
    </fieldset>
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}

function CancelDialog({ api, sale, onDismiss, onSaved }: { api: CashierApi; sale: CounterSale; onDismiss: () => void; onSaved: (message: string) => void }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const send = () => {
    if (note.trim().length < 3) { setError('Isi alasan pembatalan minimal 3 karakter.'); return }
    setError('')
    void command.execute((signal) => api.cancelSale(sale.id, key, note.trim(), signal),
      () => onSaved('Nota dibatalkan. Stok sudah dikembalikan.'), (failure) => setError(cashierError(failure)))
  }
  return <DialogShell open layout="popup" title="Batalkan nota?" description={`${sale.buyer_name ?? 'Pembeli umum'} · ${money(sale.grand_total)}. Semua barang di nota kembali ke stok.`}
    onDismiss={onDismiss} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onDismiss}>Kembali</Button>
      <Button disabled={command.pending} onClick={send}>{command.pending ? 'Menyimpan…' : 'Batalkan Nota'}</Button>
    </>}>
    <FormField label="Alasan" required>{(props) => <Input {...props} value={note} maxLength={500} disabled={command.pending}
      onChange={(event) => { setKey(crypto.randomUUID()); setError(''); setNote(event.target.value) }} />}</FormField>
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}

function SalePayment({ api, sale, onSaved }: { api: CashierApi; sale: CounterSale; onSaved: (message: string) => void }) {
  const total = toCents(sale.grand_total)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  const command = useCommand()
  return <CheckoutPanel due={total} requireFull pending={command.pending} locked={locked} error={error}
    onChange={() => { setKey(crypto.randomUUID()); setError('') }}
    onPay={(payment) => void command.execute((signal) => api.paySale(sale.id, key, payment.method, payment.reference,
      payment.tendered !== null ? centsValue(payment.tendered) : null, signal),
    (number) => onSaved(`Nota ${number} lunas.${payment.tendered !== null && payment.tendered > total ? ` Kembalian ${formatRupiahCents(payment.tendered - total)}.` : ''}`),
    (failure) => { setLocked(cashierUnconfirmed(failure, locked)); setError(cashierError(failure)) })} />
}

export function CounterSaleDetail({ api, id, onBack, onChanged }: { api: CashierApi; id: string; onBack: () => void; onChanged: () => void }) {
  const owner = useCurrentStaff()?.role === 'owner'
  const [revision, setRevision] = useState(0)
  const [dialog, setDialog] = useState<'decide' | 'cancel' | null>(null)
  const [notice, setNotice] = useState('')
  const read = useCallback((signal: AbortSignal) => api.getSale(id, signal), [api, id])
  const { result, retry } = useRead(read, 0, revision)
  const back = <PageBackButton label="Kembali ke daftar nota" onClick={onBack} />
  if (result.status === 'idle' || result.status === 'loading') return <>{back}<LoadingState label="Memuat nota…" /></>
  if (result.status === 'error') return <>{back}<ErrorState title="Nota gagal dimuat" description={result.description} onRetry={retry} /></>
  const sale = result.data
  const state = saleStatusText[sale.status]
  const saved = (message: string) => { setNotice(message); setDialog(null); setRevision((value) => value + 1); onChanged() }
  const sideNeeded = sale.status === 'approved' || sale.status === 'paid' || (sale.status === 'pending' && sale.can_decide)
  return <div className="grid min-w-0 gap-4">
    <Card className="checkout-header">
      <div className="flex min-w-0 items-start gap-2">{back}<div className="min-w-0">
        <p className="eyebrow">Penjualan langsung</p>
        <h2 className="text-lg font-bold wrap-anywhere">{sale.sale_number ?? 'Nota penjualan'}</h2>
        <p className="subheading wrap-anywhere">{sale.buyer_name ?? 'Pembeli umum'}{sale.buyer_phone && ` · ${sale.buyer_phone}`}</p>
      </div></div>
      <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
      {sale.status === 'paid' && <div className="checkout-docs"><PrintButton label="Cetak Nota" build={() => saleDocument(sale)} /></div>}
    </Card>
    {notice && <p role="status" className="notice">{notice}</p>}
    <div className={sideNeeded ? 'checkout' : 'grid min-w-0 gap-4'}>
      <Card className="checkout-main grid min-w-0 gap-3 p-4 sm:p-5">
      <ul className="cashier-payments" aria-label="Barang di nota">
        {sale.lines.map((line) => <li key={line.line_no}>
          <span className="min-w-0 wrap-anywhere">{line.label}
            <span className="field-hint block">{line.sku} · {quantityText(line.qty, line.unit)} × {money(line.price)}
              {sale.status === 'pending' && ` · stok ${quantityText(line.stock, line.unit)}`}</span>
            {toCents(line.discount) > 0n && <span className="field-hint qs-line-discount block">Diskon item − {money(line.discount)}</span>}</span>
          <span className="text-end font-semibold">{money(line.amount)}</span>
        </li>)}
      </ul>
      <BillTotals subtotal={toCents(sale.subtotal)} lineDiscount={toCents(sale.line_discount_amount)} orderDiscount={toCents(sale.order_discount_amount)}
        orderLabel={sale.discount_type === 'percent' && sale.discount_value ? ` ${Number(sale.discount_value).toLocaleString('id-ID')}%` : ''} />
      <dl className="cashier-meta">
        <div><dt>Dibuat</dt><dd>{formatWorkshopTimestamp(sale.created_at)}{sale.created_by && ` · ${sale.created_by}`}</dd></div>
        {sale.note && <div><dt>Catatan</dt><dd>{sale.note}</dd></div>}
        {sale.decided_at && <div><dt>{sale.status === 'rejected' ? 'Ditolak' : 'Disetujui'}</dt>
          <dd>{formatWorkshopTimestamp(sale.decided_at)}{sale.decided_by && ` · ${sale.decided_by}`}{sale.decision_note && ` · ${sale.decision_note}`}</dd></div>}
        {sale.cancelled_at && <div><dt>Dibatalkan</dt>
          <dd>{formatWorkshopTimestamp(sale.cancelled_at)}{sale.cancelled_by && ` · ${sale.cancelled_by}`}{sale.cancel_note && ` · ${sale.cancel_note}`}</dd></div>}
        {sale.paid_at && sale.payment_method && <div><dt>Dibayar</dt>
          <dd>{formatWorkshopTimestamp(sale.paid_at)} · {methodLabel(sale.payment_method)}{sale.payment_reference && ` · ${sale.payment_reference}`}
            {sale.cash_tendered && ` · diterima ${money(sale.cash_tendered)}`}{sale.change && ` · kembalian ${money(sale.change)}`}</dd></div>}
      </dl>
      {sale.status === 'pending' && !sale.can_decide && <p className="field-hint">Menunggu persetujuan Owner.</p>}
      {sale.status === 'approved' && owner && <Button variant="light" onClick={() => { setNotice(''); setDialog('cancel') }}>Batalkan Nota</Button>}
      </Card>
      {sideNeeded && <aside className="checkout-side">
        {sale.status === 'approved' && <SalePayment api={api} sale={sale} onSaved={saved} />}
        {sale.status === 'pending' && sale.can_decide && <section className="checkout-panel" aria-label="Keputusan nota">
          <div className="checkout-due"><span>Total sebelum diskon</span><strong>{money(sale.subtotal)}</strong></div>
          <p className="field-hint">Setujui untuk mengeluarkan stok dan memberi diskon, atau tolak nota ini.</p>
          <Button className="checkout-pay" onClick={() => { setNotice(''); setDialog('decide') }}>Setujui / Tolak</Button>
        </section>}
        {sale.status === 'paid' && <section className="checkout-panel" aria-label="Status pembayaran">
          <div className="checkout-due checkout-due--done"><span>Lunas</span><strong>{money(sale.grand_total)}</strong></div>
          {sale.paid_at && sale.payment_method && <p className="field-hint">{formatWorkshopTimestamp(sale.paid_at)} · {methodLabel(sale.payment_method)}
            {sale.cash_tendered && ` · diterima ${money(sale.cash_tendered)}`}{sale.change && ` · kembalian ${money(sale.change)}`}</p>}
        </section>}
      </aside>}
    </div>
    {dialog === 'decide' && <DecideDialog api={api} sale={sale} onDismiss={() => setDialog(null)} onSaved={saved} />}
    {dialog === 'cancel' && <CancelDialog api={api} sale={sale} onDismiss={() => setDialog(null)} onSaved={saved} />}
  </div>
}
