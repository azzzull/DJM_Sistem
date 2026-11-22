import { useCallback, useId, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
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

  return (
    <DialogShell open layout="popup" title={`${action} ${label}`} allowClose={() => !command.pending} onDismiss={onDismiss}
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
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const brandsHeading = useRef<HTMLHeadingElement>(null)
  const modelsHeading = useRef<HTMLHeadingElement>(null)
  const brandsId = useId()
  const modelsId = useId()
  const brands = useRead(api.listBrands, 0, revision)
  const selectedBrand = brands.result.status === 'ready' ? brands.result.data.find(({ id }) => id === selected) : undefined
  const readModels = useCallback((signal: AbortSignal) => api.listModels(selected, signal), [api, selected])
  const models = useRead(selected ? readModels : null, 0, revision)
  const filtered = brands.result.status === 'ready'
    ? brands.result.data.filter(({ name }) => searchKey(name).includes(searchKey(query))) : []

  function selectBrand(id: string) {
    setSelected(id)
    modelsHeading.current?.focus()
  }

  function openEditor(next: Edit) {
    setNotice('')
    setEdit(next)
  }

  function refreshCatalog() {
    setRevision((current) => current + 1)
  }

  function actions(target: Target, record: CatalogRecord) {
    if (!canEdit || !record.active) return null
    return <div className="flex flex-wrap gap-1">
      <Button variant="text" aria-label={`Edit ${record.name}`} onClick={() => openEditor({ ...target, action: 'update', record })}>Edit</Button>
      {canDeactivate && <Button variant="text" aria-label={`Nonaktifkan ${record.name}`} onClick={() => openEditor({ ...target, action: 'deactivate', record })}>Nonaktifkan</Button>}
    </div>
  }

  const brandButton = (brand: CatalogBrand) => <Button variant="text" className="min-w-0 text-left wrap-anywhere"
    aria-pressed={brand.id === selected} aria-controls={modelsId} onClick={() => selectBrand(brand.id)}>{brand.name}</Button>
  const brandColumns: DataColumn<CatalogBrand>[] = [
    { key: 'name', label: 'Nama merek', rowHeader: true, render: brandButton },
    { key: 'status', label: 'Status', width: '24%', render: (brand) => <CatalogStatus active={brand.active} /> },
    { key: 'count', label: 'Jumlah model', width: '25%', render: (brand) => brand.modelCount.toLocaleString('id-ID') },
  ]
  const brandActions = (brand: CatalogBrand) => actions({ kind: 'brand' }, brand)
  if (canEdit) brandColumns.push({ key: 'actions', label: 'Aksi', width: '33%', render: brandActions })
  const modelColumns: DataColumn<CatalogModel>[] = [
    { key: 'name', label: 'Nama model', rowHeader: true, render: (model) => <span className="wrap-anywhere">{model.name}</span> },
    { key: 'status', label: 'Status', width: '24%', render: (model) => <CatalogStatus active={model.active} /> },
  ]
  const modelActions = (record: CatalogModel) => selectedBrand && actions({ kind: 'model', brand: selectedBrand }, record)
  if (canEdit) modelColumns.push({ key: 'actions', label: 'Aksi', width: '33%', render: modelActions })

  return (
    <>
      <DetailHeader title="Merek & Model Kendaraan" description="Kelola katalog yang dipakai saat memilih kendaraan."
        backTo={masterPath} backLabel="Kembali ke Master Data"
        action={<Button onClick={() => openEditor({ kind: 'brand', action: 'create' })}><Plus size={16} aria-hidden="true" />Tambah Merek</Button>} />
      <p className={notice ? 'field-hint pb-3' : 'sr-only'} role="status">{notice}</p>
      <div className="grid min-w-0 gap-4">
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
            <ResponsiveDataList label="Daftar merek kendaraan" rows={filtered} columns={brandColumns} renderCard={(brand) => (
              <div className="management-list-card grid-cols-1">
                <div>{brandButton(brand)}</div>
                <div className="management-list-meta"><CatalogStatus active={brand.active} /><span>{brand.modelCount.toLocaleString('id-ID')} model</span></div>
                {brandActions(brand)}
              </div>
            )} />
          ) : <EmptyState title={query.trim() ? 'Merek tidak ditemukan' : 'Belum ada merek kendaraan'} />)}
        </Card>
        <Card id={modelsId} role="region" aria-labelledby={`${modelsId}-title`}>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-line p-4">
            <h2 id={`${modelsId}-title`} ref={modelsHeading} tabIndex={-1} className="min-w-0 font-bold wrap-anywhere">
              {selectedBrand ? `Model ${selectedBrand.name}` : 'Daftar model'}
            </h2>
            {selectedBrand && <div className="flex min-w-0 flex-wrap gap-1">
              {selectedBrand.active && <Button variant="light" onClick={() => openEditor({ kind: 'model', brand: selectedBrand, action: 'create' })}>
                <Plus size={16} aria-hidden="true" />Tambah Model
              </Button>}
            </div>}
          </div>
          {!selected && <EmptyState title="Pilih merek untuk melihat modelnya" />}
          {selectedBrand && !selectedBrand.active && <p className="field-hint px-4 pt-3">Merek nonaktif. Seluruh modelnya disembunyikan dari pilihan kendaraan baru.</p>}
          {models.result.status === 'loading' && <LoadingState label="Memuat daftar model…" />}
          {models.result.status === 'error' && <ErrorState title="Daftar model gagal dimuat" description={models.result.description} onRetry={models.retry} />}
          {models.result.status === 'ready' && (models.result.data.length ? (
            <ResponsiveDataList label="Daftar model kendaraan" rows={models.result.data} columns={modelColumns} renderCard={(model) => (
              <div className="management-list-card grid-cols-1">
                <strong className="wrap-anywhere">{model.name}</strong>
                <div><CatalogStatus active={model.active} /></div>
                {modelActions(model)}
              </div>
            )} />
          ) : <EmptyState title="Belum ada model untuk merek ini" />)}
        </Card>
      </div>
      {edit && <CatalogDialog edit={edit} api={api} onDismiss={() => setEdit(null)} onRefresh={refreshCatalog} onConfirmed={(id) => {
        const isBrandCreation = edit.kind === 'brand' && edit.action === 'create'
        if (isBrandCreation) {
          setQuery('')
          setSelected(id)
        }
        setNotice(edit.action === 'deactivate' ? 'Data katalog sudah dinonaktifkan.' : 'Data katalog sudah dikonfirmasi.')
        refreshCatalog()
        if (isBrandCreation) brandsHeading.current?.focus()
        else modelsHeading.current?.focus()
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
