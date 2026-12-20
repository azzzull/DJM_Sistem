import { useState } from 'react'
import { Button, FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { configurationLabel } from '../vehicle-catalog/configurationApi'
import type { ConfigurationFitment, LinkedConfiguration, VehicleConfiguration } from '../vehicle-catalog/configurationApi'

type Selection = { item: VehicleConfiguration; verified: boolean }

export function configurationFitmentsFromForm(values: FormData, prefix = ''): ConfigurationFitment[] {
  return values.getAll(prefix + 'configurationId').map(String).map((id) => ({
    configuration_id: id, verified: values.has(prefix + 'configuration-verified-' + id),
  }))
}

export function ConfigurationFitmentFields({ configurations, initial = [], prefix = '' }: {
  configurations: VehicleConfiguration[]; initial?: LinkedConfiguration[]; prefix?: string
}) {
  const [brand, setBrand] = useState('')
  const [model, setModel] = useState('')
  const [selected, setSelected] = useState<Selection[]>(() => initial.map((item) => ({ item, verified: item.verified })))
  const [confirmed, setConfirmed] = useState(false)
  const available = configurations.filter((item) => item.catalog_active)
  const brandOptions = [...new Map(available.map((item) => [item.brand_id, item.brand])).entries()]
    .sort((left, right) => left[1].localeCompare(right[1], 'id-ID'))
  const modelOptions = [...new Map(available.filter((item) => item.brand_id === brand)
    .map((item) => [item.model_id, item.model])).entries()]
    .sort((left, right) => left[1].localeCompare(right[1], 'id-ID'))
  const modelConfigurations = available.filter((item) => item.brand_id === brand && item.model_id === model)
  const containing = (id: string) => selected.some(({ item }) => item.id === id)

  function toggle(item: VehicleConfiguration, checked: boolean) {
    setConfirmed(false)
    setSelected((current) => checked ? [...current, { item, verified: false }] : current.filter((entry) => entry.item.id !== item.id))
  }

  return <fieldset className="grid min-w-0 gap-3 rounded-lg border border-line p-3">
    <legend className="px-1 font-semibold">Konfigurasi kendaraan</legend>
    {available.length ? <div className="grid min-w-0 gap-3 min-[550px]:grid-cols-2">
      <FormField label="Merek kendaraan">{(props) => <SelectField {...props} value={brand}
        options={brandOptions.map(([value, label]) => ({ value, label }))} onValueChange={(value) => {
          setBrand(value)
          setModel('')
          setConfirmed(false)
        }} wrapLabels />}</FormField>
      <FormField label="Model kendaraan">{(props) => <SelectField {...props} value={model}
        options={modelOptions.map(([value, label]) => ({ value, label }))} disabled={!brand} onValueChange={(value) => {
          setModel(value)
          setConfirmed(false)
        }} wrapLabels />}</FormField>
    </div> : <p className="field-hint">Belum ada konfigurasi aktif. Tambahkan konfigurasi di Merek &amp; Model Kendaraan.</p>}
    {modelConfigurations.length > 0 && <div className="grid min-w-0 gap-1">
      {modelConfigurations.map((item) => <label key={item.id} className="flex min-h-11 min-w-0 items-center gap-3">
        <input type="checkbox" className="size-5 shrink-0 accent-action" checked={containing(item.id)}
          onChange={(event) => toggle(item, event.target.checked)} />
        <span className="min-w-0 wrap-anywhere">{configurationLabel(item, false)}</span>
      </label>)}
      {modelConfigurations.length > 1 && <>
        <label className="flex min-h-11 min-w-0 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)} />
          <span>Saya sudah memeriksa kecocokan semua konfigurasi model yang tampil.</span>
        </label>
        <Button variant="light" disabled={!confirmed} onClick={() => {
          const ids = new Set(modelConfigurations.map(({ id }) => id))
          setSelected((current) => [...current.filter(({ item }) => !ids.has(item.id)),
            ...modelConfigurations.map((item) => ({ item, verified: true }))])
          setConfirmed(false)
        }}>Tambahkan Semua sebagai Terverifikasi</Button>
      </>}
    </div>}
    <div className="grid min-w-0 gap-2" aria-label="Konfigurasi yang dipilih">
      {!selected.length && <p className="field-hint">Kompatibilitas belum dicatat.</p>}
      {selected.map(({ item, verified }) => <div key={item.id} className="grid min-w-0 gap-1 rounded-lg border border-line p-2">
        <strong className="min-w-0 wrap-anywhere">{configurationLabel(item)}{item.catalog_active ? '' : ' · Nonaktif'}</strong>
        <input type="hidden" name={prefix + 'configurationId'} value={item.id} />
        {!item.catalog_active && verified && <input type="hidden" name={prefix + 'configuration-verified-' + item.id} value="1" />}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <label className="flex min-h-11 min-w-0 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-action" name={prefix + 'configuration-verified-' + item.id}
              checked={verified} disabled={!item.catalog_active} onChange={(event) => {
                const checked = event.target.checked
                setSelected((current) => current.map((entry) => entry.item.id === item.id ? { ...entry, verified: checked } : entry))
              }} />
            <span>{verified ? 'Terverifikasi' : 'Belum terverifikasi'}</span>
          </label>
          <Button variant="text" aria-label={`Hapus ${configurationLabel(item)}`} onClick={() => toggle(item, false)}>Hapus</Button>
        </div>
      </div>)}
    </div>
  </fieldset>
}
