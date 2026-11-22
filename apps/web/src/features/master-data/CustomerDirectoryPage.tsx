import { useCallback, useRef, useState } from 'react'
import { ChevronRight, Plus, Users } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { CustomerForm } from '../pkb/CustomerForm'
import { customerMaxOffset, customerPageSize, useCustomerApi, useCustomerListApi } from '../pkb/customerApi'
import type { CustomerListItem, CustomerSort, CustomerStatusFilter } from '../pkb/customerApi'
import type { ContextualApi } from '../pkb/contextualApi'
import { useRead } from '../pkb/useRead'
import { masterPath } from '../../app/navigation'

export const customerPath = `${masterPath}/pelanggan`

const statuses = [
  { value: 'all', label: 'Semua status' },
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
]

const sorts = [
  { value: 'name_asc', label: 'Nama A–Z' },
  { value: 'name_desc', label: 'Nama Z–A' },
]

export function CustomerStatus({ active }: { active: boolean }) {
  return <StatusBadge tone={active ? 'green' : 'neutral'}>{active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

export function CustomerDirectoryPage({ api: base }: { api: ContextualApi }) {
  const api = useCustomerApi(base)
  const list = useCustomerListApi()
  const navigate = useNavigate()
  const { search } = useLocation()
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const results = useRef<HTMLElement>(null)
  const query = (params.get('q') ?? '').slice(0, 100)
  const statusParam = params.get('status')
  const status: CustomerStatusFilter = statusParam === 'active' || statusParam === 'inactive' ? statusParam : 'all'
  const sort: CustomerSort = params.get('sort') === 'name_desc' ? 'name_desc' : 'name_asc'
  const pageParam = Number(params.get('page'))
  const offset = Number.isInteger(pageParam) && pageParam >= 1 && pageParam <= customerMaxOffset / customerPageSize + 1
    ? (pageParam - 1) * customerPageSize : 0
  const read = useCallback((signal: AbortSignal) => {
    if (!list) throw new Error('Daftar pelanggan belum tersedia.')
    return list({ query: query.trim(), status, sort, offset }, signal)
  }, [list, query, status, sort, offset])
  const { result, retry } = useRead(list ? read : null, query.trim() ? 250 : 0)
  const canAdd = Boolean(api.createCustomer && api.checkCustomer)
  const returnTo = customerPath + search

  function changeFilter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next, { replace: true })
  }

  function changePage(nextOffset: number) {
    const next = new URLSearchParams(params)
    if (nextOffset) next.set('page', String(nextOffset / customerPageSize + 1))
    else next.delete('page')
    results.current?.focus({ preventScroll: true })
    results.current?.scrollIntoView({ block: 'nearest' })
    setParams(next, { replace: true })
  }

  const detailTo = (row: CustomerListItem) => `${customerPath}/${row.id}`
  const columns: DataColumn<CustomerListItem>[] = [
    { key: 'name', label: 'Nama pelanggan', rowHeader: true, render: (row) => row.name },
    { key: 'contact', label: 'Kontak', width: '25%', render: (row) => row.whatsappPhone || row.phone || '—' },
    { key: 'vehicles', label: 'Kendaraan', width: '16%', render: (row) => row.vehicleCount },
    { key: 'status', label: 'Status', width: '15%', render: (row) => <CustomerStatus active={row.active} /> },
    { key: 'action', label: 'Aksi', width: '14%', render: (row) => (
      <Link className="management-row-link" to={detailTo(row)} state={{ returnTo }} aria-label={`Lihat detail ${row.name}`}>
        Detail <ChevronRight className="inline" size={14} aria-hidden="true" />
      </Link>
    ) },
  ]

  return <>
    <DetailHeader title="Pelanggan" backTo={masterPath} backLabel="Master Data"
      description="Kelola kontak dan lihat kendaraan milik pelanggan."
      action={<Button disabled={!canAdd} onClick={() => setAdding(true)}><Plus size={17} aria-hidden="true" />Tambah Pelanggan</Button>} />

    {result.status === 'ready' && <dl className="management-stats">
      <Card className="management-stat"><dt>{query.trim() ? 'Cocok dengan pencarian' : 'Total pelanggan'}</dt><dd>{(result.data.active + result.data.inactive).toLocaleString('id-ID')}</dd></Card>
      <Card className="management-stat"><dt>Aktif</dt><dd>{result.data.active.toLocaleString('id-ID')}</dd></Card>
      <Card className="management-stat"><dt>Nonaktif</dt><dd>{result.data.inactive.toLocaleString('id-ID')}</dd></Card>
    </dl>}

    <Card className="management-panel">
      {list && <DataToolbar>
        <FormField label="Cari pelanggan">
          {(props) => <Input {...props} type="search" value={query} maxLength={100} placeholder="Nama, telepon, atau WhatsApp"
            onChange={(event) => changeFilter('q', event.target.value)} />}
        </FormField>
        <FormField label="Status pelanggan">
          {(props) => <SelectField {...props} value={status} options={statuses} onValueChange={(value) => changeFilter('status', value)} />}
        </FormField>
        <FormField label="Urutkan pelanggan">
          {(props) => <SelectField {...props} value={sort} options={sorts} onValueChange={(value) => changeFilter('sort', value)} />}
        </FormField>
      </DataToolbar>}
      <section ref={results} tabIndex={-1} aria-label="Hasil daftar pelanggan">
        {result.status === 'idle' && <ErrorState title="API daftar pelanggan belum aktif"
          description="Build ini belum mengaktifkan layanan daftar pelanggan pada Supabase yang terhubung." />}
        {result.status === 'loading' && <LoadingState label="Memuat daftar pelanggan…" />}
        {result.status === 'error' && <ErrorState title="Daftar pelanggan gagal dimuat" description={result.description} onRetry={retry} />}
        {result.status === 'ready' && (result.data.items.length > 0 ? <>
          <ResponsiveDataList label="Daftar pelanggan" rows={result.data.items} columns={columns} renderCard={(row) => (
            <Link to={detailTo(row)} state={{ returnTo }} className="management-list-card">
              <div>
                <strong>{row.name}</strong>
                <p className="subheading">{row.whatsappPhone || row.phone || 'Kontak belum diisi'}</p>
                <div className="management-list-meta"><CustomerStatus active={row.active} />
                  <span className="subheading">{row.vehicleCount} kendaraan</span></div>
              </div>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
          )} />
          <Pagination offset={offset} limit={customerPageSize} count={result.data.items.length} total={result.data.total}
            maxOffset={customerMaxOffset} onChange={changePage} />
        </> : <EmptyState icon={Users} title={offset > 0 ? 'Halaman hasil kosong'
          : query.trim() || status !== 'all' ? 'Tidak ada pelanggan yang cocok' : 'Belum ada pelanggan'}
          description={query.trim() || status !== 'all' ? 'Coba kata kunci atau status lain.' : undefined}
          action={offset > 0 ? <Button variant="ghost" onClick={() => changePage(0)}>Ke halaman pertama</Button> : undefined} />)}
      </section>
    </Card>

    {adding && <CustomerForm api={api} onDismiss={() => setAdding(false)} onSelect={(created) =>
      navigate(`${customerPath}/${created.id}`, { state: { returnTo } })} />}
  </>
}
