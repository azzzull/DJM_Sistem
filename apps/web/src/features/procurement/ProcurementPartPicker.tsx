import { useCallback } from 'react'
import type { ReactNode } from 'react'
import { Button, FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { CatalogPicker } from '../../shared/ui/Combobox'
import { variantLabel } from '../inventory-master/sparepartVariant'
import type { VehicleFilter } from '../inventory-master/sparepartVariant'
import type { Sparepart } from '../inventory-master/inventoryApi'
import { alternativeLabel } from '../inventory-master/SparepartCompatibility'
import { useRead } from '../pkb/useRead'
import { configurationFitmentLabel, configurationLabel, fitsConfiguration, useConfigurations } from '../vehicle-catalog/configurationApi'
import type { PkbVehicle, RequestedItem } from './procurementApi'
import { sparepartTitle } from '../inventory-master/sparepartProducts'

const stock = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })

export function procurementVariantText(line: Partial<Pick<RequestedItem, 'sku' | 'variant'>>) {
  return [line.sku, line.variant ? variantLabel(line.variant) : 'Detail varian belum dicatat pada pengajuan'].filter(Boolean).join(' · ')
}

function partLabel(part: Sparepart, configurationId: string) {
  const available = part.catalog ? stock.format(part.catalog.available) + ' ' + part.unit : 'belum tersedia'
  const fitment = part.catalog?.configurations?.filter(({ id }) => id === configurationId).map(configurationFitmentLabel).join(', ')
  return [...([sparepartTitle(part), part.part_number]), part.sku, 'Stok tersedia ' + available, fitment].filter(Boolean).join(' · ')
}

export function ProcurementPartPicker({ index, parts, selected, original, configurationId, onChange }: {
  index: number; parts: Sparepart[]; selected: Sparepart | undefined; original: RequestedItem | undefined
  vehicle: VehicleFilter | null; configurationId: string; onChange: (partId: string) => void
}) {
  const filtering = Boolean(configurationId)
  const fits = (part: Sparepart) => !configurationId || fitsConfiguration(part.catalog?.configurations, configurationId)
  const { api } = useConfigurations()
  const selectedId = selected?.id
  const alternateReader = useCallback((signal: AbortSignal) => api!.alternatives(selectedId!, configurationId, signal),
    [api, selectedId, configurationId])
  const alternatives = useRead(api && selected && configurationId && fits(selected) ? alternateReader : null)
  const choices = parts.filter(fits).map((part) => ({ id: part.id, label: partLabel(part, configurationId), search: [
    part.name, part.brand, part.series, part.part_number, part.sku, part.specification,
    ...(part.catalog?.configurations?.filter((entry) => entry.verified && entry.catalog_active).map((entry) => configurationLabel(entry)) ?? []),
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

export function ProcurementVehicleFilter({ models, pkbVehicle, mode, setMode, configurationField }: {
  models: { id: string; name: string }[]; pkbVehicle: PkbVehicle | null; mode: string
  setMode: (mode: string) => void; vehicle: VehicleFilter | null
  setDetails: (details: Pick<VehicleFilter, 'year' | 'engine' | 'variant'>) => void
  configurationField?: ReactNode
}) {
  return <fieldset className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
    <legend className="px-1 font-semibold">Filter kompatibilitas</legend>
    <FormField label="Model kendaraan" hint="Pilih konfigurasi untuk menyaring hasil terverifikasi.">
      {(field) => <SelectField {...field} value={mode === 'pkb' && !pkbVehicle?.model_id ? 'all' : mode} options={[
        { value: 'all', label: 'Semua model' },
        ...(pkbVehicle?.model_id ? [{ value: 'pkb', label: 'Kendaraan PKB · ' + pkbVehicle.vehicle_name }] : []),
        ...models.map(({ id, name }) => ({ value: id, label: name })),
      ]} onValueChange={setMode} />}</FormField>
    {configurationField}
    {mode !== 'pkb' && pkbVehicle?.model_id && <Button className="justify-self-start" variant="ghost" onClick={() => setMode('pkb')}>
      Gunakan kendaraan PKB
    </Button>}
  </fieldset>
}
