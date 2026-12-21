import { useCallback } from 'react'
import type { ReactNode } from 'react'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { CatalogPicker } from '../../shared/ui/Combobox'
import { fitmentName, fitmentSummary, isVerifiedFit, variantLabel } from '../inventory-master/sparepartVariant'
import type { VehicleFilter } from '../inventory-master/sparepartVariant'
import type { Sparepart } from '../inventory-master/inventoryApi'
import { alternativeLabel } from '../inventory-master/SparepartCompatibility'
import { useRead } from '../pkb/useRead'
import { configurationFitmentLabel, configurationLabel, fitsConfiguration, useConfigurations, vehicleConfigurationEnabled } from '../vehicle-catalog/configurationApi'
import type { PkbVehicle, RequestedItem } from './procurementApi'
import { sparepartProductsEnabled, sparepartTitle } from '../inventory-master/sparepartProducts'

const stock = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })

export function procurementVariantText(line: Partial<Pick<RequestedItem, 'sku' | 'variant'>>) {
  return [line.sku, line.variant ? variantLabel(line.variant) : 'Detail varian belum dicatat pada pengajuan'].filter(Boolean).join(' · ')
}

function partLabel(part: Sparepart, configurationId: string) {
  const available = part.catalog ? stock.format(part.catalog.available) + ' ' + part.unit : 'belum tersedia'
  const fitment = vehicleConfigurationEnabled
    ? part.catalog?.configurations?.filter(({ id }) => id === configurationId).map(configurationFitmentLabel).join(', ')
    : fitmentSummary(part.catalog?.models)
  return [...(sparepartProductsEnabled ? [sparepartTitle(part), part.part_number] : [part.name, variantLabel(part)]), part.sku, 'Stok tersedia ' + available, fitment].filter(Boolean).join(' · ')
}

export function ProcurementPartPicker({ index, parts, selected, original, vehicle, configurationId, onChange }: {
  index: number; parts: Sparepart[]; selected: Sparepart | undefined; original: RequestedItem | undefined
  vehicle: VehicleFilter | null; configurationId: string; onChange: (partId: string) => void
}) {
  const filtering = vehicleConfigurationEnabled ? Boolean(configurationId) : Boolean(vehicle)
  const fits = (part: Sparepart) => vehicleConfigurationEnabled
    ? !configurationId || fitsConfiguration(part.catalog?.configurations, configurationId)
    : !vehicle || part.catalog?.models.some((model) => isVerifiedFit(model, vehicle)) === true
  const { api } = useConfigurations()
  const selectedId = selected?.id
  const alternateReader = useCallback((signal: AbortSignal) => api!.alternatives(selectedId!, configurationId, signal),
    [api, selectedId, configurationId])
  const alternatives = useRead(api && selected && configurationId && fits(selected) ? alternateReader : null)
  const choices = parts.filter(fits).map((part) => ({ id: part.id, label: partLabel(part, configurationId), search: [
    part.name, part.brand, part.series, part.part_number, part.sku, part.specification,
    ...(vehicleConfigurationEnabled
      ? part.catalog?.configurations?.filter((entry) => entry.verified && entry.catalog_active).map((entry) => configurationLabel(entry)) ?? []
      : part.catalog?.models.filter((model) => model.active && model.verified).map(fitmentName) ?? []),
  ] }))
  const id = selected?.id ?? original?.sparepart_id ?? ''

  return <div className="grid min-w-0 gap-2 sm:col-span-2">
    <FormField label={`Pilih sparepart ${index}`} required>{(props) => <CatalogPicker {...props}
      searchLabel={`Cari sparepart ${index}`} value={id} onChange={onChange}
      selectedLabel={selected ? partLabel(selected, configurationId) : original ? `${original.name} (nonaktif)` : undefined}
      emptyLabel={filtering
      ? 'Tidak ada hasil yang terverifikasi sesuai dengan filter kendaraan ini.'
      : 'Tidak ada sparepart yang sesuai dengan pencarian.'}
      options={choices} />}</FormField>
    {filtering && selected && !fits(selected) && <p className="field-hint">
      Pilihan tersimpan berada di luar hasil terverifikasi untuk kendaraan ini.
    </p>}
    {alternatives.result.status === 'error' && <Button variant="text" className="justify-self-start" onClick={alternatives.retry}>
      Muat ulang alternatif
    </Button>}
    {alternatives.result.status === 'ready' && alternatives.result.data.length > 0 && <div className="grid min-w-0 gap-1">
      <p className="field-hint">Alternatif terverifikasi untuk konfigurasi yang dipilih</p>
      <ul className="grid min-w-0 gap-1">
        {alternatives.result.data.map((item) => <li key={item.id} className="text-sm wrap-anywhere">{alternativeLabel(item)}</li>)}
      </ul>
    </div>}
  </div>
}

export function ProcurementVehicleFilter({ models, pkbVehicle, mode, setMode, vehicle, setDetails, configurationField }: {
  models: { id: string; name: string }[]; pkbVehicle: PkbVehicle | null; mode: string
  setMode: (mode: string) => void; vehicle: VehicleFilter | null
  setDetails: (details: Pick<VehicleFilter, 'year' | 'engine' | 'variant'>) => void
  configurationField?: ReactNode
}) {
  return <fieldset className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
    <legend className="px-1 font-semibold">Filter kompatibilitas</legend>
    <FormField label="Model kendaraan" hint={vehicleConfigurationEnabled ? 'Pilih konfigurasi untuk menyaring hasil terverifikasi.'
      : 'Filter hanya menampilkan kecocokan terverifikasi. Pilih semua model untuk melihat produk dengan kecocokan belum diketahui.'}>
      {(field) => <SelectField {...field} value={mode === 'pkb' && !pkbVehicle?.model_id ? 'all' : mode} options={[
        { value: 'all', label: 'Semua model' },
        ...(pkbVehicle?.model_id ? [{ value: 'pkb', label: 'Kendaraan PKB · ' + pkbVehicle.vehicle_name }] : []),
        ...models.map(({ id, name }) => ({ value: id, label: name })),
      ]} onValueChange={setMode} />}</FormField>
    {vehicleConfigurationEnabled ? configurationField : vehicle && <div className="grid min-w-0 gap-2 sm:grid-cols-3">
      <FormField label="Tahun kendaraan">{(props) => <Input {...props} type="number" inputMode="numeric"
        min={1900} max={2200} value={vehicle.year ?? ''} readOnly={mode === 'pkb' && pkbVehicle?.year != null}
        onChange={(event) => setDetails({ ...vehicle, year: Number(event.target.value) || null })} />}</FormField>
      <FormField label="Tipe mesin">{(props) => <Input {...props} maxLength={100} value={vehicle.engine}
        onChange={(event) => setDetails({ ...vehicle, engine: event.target.value })} />}</FormField>
      <FormField label="Varian kendaraan">{(props) => <Input {...props} maxLength={100} value={vehicle.variant}
        onChange={(event) => setDetails({ ...vehicle, variant: event.target.value })} />}</FormField>
    </div>}
    {mode !== 'pkb' && pkbVehicle?.model_id && <Button className="justify-self-start" variant="ghost" onClick={() => setMode('pkb')}>
      Gunakan kendaraan PKB
    </Button>}
  </fieldset>
}
