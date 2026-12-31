import { Plus } from 'lucide-react'
import { useCallback, useId, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField } from '../../shared/ui/primitives'
import { SearchableCombobox } from '../../shared/ui/Combobox'
import { useRead } from './useRead'
import type { Customer, SearchCustomers, Vehicle } from './selection'
import type { VehicleDetail } from '../vehicles/vehicleApi'
import { RegisteredConfigurationSummary } from '../vehicle-catalog/RegisteredConfigurationField'

const addCustomerId = 'add-customer'

export function CustomerPicker({ searchCustomers, onChange, onAdd, input }: {
  searchCustomers?: SearchCustomers
  input: RefObject<HTMLInputElement | null>
  onChange: (customer: Customer) => void
  onAdd?: (prefill: string) => void
}) {
  const [query, setQuery] = useState('')
  const term = query.trim()
  const search = useCallback(
    (signal: AbortSignal) => {
      if (!searchCustomers) throw new Error('Pencarian belum tersedia')
      return searchCustomers(term, signal)
    },
    [searchCustomers, term],
  )
  const { result, retry } = useRead(searchCustomers && term.length >= 2 ? search : null, 250)
  const items = result.status === 'ready' ? result.data : []
  const options = items.map(({ id, name, phone }) => {
    const sharedContact = phone && items.some((item) => item.id !== id && item.name === name && item.phone === phone)
    const identity = !phone || sharedContact ? `ID …${id.slice(-8)}` : ''
    return { id, label: [name, phone, identity].filter(Boolean).join(' · ') }
  })
  if (onAdd && result.status === 'ready' && !items.some(({ name }) => name.toLocaleLowerCase('id-ID') === term.toLocaleLowerCase('id-ID'))) options.push({ id: addCustomerId, label: `+ Tambah “${term}” sebagai pelanggan baru` })

  return (
    <div className="grid min-w-0 gap-3">
      <FormField label="Cari Pelanggan"
        labelAction={onAdd && <Button variant="text" className="field-action" onClick={() => onAdd(term)}><Plus size={16} aria-hidden="true" /> Tambah Pelanggan</Button>}
        hint={searchCustomers ? 'Masukkan minimal 2 karakter nama atau nomor telepon.' : 'Pencarian pelanggan belum tersedia.'}>
        {(props) => <SearchableCombobox {...props} ref={input} query={query} disabled={!searchCustomers}
          onQuery={(text) => setQuery(text.slice(0, 100))}
          options={options}
          onSelect={(id) => {
            if (id === addCustomerId) return onAdd?.(term)
            const customer = items.find((item) => item.id === id)
            if (customer) onChange(customer)
          }} />}
      </FormField>
      {result.status === 'loading' && <LoadingState label="Mencari pelanggan…" />}
      {result.status === 'error' && <ErrorState title="Pelanggan gagal dimuat" description={result.description} retryLabel="Coba lagi"
        onRetry={() => { input.current?.focus(); retry() }} />}
      {result.status === 'ready' && !items.length && <EmptyState title="Pelanggan tidak ditemukan" />}
    </div>
  )
}


function vehicleLabel(vehicle: Vehicle) {
  const model = [vehicle.brand, vehicle.model].filter(Boolean).join(' ')
  return [model, vehicle.plate ?? `Tanpa plat · ID …${vehicle.id.slice(-8)}`].filter(Boolean).join(' · ')
}

const formatOilDate = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'UTC' })

function SelectedVehicleDetails({ vehicle, loadDetail }: {
  vehicle: Vehicle
  loadDetail?: (id: string, signal: AbortSignal) => Promise<VehicleDetail>
}) {
  const titleId = useId()
  const load = useMemo(() => loadDetail ? (signal: AbortSignal) => loadDetail(vehicle.id, signal) : null, [loadDetail, vehicle.id])
  const { result, retry } = useRead(load)
  const detail = result.status === 'ready' ? result.data : undefined
  const oil = detail?.latestOilChange
  return (
    <section aria-labelledby={titleId} className="card grid min-w-0 gap-3 p-4">
      <h4 id={titleId} className="font-bold">Detail kendaraan terpilih</h4>
      <p className="[overflow-wrap:anywhere]">{vehicleLabel(vehicle)}</p>
      {vehicle.configuration !== undefined && <p className="field-hint"><RegisteredConfigurationSummary value={vehicle.configuration} /></p>}
      {result.status === 'loading' && <LoadingState label="Memuat detail kendaraan…" />}
      {result.status === 'error' && <ErrorState title="Detail kendaraan gagal dimuat" description={result.description} onRetry={retry} />}
      {(result.status === 'idle' || detail) && (
        <dl className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3 [overflow-wrap:anywhere]">
          <div><dt className="field-hint">Terakhir ganti oli mesin</dt><dd>
            {oil === undefined ? 'Riwayat oli belum tersedia' : oil === null ? 'Belum ada catatan ganti oli'
              : <time dateTime={oil.actualDate}>{formatOilDate.format(new Date(oil.actualDate))}</time>}
          </dd></div>
          {oil && <div><dt className="field-hint">Sumber catatan oli</dt><dd>{oil.source === 'djm' ? 'Servis DJM' : 'Laporan pelanggan'}</dd></div>}
          {detail?.nextOilReminder && <div><dt className="field-hint">Pengingat oli berikutnya</dt><dd>
            <time dateTime={detail.nextOilReminder}>{formatOilDate.format(new Date(detail.nextOilReminder))}</time>
          </dd></div>}
          {detail && <>
            {detail.year != null && <div><dt className="field-hint">Tahun</dt><dd>{detail.year}</dd></div>}
            {detail.color && <div><dt className="field-hint">Warna</dt><dd>{detail.color}</dd></div>}
            {detail.lastOdometer != null && <div><dt className="field-hint">Odometer terakhir</dt><dd>{detail.lastOdometer.toLocaleString('id-ID')} km</dd></div>}
            {detail.chassis && <div><dt className="field-hint">Nomor rangka / VIN</dt><dd>{detail.chassis}</dd></div>}
            {detail.engine && <div><dt className="field-hint">Nomor mesin</dt><dd>{detail.engine}</dd></div>}
          </>}
        </dl>
      )}
    </section>
  )
}

export function VehiclePicker({ customerId, value, ownedVehicles, loadDetail, onChange, onAdd, titleRef }: {
  customerId: string | null
  value: string
  ownedVehicles: ReturnType<typeof useRead<readonly Vehicle[]>>
  loadDetail?: (id: string, signal: AbortSignal) => Promise<VehicleDetail>
  onChange: (customerId: string, vehicles: readonly Vehicle[], id: string) => void
  onAdd: (vehicles: readonly Vehicle[]) => void
  titleRef: RefObject<HTMLHeadingElement | null>
}) {
  const groupName = useId()
  const titleId = useId()
  const { result, retry } = ownedVehicles

  if (!customerId) {
    return (
      <section aria-labelledby={titleId}>
        <h3 id={titleId} className="field-label">Kendaraan</h3>
        <p className="field-hint">Pilih pelanggan terlebih dahulu.</p>
      </section>
    )
  }

  const vehicles = result.status === 'ready' ? result.data : []
  const selectedVehicle = vehicles.find(({ id }) => id === value)

  return (
    <section aria-labelledby={titleId} className="grid min-w-0 gap-2">
      <div className="field-heading">
        <h3 id={titleId} className="field-label vehicle-selection-title" ref={titleRef} tabIndex={-1}>
          Kendaraan
        </h3>
        {result.status === 'ready' && <Button variant="text" className="field-action" onClick={() => onAdd(vehicles)}>
          <Plus size={16} aria-hidden="true" /> Tambah Kendaraan
        </Button>}
      </div>
      {result.status === 'loading' && <LoadingState label="Memuat kendaraan pelanggan…" />}
      {result.status === 'error' && <ErrorState title="Kendaraan gagal dimuat" description={result.description} retryLabel="Coba lagi"
        onRetry={() => { titleRef.current?.focus(); retry() }} />}
      {result.status === 'ready' && value && !selectedVehicle && <ErrorState title="Kendaraan belum tersedia untuk pelanggan ini"
        description="Periksa kembali daftar kepemilikan aktif." onRetry={retry} />}
      {result.status === 'ready' && (vehicles.length ? (
        <fieldset aria-labelledby={titleId}
          className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
          {vehicles.map((vehicle) => (
            <label key={vehicle.id} className="card flex min-h-14 min-w-0 cursor-pointer items-center gap-3 p-3 hover:border-action has-checked:border-action has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-action">
              <input type="radio" name={groupName} value={vehicle.id} checked={vehicle.id === value}
                className="size-4 shrink-0 accent-action" onChange={() => onChange(customerId, vehicles, vehicle.id)} />
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{vehicleLabel(vehicle)}</span>
            </label>
          ))}
        </fieldset>
      ) : <EmptyState title="Pelanggan ini belum memiliki kendaraan terdaftar" />)}
      {selectedVehicle && <SelectedVehicleDetails key={selectedVehicle.id} vehicle={selectedVehicle} loadDetail={loadDetail} />}
    </section>
  )
}
