import { useCallback, useId, useRef, useState } from 'react'
import { ChevronRight, CircleMinus, Pencil, Plus } from 'lucide-react'
import { masterPath } from '../../app/navigation'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { useVehicleReads } from '../pkb/CustomerVehicleFields'
import { VehicleCatalogPicker } from '../pkb/VehicleCatalogPicker'
import type { CatalogSelection } from '../pkb/selection'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { catalogWriteError, useVehicleCatalogManagement } from '../vehicle-catalog/catalogApi'
import type { CatalogBrand, CatalogModel, CatalogRecord } from '../vehicle-catalog/catalogApi'
import { vehicleConfigurationEnabled } from '../vehicle-catalog/configurationApi'
import { VehicleConfigurationDialog } from '../vehicle-catalog/VehicleConfigurationDialog'

type CatalogApi = NonNullable<ReturnType<typeof useVehicleCatalogManagement>['api']>
type Target = { kind: 'brand' } | { kind: 'model'; brand: CatalogBrand }
type Edit = Target & ({ action: 'create' } | { action: 'update' | 'deactivate'; record: CatalogRecord })

const normalizeName = (name: string) => name.trim().replace(/\s+/g, ' ')
const searchKey = (name: string) => normalizeName(name).toLocaleLowerCase('id-ID')

function CatalogStatus({ active }: { active: boolean }) {
  return <StatusBadge tone={active ? 'green' : 'neutral'}>{active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

function CatalogDialog({ edit, api, onDismiss, onConfirmed, onRefresh }: {
  edit: Edit
  api: CatalogApi
  onDismiss: () => void
  onConfirmed: (id: string) => void
  onRefresh: () => void
}) {
  const [name, setName] = useState(edit.action === 'update' ? edit.record.name : '')
  const [error, setError] = useState<string>()
  const formId = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const command = useCommand()
  const label = edit.kind === 'brand' ? 'Merek' : 'Model'
  const action = edit.action === 'create' ? 'Tambah' : edit.action === 'update' ? 'Edit' : 'Nonaktifkan'
  const deactivating = edit.action === 'deactivate'
  const clean = normalizeName(name)
  const layout = edit.kind === 'brand' && edit.action === 'create' ? 'compact' : 'popup'

  return (
    <DialogShell open layout={layout} title={`${action} ${label}`} allowClose={() => !command.pending} onDismiss={onDismiss}
      initialFocusRef={nameInput}
      description={edit.kind === 'model' ? `Merek kendaraan ${edit.brand.name}` : undefined}
      footer={<Button type="submit" form={formId} disabled={command.pending || (!deactivating && !clean)}>
        {command.pending ? 'Menyimpan…' : deactivating ? 'Nonaktifkan' : 'Simpan'}
      </Button>}>
      <form id={formId} className="grid min-w-0 gap-3" onSubmit={(event) => {
        event.preventDefault()
        if (command.pending || (!deactivating && !clean)) return
        setError(undefined)
        const dialog = event.currentTarget.closest('dialog')
        void command.execute((signal) => edit.action === 'create'
          ? api.create({ brandId: edit.kind === 'model' ? edit.brand.id : null, name: clean }, signal)
          : api.change(edit.kind, edit.record, deactivating ? null : clean, signal), (result) => {
          dialog?.close()
          onConfirmed(result.id)
        }, (failure) => {
          if (edit.action !== 'create' && failure instanceof Error && 'code' in failure &&
            (failure.code === '40001' || failure.code === 'P0002')) {
            onRefresh()
            setError('Data katalog sudah berubah. Tutup dialog untuk melihat daftar terbaru.')
          } else {
            setError(catalogWriteError(failure, 'Perubahan belum terkonfirmasi. Coba lagi.'))
          }
        })
      }}>
        {deactivating ? <p className="wrap-anywhere">
          <strong>{edit.record.name}</strong> akan disembunyikan dari pilihan kendaraan baru. Kendaraan yang sudah terdaftar tetap terhubung.
        </p> : <FormField label={`Nama ${label.toLowerCase()}`} required error={error}>
          {(props) => <Input {...props} ref={nameInput} required maxLength={100} readOnly={command.pending}
            value={name} onChange={(event) => { setName(event.target.value); setError(undefined) }} />}
        </FormField>}
        {deactivating && error && <p className="field-error" role="alert">{error}</p>}
      </form>
    </DialogShell>
  )
}

function CatalogList({ api, canEdit, canDeactivate }: { api: CatalogApi; canEdit: boolean; canDeactivate: boolean }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [edit, setEdit] = useState<Edit | null>(null)
  const [configuration, setConfiguration] = useState<{ model: CatalogModel; brand: CatalogBrand } | null>(null)
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const brandsHeading = useRef<HTMLHeadingElement>(null)
  const brandsId = useId()
  const modelsId = useId()
  const brands = useRead(api.listBrands, 0, revision)
  const selectedBrand = brands.result.status === 'ready' ? brands.result.data.find(({ id }) => id === selected) : undefined
  const readModels = useCallback((signal: AbortSignal) => api.listModels(selected, signal), [api, selected])
  const models = useRead(selected ? readModels : null, 0, revision)
  const filtered = brands.result.status === 'ready'
    ? brands.result.data.filter(({ name }) => searchKey(name).includes(searchKey(query))) : []

  function openEditor(next: Edit) {
    setNotice('')
    setEdit(next)
  }

  function refreshCatalog() {
    setRevision((current) => current + 1)
  }

  function actions(target: Target, record: CatalogRecord, compact = false) {
    if (!canEdit || !record.active) return null
    const buttonClass = compact ? 'management-icon-action' : ''
    return <div className={compact ? 'flex' : 'flex flex-wrap gap-1'}>
      <Button variant="text" className={`${buttonClass} ${target.kind === 'model' && !vehicleConfigurationEnabled ? 'management-row-trigger' : 'management-row-action'}`}
        aria-label={`Edit ${record.name}`} onClick={() => openEditor({ ...target, action: 'update', record })}>
        {compact ? <Pencil size={16} aria-hidden="true" /> : 'Edit'}
      </Button>
      {canDeactivate && <Button variant="text" className={`${buttonClass} management-row-action`}
        aria-label={`Nonaktifkan ${record.name}`} onClick={() => openEditor({ ...target, action: 'deactivate', record })}>
        {compact ? <CircleMinus size={16} aria-hidden="true" /> : 'Nonaktifkan'}
      </Button>}
    </div>
  }

  const brandButton = (brand: CatalogBrand, layout: 'table' | 'list') => {
    const expanded = brand.id === selected
    const countId = layout === 'list' ? `${modelsId}-count-${brand.id}` : undefined
    return <Button variant="text" className="management-row-trigger min-w-0 justify-start text-start wrap-anywhere"
      aria-label={brand.name} aria-describedby={countId}
      aria-expanded={expanded} aria-controls={expanded ? `${modelsId}-${layout}` : undefined}
      onClick={() => setSelected(expanded ? '' : brand.id)}>
      <ChevronRight size={15} aria-hidden="true" className={expanded ? 'rotate-90' : undefined} />
      <span>
        {brand.name}
        {countId && <span id={countId} className="subheading block font-normal">{brand.modelCount.toLocaleString('id-ID')} model</span>}
      </span>
    </Button>
  }
  const brandColumns: DataColumn<CatalogBrand>[] = [
    { key: 'name', label: 'Nama merek', rowHeader: true, render: (brand) => brandButton(brand, 'table') },
    { key: 'status', label: 'Status', width: '17%', render: (brand) => <CatalogStatus active={brand.active} /> },
    { key: 'count', label: 'Jumlah model', width: '20%', render: (brand) => brand.modelCount.toLocaleString('id-ID') },
  ]
  if (canEdit) brandColumns.push({ key: 'actions', label: 'Aksi', width: '28%', render: (brand) => actions({ kind: 'brand' }, brand) })
  const modelName = (model: CatalogModel) => vehicleConfigurationEnabled && selectedBrand
    ? <Button variant="text" className="management-row-trigger min-w-0 justify-start text-start wrap-anywhere"
      aria-haspopup="dialog" aria-label={`Konfigurasi ${model.name}`}
      onClick={() => setConfiguration({ model, brand: selectedBrand })}>{model.name}</Button>
    : <strong className="wrap-anywhere">{model.name}</strong>
  const modelColumns: DataColumn<CatalogModel>[] = [
    { key: 'name', label: 'Nama model', rowHeader: true, render: modelName },
    { key: 'status', label: 'Status', width: '24%', render: (model) => <CatalogStatus active={model.active} /> },
  ]
  const modelActions = (record: CatalogModel) => selectedBrand && actions({ kind: 'model', brand: selectedBrand }, record)
  if (canEdit) modelColumns.push({ key: 'actions', label: 'Aksi', width: '33%', render: modelActions })

  function renderModels(layout: 'table' | 'list') {
    if (!selectedBrand) return null
    const id = `${modelsId}-${layout}`
    return <section id={id} aria-labelledby={`${id}-title`} className="catalog-model-panel">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
        <h3 id={`${id}-title`} className="min-w-0 font-bold wrap-anywhere">Model {selectedBrand.name}</h3>
        {selectedBrand.active && <Button variant="light" onClick={() => openEditor({ kind: 'model', brand: selectedBrand, action: 'create' })}>
          <Plus size={16} aria-hidden="true" />Tambah Model
        </Button>}
      </div>
      {!selectedBrand.active && <p className="field-hint">Merek nonaktif. Seluruh modelnya disembunyikan dari pilihan kendaraan baru.</p>}
      {models.result.status === 'loading' && <LoadingState label="Memuat daftar model…" />}
      {models.result.status === 'error' && <ErrorState title="Daftar model gagal dimuat" description={models.result.description} onRetry={models.retry} />}
      {models.result.status === 'ready' && (models.result.data.length ? (
        <ResponsiveDataList label="Daftar model kendaraan" rows={models.result.data} columns={modelColumns} renderCard={(model) => (
          <div className="management-list-card management-list-compact catalog-list-card">
            {modelName(model)}
            <CatalogStatus active={model.active} />
            {actions({ kind: 'model', brand: selectedBrand }, model, true)}
          </div>
        )} />
      ) : <p className="field-hint py-2">Belum ada model untuk merek ini</p>)}
    </section>
  }

  return (
    <>
      <DetailHeader title="Merek & Model Kendaraan" description="Kelola katalog yang dipakai saat memilih kendaraan."
        backTo={masterPath} backLabel="Kembali ke Master Data"
        action={<Button onClick={() => openEditor({ kind: 'brand', action: 'create' })}><Plus size={16} aria-hidden="true" />Tambah Merek</Button>} />
      <p className={notice ? 'field-hint pb-3' : 'sr-only'} role="status">{notice}</p>
      <Card role="region" aria-labelledby={brandsId}>
        <div className="grid min-w-0 gap-3 border-b border-line p-4">
          <h2 id={brandsId} ref={brandsHeading} tabIndex={-1} className="font-bold">Daftar merek</h2>
          <div className="max-w-sm">
            <FormField label="Cari merek">
              {(props) => <Input {...props} type="search" placeholder="Nama merek" maxLength={100}
                value={query} onChange={(event) => setQuery(event.target.value)} />}
            </FormField>
          </div>
        </div>
        {brands.result.status === 'loading' && <LoadingState label="Memuat daftar merek…" />}
        {brands.result.status === 'error' && <ErrorState title="Daftar merek gagal dimuat" description={brands.result.description} onRetry={brands.retry} />}
        {brands.result.status === 'ready' && (filtered.length ? (
          <ResponsiveDataList label="Daftar merek kendaraan" rows={filtered} columns={brandColumns}
            expanded={selectedBrand ? { id: selectedBrand.id, render: renderModels } : undefined} renderCard={(brand) => (
            <div className="management-list-card management-list-compact catalog-list-card">
              {brandButton(brand, 'list')}
              <CatalogStatus active={brand.active} />
              {actions({ kind: 'brand' }, brand, true)}
            </div>
          )} />
        ) : <EmptyState title={query.trim() ? 'Merek tidak ditemukan' : 'Belum ada merek kendaraan'} />)}
      </Card>
      {configuration && <VehicleConfigurationDialog model={configuration.model.name} brand={configuration.brand.name}
        modelId={configuration.model.id} onDismiss={() => setConfiguration(null)} />}
      {edit && <CatalogDialog edit={edit} api={api} onDismiss={() => setEdit(null)} onRefresh={refreshCatalog} onConfirmed={(id) => {
        const isBrandCreation = edit.kind === 'brand' && edit.action === 'create'
        if (isBrandCreation) {
          setQuery('')
          setSelected(id)
        }
        setNotice(edit.action === 'deactivate' ? 'Data katalog sudah dinonaktifkan.' : 'Data katalog sudah dikonfirmasi.')
        refreshCatalog()
        brandsHeading.current?.focus({ preventScroll: !isBrandCreation })
      }} />}
    </>
  )
}

export function VehicleCatalogPage() {
  const { api, canEdit, canDeactivate } = useVehicleCatalogManagement()
  if (api) return <CatalogList api={api} canEdit={canEdit} canDeactivate={canDeactivate} />
  return <ReadOnlyCatalog />
}

function ReadOnlyCatalog() {
  const { loadCatalog } = useVehicleReads()
  const { result, retry } = useRead(loadCatalog)
  const [selection, setSelection] = useState<CatalogSelection>({ brandId: '', modelId: '' })
  return <>
    <DetailHeader title="Merek & Model Kendaraan" description="Telusuri katalog merek dan model kendaraan."
      backTo={masterPath} backLabel="Kembali ke Master Data" />
    <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6">
      {result.status === 'error' && <ErrorState title="Katalog gagal dimuat" description={result.description} onRetry={retry} />}
      {result.status === 'loading' && <LoadingState label="Memuat katalog kendaraan…" />}
      {result.status === 'ready' && <VehicleCatalogPicker catalog={result.data} loadCatalog={loadCatalog} value={selection} onChange={setSelection} />}
    </Card>
  </>
}
