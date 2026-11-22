import { useRef, useState } from 'react'
import { CreatableCombobox } from '../../shared/ui/CreatableCombobox'
import { catalogWriteError } from '../vehicle-catalog/catalogApi'
import { modelsForBrand, selectBrand, selectModel } from './selection'
import type { Brand, CatalogSelection } from './selection'
import type { CatalogCreate, MasterOption } from './contextualApi'
import { useCommand } from './useCommand'

type CatalogField = 'brand' | 'model'
const unknownModel = '__unknown__'

export function VehicleCatalogPicker({ catalog, loadCatalog, value, onChange, create, onPendingChange, onCatalogChange, disabled, brandError, modelError, showCreationHint = true, showOptionalLabel = true }: {
  catalog: readonly Brand[]
  loadCatalog: (signal: AbortSignal) => Promise<readonly Brand[]>
  value: CatalogSelection
  onChange: (selection: CatalogSelection) => void
  create?: CatalogCreate
  onPendingChange?: (pending: boolean) => void
  onCatalogChange?: (catalog: readonly Brand[]) => void
  disabled?: boolean
  brandError?: string
  modelError?: string
  showCreationHint?: boolean
  showOptionalLabel?: boolean
}) {
  const [updated, setUpdated] = useState<readonly Brand[] | null>(null)
  const [error, setError] = useState<{ field: CatalogField; message: string } | null>(null)
  const [confirmation, setConfirmation] = useState({ brand: 0, model: 0 })
  const unconfirmed = useRef(new Map<string, MasterOption>())
  const command = useCommand()
  const all = updated ?? catalog
  const models = modelsForBrand(all, value.brandId)
  const brandOptions = all.map(({ id, name }) => ({ id, label: name }))
  const modelOptions = [...models.map(({ id, name }) => ({ id, label: name })), { id: unknownModel, label: 'Model belum diketahui' }]

  function add(field: CatalogField, name: string) {
    if (!create || disabled || command.pending || (field === 'model' && !value.brandId)) return
    setError(null)
    const brandId = field === 'model' ? value.brandId : null
    onPendingChange?.(true)
    void command.execute(async (signal) => {
      const key = JSON.stringify([brandId, name.toLocaleLowerCase('id-ID')])
      // A failed catalog refresh can be retried without repeating a confirmed write.
      const option = unconfirmed.current.get(key) ?? await create({ brandId, name }, signal)
      unconfirmed.current.set(key, option)
      const refreshed = await loadCatalog(signal)
      const entries = brandId ? modelsForBrand(refreshed, brandId) : refreshed
      if (!entries.some(({ id }) => id === option.id)) throw new Error('Pilihan baru belum terbaca')
      unconfirmed.current.delete(key)
      return { refreshed, option }
    }, ({ refreshed, option }) => {
      setUpdated(refreshed)
      onCatalogChange?.(refreshed)
      setConfirmation((previous) => ({ ...previous, [field]: previous[field] + 1 }))
      onChange(brandId ? selectModel(value, refreshed, option.id) : selectBrand(refreshed, option.id))
      onPendingChange?.(false)
    }, (failure) => {
      const label = field === 'brand' ? 'Merek' : 'Model'
      setError({ field, message: catalogWriteError(failure, `${label} belum dapat dikonfirmasi. Coba lagi.`) })
      onPendingChange?.(false)
    })
  }

  return (
    <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
      <CreatableCombobox key={`brand-${confirmation.brand}`} label="Merek kendaraan" required fieldError={brandError} options={brandOptions} value={value.brandId}
        createLabel="+ Tambah Merek Baru" nameLabel="Nama merek baru" focusOnMount={confirmation.brand > 0}
        disabled={disabled} pending={command.pending} placeholder="Cari merek" error={error?.field === 'brand' ? error.message : undefined}
        onSelect={(id) => { setError(null); onChange(selectBrand(all, id)) }}
        onCreate={create ? (name) => add('brand', name) : undefined} />
      <CreatableCombobox key={`model-${value.brandId}-${confirmation.model}`} label="Model kendaraan" optional={showOptionalLabel} fieldError={modelError} options={modelOptions} value={value.modelId}
        createLabel="+ Tambah Model Baru" nameLabel="Nama model baru" focusOnMount={confirmation.model > 0 && Boolean(value.modelId)}
        disabled={disabled || !value.brandId} pending={command.pending} placeholder={value.brandId ? 'Cari model' : 'Pilih merek dahulu'}
        error={error?.field === 'model' ? error.message : undefined}
        onSelect={(id) => { setError(null); onChange(selectModel(value, all, id)) }}
        onCreate={create ? (name) => add('model', name) : undefined} />
      {!create && showCreationHint && <p className="field-hint sm:col-span-2">Penambahan merek dan model belum tersedia.</p>}
    </div>
  )
}
