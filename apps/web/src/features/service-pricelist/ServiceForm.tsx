import { useCallback, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { formatRupiahCents, parseRupiahInput, rupiahInputCents } from '../../shared/rupiah'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { FormField, Input, Button } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { modelsForBrand, selectBrand, selectModel } from '../pkb/selection'
import type { Brand, CatalogSelection } from '../pkb/selection'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { configurationLabel, useConfigurations } from '../vehicle-catalog/configurationApi'
import type { VehicleConfiguration } from '../vehicle-catalog/configurationApi'
import { registeredConfigurationEnabled } from '../vehicle-catalog/registeredConfiguration'
import { serviceSaveError, tariffLabels } from './servicePricelistApi'
import type { ModelTariff, ServiceDetail, ServicePricelistApi, ServiceSaveInput } from './servicePricelistApi'

type Price = { value: string; free: boolean }
type ConfigurationPrice = { configuration: VehicleConfiguration; price: Price }
type TariffRow = { key: string; selection: CatalogSelection; price: Price
  existing?: Omit<ModelTariff, 'tariff'>; hasDefault?: boolean; overrides: Record<string, ConfigurationPrice> }

function initialPrice(value: string | null): Price {
  return { value: value ?? '', free: value !== null && rupiahInputCents(value) === 0n }
}

function initialRows(item?: ServiceDetail) {
  const rows = new Map<string, TariffRow>()
  for (const entry of item?.tariffs ?? []) {
    rows.set(entry.modelId, { key: entry.modelId, existing: entry, hasDefault: true, overrides: {},
      selection: { brandId: '', modelId: entry.modelId }, price: initialPrice(entry.tariff) })
  }
  for (const { configuration, tariff } of item?.configurationTariffs ?? []) {
    const { model_id: modelId, brand_id: brandId, model: modelName, brand: brandName } = configuration
    const row = rows.get(modelId) ?? { key: modelId, selection: { brandId, modelId }, price: initialPrice(null), overrides: {},
      existing: { modelId, modelName, brandName, modelActive: configuration.catalog_active } }
    row.overrides[configuration.id] = { configuration, price: initialPrice(tariff) }
    rows.set(modelId, row)
  }
  return [...rows.values()]
}

function PriceField({ label, price, onChange, required, hint }: {
  label: string; price: Price; onChange: (price: Price) => void; required?: boolean; hint?: string
}) {
  const free = rupiahInputCents(price.value) === 0n
  return <div className="grid min-w-0 gap-2">
    <FormField label={label} required={required} hint={hint}>{(props) => <RupiahInput {...props} name={label} required={required}
      draftLocale={registeredConfigurationEnabled ? 'id-ID' : undefined}
      value={price.value} onValueChange={(value) => onChange({ value, free: free && rupiahInputCents(value) === 0n && price.free })} />}</FormField>
    {free && <label className="flex min-h-12 items-center gap-2">
      <input type="checkbox" name={`Gratis ${label}`} className="size-5 shrink-0 accent-[var(--color-action)]" required
        checked={price.free} onChange={(event) => onChange({ ...price, free: event.target.checked })} />
      Saya konfirmasi {label.toLocaleLowerCase('id-ID')} gratis
    </label>}
  </div>
}

function ModelTariffRow({ row, catalog, used, onChange, onRemove }: {
  row: TariffRow; catalog: readonly Brand[]; used: ReadonlySet<string>
  onChange: (row: TariffRow) => void; onRemove: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  return <fieldset id={`service-row-${row.key}`} className="grid min-w-0 gap-3 rounded-xl border border-[var(--color-line)] p-3">
    <legend className="max-w-full px-1 font-medium wrap-anywhere">{row.existing
      ? `${row.existing.brandName} ${row.existing.modelName}${row.hasDefault && !row.existing.modelActive ? ' (Nonaktif)' : ''}` : 'Tarif model baru'}</legend>
    {!row.existing && <div className="grid min-w-0 gap-3 min-[550px]:grid-cols-2">
      <FormField label="Merek kendaraan" required>{(props) => <SelectField {...props} name="merek" required
        value={row.selection.brandId} placeholder="Pilih merek" options={catalog.map(({ id, name, models }) => ({
          value: id, label: name, disabled: models.length === 0,
        }))} onValueChange={(id) => onChange({ ...row, selection: selectBrand(catalog, id), overrides: {} })} />}</FormField>
      <FormField label="Model kendaraan" required>{(props) => <SelectField {...props} name="model" required
        value={row.selection.modelId} disabled={!row.selection.brandId} placeholder="Pilih model"
        options={modelsForBrand(catalog, row.selection.brandId).map(({ id, name }) => ({
          value: id, label: name, disabled: id !== row.selection.modelId && used.has(id),
        }))} onValueChange={(id) => onChange({ ...row, selection: selectModel(row.selection, catalog, id), overrides: {} })} />}</FormField>
    </div>}
    <PriceField label={registeredConfigurationEnabled ? tariffLabels.MODEL_SPECIFIC : 'Tarif model'} price={row.price}
      hint={registeredConfigurationEnabled && !row.price.value ? tariffLabels.UNAVAILABLE : undefined}
      required={!registeredConfigurationEnabled || row.hasDefault} onChange={(price) => onChange({ ...row, price })} />
    {registeredConfigurationEnabled && row.selection.modelId && <details className="min-w-0" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="min-h-12 cursor-pointer py-3 font-medium">Tarif konfigurasi kendaraan</summary>
      {expanded && <ConfigurationPrices row={row} onChange={onChange} />}
    </details>}
    {!row.existing && <Button variant="ghost" className="justify-self-start" onClick={onRemove}>Hapus baris</Button>}
  </fieldset>
}

function ConfigurationPrices({ row, onChange }: { row: TariffRow; onChange: (row: TariffRow) => void }) {
  const { api } = useConfigurations()
  const modelId = row.selection.modelId
  const load = useCallback((signal: AbortSignal) => api?.list(signal, modelId) ?? Promise.resolve([]), [api, modelId])
  const read = useRead(load)
  const modelDefault = rupiahInputCents(row.price.value)
  const configurations = new Map(Object.values(row.overrides).map(({ configuration }) => [configuration.id, configuration]))
  if (read.result.status === 'ready') {
    for (const configuration of read.result.data) {
      if (configuration.catalog_active || configurations.has(configuration.id)) configurations.set(configuration.id, configuration)
    }
  }
  return <div className="grid min-w-0 gap-3">
    {read.result.status === 'loading' && <LoadingState label="Memuat konfigurasi model…" />}
    {read.result.status === 'error' && <ErrorState title="Konfigurasi gagal dimuat" description={read.result.description} onRetry={read.retry} />}
    {read.result.status === 'ready' && !configurations.size && <p className="field-hint">Belum ada konfigurasi aktif untuk model ini.</p>}
    {[...configurations.values()].map((configuration) => {
      const price = row.overrides[configuration.id]?.price ?? initialPrice(null)
      const override = rupiahInputCents(price.value)
      const effective = override ?? modelDefault
      const source = override !== null ? tariffLabels.CONFIGURATION_SPECIFIC
        : modelDefault !== null ? tariffLabels.MODEL_SPECIFIC : tariffLabels.UNAVAILABLE
      function updatePrice(next: Price) {
        const overrides = { ...row.overrides }
        if (next.value) overrides[configuration.id] = { configuration, price: next }
        else delete overrides[configuration.id]
        onChange({ ...row, overrides })
      }
      return <fieldset key={configuration.id} className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
        <legend className="max-w-full px-1 text-sm wrap-anywhere">{configurationLabel(configuration, false)}
          {!configuration.catalog_active && ' · Nonaktif'}</legend>
        <p className="field-hint wrap-anywhere">{source}{effective === null ? '' : ` · ${formatRupiahCents(effective)}`}</p>
        <PriceField label={tariffLabels.CONFIGURATION_SPECIFIC} price={price} onChange={updatePrice} />
        {price.value && <Button variant="text" className="justify-self-start" onClick={() => updatePrice(initialPrice(null))}>
          Hapus tarif khusus
        </Button>}
      </fieldset>
    })}
  </div>
}

export function ServiceForm({ api, item, onClose, onSaved }: {
  api: ServicePricelistApi; item?: ServiceDetail; onClose: () => void; onSaved: (item: ServiceDetail) => void
}) {
  const formId = useId()
  const firstField = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const [requestKey] = useState(() => crypto.randomUUID())
  const [general, setGeneral] = useState(() => initialPrice(item?.generalTariff ?? null))
  const [rows, setRows] = useState<TariffRow[]>(() => initialRows(item))
  const [error, setError] = useState('')
  const [unconfirmed, setUnconfirmed] = useState<ServiceSaveInput | null>(null)
  const models = useRead(api.models)
  const brands = models.result.status === 'ready' ? models.result.data : []
  const haveModels = brands.some((brand) => brand.models.length > 0)
  const used = new Set(rows.map((row) => row.selection.modelId).filter(Boolean))
  const { pending, execute } = useCommand()
  const title = item ? 'Edit Jasa' : 'Tambah Jasa'

  function showError(message: string) {
    setError(message)
    requestAnimationFrame(() => errorRef.current?.focus())
  }

  function addRow() {
    const key = crypto.randomUUID()
    setRows((previous) => [...previous, { key, selection: { brandId: '', modelId: '' }, price: initialPrice(null), overrides: {} }])
    requestAnimationFrame(() => document.getElementById(`service-row-${key}`)?.querySelector('button')?.focus())
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    let input = unconfirmed
    if (!input) {
      const data = new FormData(event.currentTarget)
      const name = String(data.get('name') ?? '').trim()
      const category = String(data.get('category') ?? '').trim()
      const generalTariff = parseRupiahInput(general.value)
      const modelTariffs = rows.filter(({ price }) => price.value.trim()).map(({ selection, price }) => ({ model_id: selection.modelId,
        tariff: parseRupiahInput(price.value), confirmed_free: price.free }))
      const configurationTariffs = rows.flatMap(({ overrides }) => Object.values(overrides).map(({ configuration, price }) => ({
        configuration_id: configuration.id, tariff: parseRupiahInput(price.value), confirmed_free: price.free,
      })))
      const active = data.has('active')
      if (!name || !category) return showError('Isi nama dan kategori jasa.')
      if (general.value.trim() && generalTariff === null) return showError('Isi Tarif Umum dengan nominal Rupiah yang valid.')
      if (rows.some(({ selection }) => !selection.modelId) || modelTariffs.some(({ tariff }) => tariff === null)
        || (!registeredConfigurationEnabled && modelTariffs.length !== rows.length)) {
        return showError('Pilih kendaraan dan isi tarif di setiap baris model.')
      }
      if (configurationTariffs.some(({ tariff, confirmed_free }) => tariff === null || (rupiahInputCents(tariff) === 0n && !confirmed_free))) {
        return showError('Periksa nominal dan konfirmasi tarif konfigurasi yang gratis.')
      }
      if (used.size !== rows.length) return showError('Satu model hanya boleh memiliki satu tarif untuk jasa ini.')
      if (active && generalTariff === null && !modelTariffs.length && !configurationTariffs.length) {
        return showError('Tetapkan minimal satu tarif sebelum mengaktifkan jasa.')
      }
      input = { name, category, active, notes: String(data.get('notes') ?? '').trim(), generalTariff, generalFree: general.free,
        models: modelTariffs.flatMap((row) => row.tariff === null ? [] : [{ ...row, tariff: row.tariff }]),
        configurations: configurationTariffs.flatMap((row) => row.tariff === null ? [] : [{ ...row, tariff: row.tariff }]) }
    }
    const submitted = input
    setError('')
    void execute((signal) => api.save(requestKey, item, submitted, signal), onSaved, (failure) => {
      const { message, uncertain } = serviceSaveError(failure)
      setUnconfirmed(uncertain ? submitted : null)
      showError(message)
    })
  }

  return <DialogShell open title={title} layout="popup" onDismiss={onClose} allowClose={() => !pending}
    initialFocusRef={firstField} footer={<>
      <Button variant="ghost" disabled={pending} onClick={onClose}>Batal</Button>
      <Button type="submit" form={formId} disabled={pending}>{pending ? 'Menyimpan…' : 'Simpan'}</Button>
    </>}>
    <form id={formId} method="post" aria-label={title} aria-busy={pending} onSubmit={submit}>
      <fieldset className="grid min-w-0 gap-4" disabled={pending || unconfirmed !== null}>
        <legend className="sr-only">Informasi dan tarif jasa</legend>
        <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
          <FormField label="Nama Jasa" required>{(props) => <Input {...props} ref={firstField} name="name" required
            pattern={'.*\\S.*'} maxLength={120} defaultValue={item?.name} />}</FormField>
          <FormField label="Kode Jasa">{(props) => <Input {...props} name="code" readOnly value={item?.code ?? 'Dibuat saat disimpan'} />}</FormField>
        </div>
        <FormField label="Kategori" required>{(props) => <Input {...props} name="category" required pattern={'.*\\S.*'}
          maxLength={80} defaultValue={item?.category ?? ''} />}</FormField>
        <FormField label="Keterangan">{(props) => <textarea {...props} name="notes" rows={2} maxLength={1000}
          className="field-control w-full resize-y" defaultValue={item?.notes ?? ''} />}</FormField>
        <PriceField label="Tarif Umum" price={general} onChange={setGeneral}
          hint={registeredConfigurationEnabled ? 'Tarif umum tersimpan di katalog. Estimasi PKB memakai tarif konfigurasi atau default model.'
            : 'Opsional. Dipakai untuk model yang belum memiliki tarif khusus.'} />
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-2 font-semibold">Tarif Khusus per Model</legend>
          {rows.map((row) => <ModelTariffRow key={row.key} row={row} catalog={brands} used={used}
            onChange={(next) => setRows((previous) => previous.map((current) => current.key === next.key ? next : current))}
            onRemove={() => setRows((previous) => previous.filter((current) => current.key !== row.key))} />)}
          {models.result.status === 'loading' && <LoadingState label="Memuat model kendaraan…" />}
          {models.result.status === 'error' && <ErrorState title="Model kendaraan gagal dimuat"
            description={models.result.description} onRetry={models.retry} />}
          {models.result.status === 'ready' && !haveModels && <p className="field-hint">Belum ada model kendaraan aktif.</p>}
          <Button variant="ghost" className="justify-self-start" disabled={!haveModels} onClick={addRow}>
            <Plus size={16} aria-hidden="true" />Tambah Tarif Model
          </Button>
        </fieldset>
        <label className="flex min-h-12 items-center gap-2">
          <input type="checkbox" name="active" defaultChecked={item?.active ?? true} className="size-5 shrink-0 accent-[var(--color-action)]" />
          Aktifkan jasa (tampil di pilihan Penawaran)
        </label>
      </fieldset>
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
    </form>
  </DialogShell>
}
