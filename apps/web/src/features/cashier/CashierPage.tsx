import { useCallback, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { sections } from '../../app/navigation'
import { useGoBack } from '../../shared/pageHistory'
import { EmptyState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, Card, FormField, Input } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useCashierApi } from './cashierApi'
import type { CashierApi, SaleStatus } from './cashierApi'
import { ServiceBillDetail, ServiceBillList } from './CashierServiceBills'
import { CounterSaleDetail, CounterSaleList, NewSaleDialog, saleStatusText } from './CounterSales'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Tab = 'servis' | 'nota'
const statusOptions = [{ value: 'all', label: 'Semua status' },
  ...(Object.keys(saleStatusText) as SaleStatus[]).map((value) => ({ value, label: saleStatusText[value].label }))]

function SearchBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  return <div className="search-field">
    <Search size={16} aria-hidden="true" />
    <FormField label={label} labelHidden>
      {(props) => <Input {...props} type="search" placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />}
    </FormField>
  </div>
}

function ServiceTab({ api, open, onOpen }: { api: CashierApi; open: string | null; onOpen: (id: string | null) => void }) {
  const [query, setQuery] = useState('')
  if (open) return <ServiceBillDetail api={api} id={open} onBack={() => onOpen(null)} />
  return <>
    <div className="toolbar"><SearchBox label="Cari tagihan servis" placeholder="Cari nomor PKB, plat, atau pelanggan" value={query} onChange={setQuery} /></div>
    <Card>
      <div className="card-heading"><h2>Tagihan servis</h2></div>
      <ServiceBillList key={query.trim()} api={api} query={query.trim()} onOpen={onOpen} />
    </Card>
  </>
}

function SaleTab({ api, open, onOpen }: { api: CashierApi; open: string | null; onOpen: (id: string | null) => void }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<SaleStatus | 'all'>('all')
  const [creating, setCreating] = useState(false)
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState<{ count: number; owner: boolean } | null>(null)
  const onPending = useCallback((count: number, owner: boolean) => setPending({ count, owner }), [])
  const create = <Button onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> Nota Baru</Button>
  return <>
    {open ? <CounterSaleDetail api={api} id={open} onBack={() => onOpen(null)} onChanged={() => setRevision((value) => value + 1)} /> : <>
      <div className="toolbar">
        <SearchBox label="Cari nota" placeholder="Cari nomor nota, pembeli, atau telepon" value={query} onChange={setQuery} />
        <div className="toolbar-select"><FormField label="Status nota" labelHidden>
          {(props) => <SelectField {...props} value={status} options={statusOptions} onValueChange={(value) => setStatus(value as SaleStatus | 'all')} />}
        </FormField></div>
        {create}
      </div>
      {pending?.owner && pending.count > 0 && status !== 'pending' && <p className="cashier-alert" role="status">
        {pending.count} nota menunggu ACC Anda. <Button variant="text" onClick={() => setStatus('pending')}>Lihat</Button></p>}
      <Card>
        <div className="card-heading"><h2>Nota penjualan langsung</h2></div>
        <CounterSaleList key={`${query.trim()}|${status}`} api={api} query={query.trim()} status={status === 'all' ? null : status}
          revision={revision} onOpen={onOpen} onPending={onPending} />
      </Card>
    </>}
    {creating && <NewSaleDialog api={api} onDismiss={(unconfirmed) => { setCreating(false); if (unconfirmed) setRevision((value) => value + 1) }}
      onSaved={(id) => { setCreating(false); setRevision((value) => value + 1); onOpen(id) }} />}
  </>
}

/** Kasir: pembayaran tagihan servis (uang muka sampai lunas, serah terima) dan nota penjualan sparepart langsung. */
export default function CashierPage() {
  const api = useCashierApi()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'nota' ? 'nota' : 'servis'
  const id = params.get('id')
  const open = id && uuidPattern.test(id) ? id : null
  const goBack = useGoBack()
  const path = sections.cashier.path
  const go = (next: Tab, nextId: string | null) => setParams(nextId ? { tab: next, id: nextId } : { tab: next }, { replace: false })
  return <>
    <PageHeader title="Kasir" description="Terima pembayaran servis dan penjualan sparepart langsung." />
    <div className="qb-seg-tabs cashier-tabs" role="tablist" aria-label="Jenis transaksi">
      {([['servis', 'Tagihan Servis'], ['nota', 'Penjualan Langsung']] as const).map(([key, text]) =>
        <button key={key} role="tab" type="button" aria-selected={tab === key} onClick={() => go(key, null)}>{text}</button>)}
    </div>
    {!api ? <Card><EmptyState title="Kasir belum tersedia" description="Sesi atau konfigurasi server belum siap." /></Card>
      : tab === 'servis' ? <ServiceTab key="servis" api={api} open={open} onOpen={(next) => next ? go('servis', next) : goBack(path)} />
      : <SaleTab key="nota" api={api} open={open} onOpen={(next) => next ? go('nota', next) : goBack(`${path}?tab=nota`)} />}
  </>
}
