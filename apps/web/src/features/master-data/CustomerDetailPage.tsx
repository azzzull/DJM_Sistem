import { useCallback, useState } from 'react'
import { CarFront, ClipboardPlus, Pencil, Plus } from 'lucide-react'
import { useLocation } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import { Button, StatusBadge } from '../../shared/ui/primitives'
import { useCurrentStaff } from '../auth/AuthProvider'
import { AddVehicleDialog } from '../pkb/AddVehicleDialog'
import { CustomerForm } from '../pkb/CustomerForm'
import { useVehicleReads } from '../pkb/CustomerVehicleFields'
import { useCustomerApi } from '../pkb/customerApi'
import type { ContextualApi, CustomerDetail } from '../pkb/contextualApi'
import { useRead } from '../pkb/useRead'
import { useVehicleCatalogManagement } from '../vehicle-catalog/catalogApi'
import { useVehicleRegistry } from '../vehicles/vehicleApi'
import { customerPath, CustomerStatus } from './CustomerDirectoryPage'

function CustomerVehicles({ customer, api }: { customer: CustomerDetail; api: ContextualApi }) {
  const [adding, setAdding] = useState(false)
  const [registered, setRegistered] = useState(false)
  const { loadVehicles, loadCatalog } = useVehicleReads()
  const registry = useVehicleRegistry()
  const { api: catalog } = useVehicleCatalogManagement()
  const read = useCallback((signal: AbortSignal) => loadVehicles(customer.id, signal), [customer.id, loadVehicles])
  const { result, retry } = useRead(read)
  const vehicleApi: ContextualApi = {
    findVehicleCandidates: api.findVehicleCandidates ?? registry?.findVehicleCandidates,
    registerVehicle: api.registerVehicle ?? registry?.registerVehicle,
    createCatalogOption: api.createCatalogOption ?? catalog?.create,
  }
  const canRegister = Boolean(vehicleApi.registerVehicle && vehicleApi.findVehicleCandidates)

  function refreshVehicles() {
    setAdding(false)
    retry()
  }

  return <DetailSection title="Kendaraan aktif" action={
    <Button variant="ghost" disabled={!customer.active || !canRegister} onClick={() => {
      setRegistered(false)
      setAdding(true)
    }}>
      <Plus size={16} aria-hidden="true" />Tambah Kendaraan
    </Button>
  }>
    {!canRegister && <p className="subheading">Pendaftaran kendaraan menunggu layanan registrasi yang terverifikasi.</p>}
    <p className="subheading" role="status">{registered && 'Kendaraan berhasil ditambahkan.'}</p>
    {result.status === 'error' ? <ErrorState title="Kendaraan gagal dimuat" description={result.description} onRetry={retry} />
      : result.status !== 'ready' ? <LoadingState label="Memuat kendaraan…" />
      : result.data.length === 0 ? <EmptyState icon={CarFront} title="Tidak ada kendaraan aktif" />
      : <ul aria-label="Kendaraan aktif">
        {result.data.map((vehicle) => <li key={vehicle.id} className="management-vehicle">
          <span className="management-icon"><CarFront size={20} aria-hidden="true" /></span>
          <div><strong>{[vehicle.brand, vehicle.model].filter(Boolean).join(' ') || 'Kendaraan'}</strong>
            <p className="subheading">{vehicle.plate || 'Plat belum diisi'}</p></div>
        </li>)}
      </ul>}
    {adding && customer.active && canRegister && <AddVehicleDialog customer={customer} api={vehicleApi}
      loadCatalog={loadCatalog} onDismiss={() => setAdding(false)}
      onUseExisting={refreshVehicles} onRegistered={(_id, customerId) => {
        if (customerId !== customer.id) return
        setRegistered(true)
        refreshVehicles()
      }} />}
  </DetailSection>
}

export function CustomerDetailPage({ id, api: base }: { id: string; api: ContextualApi }) {
  const api = useCustomerApi(base)
  const staff = useCurrentStaff()
  const { state } = useLocation()
  const [editing, setEditing] = useState(false)
  const backTo = typeof state?.returnTo === 'string' && state.returnTo.startsWith(`${customerPath}?`)
    ? state.returnTo : customerPath
  const { getCustomer } = api
  const read = useCallback(async (signal: AbortSignal) => {
    if (!getCustomer) throw new Error('Detail pelanggan belum tersedia.')
    const customer = await getCustomer(id, signal)
    if (customer.id !== id) throw new Error('Respons detail pelanggan tidak cocok.')
    return customer
  }, [id, getCustomer])
  const { result, retry } = useRead(getCustomer ? read : null)
  const customer = result.status === 'ready' ? result.data : null

  return <>
    <DetailHeader title={customer?.name ?? 'Detail Pelanggan'} backTo={backTo} backLabel="Daftar Pelanggan"
      description="Kontak, kendaraan aktif, dan riwayat servis."
      action={customer?.active && api.updateCustomer && api.checkCustomer &&
        <Button onClick={() => setEditing(true)}><Pencil size={16} aria-hidden="true" />Edit Pelanggan</Button>} />

    {result.status === 'idle' && <EmptyState title="Layanan detail pelanggan belum tersedia" />}
    {result.status === 'loading' && <LoadingState label="Memuat detail pelanggan…" />}
    {result.status === 'error' && <ErrorState title="Detail pelanggan gagal dimuat" description={result.description} onRetry={retry} />}
    {customer && <div className="stack">
      <DetailSection title="Informasi pelanggan" action={<CustomerStatus active={customer.active} />}>
        <dl className="management-details">
          <div><dt>Telepon</dt><dd>{customer.phone || '—'}</dd></div>
          <div><dt>WhatsApp</dt><dd>{customer.whatsappPhone || '—'}</dd></div>
          <div className="management-detail-note"><dt>Alamat</dt><dd>{customer.address || '—'}</dd></div>
          <div className="management-detail-note"><dt>Catatan</dt><dd>{customer.note || '—'}</dd></div>
        </dl>
      </DetailSection>
      <CustomerVehicles key={customer.id} customer={customer} api={api} />
      <DetailSection title="Histori servis" action={<StatusBadge>Fase 3</StatusBadge>}>
        <p className="subheading">Histori servis belum tersedia. Buat PKB menunggu validasi pasangan pelanggan dan kendaraan di server.</p>
        <Button variant="ghost" className="mt-3" disabled><ClipboardPlus size={16} aria-hidden="true" />Buat PKB</Button>
      </DetailSection>
    </div>}

    {editing && customer && <CustomerForm api={api} initial={customer} canDeactivate={staff?.role === 'owner'}
      onDismiss={() => setEditing(false)} onSelect={() => { setEditing(false); retry() }} />}
  </>
}
