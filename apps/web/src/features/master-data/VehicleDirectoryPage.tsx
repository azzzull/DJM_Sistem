import { useCallback, useRef, useState } from 'react'
import { CarFront, ChevronRight, Plus } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { masterPath } from '../../app/navigation'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { VehicleForm } from '../pkb/AddVehicleDialog'
import { useVehicleReads } from '../pkb/CustomerVehicleFields'
import type { ContextualApi } from '../pkb/contextualApi'
import { useCustomerApi } from '../pkb/customerApi'
import { useRead } from '../pkb/useRead'
import { useVehicleCatalogManagement } from '../vehicle-catalog/catalogApi'
import { useVehicleRegistry, vehicleMaxOffset, vehiclePageSize } from '../vehicles/vehicleApi'
import type { VehicleRow, VehicleSort, VehicleStatus } from '../vehicles/vehicleApi'

export const vehiclePath = `${masterPath}/kendaraan`

const statuses = [
  { value: 'all', label: 'Semua status' },
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
]

const sorts = [
  { value: 'plate_asc', label: 'Nomor polisi A–Z' },
  { value: 'plate_desc', label: 'Nomor polisi Z–A' },
  { value: 'year_desc', label: 'Tahun terbaru' },
]

export function VehicleStatusBadge({ active }: { active: boolean }) {
  return <StatusBadge tone={active ? 'green' : 'neutral'}>{active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

export function vehicleMake({ brand, model }: VehicleRow) {
  return [brand, model].filter(Boolean).join(' ') || '—'
}

export function VehicleDirectoryPage({ api: base }: { api: ContextualApi }) {
  const registry = useVehicleRegistry()
  const customerApi = useCustomerApi(base)
  const { api: catalog } = useVehicleCatalogManagement()
  const { loadCatalog } = useVehicleReads()
  const navigate = useNavigate()
  const { search } = useLocation()
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const results = useRef<HTMLElement>(null)
  const query = (params.get('q') ?? '').slice(0, 120)
  const statusParam = params.get('status')
  const status: VehicleStatus = statusParam === 'active' || statusParam === 'inactive' ? statusParam : 'all'
  const sortParam = params.get('sort')
  const sort: VehicleSort = sortParam === 'plate_desc' || sortParam === 'year_desc' ? sortParam : 'plate_asc'
  const page = Number(params.get('page'))
  const offset = Number.isSafeInteger(page) && page >= 1 && page <= vehicleMaxOffset / vehiclePageSize + 1
    ? (page - 1) * vehiclePageSize : 0
  const read = useCallback((signal: AbortSignal) => {
    if (!registry) throw new Error('Daftar kendaraan belum tersedia.')
    return registry.list({ query: query.trim(), status, sort, offset }, signal)
  }, [registry, query, status, sort, offset])
  const { result, retry } = useRead(registry ? read : null, query.trim() ? 250 : 0)
  const canAdd = Boolean(registry && customerApi.searchCustomers)
  const returnTo = vehiclePath + search

  function filter(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next, { replace: true })
  }

  function changePage(nextOffset: number) {
    const next = new URLSearchParams(params)
    if (nextOffset) next.set('page', String(nextOffset / vehiclePageSize + 1))
    else next.delete('page')
    results.current?.focus({ preventScroll: true })
    results.current?.scrollIntoView({ block: 'nearest' })
    setParams(next, { replace: true })
  }

  function openDetail(id: string, registered = false) {
    navigate(`${vehiclePath}/${id}`, { state: { returnTo, registered } })
  }

  const columns: DataColumn<VehicleRow>[] = [
    { key: 'plate', label: 'Nomor polisi', rowHeader: true, width: '17%', render: (row) => row.plate || '—' },
    { key: 'make', label: 'Merek & model', render: vehicleMake },
    { key: 'year', label: 'Tahun', width: '10%', render: (row) => row.year ?? '—' },
    { key: 'owner', label: 'Pemilik aktif', width: '23%', render: (row) => row.ownerName ?? '—' },
    { key: 'status', label: 'Status', width: '13%', render: (row) => <VehicleStatusBadge active={row.active} /> },
    { key: 'detail', label: 'Aksi', width: '12%', render: (row) =>
      <Link className="management-row-link" to={`${vehiclePath}/${row.id}`} state={{ returnTo }}
        aria-label={`Lihat detail ${row.plate || vehicleMake(row)}`}>
        Detail <ChevronRight className="inline" size={14} aria-hidden="true" />
      </Link> },
  ]

  return <>
    <DetailHeader title="Kendaraan" backTo={masterPath} backLabel="Master Data"
      action={<Button disabled={!canAdd} onClick={() => setAdding(true)}><Plus size={17} aria-hidden="true" />Tambah Kendaraan</Button>} />
    <Card className="management-panel">
      {registry && <DataToolbar>
        <FormField label="Cari kendaraan">
          {(props) => <Input {...props} type="search" value={query} maxLength={120} placeholder="Nomor polisi, VIN, atau merek/model"
            onChange={(event) => filter('q', event.target.value)} />}
        </FormField>
        <FormField label="Status kendaraan">
          {(props) => <SelectField {...props} options={statuses} value={status} onValueChange={(value) => filter('status', value)} />}
        </FormField>
        <FormField label="Urutkan kendaraan">
          {(props) => <SelectField {...props} options={sorts} value={sort} onValueChange={(value) => filter('sort', value)} />}
        </FormField>
      </DataToolbar>}
      {registry && !canAdd && <p className="subheading px-4 pb-3">Pencarian pelanggan perlu aktif untuk menambahkan kendaraan.</p>}
      <section ref={results} tabIndex={-1} aria-label="Hasil daftar kendaraan">
        {result.status === 'idle' && <ErrorState title="API registri kendaraan belum aktif" />}
        {result.status === 'loading' && <LoadingState label="Memuat daftar kendaraan…" />}
        {result.status === 'error' && <ErrorState title="Daftar kendaraan gagal dimuat" description={result.description} onRetry={retry} />}
        {result.status === 'ready' && (result.data.items.length > 0 ? <>
          <ResponsiveDataList label="Daftar kendaraan" rows={result.data.items} columns={columns} renderCard={(row) =>
            <Link to={`${vehiclePath}/${row.id}`} state={{ returnTo }} className="management-list-card">
              <div>
                <strong>{row.plate || 'Plat belum diisi'}</strong>
                <p>{[vehicleMake(row), row.year].filter(Boolean).join(' · ')}</p>
                <p className="subheading">{row.ownerName || 'Pemilik aktif belum tercatat'}</p>
                <div className="management-list-meta"><VehicleStatusBadge active={row.active} /></div>
              </div>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>} />
          <Pagination offset={offset} limit={vehiclePageSize} count={result.data.items.length} total={result.data.total}
            maxOffset={vehicleMaxOffset} onChange={changePage} />
        </> : <EmptyState icon={CarFront} title={offset ? 'Halaman hasil kosong'
          : query.trim() || status !== 'all' ? 'Tidak ada kendaraan yang cocok' : 'Belum ada kendaraan'}
          action={offset > 0 ? <Button variant="ghost" onClick={() => changePage(0)}>Ke halaman pertama</Button> : undefined} />)}
      </section>
    </Card>
    {adding && registry && <VehicleForm loadCatalog={loadCatalog} onDismiss={() => setAdding(false)}
      api={{ ...customerApi, findVehicleCandidates: registry.findVehicleCandidates,
        registerVehicle: registry.registerVehicle, createCatalogOption: catalog?.create }}
      onUseExisting={(id) => openDetail(id)} onRegistered={(id) => openDetail(id, true)} />}
  </>
}
