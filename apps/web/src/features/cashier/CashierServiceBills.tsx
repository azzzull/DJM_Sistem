import { useCallback, useState } from 'react'
import { formatRupiahCents, rupiahInputCents } from '../../shared/rupiah'
import { PageBackButton } from '../../shared/ui/PageBackLink'
import { DialogShell } from '../../shared/ui/DialogShell'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, ButtonLink, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { centsValue } from '../pkb/discountMath'
import { BillPaper, billTotals } from '../pkb/PkbFinalBill'
import { pkbStatusLabels, pkbStatusTone, usePkbApi } from '../pkb/pkbApi'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { cashierError, cashierUnconfirmed, methodLabel, paymentMethods } from './cashierApi'
import type { CashierApi, CashierPkbSummary, PaymentMethod, PkbCashier } from './cashierApi'
import { invoiceDocument, invoiceNumber, receiptDocument } from './cashierDocument'
import { CheckoutPanel } from './Checkout'
import { money, signedCents } from './money'
import { PrintButton } from './PrintButton'

const pageSize = 20
const maxOffset = 2147483620

function billState(row: Pick<CashierPkbSummary, 'bill_status' | 'receipt_number' | 'balance'>) {
  if (row.receipt_number) return { tone: 'green' as const, label: 'Lunas' }
  if (row.bill_status === 'approved') return { tone: 'amber' as const, label: 'Belum lunas' }
  if (row.bill_status === 'pending') return { tone: 'neutral' as const, label: 'Tagihan menunggu ACC' }
  if (row.bill_status === 'returned') return { tone: 'red' as const, label: 'Tagihan dikembalikan' }
  return { tone: 'neutral' as const, label: 'Belum ada tagihan' }
}

export function ServiceBillList({ api, query, onOpen }: { api: CashierApi; query: string; onOpen: (id: string) => void }) {
  const [offset, setOffset] = useState(0)
  const read = useCallback((signal: AbortSignal) => api.listPkbs(query, pageSize, offset, signal), [api, query, offset])
  const { result, retry } = useRead(read, query ? 250 : 0)
  if (result.status === 'idle' || result.status === 'loading') return <LoadingState label="Memuat tagihan servis…" />
  if (result.status === 'error') return <ErrorState title="Tagihan servis gagal dimuat" description={result.description} onRetry={retry} />
  if (!result.data.items.length) return <EmptyState title={offset ? 'Halaman hasil kosong' : 'Belum ada tagihan servis'}
    description={offset ? undefined : 'PKB muncul di sini setelah ada tagihan aktual, uang muka, atau kendaraan siap diambil.'}
    action={offset > 0 && <Button variant="ghost" onClick={() => setOffset(0)}>Ke halaman pertama</Button>} />
  const rows = result.data.items.map((item) => ({ ...item, id: item.pkb_id }))
  const open = (row: CashierPkbSummary) => <button type="button" className="management-row-link" onClick={() => onOpen(row.pkb_id)}
    aria-label={`Buka tagihan ${row.order_number}`}>{row.order_number}</button>
  const columns: DataColumn<(typeof rows)[number]>[] = [
    { key: 'number', label: 'Nomor PKB', rowHeader: true, render: open },
    { key: 'customer', label: 'Pelanggan', render: (row) => [row.customer, row.plate].filter(Boolean).join(' · ') },
    { key: 'total', label: 'Total', render: (row) => row.grand_total ? money(row.grand_total) : '—' },
    { key: 'paid', label: 'Dibayar', render: (row) => money(row.net_paid) },
    { key: 'bill', label: 'Pembayaran', render: (row) => { const state = billState(row); return <StatusBadge tone={state.tone}>{state.label}</StatusBadge> } },
    { key: 'status', label: 'Status PKB', render: (row) => <StatusBadge tone={pkbStatusTone(row.status)}>{pkbStatusLabels[row.status]}</StatusBadge> },
  ]
  return <>
    <ResponsiveDataList label="Tagihan servis" rows={rows} columns={columns} renderCard={(row) => {
      const state = billState(row)
      return <button type="button" onClick={() => onOpen(row.pkb_id)} className="management-list-card management-list-compact pkb-list-card cashier-card">
        <div className="min-w-0"><strong>{row.order_number}</strong>
          <p className="subheading wrap-anywhere">{row.customer}{row.plate && ` · ${row.plate}`}</p>
          <p className="subheading">{row.grand_total ? `${money(row.grand_total)} · dibayar ${money(row.net_paid)}` : `Dibayar ${money(row.net_paid)}`}</p></div>
        <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
      </button>
    }} />
    <Pagination offset={offset} limit={pageSize} count={rows.length} total={result.data.total} maxOffset={maxOffset} onChange={setOffset} />
  </>
}

function RefundDialog({ api, pkb, onDismiss, onSaved }: {
  api: CashierApi; pkb: PkbCashier; onDismiss: (unconfirmed: boolean) => void; onSaved: () => void
}) {
  const paid = signedCents(pkb.net_paid)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [locked, setLocked] = useState(false)
  const command = useCommand()
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setKey(crypto.randomUUID()); setError('') }
  const submit = () => {
    const cents = rupiahInputCents(amount)
    if (cents === null || cents <= 0n) { setError('Isi nominal lebih dari Rp. 0.'); return }
    if (cents > paid) { setError(`Pengembalian maksimal ${formatRupiahCents(paid)}.`); return }
    if (note.trim().length < 3) { setError('Isi alasan pengembalian.'); return }
    void command.execute((signal) => api.recordPayment(pkb.pkb_id, key, { kind: 'refund', amount: centsValue(cents), method,
      reference: reference.trim() || null, note: note.trim() }, signal), onSaved, (failure) => { setLocked(cashierUnconfirmed(failure, locked)); setError(cashierError(failure)) })
  }
  return <DialogShell open layout="popup" title="Kembalikan Dana" description={`${pkb.order_number} · sudah dibayar ${formatRupiahCents(paid)}`}
    onDismiss={() => onDismiss(locked)} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={() => onDismiss(locked)}>Batal</Button>
      <Button disabled={command.pending} onClick={submit}>{command.pending ? 'Menyimpan…' : 'Simpan Pengembalian'}</Button>
    </>}>
    <fieldset disabled={command.pending || locked} className="grid min-w-0 gap-3 border-0 p-0">
      <legend className="sr-only">Rincian pengembalian dana</legend>
      <FormField label="Nominal" required>{(props) => <RupiahInput {...props} value={amount} onValueChange={edit(setAmount)} />}</FormField>
      <FormField label="Metode">
        {(props) => <SelectField {...props} value={method} onValueChange={edit((value: string) => setMethod(value as PaymentMethod))} options={paymentMethods} />}
      </FormField>
      {method !== 'cash' && <FormField label="Referensi">
        {(props) => <Input {...props} value={reference} maxLength={80} onChange={(event) => edit(setReference)(event.target.value)} />}
      </FormField>}
      <FormField label="Alasan" required>
        {(props) => <Input {...props} value={note} maxLength={500} onChange={(event) => edit(setNote)(event.target.value)} />}
      </FormField>
    </fieldset>
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}

function ReleaseDialog({ api, pkb, asked, receipt, onDismiss, onSaved }: {
  api: CashierApi; pkb: PkbCashier; asked: boolean; receipt: string | null; onDismiss: () => void; onSaved: () => void
}) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const release = () => void command.execute((signal) => api.releaseVehicle(pkb.pkb_id, key, note.trim() || null, signal),
    onSaved, (failure) => setError(cashierError(failure)))
  return <DialogShell open layout="popup" title={asked ? 'Pembayaran lunas' : 'Serah Terima Kendaraan'}
    description={asked ? `${receipt ? `Kwitansi ${receipt} terbit. ` : ''}Apakah pelanggan langsung mengambil kendaraan?`
      : `Serahkan ${[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ') || 'kendaraan'} kepada ${pkb.customer}.`}
    onDismiss={onDismiss} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onDismiss}>{asked ? 'Tidak, nanti diambil' : 'Batal'}</Button>
      <Button disabled={command.pending} onClick={release}>{command.pending ? 'Menyimpan…' : asked ? 'Ya, serahkan sekarang' : 'Serahkan Kendaraan'}</Button>
    </>}>
    {asked && <p className="field-hint">Bila belum diambil, PKB tetap berstatus Siap diambil dan tombol Serah Terima tersedia di halaman ini.</p>}
    <FormField label="Catatan serah terima">
      {(props) => <Input {...props} value={note} maxLength={500} disabled={command.pending} onChange={(event) => setNote(event.target.value)} />}
    </FormField>
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}

type Dialog = { kind: 'refund' } | { kind: 'release'; asked: boolean; receipt: string | null } | null

function ServicePayment({ api, pkb, onSaved }: { api: CashierApi; pkb: PkbCashier; onSaved: (receipt: string | null, change: bigint) => void }) {
  const balance = pkb.balance === null ? null : signedCents(pkb.balance)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  const command = useCommand()
  return <CheckoutPanel key={pkb.net_paid} due={balance} withNote pending={command.pending} locked={locked} error={error}
    onChange={() => { setKey(crypto.randomUUID()); setError('') }}
    onPay={(payment) => void command.execute((signal) => api.recordPayment(pkb.pkb_id, key, { kind: 'payment', amount: centsValue(payment.amount),
      method: payment.method, reference: payment.reference, note: payment.note }, signal),
    (result) => { setKey(crypto.randomUUID()); onSaved(result.receiptNumber, payment.tendered !== null ? payment.tendered - payment.amount : 0n) },
    (failure) => { setLocked(cashierUnconfirmed(failure, locked)); setError(cashierError(failure)) })} />
}

export function ServiceBillDetail({ api, id, onBack }: { api: CashierApi; id: string; onBack: () => void }) {
  const [revision, setRevision] = useState(0)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [notice, setNotice] = useState('')
  const [issueError, setIssueError] = useState('')
  const [issueKey] = useState(() => crypto.randomUUID())
  const issue = useCommand()
  const orders = usePkbApi()
  const read = useCallback((signal: AbortSignal) => api.getPkb(id, signal), [api, id])
  const { result, retry } = useRead(read, 0, revision)
  const reload = () => setRevision((value) => value + 1)
  const back = <PageBackButton label="Kembali ke daftar" onClick={onBack} />
  if (result.status === 'idle' || result.status === 'loading') return <>{back}<LoadingState label="Memuat tagihan…" /></>
  if (result.status === 'error') return <>{back}<ErrorState title="Tagihan gagal dimuat" description={result.description} onRetry={retry} /></>
  const pkb = result.data
  const balance = pkb.balance === null ? null : signedCents(pkb.balance)
  const paid = signedCents(pkb.net_paid)
  const settledWithoutReceipt = !pkb.receipt && balance === 0n
  const paper = pkb.receipt?.bill ?? pkb.bill
  const header = { number: pkb.order_number, plate: pkb.plate, vehicle: pkb.vehicle }
  const invoiceReady = pkb.bill?.status === 'approved'
  return <div className="grid min-w-0 gap-4">
    <Card className="checkout-header">
      <div className="flex min-w-0 items-start gap-2">{back}<div className="min-w-0">
        <p className="eyebrow">Tagihan servis</p>
        <h2 className="text-lg font-bold">{pkb.order_number}</h2>
        <p className="subheading wrap-anywhere">{pkb.customer}{pkb.plate && ` · ${pkb.plate}`}{pkb.vehicle && ` · ${pkb.vehicle}`}</p>
      </div></div>
      <StatusBadge tone={pkbStatusTone(pkb.status)}>{pkbStatusLabels[pkb.status]}</StatusBadge>
      <dl className="cashier-summary">
        <div><dt>Total tagihan</dt><dd>{pkb.bill ? money(pkb.bill.grand_total) : '—'}</dd></div>
        <div><dt>Sudah dibayar</dt><dd>{money(pkb.net_paid)}</dd></div>
        <div><dt>Sisa</dt><dd>{balance === null ? 'Menunggu ACC tagihan' : formatRupiahCents(balance)}</dd></div>
      </dl>
      <div className="checkout-docs">
        {invoiceReady && <PrintButton name="Invoice" build={async (signal) => invoiceDocument(pkb, (await orders!.detail(id, signal)).complaint)} />}
        {pkb.receipt && <PrintButton name="Kwitansi" build={async (signal) => receiptDocument(pkb, (await orders!.detail(id, signal)).complaint)} />}
        <ButtonLink variant="ghost" to={`/servis/${pkb.pkb_id}`}>Buka PKB</ButtonLink>
      </div>
    </Card>
    {notice && <p role="status" className="notice">{notice}</p>}
    <div className="checkout">
      <div className="checkout-main">
        {paper ? <BillPaper pkb={header} lines={paper.lines} totals={billTotals(paper)} laborFlat={paper.labor_flat}
          title={pkb.receipt ? `Kwitansi ${pkb.receipt.number}` : paper.status === 'approved' ? `Invoice ${invoiceNumber(pkb.order_number, paper.version)}` : 'Tagihan (menunggu ACC Owner)'} />
          : <Card className="p-4"><EmptyState title="Tagihan aktual belum dibuat" description="Uang muka tetap dapat dicatat sejak PKB dibuat." /></Card>}
        <Card className="grid min-w-0 gap-2 p-4 sm:p-5">
          <h3 className="font-bold">Riwayat pembayaran</h3>
          {!pkb.payments.length ? <p className="field-hint">Belum ada pembayaran.</p>
            : <ul className="cashier-payments" aria-label="Riwayat pembayaran">{pkb.payments.map((payment) =>
              <li key={payment.id}>
                <span className="min-w-0 wrap-anywhere"><strong>{payment.kind === 'refund' ? 'Pengembalian' : 'Pembayaran'}</strong> · {methodLabel(payment.method)}
                  {payment.reference && ` · ${payment.reference}`}
                  <span className="field-hint block">{formatWorkshopTimestamp(payment.received_at)}{payment.received_by && ` · ${payment.received_by}`}{payment.note && ` · ${payment.note}`}</span></span>
                <span className="text-end font-semibold">{payment.kind === 'refund' ? '− ' : ''}{money(payment.amount)}</span>
              </li>)}</ul>}
        </Card>
      </div>
      <aside className="checkout-side">
        {pkb.can_pay && !settledWithoutReceipt
          ? <ServicePayment api={api} pkb={pkb} onSaved={(receipt, change) => {
            const changeText = change > 0n ? ` Kembalian ${formatRupiahCents(change)}.` : ''
            setNotice((receipt ? `Pembayaran tersimpan. Kwitansi ${receipt} terbit.` : 'Pembayaran tersimpan.') + changeText)
            if (receipt) setDialog({ kind: 'release', asked: true, receipt })
            reload()
          }} />
          : <section className="checkout-panel" aria-label="Status pembayaran">
            <div className="checkout-due checkout-due--done"><span>{pkb.receipt ? 'Lunas' : 'Pembayaran'}</span>
              <strong>{pkb.receipt ? pkb.receipt.number : money(pkb.net_paid)}</strong></div>
            {pkb.receipt && <p className="field-hint">Kwitansi terbit {formatWorkshopTimestamp(pkb.receipt.issued_at)}{pkb.receipt.issued_by && ` · ${pkb.receipt.issued_by}`}.</p>}
            {settledWithoutReceipt && pkb.can_pay && <Button className="checkout-pay" disabled={issue.pending} onClick={() => void issue.execute(
              (signal) => api.issueReceipt(pkb.pkb_id, issueKey, signal),
              (number) => { setNotice(`Kwitansi ${number} terbit.`); setIssueError(''); setDialog({ kind: 'release', asked: true, receipt: number }); reload() },
              (failure) => setIssueError(cashierError(failure)))}>Terbitkan Kwitansi</Button>}
            {issueError && <p role="alert" className="field-error wrap-anywhere">{issueError}</p>}
          </section>}
        {(pkb.can_release || (paid > 0n && pkb.can_pay)) && <div className="checkout-extra">
          {pkb.can_release && <Button variant="light" onClick={() => setDialog({ kind: 'release', asked: false, receipt: null })}>Serah Terima Kendaraan</Button>}
          {paid > 0n && pkb.can_pay && <Button variant="ghost" onClick={() => { setNotice(''); setDialog({ kind: 'refund' }) }}>Kembalikan Dana</Button>}
        </div>}
      </aside>
    </div>
    {dialog?.kind === 'refund' && <RefundDialog api={api} pkb={pkb} onDismiss={(unconfirmed) => { setDialog(null); if (unconfirmed) reload() }}
      onSaved={() => { setNotice('Pengembalian dana tersimpan.'); setDialog(null); reload() }} />}
    {dialog?.kind === 'release' && <ReleaseDialog api={api} pkb={pkb} asked={dialog.asked} receipt={dialog.receipt}
      onDismiss={() => { if (dialog.asked) setNotice('Kendaraan menunggu diambil. Gunakan Serah Terima Kendaraan saat pelanggan datang.'); setDialog(null) }}
      onSaved={() => { setNotice('Kendaraan diserahkan. PKB selesai dan masuk riwayat servis.'); setDialog(null); reload() }} />}
  </div>
}
