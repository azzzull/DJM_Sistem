import { useCallback, useState } from 'react'
import { useCurrentStaff } from '../auth/AuthProvider'
import { useLocation } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection, ResponsiveDataList } from '../../shared/ui/management'
import { Button } from '../../shared/ui/primitives'
import { VehicleOilSection } from '../oil-reminder/OilHistory'
import { useRead } from '../pkb/useRead'
import { VehicleServiceRecord } from '../vehicles/VehicleServiceRecord'
import { useVehicleRegistry } from '../vehicles/vehicleApi'
import type { IdentityHistory } from '../vehicles/vehicleApi'
import { RegisteredConfigurationSummary } from '../vehicle-catalog/RegisteredConfigurationField'
import { vehicleMake, vehiclePath, VehicleStatusBadge } from './VehicleDirectoryPage'
import { VehicleManagementDialog } from './VehicleManagementDialog'
import { VehicleTransferDialog } from './VehicleTransferDialog'
import type { VehicleManagementAction } from './VehicleManagementDialog'

const dateFormatter = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' })
const numberFormatter = new Intl.NumberFormat('id-ID')

function formatDate(value: string) {
  return dateFormatter.format(new Date(`${value}T00:00:00Z`))
}

function HistorySection({ title, history }: { title: string; history: IdentityHistory }) {
  return <DetailSection title={title}>
    {history.items.length === 0 ? <p className="subheading">Belum ada riwayat tercatat.</p> : <>
      <ResponsiveDataList label={title} rows={history.items} columns={[
        { key: 'number', label: 'Nomor', rowHeader: true, render: (row) => row.identifier },
        { key: 'from', label: 'Mulai', render: (row) => formatDate(row.from) },
        { key: 'to', label: 'Sampai', render: (row) => row.to ? formatDate(row.to) : 'Saat ini' },
      ]} renderCard={(row) => <div className="management-list-card">
        <div><strong>{row.identifier}</strong><p className="subheading">{formatDate(row.from)} – {row.to ? formatDate(row.to) : 'Saat ini'}</p></div>
      </div>} />
      {history.total > history.items.length && <p className="subheading">Menampilkan {history.items.length} dari {history.total} catatan.</p>}
    </>}
  </DetailSection>
}

export function VehicleDetailPage({ id }: { id: string }) {
  const registry = useVehicleRegistry()
  const staff = useCurrentStaff()
  const [editing, setEditing] = useState<VehicleManagementAction | null>(null)
  const [transferring, setTransferring] = useState(false)
  const [notice, setNotice] = useState('')
  const owner = staff?.role === 'owner'
  const { state } = useLocation()
  const backTo = typeof state?.returnTo === 'string' && state.returnTo.startsWith(`${vehiclePath}?`) ? state.returnTo : vehiclePath
  const read = useCallback((signal: AbortSignal) => {
    if (!registry) throw new Error('Detail kendaraan belum tersedia.')
    return registry.detail(id, signal)
  }, [id, registry])
  const { result, retry } = useRead(registry ? read : null)
  const vehicle = result.status === 'ready' ? result.data : null
  const canManage = (vehicle !== null) && vehicle.version !== null && vehicle.active
  function open(action: VehicleManagementAction) {
    setNotice('')
    setEditing(action)
  }
  return <>
    <DetailHeader title={vehicle?.plate || 'Detail Kendaraan'} backTo={backTo} backLabel="Daftar Kendaraan"
      action={canManage && <div className="flex flex-wrap gap-2">
        <Button onClick={() => open('details')}>Edit Informasi Umum</Button>
        <Button variant="ghost" onClick={() => open('identity')}>Edit Identitas</Button>
        {owner && <Button variant="ghost" onClick={() => open('deactivate')}>Nonaktifkan Kendaraan</Button>}
      </div>} />
    {result.status === 'idle' && <EmptyState title="API registri kendaraan belum aktif" />}
    {result.status === 'loading' && <LoadingState label="Memuat detail kendaraan…" />}
    {result.status === 'error' && <ErrorState title="Detail kendaraan gagal dimuat" description={result.description} onRetry={retry} />}
    {vehicle && <div className="stack">
      {(notice || state?.registered === true) && <p role="status" className="notice">{notice || 'Kendaraan berhasil didaftarkan.'}</p>}
      <DetailSection title="Identitas kendaraan" action={<VehicleStatusBadge active={vehicle.active} />}>
        <dl className="management-details">
          <div><dt>Nomor polisi</dt><dd>{vehicle.plate || '—'}</dd></div>
          <div><dt>Merek &amp; model</dt><dd>{vehicleMake(vehicle)}</dd></div>
          <div><dt>Tahun</dt><dd>{vehicle.year ?? '—'}</dd></div>
          <div><dt>Konfigurasi kendaraan</dt><dd>
            <RegisteredConfigurationSummary value={vehicle.configuration} />
          </dd></div>
          <div><dt>Warna</dt><dd>{vehicle.color || '—'}</dd></div>
          <div><dt>Nomor rangka / VIN</dt><dd>{vehicle.chassis || '—'}
            {vehicle.chassis && <p className="subheading">{vehicle.chassisVerified ? 'Terverifikasi' : 'Menunggu verifikasi'}</p>}
          </dd></div>
          <div><dt>Nomor mesin</dt><dd>{vehicle.engine || '—'}</dd></div>
          <div><dt>Kilometer terakhir</dt><dd>{vehicle.lastOdometer === null ? '—' : `${numberFormatter.format(vehicle.lastOdometer)} km`}</dd></div>
        </dl>
        {vehicle.active && !canManage && <p className="subheading mt-3">Layanan perubahan kendaraan belum tersedia.</p>}
      </DetailSection>
      <DetailSection title="Kepemilikan" action={canManage && <Button variant="ghost" onClick={() => { setNotice(''); setTransferring(true) }}>Pindah Tangan</Button>}>
        <dl className="management-details">
          <div><dt>Pemilik aktif</dt><dd>{vehicle.ownerName || '—'}</dd></div>
          <div><dt>Terdaftar sejak</dt><dd>{vehicle.ownerSince ? formatDate(vehicle.ownerSince) : '—'}</dd></div>
        </dl>
      </DetailSection>
      <VehicleServiceRecord vehicleId={id} version={vehicle.version} />
      <VehicleOilSection vehicleId={id} active={vehicle.active} />
      <HistorySection title="Riwayat nomor polisi" history={vehicle.plateHistory} />
      <HistorySection title="Riwayat nomor mesin" history={vehicle.engineHistory} />
    </div>}
    {canManage && vehicle && registry && editing && <VehicleManagementDialog action={editing} vehicle={vehicle}
      registry={registry} owner={owner} onDismiss={() => setEditing(null)} onSaved={() => {
        setEditing(null)
        setNotice(editing === 'deactivate' ? 'Kendaraan dinonaktifkan.' : 'Perubahan kendaraan disimpan.')
        retry()
      }} />}
    {transferring && vehicle && <VehicleTransferDialog vehicleId={id} plate={vehicle.plate} onDismiss={() => setTransferring(false)}
      onDone={(customer) => { setTransferring(false); setNotice(`Kendaraan sekarang milik ${customer.name}.`); retry() }} />}
  </>
}
