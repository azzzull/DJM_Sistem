import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Plus, X } from 'lucide-react'
import { masterPath } from '../../app/navigation'
import { formatRupiah, formatRupiahCents, parseRupiahInput, rupiahInputCents } from '../../shared/rupiah'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState } from '../../shared/ui/feedback'
import { Button, ButtonLink, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { inventoryStockEnabled } from '../inventory-stock/stockConfig'
import { StockOpnameDialog, opnameConfirmation } from '../inventory-stock/StockOpnameDialog'
import { StockQuantityInput, stockAmount, stockDifference, stockMillis } from '../inventory-stock/StockQuantityInput'
import { useRead } from '../pkb/useRead'
import { configurationFitmentLabel, configurationLabel, useConfigurations, vehicleConfigurationEnabled } from '../vehicle-catalog/configurationApi'
import type { VehicleConfiguration } from '../vehicle-catalog/configurationApi'
import { ConfigurationFitmentFields, configurationFitmentsFromForm } from './ConfigurationFitmentFields'
import { field, InventoryDialog, InventoryDirectory, InventoryFields, InventoryRead } from './InventoryUi'
import { RackForm } from './RackForm'
import { SparepartCompatibility } from './SparepartCompatibility'
import { groupByProduct, groupSpareparts, sparepartGroupSearch, SparepartGroups, stockWarning } from './SparepartGroups'
import { sparepartDisplayName, sparepartProductsEnabled, variantBrandLine } from './sparepartProducts'
import type { ProductFields, SparepartProduct } from './sparepartProducts'
import { partStatuses, procurementMethods, rackLabel, rackMasterEnabled, sparepartBatchLimit, sparepartEditEnabled, sparepartReferencesEnabled, sparepartRejectEnabled, sparepartVariantBatchEnabled, sparepartWorkflowEnabled, useInventory } from './inventoryApi'
import type { InventoryApi, PartRegistration, PriceFields, RegisteredVariant, Sparepart, SparepartDetail, SparepartEdit, SparepartReferenceKind } from './inventoryApi'
import { fitmentLabel, fitmentName, fitmentSummary, sparepartVariantEnabled, variantLabel } from './sparepartVariant'
import type { Fitment } from './sparepartVariant'
import { isPackagedOil, workshopPartsEnabled } from './workshopParts'

const plainAmount = new Intl.NumberFormat('id-ID', { useGrouping: false, maximumFractionDigits: 2 })
const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })
const percentage = new Intl.NumberFormat('id-ID', { style: 'percent', maximumFractionDigits: 2 })
const statuses = Object.entries(partStatuses).map(([value, label]) => ({ value, label }))
const methods = Object.entries(procurementMethods).map(([value, label]) => ({ value, label }))

function priceLabel({ price_status, selling_price }: Sparepart) {
  if (price_status !== 'official' || selling_price === null) return 'Belum ditetapkan'
  return selling_price === 0 ? `Gratis (${formatRupiah(0)})` : formatRupiah(selling_price)
}

function partBadge({ master_status: status }: Sparepart) {
  return <StatusBadge tone={status === 'active' ? 'green' : status === 'pending' ? 'amber' : status === 'rejected' ? 'red' : 'neutral'}>
    <span className="min-w-0 wrap-anywhere">{partStatuses[status]}</span>
  </StatusBadge>
}

function methodLabel({ procurement_method: method }: Sparepart) { return method ? procurementMethods[method] : '—' }
function stockLabel(item: Sparepart) { return item.catalog ? `${quantity.format(item.catalog.available)} ${item.unit}` : '—' }
function partRackLabel(item: Sparepart) {
  const catalog = item.catalog
  return catalog?.rack ? rackLabel(catalog.rack, catalog.rackName) : null
}
function modelNames(item: Sparepart) { return item.catalog?.models.map(({ brand, name }) => `${brand} ${name}`) ?? [] }
function modelsLabel(item: Sparepart) {
  if (vehicleConfigurationEnabled) {
    const labels = item.catalog?.configurations?.map(configurationFitmentLabel) ?? []
    return labels.join(', ') || (item.catalog?.models.length ? 'Fitment lama tersedia untuk ditinjau' : 'Kompatibilitas belum dicatat')
  }
  return sparepartVariantEnabled ? fitmentSummary(item.catalog?.models) : modelNames(item).join(', ') || '—'
}

function partSearchValues(item: Sparepart) {
  const vehicles = vehicleConfigurationEnabled
    ? item.catalog?.configurations?.filter((config) => config.verified && config.catalog_active).map((config) => configurationLabel(config)) ?? []
    : sparepartVariantEnabled ? item.catalog?.models.filter((model) => model.verified && model.active).map(fitmentName) ?? [] : modelNames(item)
  return [item.name, item.sku, item.part_number, item.category, item.brand, item.unit, item.specification,
    partRackLabel(item), ...vehicles]
}

function PartStockBadge({ item }: { item: Sparepart }) {
  const warning = sparepartVariantEnabled ? stockWarning(item) : null
  return warning && <StatusBadge tone={warning === 'Habis' ? 'red' : 'amber'}>{warning}</StatusBadge>
}

export function SparepartDirectoryPage({ path }: { path: string }) {
  const { api, isOwner } = useInventory()
  const reader = useCallback((signal: AbortSignal) => Promise.all([api.listParts(signal),
    sparepartProductsEnabled ? api.listProducts(signal) : Promise.resolve([] as SparepartProduct[])]), [api])
  const read = useRead(reader)
  const navigate = useNavigate()
  const [editingProduct, setEditingProduct] = useState<SparepartProduct | 'new' | null>(null)
  const [params] = useSearchParams()
  const kind = sparepartVariantEnabled ? params.get('jenis') : null
  const showAll = sparepartVariantEnabled && params.get('tampilan') === 'semua'
  const view = sparepartGroupSearch(kind, showAll)
  const header = useRef<HTMLDivElement>(null)
  const previousView = useRef(view)
  const [creating, setCreating] = useState<string | null>(null)
  const [registered, setRegistered] = useState<RegisteredVariant[]>([])
  const groups = useMemo(() => sparepartVariantEnabled && read.result.status === 'ready'
    ? sparepartProductsEnabled ? groupByProduct(read.result.data[1], read.result.data[0]) : groupSpareparts(read.result.data[0])
    : [], [read.result])
  const group = groups.find(({ key }) => key === kind)
  const product = group?.product
  const grouped = sparepartVariantEnabled && view === ''
  const skuHref = (item: Sparepart) => `${path}/${item.id}${view}`
  const canAdd = (sparepartWorkflowEnabled || !isOwner) && (!kind || Boolean(group))
  const addAction = canAdd && (sparepartProductsEnabled && !group
    ? <Button onClick={() => setEditingProduct('new')}><Plus size={17} aria-hidden="true" />Tambah Barang</Button>
    : <div className="flex min-w-0 flex-wrap gap-2">
      {product && isOwner && <Button variant="ghost" aria-haspopup="dialog" onClick={() => setEditingProduct(product)}>Ubah Barang</Button>}
      <Button onClick={() => setCreating(view)}><Plus size={17} aria-hidden="true" />
        {group ? 'Tambah Varian' : sparepartWorkflowEnabled ? 'Tambah Sparepart' : 'Buat Draft Sparepart'}</Button>
    </div>)
  const firstCategory = group?.parts[0]?.category ?? null
  const source = group && { name: group.name, fromGroup: true, product,
    category: product ? product.category : group.parts.every((part) => part.category === firstCategory) ? firstCategory : null }

  useEffect(() => {
    if (view === previousView.current) return
    previousView.current = view
    header.current?.focus()
  }, [view])

  const productColumns: DataColumn<Sparepart>[] = [
    { key: 'item', label: 'Varian', rowHeader: true, width: '34%', render: (item) => <div className="variant-cell">
      <Link to={skuHref(item)} className="management-row-link variant-cell-title whitespace-normal wrap-anywhere">
        {variantBrandLine(item) || 'Merek belum dicatat'}</Link>
      <span className="subheading text-xs wrap-anywhere">{[item.specification, item.part_number && `No. part ${item.part_number}`, item.sku]
        .filter(Boolean).join(' · ')}</span>
    </div> },
    { key: 'stock', label: 'Stok', width: '16%', render: (item) => <div className="grid justify-items-start gap-1 wrap-anywhere">
      <span>{stockLabel(item)}</span><PartStockBadge item={item} />
    </div> },
    { key: 'rack', label: 'Rak', width: '14%', render: (item) => <span className="wrap-anywhere">{partRackLabel(item) ?? '—'}</span> },
    { key: 'price', label: 'Harga jual', render: (item) => <span className="wrap-anywhere">{priceLabel(item)}</span> },
    { key: 'status', label: 'Status', render: partBadge },
  ]
  const columns: DataColumn<Sparepart>[] = product ? productColumns : [
    { key: 'item', label: group ? 'SKU / Varian' : 'Nama / SKU', rowHeader: true, width: sparepartWorkflowEnabled ? '25%' : '37%', render: (item) => <>
      <Link to={skuHref(item)} className="management-row-link whitespace-normal wrap-anywhere">{group ? item.sku : item.name}</Link>
      {!group && <div className="subheading text-xs wrap-anywhere">
        {[item.sku, !sparepartVariantEnabled && item.part_number].filter(Boolean).join(' · ')}
      </div>}
      {sparepartVariantEnabled && <div className="subheading text-xs wrap-anywhere">{variantLabel(item)}</div>}
    </> },
    ...(sparepartWorkflowEnabled ? [
      { key: 'stock', label: 'Stok tersedia', width: '13%', render: (item) => <div className="grid justify-items-start gap-1 wrap-anywhere">
        <span>{stockLabel(item)}</span><PartStockBadge item={item} />
      </div> },
      { key: 'rack', label: 'Rak utama', width: '13%', render: (item) => <span className="wrap-anywhere">{partRackLabel(item) ?? '—'}</span> },
      { key: 'model', label: sparepartVariantEnabled ? 'Kompatibilitas' : 'Model kompatibel', render: (item) => <span className="wrap-anywhere">{modelsLabel(item)}</span> },
    ] as DataColumn<Sparepart>[] : [{ key: 'category', label: 'Kategori / Satuan', render: (item: Sparepart) => <span className="wrap-anywhere">
      {[item.category, item.unit].filter(Boolean).join(' · ') || '—'}</span> }]),
    { key: 'price', label: 'Harga jual resmi', render: (item) => <span className="wrap-anywhere">{priceLabel(item)}</span> },
    { key: 'status', label: 'Status', render: partBadge },
  ]

  return <>
    <div ref={header} tabIndex={-1} className="min-w-0 wrap-anywhere">
      <DetailHeader title={group?.name ?? (showAll && !kind ? 'Semua SKU' : 'Master Sparepart')}
        description={product ? [product.category ?? 'Kategori belum diisi', `Satuan ${product.unit}`, `${group.parts.length} varian`].join(' · ')
          : group ? `${group.parts.length} varian` : sparepartProductsEnabled && !view
          ? 'Setiap barang memuat varian merek, seri, dan spesifikasi. Nama lengkap varian dipakai di penawaran, invoice, dan nota.' : undefined}
        backTo={view ? path : masterPath} backLabel={view ? 'Kembali ke Master Sparepart' : 'Kembali ke Master Data'}
        action={grouped ? <div className="flex min-w-0 flex-wrap gap-2">
          <ButtonLink to={path + sparepartGroupSearch(null, true)} variant="ghost">Lihat semua SKU</ButtonLink>
          {addAction}
        </div> : addAction} />
    </div>
    <VariantRegistrationResult path={path} view={view} registered={registered} isOwner={isOwner} onDismiss={() => setRegistered([])} />
    <InventoryRead read={read} label="Daftar sparepart">{([items]) => grouped
      ? <SparepartGroups groups={groups} path={path} products={sparepartProductsEnabled} />
      : kind && !group ? <Card className="management-panel"><EmptyState title={sparepartProductsEnabled ? 'Barang tidak ditemukan' : 'Jenis sparepart tidak ditemukan'} /></Card>
      : product && !group.parts.length ? <Card className="management-panel"><EmptyState title="Belum ada varian"
        description="Tambahkan varian untuk setiap merek, seri, atau spesifikasi yang berbeda."
        action={canAdd && <Button onClick={() => setCreating(view)}><Plus size={17} aria-hidden="true" />Tambah Varian</Button>} /></Card>
      : <InventoryDirectory key={view} items={group?.parts ?? items} label={group ? 'Varian' : 'Sparepart'} path={path}
      columns={columns} options={statuses} statusOf={(item) => item.master_status}
      searchPlaceholder={sparepartVariantEnabled ? 'Nama, SKU, merek, nomor part, atau kendaraan' : undefined}
      itemHref={skuHref} cardTitle={product ? (item) => variantBrandLine(item) || item.sku : group ? (item) => item.sku : undefined}
      searchValues={partSearchValues}
      cardSummary={(item) => <>
        {product && <span className="basis-full wrap-anywhere">{[item.specification, item.sku].filter(Boolean).join(' · ')}</span>}
        {!group && <span>{item.sku}</span>}<span>{priceLabel(item)}</span>{partBadge(item)}
        {item.catalog && <div className="basis-full grid gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <span>Stok {stockLabel(item)} · Rak {partRackLabel(item) ?? '—'}</span><PartStockBadge item={item} />
          </div>
          {sparepartVariantEnabled && !product && <span>{variantLabel(item)}</span>}
          {!product && (sparepartVariantEnabled || item.catalog.models.length > 0) && <span>{modelsLabel(item)}</span>}
        </div>}
      </>} />}</InventoryRead>
    {editingProduct && <ProductDialog api={api} product={editingProduct === 'new' ? null : editingProduct}
      onClose={() => setEditingProduct(null)} onSaved={(saved) => {
        setEditingProduct(null)
        read.retry()
        navigate(path + sparepartGroupSearch(saved.id))
      }} />}
    {creating === view && canAdd && <AddSparepartDialog api={api} isOwner={isOwner} path={path} view={view} source={source}
      onClose={() => setCreating(null)} onRegistered={(items) => {
        setRegistered(items)
        setCreating(null)
        read.retry()
      }} />}
  </>
}

type Option = { id: string; name: string }

/** 055: Barang menetapkan nama, kategori, dan satuan untuk semua variannya. */
function ProductDialog({ api, product, onClose, onSaved }: {
  api: InventoryApi; product: SparepartProduct | null; onClose: () => void; onSaved: (product: SparepartProduct) => void
}) {
  const [key] = useState(() => crypto.randomUUID())
  return <InventoryDialog<SparepartProduct> title={product ? 'Ubah Barang' : 'Tambah Barang'} submit={product ? 'Simpan' : 'Simpan Barang'}
    description={product ? 'Perubahan berlaku untuk semua varian. Penawaran dan nota yang sudah terbit tidak berubah.'
      : 'Isi data umum barang. Merek, seri, dan spesifikasi diisi per varian setelah barang tersimpan.'}
    onClose={onClose} onSaved={onSaved} onSave={(values, signal) => {
      const fields: ProductFields = { name: field(values, 'name'), unit: field(values, 'unit') || (product?.unit ?? ''), category: field(values, 'category') }
      return api.saveProduct(key, product, fields, signal)
    }}>
    <FormField label="Nama barang" required hint="Nama umum tanpa merek, misalnya Oli Mesin 1L atau Kampas Rem Depan.">{(props) =>
      <Input {...props} name="name" required maxLength={200} defaultValue={product?.name} autoComplete="off" />}</FormField>
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      <FormField label="Kategori" hint={workshopPartsEnabled ? 'Untuk oli dalam botol atau kemasan, isi Oli Kemasan.' : undefined}>{(props) =>
        <Input {...props} name="category" maxLength={80} defaultValue={product?.category ?? ''} />}</FormField>
      <FormField label="Satuan" required hint={product?.unitLocked
        ? 'Terkunci karena varian sudah punya stok atau transaksi. Hanya huruf besar/kecil yang dapat diubah.' : 'Contoh: pcs, botol, set, liter.'}>{(props) =>
        <Input {...props} name="unit" required maxLength={24} defaultValue={product?.unit ?? ''} />}</FormField>
    </div>
  </InventoryDialog>
}

function VariantRegistrationResult({ path, view = '', registered, isOwner, onDismiss }: {
  path: string; view?: string; registered: RegisteredVariant[]; isOwner: boolean; onDismiss: () => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  if (!registered.length) return null
  const title = `${registered.length} varian ${isOwner ? 'tersimpan' : 'diajukan'}`
  return <DialogShell open layout="popup" title={title} onDismiss={onDismiss} initialFocusRef={close}
    description={isOwner ? undefined : 'Menunggu persetujuan Owner.'}
    footer={<Button ref={close} onClick={onDismiss}>Tutup</Button>}>
    <ul className="grid min-w-0 gap-1" aria-label="SKU baru" role="list">
      {registered.map(({ id, sku, partNumber, specification, displayName }) => <li key={id} className="wrap-anywhere">
        <Link to={`${path}/${id}${view}`} onClick={onDismiss} className="inline-flex min-h-11 items-center text-action underline">{sku}</Link>
        {(displayName || partNumber || specification) && ` · ${displayName || partNumber || specification}`}
      </li>)}
    </ul>
  </DialogShell>
}

const referenceLabels = {
  brand: { label: 'Merek sparepart', none: sparepartVariantEnabled ? 'Merek belum dicatat' : 'Tanpa merek',
    add: 'Tambah merek', input: 'Nama merek', limit: 100 },
  rack: { label: 'Rak utama', none: 'Tanpa rak', add: 'Tambah rak', input: 'Kode rak', limit: 50 },
} as const

function SparepartReferenceSelect({ kind, options, value, onChange, api, prefix = '', required, onCreated }: {
  kind: SparepartReferenceKind; options: Option[]; value: string; onChange: (value: string) => void; api?: InventoryApi
  prefix?: string; required?: boolean; onCreated?: (kind: SparepartReferenceKind, item: Option) => void
}) {
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState<Option[]>([])
  const labels = referenceLabels[kind]
  const sharedRackForm = rackMasterEnabled && kind === 'rack'
  const close = () => setAdding(false)
  const saved = (reference: Option) => {
    if (onCreated) onCreated(kind, reference)
    else setAdded((items) => [...items.filter(({ id }) => id !== reference.id), reference])
    onChange(reference.id)
    close()
  }
  const available = [...options, ...added.filter(({ id }) => !options.some((option) => option.id === id))]
  return <>
    <FormField label={labels.label} required={required} labelAction={api && <Button variant="text" className="field-action" onClick={() => setAdding(true)}>
      <Plus size={16} aria-hidden="true" /> {sharedRackForm ? 'Tambah Rak Baru' : labels.add}
    </Button>}>
      {(props) => <SelectField {...props} value={value} onValueChange={onChange} required={required}
        name={required ? prefix + kind : undefined} wrapLabels={Boolean(prefix)} options={[
        ...(required ? [] : [{ value: 'none', label: labels.none }]), ...available.map(({ id, name }) => ({ value: id, label: name })),
      ]} />}
    </FormField>
    {!required && <input type="hidden" name={prefix + kind} value={value === 'none' ? '' : value} />}
    {adding && api && createPortal(sharedRackForm
      ? <RackForm api={api} onClose={close} onSaved={(rack) => saved({ id: rack.id, name: rackLabel(rack.code, rack.name) })} />
      : <InventoryDialog title={labels.add} onClose={close}
        onSave={(values, signal) => api.createPartReference(kind, field(values, 'reference'), signal)}
        onSaved={saved}>
        <FormField label={labels.input} required>{(props) => <Input {...props} name="reference" required maxLength={labels.limit} />}</FormField>
      </InventoryDialog>, document.body,
    )}
  </>
}

function ReferencePicker({ label, empty, options, selected, onChange }: {
  label: string; empty: string; options: Option[]; selected: Option[]; onChange: (items: Option[]) => void
}) {
  const remaining = options.filter((option) => !selected.some(({ id }) => id === option.id))
  return <div className="grid min-w-0 gap-2">
    {remaining.length > 0 ? <FormField label={label}>{(props) => (
      <SelectField {...props} value="" placeholder="Pilih untuk menambahkan" disabled={selected.length >= 100}
        wrapLabels={sparepartVariantBatchEnabled}
        options={remaining.map(({ id, name }) => ({ value: id, label: name }))}
        onValueChange={(id) => {
          const option = remaining.find((entry) => entry.id === id)
          if (option && selected.length < 100) onChange([...selected, option])
        }} />
    )}</FormField> : <p className="field-hint">{selected.length ? `Semua pilihan ${label.toLowerCase()} sudah dipakai.` : empty}</p>}
    {selected.length > 0 && <ul className="flex min-w-0 flex-wrap gap-2" aria-label={`${label} terpilih`}>
      {selected.map((item) => <li key={item.id} className="max-w-full">
        <Button variant="ghost" className="max-w-full text-left" aria-label={`Hapus ${item.name}`}
          onClick={() => onChange(selected.filter(({ id }) => id !== item.id))}>
          <span className="min-w-0 wrap-anywhere">{item.name}</span><X className="shrink-0" size={15} aria-hidden="true" />
        </Button>
      </li>)}
    </ul>}
  </div>
}

function fitmentsFromForm(values: FormData, ids: string[], prefix = ''): Fitment[] {
  return ids.map((id) => ({
    model_id: id, verified: values.has(`${prefix}verified-${id}`),
    year_from: Number(field(values, `${prefix}from-${id}`)) || null, year_to: Number(field(values, `${prefix}to-${id}`)) || null,
    engine_type: field(values, `${prefix}engine-${id}`) || null, vehicle_variant: field(values, `${prefix}trim-${id}`) || null,
  }))
}

function FitmentFields({ models, initial = [], prefix = '' }: { models: Option[]; initial?: Fitment[]; prefix?: string }) {
  return models.map(({ id, name }) => {
    const fitment = initial.find((entry) => entry.model_id === id)
    return <fieldset key={id} className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
      <legend className="max-w-full px-1 font-semibold wrap-anywhere">{name}</legend>
      <Verification name={`${prefix}verified-${id}`} checked={fitment?.verified} required={false}>Kesesuaian sudah diverifikasi</Verification>
      <p className="field-hint">Isi batas tahun, tipe mesin, atau varian jika kesesuaian hanya berlaku untuk sebagian model.</p>
      <div className="grid min-w-0 gap-2 min-[550px]:grid-cols-2">
        <FormField label="Tahun mulai">{(props) => <Input {...props} type="number" inputMode="numeric"
          name={`${prefix}from-${id}`} min={1900} max={2200} defaultValue={fitment?.year_from ?? ''} />}</FormField>
        <FormField label="Tahun akhir">{(props) => <Input {...props} type="number" inputMode="numeric"
          name={`${prefix}to-${id}`} min={1900} max={2200} defaultValue={fitment?.year_to ?? ''} />}</FormField>
        <FormField label="Tipe mesin">{(props) => <Input {...props} name={`${prefix}engine-${id}`} maxLength={100}
          defaultValue={fitment?.engine_type ?? ''} />}</FormField>
        <FormField label="Varian kendaraan">{(props) => <Input {...props} name={`${prefix}trim-${id}`} maxLength={100}
          defaultValue={fitment?.vehicle_variant ?? ''} />}</FormField>
      </div>
    </fieldset>
  })
}

function VariantFields({ partNumber, specification, prefix = '', required, packagedOil }: {
  partNumber?: string; specification?: string; prefix?: string; required?: boolean; packagedOil?: boolean
}) {
  return <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
    <OemField initial={partNumber} prefix={prefix} required={required && !packagedOil} />
    <FormField label="Spesifikasi sparepart" required={packagedOil} hint={packagedOil
      ? 'Isi grade dan spesifikasi. Akhiri dengan ukuran kemasan, misalnya 5W-30 API SP 1 L.'
      : 'Opsional. Catat ciri fisik varian ini. Gunakan SKU baru untuk produk fisik yang berbeda.'}>
      {(props) => <Input {...props} name={prefix + 'specification'} defaultValue={specification} maxLength={200} required={packagedOil} />}
    </FormField>
  </div>
}

function registrationFields(values: FormData, prefix: string, isOwner: boolean): PartRegistration {
  const models = values.getAll(prefix + 'modelIds').map(String)
  return {
    unit: field(values, prefix + 'unit'), method: field(values, prefix + 'method'),
    partNumber: field(values, prefix + 'partNumber'), specification: field(values, prefix + 'specification'),
    brand: field(values, prefix + 'brand') || null, rack: field(values, prefix + 'rack') || null,
    suppliers: values.getAll(prefix + 'supplierIds').map(String), models, fitments: fitmentsFromForm(values, models, prefix),
    configurationFitments: configurationFitmentsFromForm(values, prefix),
    pricing: isOwner ? priceFields(values, prefix) : null, opening: field(values, prefix + 'opening').replace(',', '.') || null,
    verified: values.has(prefix + 'verified'),
    ...(sparepartProductsEnabled && { series: field(values, prefix + 'series') }),
  }
}

function SeriesField({ initial = '', prefix = '' }: { initial?: string; prefix?: string }) {
  return <FormField label="Seri / tipe" hint="Opsional. Nama seri produk dari merek, misalnya Helix HX7 atau 8100 X-clean.">{(props) =>
    <Input {...props} name={prefix + 'series'} defaultValue={initial} maxLength={80} autoComplete="off" />}</FormField>
}

function VariantRegistrationFields({ api, isOwner, prefix, references, added, onCreated, initialCategory, packagedOil, fixedUnit }: {
  api: InventoryApi; isOwner: boolean; prefix: string; initialCategory?: string | null; packagedOil?: boolean
  /** 055: satuan ditetapkan Barang; form menampilkan identitas varian (merek, seri, spesifikasi) lebih dulu. */
  fixedUnit?: string
  references: {
    suppliers: ReturnType<typeof useRead<Awaited<ReturnType<InventoryApi['listSuppliers']>>>>
    models: ReturnType<typeof useRead<Awaited<ReturnType<InventoryApi['listVehicles']>>>>
    configurations: ReturnType<typeof useRead<VehicleConfiguration[]>>
    racks: ReturnType<typeof useRead<Awaited<ReturnType<InventoryApi['listRacks']>>>>
    brands: ReturnType<typeof useRead<Awaited<ReturnType<InventoryApi['listPartBrands']>>>>
  }
  added: Record<SparepartReferenceKind, Option[]>
  onCreated: (kind: SparepartReferenceKind, item: Option) => void
}) {
  const [method, setMethod] = useState('')
  const [suppliers, setSuppliers] = useState<Option[]>([])
  const [models, setModels] = useState<Option[]>([])
  const [rack, setRack] = useState('none')
  const [brand, setBrand] = useState(sparepartVariantBatchEnabled ? '' : 'none')
  const [opening, setOpening] = useState('')
  const referenceApi = sparepartReferencesEnabled && isOwner ? api : undefined
  const withAdded = (kind: SparepartReferenceKind, items: Option[]) =>
    [...items, ...added[kind].filter(({ id }) => !items.some((item) => item.id === id))]
  const brandSelect = <InventoryRead read={references.brands} label="Merek sparepart">{(items) =>
    <SparepartReferenceSelect kind="brand" api={referenceApi} value={brand} onChange={setBrand} options={withAdded('brand', items)}
      prefix={prefix} required={sparepartVariantBatchEnabled} onCreated={onCreated} />
  }</InventoryRead>
  const rackSelect = <InventoryRead read={references.racks} label="Rak utama">{(items) =>
    <SparepartReferenceSelect kind="rack" api={rackMasterEnabled ? api : referenceApi} value={rack} onChange={setRack}
      options={withAdded('rack', items.map(({ id, code, name }) => ({ id, name: rackLabel(code, name) })))}
      prefix={prefix} onCreated={onCreated} />
  }</InventoryRead>
  const supplierPicker = <>
    <InventoryRead read={references.suppliers} label="Supplier referensi">{(items) => <ReferencePicker label="Supplier referensi"
      empty="Belum ada supplier aktif." options={items.filter(({ active }) => active)}
      selected={suppliers} onChange={setSuppliers} />}</InventoryRead>
    {suppliers.map(({ id }) => <input key={id} type="hidden" name={prefix + 'supplierIds'} value={id} />)}
  </>
  if (fixedUnit !== undefined) return <>
    <input type="hidden" name={prefix + 'unit'} value={fixedUnit} />
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">{brandSelect}<SeriesField prefix={prefix} /></div>
    <VariantFields prefix={prefix} required packagedOil={packagedOil} />
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      <FormField label="Metode pengadaan" required>{(props) => <SelectField {...props} name={prefix + 'method'} value={method} onValueChange={setMethod}
        options={methods} required />}</FormField>
      {rackSelect}
      {isOwner && <FormField label={`Stok awal terverifikasi (${fixedUnit})`} hint="Opsional. Isi jika stok fisik sudah dihitung.">
        {(props) => <StockQuantityInput {...props} label="Stok awal terverifikasi" name={prefix + 'opening'} positive whole={packagedOil}
          value={opening} onValueChange={setOpening} />}
      </FormField>}
    </div>
    {opening && <Verification name={prefix + 'verified'}>Saya telah menghitung stok fisik awal</Verification>}
    {isOwner && <PriceInputs optionalCost prefix={prefix} />}
    {supplierPicker}
    <InventoryRead read={references.configurations} label="Konfigurasi kendaraan">{(items) =>
      <ConfigurationFitmentFields configurations={items} prefix={prefix} />}</InventoryRead>
  </>
  return <>
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      {sparepartWorkflowEnabled && !sparepartVariantBatchEnabled && <FormField label="SKU">
        {(props) => <Input {...props} value="Dibuat saat disimpan" readOnly />}
      </FormField>}
      <FormField label="Satuan" required hint={packagedOil ? 'Isi botol atau kemasan.' : undefined}>
        {(props) => <Input {...props} name={prefix + 'unit'} required maxLength={50} />}</FormField>
      <FormField label="Metode pengadaan" required>{(props) => <SelectField {...props} name={prefix + 'method'} value={method} onValueChange={setMethod}
        options={methods} required />}</FormField>
      {sparepartWorkflowEnabled && isOwner && <FormField label="Stok awal terverifikasi" hint="Opsional. Isi jika stok fisik sudah dihitung.">
        {(props) => <StockQuantityInput {...props} label="Stok awal terverifikasi" name={prefix + 'opening'} positive whole={packagedOil}
          value={opening} onValueChange={setOpening} />}
      </FormField>}
      {!sparepartWorkflowEnabled && <OemField />}
    </div>
    {opening && <Verification name={prefix + 'verified'}>Saya telah menghitung stok fisik awal</Verification>}
    {sparepartWorkflowEnabled && <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      {(referenceApi || sparepartVariantEnabled) && <InventoryRead read={references.brands} label="Merek sparepart">{(items) =>
        <SparepartReferenceSelect kind="brand" api={referenceApi} value={brand} onChange={setBrand} options={withAdded('brand', items)}
          prefix={prefix} required={sparepartVariantBatchEnabled} onCreated={onCreated} />
      }</InventoryRead>}
      <InventoryRead read={references.racks} label="Rak utama">{(items) =>
        <SparepartReferenceSelect kind="rack" api={rackMasterEnabled ? api : referenceApi} value={rack} onChange={setRack}
          options={withAdded('rack', items.map(({ id, code, name }) => ({ id, name: rackLabel(code, name) })))}
          prefix={prefix} onCreated={onCreated} />
      }</InventoryRead>
    </div>}
    {sparepartVariantEnabled && <VariantFields prefix={prefix} required={sparepartVariantBatchEnabled} packagedOil={packagedOil} />}
    {!sparepartVariantBatchEnabled && <CategoryField initial={initialCategory} />}
    <InventoryRead read={references.suppliers} label="Supplier referensi">{(items) => <ReferencePicker label="Supplier referensi"
      empty="Belum ada supplier aktif." options={items.filter(({ active }) => active)}
      selected={suppliers} onChange={setSuppliers} />}</InventoryRead>
    {suppliers.map(({ id }) => <input key={id} type="hidden" name={prefix + 'supplierIds'} value={id} />)}
    {vehicleConfigurationEnabled
      ? <InventoryRead read={references.configurations} label="Konfigurasi kendaraan">{(items) =>
        <ConfigurationFitmentFields configurations={items} prefix={prefix} />}</InventoryRead>
      : <>
        <InventoryRead read={references.models} label="Model kendaraan">{(brands) => <ReferencePicker label={sparepartVariantEnabled ? 'Model kendaraan' : 'Model kompatibel'}
          empty="Belum ada model kendaraan aktif." options={brands.flatMap((brand) => brand.models.map((model) => ({
            id: model.id, name: `${brand.name} ${model.name}`,
          })))} selected={models} onChange={setModels} />}</InventoryRead>
        {models.map(({ id }) => <input key={id} type="hidden" name={prefix + 'modelIds'} value={id} />)}
        {sparepartVariantEnabled && <FitmentFields models={models} prefix={prefix} />}
      </>}
    {sparepartWorkflowEnabled && <>
      {isOwner && <PriceInputs optionalCost prefix={prefix} />}
      {!sparepartVariantEnabled && <details className="min-w-0" onInvalidCapture={(event) => { event.currentTarget.open = true }}>
        <summary className="mb-2 min-h-11 cursor-pointer py-2 font-semibold">Detail lanjutan</summary>
        <OemField />
      </details>}
    </>}
  </>
}

function AddSparepartDialog({ api, isOwner, path, view = '', source, onClose, onRegistered }: {
  api: InventoryApi; isOwner: boolean; path: string; view?: string
  source?: Pick<Sparepart, 'name' | 'category'> & { fromGroup?: boolean; product?: Pick<SparepartProduct, 'id' | 'name' | 'unit' | 'category'> }
  onClose: () => void; onRegistered: (items: RegisteredVariant[]) => void
}) {
  const navigate = useNavigate()
  const [key] = useState(() => crypto.randomUUID())
  const [rows, setRows] = useState(() => [crypto.randomUUID()])
  const product = sparepartProductsEnabled ? source?.product : undefined
  const [categoryValue, setCategoryValue] = useState(product?.category ?? source?.category ?? '')
  const packagedOil = isPackagedOil(categoryValue)
  const focusRow = useRef<string | null>(null)
  const [added, setAdded] = useState<Record<SparepartReferenceKind, Option[]>>({ brand: [], rack: [] })
  const suppliers = useRead(api.listSuppliers)
  const { api: configurationApi } = useConfigurations()
  const models = useRead(vehicleConfigurationEnabled ? null : api.listVehicles)
  const configurations = useRead(configurationApi?.list ?? null)
  const racks = useRead(sparepartWorkflowEnabled ? api.listRacks : null)
  const brands = useRead(sparepartVariantEnabled || (sparepartReferencesEnabled && isOwner) ? api.listPartBrands : null)
  const references = { suppliers, models, configurations, racks, brands }
  const groupName = source?.fromGroup || product ? source?.name : undefined
  const title = groupName ? 'Tambah Varian' : source ? 'Tambah Varian dari Barang Ini'
    : sparepartWorkflowEnabled ? 'Tambah Sparepart' : 'Buat Draft Sparepart'
  const submit = groupName ? isOwner ? 'Simpan Varian' : 'Ajukan Varian'
    : sparepartWorkflowEnabled ? isOwner ? 'Simpan' : 'Ajukan Sparepart' : 'Simpan Draft'
  const description = product ? [`${product.name} · ${product.category ?? 'Tanpa kategori'} · Satuan ${product.unit}.`,
    isOwner ? 'Isi satu kartu untuk setiap merek, seri, atau spesifikasi.' : 'Usulan masuk ke daftar Menunggu Persetujuan Owner.'].join(' ')
    : !sparepartWorkflowEnabled ? 'Draft tersimpan tanpa harga resmi dan belum dapat digunakan dalam penawaran.'
    : isOwner ? undefined : 'Usulan masuk ke daftar Menunggu Persetujuan Owner.'
  const onCreated = (kind: SparepartReferenceKind, item: Option) =>
    setAdded((current) => ({ ...current, [kind]: [...current[kind].filter(({ id }) => id !== item.id), item] }))
  const ready = !sparepartVariantBatchEnabled || [suppliers, racks, brands, vehicleConfigurationEnabled ? configurations : models]
    .every((read) => read.result.status === 'ready')
  const prefixFor = (row: string) => `${row}-`

  return <InventoryDialog<string | RegisteredVariant[]> title={title} submit={submit}
    onClose={onClose} description={description} ready={ready} focusError={sparepartVariantBatchEnabled} onSave={(values, signal) => {
      const name = groupName ?? field(values, 'name')
      const category = field(values, 'category')
      if (product) return api.registerProductVariants(key, product.id, rows.map((row) => registrationFields(values, prefixFor(row), isOwner)), signal)
      if (sparepartVariantBatchEnabled) {
        return api.registerVariants(key, name, category, rows.map((row) => registrationFields(values, prefixFor(row), isOwner)), signal)
      }
      const entry = registrationFields(values, '', isOwner)
      const fields = { ...entry, name, category }
      return sparepartWorkflowEnabled
        ? api.registerPart(key, fields, entry.rack, entry.brand, entry.pricing, entry.opening, entry.verified, signal)
        : api.createDraft(key, fields, signal)
    }} onSaved={(result) => typeof result === 'string' ? navigate(`${path}/${result}${view}`) : onRegistered(result)}>
    {!product && <div className={sparepartVariantBatchEnabled ? 'grid min-w-0 gap-4 min-[550px]:grid-cols-2' : undefined}>
      <FormField label="Nama sparepart" required={!groupName} hint={packagedOil ? 'Isi nama seri produk. Ukuran diisi pada setiap varian.' : undefined}>{(props) => (
        <Input {...props} name="name" defaultValue={source?.name} readOnly={Boolean(groupName)} required={!groupName} maxLength={200} />
      )}</FormField>
      {sparepartVariantBatchEnabled && <CategoryField initial={source?.category} onChange={workshopPartsEnabled ? setCategoryValue : undefined} />}
    </div>}
    {sparepartVariantBatchEnabled || product ? <>
      {!product && <p className="field-hint">Tambahkan satu kartu untuk setiap produk fisik yang berbeda. Untuk barang yang sama, pilih
        {vehicleConfigurationEnabled ? ' konfigurasi yang sesuai ' : ' semua model '}pada satu kartu.</p>}
      {rows.map((row, index) => <fieldset key={row} tabIndex={-1} ref={(node) => {
        if (node && focusRow.current === row) {
          focusRow.current = null
          node.focus()
        }
      }} className="grid min-w-0 gap-4 rounded-lg border border-line p-3">
        <legend className="px-1 font-semibold">Varian {index + 1}</legend>
        <VariantRegistrationFields api={api} isOwner={isOwner} prefix={prefixFor(row)} references={references}
          added={added} onCreated={onCreated} packagedOil={packagedOil} fixedUnit={product?.unit} />
        {rows.length > 1 && <Button variant="ghost" className="justify-self-start" onClick={() => {
          focusRow.current = rows[index - 1] ?? rows[index + 1] ?? null
          setRows((current) => current.filter((entry) => entry !== row))
        }}>Hapus varian {index + 1}</Button>}
      </fieldset>)}
      <Button variant="ghost" disabled={rows.length >= sparepartBatchLimit} className="justify-self-start" onClick={() => {
        const row = crypto.randomUUID()
        focusRow.current = row
        setRows((current) => [...current, row])
      }}><Plus size={16} aria-hidden="true" />Tambah Varian</Button>
      {rows.length >= sparepartBatchLimit && <p role="status" className="field-hint">Maksimal {sparepartBatchLimit} varian per simpan.</p>}
    </> : <VariantRegistrationFields api={api} isOwner={isOwner} prefix="" references={references} initialCategory={source?.category}
      added={added} onCreated={onCreated} />}
  </InventoryDialog>
}

function CategoryField({ initial, onChange }: { initial?: string | null; onChange?: (value: string) => void }) {
  return <FormField label="Kategori" hint={workshopPartsEnabled ? 'Untuk produk oli dalam botol atau kemasan, isi Oli Kemasan.' : undefined}>{(props) => (
    <Input {...props} name="category" defaultValue={initial ?? ''} maxLength={100} onChange={(event) => onChange?.(event.target.value)} />
  )}</FormField>
}

function OemField({ initial = '', prefix = '', required }: { initial?: string; prefix?: string; required?: boolean }) {
  const hint = required ? 'Gunakan nomor part dari produk atau katalog pemasok.'
    : sparepartVariantEnabled ? 'Kosongkan jika nomor part belum diketahui.' : undefined
  return <FormField label="Nomor part / OEM" hint={hint} required={required}>
    {(props) => <Input {...props} name={prefix + 'partNumber'} defaultValue={initial} maxLength={100}
      required={required} spellCheck={false} autoCapitalize="none" />}
  </FormField>
}

function Verification({ name, children, checked = false, required = true }: {
  name: string; children: string; checked?: boolean; required?: boolean
}) {
  return <label className="flex min-h-11 items-center gap-3">
    <input type="checkbox" name={name} required={required} defaultChecked={checked} className="size-5 shrink-0 accent-action" />{children}
  </label>
}

function priceFields(values: FormData, prefix = ''): PriceFields {
  return {
    cost: parseRupiahInput(field(values, prefix + 'cost')),
    price: parseRupiahInput(field(values, prefix + 'price')) ?? '',
    free: values.has(prefix + 'free'),
  }
}

function ChangeReasonField() {
  return <FormField label="Alasan perubahan harga atau metode pengadaan" required>
    {(props) => <Input {...props} name="changeReason" required maxLength={500} />}
  </FormField>
}

function PriceInputs({ initialPrice = null, initialCost = null, optionalCost, edit, prefix = '' }: {
  initialPrice?: number | string | null; initialCost?: number | string | null; optionalCost: boolean
  edit?: { methodChanged: boolean; legacyPrice: string | null; requirePrice: boolean }
  prefix?: string
}) {
  const priceInput = typeof initialPrice === 'number' ? plainAmount.format(initialPrice) : initialPrice?.replace('.', ',') ?? ''
  const costInput = typeof initialCost === 'number' ? plainAmount.format(initialCost) : initialCost?.replace('.', ',') ?? ''
  const [price, setPrice] = useState(priceInput)
  const [cost, setCost] = useState(costInput)
  const saleCents = rupiahInputCents(price)
  const costCents = rupiahInputCents(cost)
  const profit = saleCents !== null && costCents !== null ? saleCents - costCents : null
  const margin = profit !== null && saleCents ? percentage.format(Number(profit) / Number(saleCents)) : '—'
  const costChanged = costCents !== rupiahInputCents(costInput)
  const priceChanged = saleCents !== rupiahInputCents(priceInput)
  const priceRequired = !edit || edit.requirePrice || initialPrice !== null || costChanged
  const legacyPrice = edit?.legacyPrice ?? ''
  const legacyCents = rupiahInputCents(legacyPrice)
  return <>
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      <FormField label="Harga jual (Rp)" required={priceRequired}>{(props) => (
        <RupiahInput {...props} name={prefix + 'price'} required={priceRequired} value={price} onValueChange={setPrice} />
      )}</FormField>
      <FormField label="Modal acuan (Rp)" required={!optionalCost}>{(props) => (
        <RupiahInput {...props} name={prefix + 'cost'} required={!optionalCost} value={cost} onValueChange={setCost} />
      )}</FormField>
    </div>
    {legacyCents !== null && <div>
      <p className="field-hint">Harga lama belum disahkan.</p>
      <Button variant="ghost" onClick={() => setPrice(legacyPrice.replace('.', ','))}>
        Gunakan harga lama {formatRupiahCents(legacyCents)}
      </Button>
    </div>}
    {saleCents === 0n && <Verification name={prefix + 'free'} checked={Boolean(edit && !priceChanged)}>Tetapkan barang ini sebagai gratis</Verification>}
    {sparepartWorkflowEnabled && <InventoryFields values={[
      ['Laba kotor per satuan', profit === null ? '—' : formatRupiahCents(profit)], ['Margin kotor', margin],
    ]} />}
    {edit && (priceChanged || costChanged || edit.methodChanged) && <ChangeReasonField />}
  </>
}

function PriceDialog({ api, item, pricing, onClose, onSaved }: {
  api: InventoryApi; item: Sparepart; pricing: NonNullable<SparepartDetail['ownerPricing']>; onClose: () => void; onSaved: () => void
}) {
  return <InventoryDialog title="Tetapkan Harga Resmi" onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => api.setPrices(item.id, pricing.version, priceFields(values), field(values, 'reason'), signal)}>
    <PriceInputs initialPrice={item.selling_price} initialCost={pricing.cost} optionalCost={sparepartWorkflowEnabled} />
    <FormField label="Alasan penetapan harga" required>{(props) => <Input {...props} name="reason" required maxLength={500} />}</FormField>
  </InventoryDialog>
}

function ApproveDialog({ api, item, token, onClose, onSaved }: {
  api: InventoryApi; item: SparepartDetail; token: string; onClose: () => void; onSaved: () => void
}) {
  const [key] = useState(() => crypto.randomUUID())
  return <InventoryDialog title="Setujui Sparepart" submit="Setujui dan Aktifkan" onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => api.approvePart(key, item.id, token, priceFields(values), signal)}>
    <InventoryFields values={[
      ['Sparepart', item.name], ['SKU', item.sku], ['Kategori', item.category], ['Satuan', item.unit],
      ['Metode pengadaan', methodLabel(item)], ['Rak utama', partRackLabel(item)],
      ['Supplier', item.suppliers.map(({ name }) => name).join(', ') || '—'],
      [sparepartVariantEnabled ? 'Kompatibilitas' : 'Model kompatibel', modelsLabel(item)],
      ['Nomor part / OEM', item.part_number],
    ]} />
    <PriceInputs optionalCost />
  </InventoryDialog>
}

function RejectProposalDialog({ api, item, token, onClose, onSaved }: {
  api: InventoryApi; item: SparepartDetail; token: string; onClose: () => void; onSaved: () => void
}) {
  const [key] = useState(() => crypto.randomUUID())
  return <InventoryDialog title="Tolak Pengajuan" submit="Tolak Pengajuan" onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => api.rejectPart(key, item, token, field(values, 'reason'), signal)}>
    <InventoryFields values={[[ 'Sparepart', item.name ], ['SKU', item.sku]]} />
    <FormField label="Alasan penolakan" required>
      {(props) => <Input {...props} name="reason" required maxLength={250} />}
    </FormField>
  </InventoryDialog>
}

function ProcurementDialog({ api, item, onClose, onSaved }: {
  api: InventoryApi; item: Sparepart; onClose: () => void; onSaved: () => void
}) {
  const [method, setMethod] = useState<string>(item.procurement_method ?? '')
  return <InventoryDialog title="Ubah Metode Pengadaan" onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => api.setMethod(item.id, item.procurement_method, method, field(values, 'reason'), signal)}>
    <FormField label="Metode pengadaan" required>{(props) => <SelectField {...props} name="method" options={methods} value={method}
      onValueChange={setMethod} required />}</FormField>
    <FormField label="Alasan perubahan" required>{(props) => <Input {...props} name="reason" required maxLength={500} />}</FormField>
  </InventoryDialog>
}

type ProposalEdit = 'approve' | 'metadata'

function SparepartEditDialog({ api, id, proposal, onClose, onSaved }: {
  api: InventoryApi; id: string; proposal?: ProposalEdit; onClose: () => void; onSaved: () => void
}) {
  const [requestKey] = useState(() => crypto.randomUUID())
  const { api: configurationApi } = useConfigurations()
  const reader = useCallback((signal: AbortSignal) => Promise.all([
    api.getPartEdit(id, signal), api.listSuppliers(signal),
    vehicleConfigurationEnabled ? Promise.resolve([]) : api.listVehicles(signal),
    api.listRacks(signal), configurationApi?.list(signal) ?? Promise.resolve([]),
  ]), [api, configurationApi, id])
  const read = useRead(reader)
  const item = read.result.status === 'ready' ? read.result.data[0] : null
  const reviewing = proposal === 'approve'
  const ready = item !== null && (!proposal || item.master_status === 'pending')
  return <InventoryDialog title={reviewing ? 'Setujui Sparepart' : 'Edit Sparepart'}
    submit={reviewing ? 'Setujui & Aktifkan' : undefined} ready={ready} onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => {
      if (!item) throw new Error('Data sparepart belum dimuat.')
      const stock = { counted: field(values, 'counted').replace(',', '.'), revision: item.stockRevision }
      const models = values.getAll('modelIds').map(String)
      return api.savePartEdit(requestKey, item, {
        name: String(values.get('name') ?? ''), unit: String(values.get('unit') ?? ''), method: field(values, 'method') || null,
        partNumber: String(values.get('partNumber') ?? ''), category: String(values.get('category') ?? ''),
        brandId: field(values, 'brand') || null, rackId: field(values, 'rack') || null,
        minimum: field(values, 'minimum') || item.minimum, pricing: priceFields(values), reason: field(values, 'changeReason'),
        reactivateRejected: item.master_status === 'rejected' && values.has('reactivateRejected'),
        suppliers: values.getAll('supplierIds').map(String), models,
        specification: field(values, 'specification'), fitments: fitmentsFromForm(values, models),
        ...(sparepartProductsEnabled && { series: field(values, 'series') }),
        configurationFitments: configurationFitmentsFromForm(values),
        stock: !stock.counted ? null : values.has('openingVerified') ? { ...stock, opening: true }
          : { ...stock, opening: false, reason: field(values, 'stockReason') },
      }, signal)
    }}>
    <InventoryRead read={read} label="Data edit sparepart">{([current, suppliers, vehicles, racks, configurations]) => ready ? (
      <SparepartEditFields item={current} proposal={proposal} referenceApi={sparepartReferencesEnabled ? api : undefined}
        supplierOptions={suppliers.filter(({ active }) => active)}
        configurations={configurations}
        modelOptions={vehicles.flatMap((brand) => brand.models.map((model) => ({ id: model.id, name: `${brand.name} ${model.name}` })))}
        rackOptions={racks.map(({ id, code, name }) => ({ id, name: rackLabel(code, name) }))} />
    ) : <p role="status" className="field-hint">Status pengajuan sudah berubah. Tutup dialog dan muat ulang detail.</p>}</InventoryRead>
  </InventoryDialog>
}

function SparepartEditFields({ item, proposal, referenceApi, supplierOptions, modelOptions, rackOptions, configurations }: {
  item: SparepartEdit; proposal?: ProposalEdit; referenceApi?: InventoryApi
  supplierOptions: Option[]; modelOptions: Option[]; rackOptions: Option[]
  configurations: VehicleConfiguration[]
}) {
  const [method, setMethod] = useState<string>(item.procurement_method ?? 'none')
  const [unit, setUnit] = useState(item.unit)
  const [category, setCategory] = useState(item.category ?? '')
  const packagedOil = isPackagedOil(category)
  const [suppliers, setSuppliers] = useState<Option[]>(item.suppliers.map(({ id, name, active }) => ({ id, name: active ? name : `${name} (Nonaktif)` })))
  const [models, setModels] = useState<Option[]>(item.vehicleModels.map(({ id, name, brand, active }) => ({
    id, name: `${brand} ${name}${active ? '' : ' (Nonaktif)'}`,
  })))
  const [rack, setRack] = useState(item.rackId ?? 'none')
  const [brand, setBrand] = useState(item.brandId ?? 'none')
  const [counted, setCounted] = useState('')
  const [reactivating, setReactivating] = useState(false)
  const rejected = item.master_status === 'rejected'
  const activatesOnPricing = proposal !== 'metadata' && (item.master_status === 'draft' || item.master_status === 'pending')
  const methodChanged = method !== (item.procurement_method ?? 'none')
  const minimumHasFraction = stockMillis(item.minimum) % 1000n !== 0n
  const [minimum, setMinimum] = useState(minimumHasFraction ? '' : item.minimum.split('.')[0] ?? '')
  const countedLabel = item.openingEligible ? 'Stok awal' : 'Penyesuaian stok'
  const unitHint = item.unitLockReason === 'stock' ? 'Ada saldo, mutasi, atau hasil opname. Perubahan satuan memerlukan konversi stok yang diaudit. Konversi belum tersedia.'
    : item.unitLockReason === 'transaction' ? 'Satuan sudah dipakai pada penawaran, servis, pembelian, atau tagihan.' : undefined
  const racks = item.rackId && !rackOptions.some(({ id }) => id === item.rackId)
    ? [{ id: item.rackId, name: `${partRackLabel(item) ?? 'Rak utama'} (Nonaktif)` }, ...rackOptions] : rackOptions
  return <>
    <InventoryFields values={[
      ['SKU', item.sku], ['Stok fisik', `${stockAmount(stockMillis(item.physical))} ${item.unit}`],
      ['Stok tersedia', stockLabel(item)],
    ]} />
    {sparepartProductsEnabled ? <>
      <input type="hidden" name="name" value={item.name} />
      <input type="hidden" name="category" value={item.category ?? ''} />
      <input type="hidden" name="unit" value={item.unit} />
      <InventoryFields values={[['Barang', item.name], ['Kategori', item.category ?? '—'], ['Satuan', item.unit]]} />
      <p className="field-hint">Nama barang, kategori, dan satuan berlaku untuk semua varian. Ubah lewat tombol Ubah Barang di halaman barang.</p>
    </> : <FormField label="Nama sparepart" required>{(props) => <Input {...props} name="name" required maxLength={200} defaultValue={item.name} />}</FormField>}
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      {!sparepartProductsEnabled && <>
        <CategoryField initial={item.category} onChange={setCategory} />
        <FormField label="Satuan" required hint={unitHint}>
          {(props) => <Input {...props} name="unit" required maxLength={50} value={unit} readOnly={item.unitLockReason !== null}
            onChange={(event) => setUnit(event.target.value)} />}
        </FormField>
      </>}
      <FormField label="Metode pengadaan" hint={(activatesOnPricing || reactivating) && method === 'none'
        ? 'Wajib diisi untuk mengaktifkan barang.' : undefined}>
        {(props) => <SelectField {...props} options={item.procurement_method ? methods
        : [{ value: 'none', label: 'Belum ditetapkan' }, ...methods]} value={method} onValueChange={setMethod} />}</FormField>
      <input type="hidden" name="method" value={method === 'none' ? '' : method} />
      {(!inventoryStockEnabled || item.openingEligible) && <FormField label={countedLabel}
        hint={item.openingEligible ? 'Opsional. Isi jumlah fisik untuk mencatat stok awal.'
          : 'Opsional. Isi jumlah fisik hasil hitung ulang. Barang pembelian masuk lewat alur penerimaan barang saat fitur itu tersedia.'}>
        {(props) => <StockQuantityInput {...props} label={countedLabel} name="counted" positive={item.openingEligible} whole={packagedOil}
          value={counted} onValueChange={setCounted} />}
      </FormField>}
    </div>
    {counted && <>
      <InventoryFields values={[[ 'Selisih stok', stockDifference(counted, item.physical, unit.trim()) ]]} />
      {item.openingEligible
        ? <Verification name="openingVerified">Saya telah menghitung stok fisik awal</Verification>
        : <FormField label="Alasan penyesuaian stok" required>{(props) => <Input {...props} name="stockReason" required maxLength={500} />}</FormField>}
    </>}
    <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
      <SparepartReferenceSelect kind="brand" api={referenceApi} value={brand} onChange={setBrand} options={item.brands} />
      {sparepartProductsEnabled && <SeriesField initial={item.series ?? ''} />}
      <SparepartReferenceSelect kind="rack" api={referenceApi} value={rack} onChange={setRack} options={racks} />
    </div>
    {sparepartVariantEnabled && <VariantFields partNumber={item.part_number ?? ''} specification={item.specification ?? ''} packagedOil={packagedOil} />}
    <ReferencePicker label="Supplier referensi" empty="Belum ada supplier aktif." options={supplierOptions}
      selected={suppliers} onChange={setSuppliers} />
    {suppliers.map(({ id }) => <input key={id} type="hidden" name="supplierIds" value={id} />)}
    {vehicleConfigurationEnabled
      ? <ConfigurationFitmentFields configurations={configurations} initial={item.catalog?.configurations} />
      : <>
        <ReferencePicker label={sparepartVariantEnabled ? 'Model kendaraan' : 'Model kompatibel'} empty="Belum ada model kendaraan aktif." options={modelOptions}
          selected={models} onChange={setModels} />
        {models.map(({ id }) => <input key={id} type="hidden" name="modelIds" value={id} />)}
        {sparepartVariantEnabled && <FitmentFields models={models} initial={item.vehicleModels} />}
      </>}
    {activatesOnPricing && <p className="field-hint">Barang langsung aktif saat Owner menyimpan harga resmi.</p>}
    {rejected && <div className="grid min-w-0">
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" name="reactivateRejected" checked={reactivating} className="size-5 shrink-0 accent-action"
          onChange={(event) => setReactivating(event.target.checked)} />Aktifkan kembali
      </label>
      <p className="field-hint">Centang untuk menetapkan harga resmi dan mengubah status menjadi Aktif saat disimpan.</p>
    </div>}
    {proposal === 'metadata' ? methodChanged && <ChangeReasonField /> : (
      <PriceInputs initialPrice={item.price} initialCost={item.cost} optionalCost
        edit={{ methodChanged, legacyPrice: item.legacyPrice, requirePrice: reactivating || proposal === 'approve' }} />
    )}
    <details className="min-w-0" onInvalidCapture={(event) => { event.currentTarget.open = true }}>
      <summary className="mb-2 min-h-11 cursor-pointer py-2 font-semibold">Detail lanjutan</summary>
      <div className="grid min-w-0 gap-4">
        {!sparepartVariantEnabled && <OemField initial={item.part_number ?? ''} />}
        <FormField label="Stok minimum" required={!minimumHasFraction} hint={minimumHasFraction
          ? `Saat ini ${stockAmount(stockMillis(item.minimum))}. Biarkan kosong untuk mempertahankan nilai lama, atau isi bilangan bulat.`
          : 'Isi bilangan bulat, misalnya 5.'}>
          {(props) => <StockQuantityInput {...props} label="Stok minimum" name="minimum" required={!minimumHasFraction}
            whole value={minimum} onValueChange={setMinimum} />}
        </FormField>
      </div>
    </details>
  </>
}

export function SparepartDetailPage({ path, supplierPath, id }: { path: string; supplierPath: string; id: string }) {
  const { api, isOwner } = useInventory()
  const [params] = useSearchParams()
  const view = sparepartVariantEnabled ? sparepartGroupSearch(params.get('jenis'), params.get('tampilan') === 'semua') : ''
  const reader = useCallback((signal: AbortSignal) => api.getPart(id, signal), [api, id])
  const read = useRead(reader)
  const [editor, setEditor] = useState<'price' | 'method' | 'approve' | 'edit' | 'approvePending' | 'reject' | 'opname' | 'addVariant' | null>(null)
  const [notice, setNotice] = useState('')
  const [registered, setRegistered] = useState<RegisteredVariant[]>([])
  const item = read.result.status === 'ready' ? read.result.data : null
  const canEdit = sparepartEditEnabled && isOwner && item !== null
  const canOpname = inventoryStockEnabled && canEdit
  const canDecide = sparepartRejectEnabled && canEdit && item.master_status === 'pending' && item.reviewToken !== null
  const dismiss = () => setEditor(null)
  const saved = (message: string) => { setNotice(message); dismiss(); read.retry() }

  return <>
    <DetailHeader title={item ? sparepartProductsEnabled ? sparepartDisplayName(item) : item.name : 'Detail Sparepart'} description={item?.sku}
      backTo={sparepartProductsEnabled && item?.product_id && !params.get('tampilan') ? path + sparepartGroupSearch(item.product_id) : path + view}
      backLabel={sparepartProductsEnabled && item?.product_id && !params.get('tampilan') ? `Kembali ke ${item.name}`
        : params.get('jenis') ? 'Kembali ke Jenis Sparepart' : 'Kembali ke Sparepart'}
      action={canEdit ? <div className="flex min-w-0 flex-wrap gap-2">
        {canDecide ? <>
          <Button onClick={() => setEditor('approvePending')}>Setujui &amp; Aktifkan</Button>
          <Button variant="ghost" onClick={() => setEditor('reject')}>Tolak Pengajuan</Button>
        </> : <Button onClick={() => setEditor('edit')}>Edit Sparepart</Button>}
        {canOpname && <Button variant="ghost" aria-haspopup="dialog" onClick={() => setEditor('opname')}>Stok Opname</Button>}
        {sparepartVariantBatchEnabled && <Button variant="ghost" aria-haspopup="dialog" onClick={() => setEditor('addVariant')}>
          {sparepartProductsEnabled ? 'Tambah Varian Lain' : 'Tambah Varian dari Barang Ini'}
        </Button>}
      </div>
        : item?.reviewToken && <Button onClick={() => setEditor('approve')}>Tinjau Usulan</Button>} />
    <p role="status" className={notice ? 'field-hint pb-3' : 'sr-only'}>{notice}</p>
    <VariantRegistrationResult path={path} registered={registered} isOwner={isOwner} onDismiss={() => setRegistered([])} />
    <InventoryRead read={read} label="Detail sparepart">{(current) => {
      const pricing = current.ownerPricing
      const canPrice = current.master_status === 'active' || current.master_status === 'inactive'
      return <div className="grid min-w-0 gap-4">
        <DetailSection title="Identitas sparepart" action={canDecide
          ? <Button variant="ghost" onClick={() => setEditor('edit')}>Edit Sparepart</Button>
          : isOwner && !canEdit && <Button variant="ghost" onClick={() => setEditor('method')}>Ubah Metode Pengadaan</Button>}>
          <InventoryFields values={sparepartProductsEnabled ? [
            ['Barang', current.product_id ? <Link className="text-action underline" to={path + sparepartGroupSearch(current.product_id)}>{current.name}</Link> : current.name],
            ['Status', partBadge(current)],
            ['Merek', current.brand ?? 'Belum dicatat'], ['Seri / tipe', current.series ?? '—'],
            ['Spesifikasi', current.specification ?? '—'], ['Nomor part / OEM', current.part_number ?? 'Belum dicatat'],
            ['Kategori', current.category ?? '—'], ['Satuan', current.unit], ['Metode pengadaan', methodLabel(current)],
            ...(current.catalog ? [['Stok tersedia', stockLabel(current)], ['Rak utama', partRackLabel(current)]] as [string, string | null][] : []),
            ['Nama di dokumen', sparepartDisplayName(current)],
          ] : [
            ['Status', partBadge(current)], ['Metode pengadaan', methodLabel(current)],
            ['Nomor part / OEM', current.part_number ?? (sparepartVariantEnabled ? 'Belum dicatat' : null)],
            ['Merek sparepart', current.brand ?? (sparepartVariantEnabled ? 'Belum dicatat' : null)],
            ...(sparepartVariantEnabled ? [['Spesifikasi sparepart', current.specification]] as [string, string | null][] : []),
            ['Kategori', current.category], ['Satuan', current.unit],
            ...(current.catalog ? [['Stok tersedia', stockLabel(current)], ['Rak utama', partRackLabel(current)]] as [string, string | null][] : []),
          ]} />
        </DetailSection>
        <DetailSection title="Harga" action={canPrice && pricing && !canEdit && <Button variant="ghost" onClick={() => setEditor('price')}>
          Tetapkan Harga Resmi
        </Button>}>
          <InventoryFields values={[
            ['Harga jual resmi', priceLabel(current)],
            ...(pricing ? [
              ['Modal acuan', pricing.cost === null ? 'Belum ditetapkan' : formatRupiah(pricing.cost)],
              [sparepartWorkflowEnabled ? 'Laba kotor per satuan' : 'Margin per satuan', pricing.margin === null ? '—' : formatRupiah(pricing.margin)],
              ...(sparepartWorkflowEnabled ? [['Margin kotor', pricing.margin === null || !current.selling_price
                ? '—' : percentage.format(pricing.margin / current.selling_price)]] : []),
            ] as [string, string][] : []),
          ]} />
        </DetailSection>
        <DetailSection title="Supplier dan kompatibilitas">
          <InventoryFields values={[
            ['Supplier referensi', current.suppliers.length > 0 ? <ul className="grid gap-2">{current.suppliers.map((supplier) => (
              <li key={supplier.id}><Link className="text-action underline" to={`${supplierPath}/${supplier.id}`}>{supplier.name}</Link>
                {!supplier.active && ' (Nonaktif)'}</li>
            ))}</ul> : '—'],
            [sparepartVariantEnabled ? 'Kompatibilitas' : 'Model kompatibel', vehicleConfigurationEnabled
              ? <SparepartCompatibility item={current} inventory={api} onMapped={() => saved('Catatan lama berhasil dipetakan.')}
                onUniversal={(on) => saved(on ? 'Ditandai berlaku untuk semua kendaraan.' : 'Penanda semua kendaraan dimatikan.')} />
              : current.vehicleModels.length > 0 ? <ul className="grid gap-2">{current.vehicleModels.map((model) => (
                <li key={model.id}>{sparepartVariantEnabled ? fitmentLabel(model)
                  : model.brand + ' ' + model.name + (model.active ? '' : ' (Nonaktif)')}</li>
              ))}</ul> : sparepartVariantEnabled ? 'Kompatibilitas belum dicatat' : '—'],
          ]} />
        </DetailSection>
        {editor === 'price' && canPrice && pricing && <PriceDialog api={api} item={current} pricing={pricing} onClose={dismiss}
          onSaved={() => saved('Harga resmi tersimpan.')} />}
        {editor === 'method' && isOwner && <ProcurementDialog api={api} item={current} onClose={dismiss}
          onSaved={() => saved('Metode pengadaan tersimpan.')} />}
        {editor === 'approve' && current.reviewToken && <ApproveDialog api={api} item={current} token={current.reviewToken} onClose={dismiss}
          onSaved={() => saved('Usulan disetujui. Sparepart aktif.')} />}
        {editor === 'reject' && canDecide && current.reviewToken && <RejectProposalDialog api={api} item={current}
          token={current.reviewToken} onClose={dismiss} onSaved={() => saved('Pengajuan sparepart ditolak.')} />}
        {editor === 'opname' && canOpname && <StockOpnameDialog api={api} id={current.id}
          onClose={dismiss} onSaved={(movement) => saved(opnameConfirmation(movement))} />}
        {editor === 'addVariant' && canEdit && <AddSparepartDialog api={api} isOwner={isOwner} path={path}
          source={sparepartProductsEnabled && current.product_id ? { name: current.name, category: current.category,
            product: { id: current.product_id, name: current.name, unit: current.unit, category: current.category } } : current}
          onClose={dismiss} onRegistered={(items) => { setRegistered(items); dismiss() }} />}
        {((editor === 'edit' && canEdit) || (editor === 'approvePending' && canDecide)) && (
          <SparepartEditDialog key={current.id} api={api} id={current.id} onClose={dismiss}
            proposal={editor === 'approvePending' ? 'approve' : canDecide ? 'metadata' : undefined}
            onSaved={() => saved(editor === 'approvePending' ? 'Usulan disetujui. Sparepart aktif.' : 'Perubahan sparepart tersimpan.')} />
        )}
      </div>
    }}</InventoryRead>
  </>
}
