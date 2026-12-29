import { useCallback, useState } from 'react'
import { Button, FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { configurationError, configurationFitmentLabel, configurationLabel, fitsConfiguration, useConfigurations } from '../vehicle-catalog/configurationApi'
import type { Alternative, ConfigurationApi } from '../vehicle-catalog/configurationApi'
import { InventoryRead } from './InventoryUi'
import type { InventoryApi, SparepartDetail } from './inventoryApi'
import { fitmentLabel, variantLabel } from './sparepartVariant'
import { universalError, useBrandWideParts, useUniversalParts } from './universalApi'

export function alternativeLabel(item: Alternative) {
  return `${item.sku} · ${item.name} · ${variantLabel(item)}`
}

export function SparepartCompatibility({ item, inventory, onMapped, onUniversal }: {
  item: SparepartDetail; inventory: InventoryApi; onMapped: () => void; onUniversal?: (universal: boolean) => void
}) {
  const { api, owner } = useConfigurations()
  const command = useCommand()
  const [error, setError] = useState('')
  const configurations = item.catalog?.configurations ?? []
  const universal = useUniversalParts()
  const wide = useBrandWideParts().get(item.id)
  const isUniversal = universal.ids.has(item.id)
  const [universalFailure, setUniversalError] = useState('')
  const toggle = (next: boolean) => {
    setUniversalError('')
    void command.execute((signal) => { signal.throwIfAborted(); return universal.set(item.id, next, null) }, () => onUniversal?.(next),
      (failure) => setUniversalError(universalError(failure)))
  }
  return <div className="grid min-w-0 gap-3">
    {universal.enabled && item.master_status === 'active' && <div className="grid min-w-0 gap-1 rounded-lg border border-line bg-canvas p-3">
      <label className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2">
        <input type="checkbox" className="mt-1 size-5 shrink-0 accent-action" checked={isUniversal}
          disabled={command.pending} onChange={(event) => toggle(event.target.checked)} />
        <span><span className="font-semibold">Berlaku untuk semua kendaraan</span>
          <span className="field-hint block">Untuk oli, lampu, wiper, dan barang umum lain. Barang ini muncul di semua pilihan mobil dan tidak perlu konfirmasi kecocokan.</span></span>
      </label>
      {universalFailure && <p className="field-error" role="alert">{universalFailure}</p>}
    </div>}
    {isUniversal ? <p className="font-semibold">Cocok untuk semua kendaraan.</p> : configurations.length ? <ul className="grid min-w-0 gap-2">
      {configurations.map((entry) => <li key={entry.id} className="wrap-anywhere">{configurationFitmentLabel(entry)}</li>)}
    </ul> : item.vehicleModels.length === 0 && !wide && <p className="field-hint">Mobil yang cocok belum dicatat.</p>}
    {!isUniversal && wide && <p>Semua model {wide.brand} menurut pemasok. Kecocokan tetap dikonfirmasi di penawaran.</p>}
    {item.vehicleModels.length > 0 && <div className="grid min-w-0 gap-2">
      <h3 className="font-semibold">Model mobil</h3>
      <ul className="grid min-w-0 gap-2">
        {item.vehicleModels.map((model) => <li key={model.id} className="grid min-w-0 gap-1 border-t border-line pt-2">
          <span className="wrap-anywhere">{fitmentLabel(model)}</span>
          {model.legacyReview === false && <span className="field-hint">Sudah dipetakan</span>}
          {owner && api && model.legacyReview !== false && model.year_from !== null && model.year_to !== null && model.engine_type && <Button variant="light" className="justify-self-start"
            disabled={command.pending} onClick={() => {
              setError('')
              void command.execute((signal) => api.reviewLegacy(item.id, model.id, signal), onMapped,
                (failure) => setError(configurationError(failure)))
            }}>Petakan jika cocok tunggal</Button>}
        </li>)}
      </ul>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>}
    {api && item.master_status === 'active' && configurations.some((entry) => entry.verified && entry.catalog_active) &&
      <Alternatives item={item} api={api} inventory={inventory} owner={owner} />}
  </div>
}

function Alternatives({ item, api, inventory, owner }: {
  item: SparepartDetail; api: ConfigurationApi; inventory: InventoryApi; owner: boolean
}) {
  const [configuration, setConfiguration] = useState('')
  const [candidate, setCandidate] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const command = useCommand()
  const reader = useCallback((signal: AbortSignal) => api.alternatives(item.id, configuration, signal), [api, item.id, configuration])
  const alternatives = useRead(configuration ? reader : null)
  const parts = useRead(owner && adding ? inventory.listParts : null)
  const choices = item.catalog?.configurations?.filter((entry) => entry.catalog_active && entry.verified) ?? []
  const current = alternatives.result.status === 'ready' ? alternatives.result.data : []

  function save(id: string, active: boolean) {
    if (!configuration || !id) return
    setError('')
    setNotice('')
    void command.execute((signal) => api.saveAlternative(item.id, id, configuration, active, signal), () => {
      setAdding(false)
      setCandidate('')
      setNotice(active ? 'Alternatif terverifikasi tersimpan.' : 'Alternatif dinonaktifkan.')
      alternatives.retry()
    }, (failure) => setError(configurationError(failure)))
  }

  return <section className="grid min-w-0 gap-2 rounded-lg border border-line p-3" aria-label="SKU alternatif">
    <FormField label="Konfigurasi untuk alternatif">{(props) => <SelectField {...props} value={configuration}
      options={choices.map((entry) => ({ value: entry.id, label: configurationLabel(entry) }))} disabled={command.pending}
      onValueChange={(value) => {
        setConfiguration(value)
        setAdding(false)
        setCandidate('')
        setError('')
        setNotice('')
      }} wrapLabels />}</FormField>
    {configuration && <InventoryRead read={alternatives} label="SKU alternatif">{(items) => items.length ? (
      <ul className="grid min-w-0 gap-2">{items.map((alternative) => <li key={alternative.id} className="grid min-w-0 gap-1">
        <span className="wrap-anywhere">{alternativeLabel(alternative)}</span>
        {owner && <Button variant="text" className="justify-self-start" disabled={command.pending}
          onClick={() => save(alternative.id, false)}>Nonaktifkan alternatif</Button>}
      </li>)}</ul>
    ) : <p className="field-hint">Belum ada alternatif terverifikasi untuk konfigurasi ini.</p>}</InventoryRead>}
    {owner && configuration && !adding && <Button variant="light" className="justify-self-start"
      disabled={alternatives.result.status !== 'ready' || command.pending} onClick={() => {
        setError('')
        setNotice('')
        setAdding(true)
      }}>Tambah alternatif</Button>}
    {adding && <InventoryRead read={parts} label="Pilihan alternatif">{(items) => {
      const eligible = items.filter((entry) => entry.id !== item.id && entry.master_status === 'active'
        && fitsConfiguration(entry.catalog?.configurations, configuration) && !current.some(({ id }) => id === entry.id))
      return eligible.length > 0 ? <>
        <FormField label="SKU alternatif">{(props) => <SelectField {...props} value={candidate} onValueChange={setCandidate}
          options={eligible.map((entry) => ({ value: entry.id, label: alternativeLabel(entry) }))} disabled={command.pending} wrapLabels />}</FormField>
        <Button variant="light" className="justify-self-start" disabled={!candidate || command.pending}
          onClick={() => save(candidate, true)}>Verifikasi dan Simpan Alternatif</Button>
      </> : <p className="field-hint">Belum ada SKU lain dengan fitment terverifikasi untuk konfigurasi ini.</p>
    }}</InventoryRead>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {notice && <p className="field-hint" role="status">{notice}</p>}
  </section>
}
