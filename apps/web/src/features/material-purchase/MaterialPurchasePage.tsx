import { lazy, useCallback, useState } from 'react'
import { AlertTriangle, Plus } from 'lucide-react'
import { Link } from 'react-router'
import { formatRupiahCents } from '../../shared/rupiah'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, ButtonLink, Card, FormField, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { quantityText } from '../pkb/PkbEstimationForms'
import { useRead } from '../pkb/useRead'
import { formatPurchaseDate, jakartaDate, materialPurchasePath, purchaseStatusText, useMaterialPurchase } from './materialPurchaseApi'
import type { LowStockPart, PurchaseBill } from './materialPurchaseApi'
import { decimalCents, periodRange } from './materialPurchaseMath'
import type { Period } from './materialPurchaseMath'

const MaterialPurchaseForm = lazy(() => import('./MaterialPurchaseForm'))
const MaterialPurchaseDetail = lazy(() => import('./MaterialPurchaseDetail'))
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const money = (value: string) => formatRupiahCents(decimalCents(value))

const periods: { value: Period; label: string }[] = [
  { value: 'month', label: 'Bulan ini' }, { value: 'last-month', label: 'Bulan lalu' },
  { value: '7', label: '7 hari terakhir' }, { value: '30', label: '30 hari terakhir' },
]

/** Rute Belanja Material: daftar, /baru, /:id, /:id/ubah. */
export default function MaterialPurchasePage({ path }: { path: string }) {
  const rest = path.slice(materialPurchasePath.length + 1).split('/').filter(Boolean)
  if (rest[0] === 'baru' && rest.length === 1) return <MaterialPurchaseForm />
  if (rest[0] && uuidPattern.test(rest[0])) {
    if (rest.length === 1) return <MaterialPurchaseDetail id={rest[0].toLowerCase()} />
    if (rest.length === 2 && rest[1] === 'ubah') return <MaterialPurchaseForm id={rest[0].toLowerCase()} />
  }
  return <MaterialPurchaseList />
}

function MaterialPurchaseList() {
  const api = useMaterialPurchase()
  const [period, setPeriod] = useState<Period>('month')
  const [from, to] = periodRange(period, jakartaDate())
  const read = useCallback((signal: AbortSignal) => api.report(from, to, signal), [api, from, to])
  const { result, retry } = useRead(read)
  const lowRead = useCallback((signal: AbortSignal) => api.lowStock(signal), [api])
  const low = useRead(lowRead)

  return <>
    <PageHeader title="Belanja Material" description="Catat belanja sparepart, pantau stok menipis, dan lihat total pengeluaran."
      action={<ButtonLink to={`${materialPurchasePath}/baru`}><Plus size={17} aria-hidden="true" />Catat Belanja</ButtonLink>} />
    <div className="grid min-w-0 gap-4">
      {low.result.status === 'error' && <Card className="p-4"><ErrorState title="Stok menipis gagal dimuat" description={low.result.description} onRetry={low.retry} /></Card>}
      {low.result.status === 'ready' && low.result.data.length > 0 && <LowStockCard parts={low.result.data} />}
      <Card className="grid min-w-0 gap-4 p-4 sm:p-5">
        <div className="belanja-toolbar">
          <h2 className="belanja-title">Laporan Pembelian</h2>
          <FormField label="Periode" labelHidden>{(props) => <SelectField {...props} aria-label="Periode laporan" value={period}
            onValueChange={(value) => setPeriod(value as Period)} options={periods} />}</FormField>
        </div>
        {result.status === 'idle' || result.status === 'loading' ? <LoadingState label="Memuat belanja…" />
          : result.status === 'error' ? <ErrorState title="Belanja gagal dimuat" description={result.description} onRetry={retry} />
          : <>
            <dl className="belanja-summary">
              <div><dt>Total pengeluaran</dt><dd>{money(result.data.received_total)}</dd>
                <small>{formatPurchaseDate(from)} – {formatPurchaseDate(to)} · barang diterima</small></div>
              <div><dt>Masih dipesan</dt><dd>{money(result.data.ordered_total)}</dd><small>Belum masuk stok</small></div>
            </dl>
            {result.data.items.length ? <BillsByDay bills={result.data.items} days={result.data.days} />
              : <EmptyState title="Belum ada belanja pada periode ini" description="Catat belanja sparepart agar stok dan pengeluaran tercatat." />}
          </>}
      </Card>
    </div>
  </>
}

function LowStockCard({ parts }: { parts: LowStockPart[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? parts : parts.slice(0, 5)
  return <Card className="grid min-w-0 gap-3 p-4 sm:p-5 belanja-low">
    <h2 className="belanja-title flex items-center gap-2"><AlertTriangle size={18} aria-hidden="true" />Stok menipis ({parts.length})</h2>
    <ul className="belanja-low-list">
      {shown.map((part) => <li key={part.id}>
        <div className="min-w-0">
          <strong className="wrap-anywhere">{part.name}</strong>
          <p className="field-hint">{part.sku} · sisa {quantityText(part.stock, part.unit)} · minimum {quantityText(part.minimum, part.unit)}
            {part.last_cost && ` · beli terakhir ${money(part.last_cost)}`}</p>
        </div>
        <ButtonLink variant="ghost" to={`${materialPurchasePath}/baru?sku=${part.id}`} aria-label={`Beli ${part.name}`}>Beli</ButtonLink>
      </li>)}
    </ul>
    {parts.length > 5 && <Button variant="text" className="justify-self-start" onClick={() => setAll(!all)}>
      {all ? 'Tampilkan lebih sedikit' : `Lihat semua ${parts.length} barang`}</Button>}
  </Card>
}

function BillsByDay({ bills, days }: { bills: PurchaseBill[]; days: { date: string; total: string; count: number }[] }) {
  const groups = new Map<string, PurchaseBill[]>()
  for (const bill of bills) groups.set(bill.date, [...groups.get(bill.date) ?? [], bill])
  return <div className="grid min-w-0 gap-4">
    {[...groups].map(([date, items]) => {
      const day = days.find((entry) => entry.date === date)
      return <section key={date} className="grid min-w-0 gap-2" aria-label={formatPurchaseDate(date, true)}>
        <h3 className="belanja-day"><span>{formatPurchaseDate(date, true)}</span>
          <strong>{day ? money(day.total) : formatRupiahCents(0n)}</strong></h3>
        <ul className="belanja-bills">
          {items.map((bill) => <li key={bill.kind + bill.id}><BillRow bill={bill} /></li>)}
        </ul>
      </section>
    })}
  </div>
}

function BillRow({ bill }: { bill: PurchaseBill }) {
  const status = purchaseStatusText[bill.status]
  const body = <>
    <div className="min-w-0">
      <strong className="wrap-anywhere">{bill.supplier_name ?? 'Toko tidak dicatat'}</strong>
      <p className="field-hint">{bill.number} · {bill.items} barang{bill.kind === 'procurement' && ' · dari Pengadaan'}</p>
    </div>
    <div className="belanja-bill-end">
      <span className={bill.status === 'cancelled' ? 'belanja-amount line-through' : 'belanja-amount'}>{money(bill.total)}</span>
      <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
    </div>
  </>
  return bill.kind === 'material'
    ? <Link className="belanja-bill" to={`${materialPurchasePath}/${bill.id}`}>{body}</Link>
    : <div className="belanja-bill">{body}</div>
}
