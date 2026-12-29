import { useCallback, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { sparepartMasterPath } from '../../app/navigation'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, ButtonLink, Card, StatusBadge } from '../../shared/ui/primitives'
import { rackLabel, useInventory } from '../inventory-master/inventoryApi'
import type { InventoryApi, Sparepart, StockCursor, StockDetail, StockMovement } from '../inventory-master/inventoryApi'
import { InventoryDirectory, InventoryFields, InventoryRead, PartCodes } from '../inventory-master/InventoryUi'
import { fitmentLabel, variantLabel } from '../inventory-master/sparepartVariant'
import { procurementForPart } from '../procurement/procurementPrefill'
import { useRead } from '../pkb/useRead'
import { opnameConfirmation, StockOpnameDialog } from './StockOpnameDialog'
import { stockAmount, stockMillis } from './StockQuantityInput'
import { sparepartTitle } from '../inventory-master/sparepartProducts'

type Catalog = NonNullable<Sparepart['catalog']>
type StockItem = Sparepart & { catalog: Catalog }

const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })
const availabilityOptions = [{ value: 'available', label: 'Tersedia' }, { value: 'empty', label: 'Habis' }]
const movementLabels: Record<string, string> = {
  opening_stock: 'Stok awal', opname_adjustment: 'Penyesuaian opname', purchase_in: 'Pembelian masuk',
  service_out: 'Keluar untuk servis', cash_sale_out: 'Keluar untuk penjualan',
  return_in: 'Retur masuk', purchase_return_out: 'Retur pembelian',
}
const sourceLabels: Record<string, string> = {
  spareparts: 'Master Sparepart', stock_opname_lines: 'Stok Opname',
  purchase_lines: 'Pembelian', invoice_lines: 'Tagihan', goods_receipt_lines: 'Penerimaan Barang',
}

function location({ rack, rackName }: Catalog) {
  return rack === null ? null : rackLabel(rack, rackName)
}

function compatibleModels({ models }: Catalog) {
  return models.map((model) => fitmentLabel(model))
}

function availability(available: number) {
  return available > 0 ? 'available' : 'empty'
}

function AvailabilityBadge({ available }: { available: number }) {
  return available > 0 ? <StatusBadge tone="green">Tersedia</StatusBadge> : <StatusBadge tone="red">Habis</StatusBadge>
}

function listQuantity(item: StockItem) {
  // The catalog balance represents both quantities until reservation is implemented.
  return `${quantity.format(item.catalog.available)} ${item.unit.trim()}`
}

function filterOptions(values: Map<string, string>, all: string, empty: string, hasEmpty: boolean) {
  return [{ value: 'all', label: all },
    ...[...values].map(([value, label]) => ({ value: `value:${value}`, label }))
      .sort((left, right) => left.label.localeCompare(right.label, 'id-ID')),
    ...(hasEmpty ? [{ value: 'none', label: empty }] : []),
  ]
}

function filterValue(value: string | null) {
  return value ? `value:${value}` : 'none'
}

/** Aturan sama dengan kartu Beranda dan notifikasi 058: minimum diisi dan stok sudah di batasnya. */
const isLow = ({ minimumStock, catalog }: StockItem) => minimumStock !== null && minimumStock > 0 && catalog.available <= minimumStock

function StockDirectory({ path, items: allItems }: { path: string; items: StockItem[] }) {
  const [params, setParams] = useSearchParams()
  const onlyLow = params.get('stok') === 'menipis'
  const items = onlyLow ? allItems.filter(isLow) : allItems
  const categories = new Map<string, string>()
  const racks = new Map<string, string>()
  for (const { category, catalog } of items) {
    if (category) categories.set(category, category)
    if (catalog.rack !== null) racks.set(catalog.rack, rackLabel(catalog.rack, catalog.rackName))
  }

  const columns: DataColumn<StockItem>[] = [
    { key: 'item', label: 'Sparepart / SKU', rowHeader: true, width: '27%', render: (item) => <>
      <Link className="management-row-link whitespace-normal wrap-anywhere" to={`${path}/${item.id}`}>{sparepartTitle(item)}</Link>
      <div className="subheading text-sm wrap-anywhere">{item.sku}</div>
      <div className="subheading text-xs wrap-anywhere">{variantLabel(item)}</div>
    </> },
    { key: 'physical', label: 'Stok fisik', width: '13%', render: (item) => <span className="wrap-anywhere">{listQuantity(item)}</span> },
    { key: 'available', label: 'Stok tersedia', width: '17%', render: (item) => <div className="grid justify-items-start gap-1 wrap-anywhere">
      <span>{listQuantity(item)}</span><AvailabilityBadge available={item.catalog.available} />
    </div> },
    { key: 'rack', label: 'Rak utama', width: '17%', render: ({ catalog }) => <span className="wrap-anywhere">{location(catalog) ?? '—'}</span> },
    { key: 'models', label: 'Kompatibilitas',
      render: ({ catalog }) => <span className="wrap-anywhere">{compatibleModels(catalog).join(', ') || '—'}</span> },
  ]

  return <>
    {onlyLow && <div className="stock-low-filter"><StatusBadge tone="amber">Hanya stok menipis · {items.length.toLocaleString('id-ID')} barang</StatusBadge>
      <Button variant="ghost" onClick={() => setParams({}, { replace: true })}>Tampilkan semua</Button></div>}
    <InventoryDirectory items={items} path={path} label="Stok barang" columns={columns}
    searchPlaceholder="Nama, SKU, rak, atau kendaraan" statusLabel="Ketersediaan" allStatusLabel="Semua stok"
    options={availabilityOptions} statusOf={(item) => availability(item.catalog.available)}
    filters={[
      { label: 'Kategori', options: filterOptions(categories, 'Semua kategori', 'Tanpa kategori', items.some(({ category }) => !category)),
        matches: (item, value) => filterValue(item.category) === value },
      { label: 'Rak', options: filterOptions(racks, 'Semua rak', 'Tanpa rak', items.some(({ catalog }) => catalog.rack === null)),
        matches: (item, value) => filterValue(item.catalog.rack) === value },
    ]}
    searchValues={(item) => [item.name, item.sku, item.brand, item.part_number, item.specification, item.catalog.rack,
      item.catalog.rackName, ...compatibleModels(item.catalog)]}
    cardSummary={(item) => <>
      <span><PartCodes item={item} /></span><AvailabilityBadge available={item.catalog.available} />
      <span className="basis-full">{variantLabel(item)}</span>
      <span className="basis-full">Fisik {listQuantity(item)} · Tersedia {listQuantity(item)}</span>
      <span className="basis-full">Rak {location(item.catalog) ?? '—'}</span>
      <span className="basis-full">{compatibleModels(item.catalog).join(', ') || 'Kompatibilitas belum dicatat'}</span>
    </>} />
  </>
}

function movementLabel(labels: Record<string, string>, value: string, fallback: string) {
  return Object.hasOwn(labels, value) ? labels[value] : fallback
}

function MovementList({ items, unit }: { items: StockMovement[]; unit: string }) {
  if (!items.length) return <EmptyState title="Belum ada mutasi stok" />
  return <ul className="divided-list" aria-label="Daftar mutasi stok" role="list">
    {items.map((movement) => {
      const delta = stockMillis(movement.delta)
      const source = movementLabel(sourceLabels, movement.source, 'Referensi')
      return <li key={movement.id} className="min-w-0 wrap-anywhere">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <strong>{movementLabel(movementLabels, movement.type, 'Mutasi stok')}</strong>
          <strong className="tabular-nums">{delta < 0n ? '−' : '+'}{stockAmount(delta)} {unit}</strong>
        </div>
        <InventoryFields values={[
          ['Waktu', <time dateTime={movement.createdAt}>{formatWorkshopTimestamp(movement.createdAt)}</time>],
          ['Dicatat oleh', movement.actor ?? 'Aktor tidak tersedia'],
          ['Saldo sebelum', `${stockAmount(stockMillis(movement.before))} ${unit}`],
          ['Saldo sesudah', `${stockAmount(stockMillis(movement.after))} ${unit}`],
          ['Alasan', movement.reason],
          ['Referensi sumber', `${source} · ${movement.sourceNumber ?? movement.sourceId}`],
        ]} />
      </li>
    })}
  </ul>
}

function StockHistory({ item, api }: { item: StockDetail; api: InventoryApi }) {
  const [cursors, setCursors] = useState<StockCursor[]>([])
  const focus = useRef<HTMLDivElement>(null)
  const cursor = cursors.at(-1)
  const reader = useCallback((signal: AbortSignal) => api.getStockDetail(item.id, signal, cursor), [api, item.id, cursor])
  const read = useRead(cursor ? reader : null)
  const page = (current: StockDetail | null) => current ? <>
    <MovementList items={current.movements} unit={item.unit.trim()} />
    {(cursors.length > 0 || current.next) && <div className="mt-3 flex flex-wrap gap-2">
      {cursors.length > 0 && <Button variant="ghost" onClick={() => {
        setCursors(cursors.slice(0, -1))
        focus.current?.focus()
      }}>Mutasi lebih baru</Button>}
      {current.next && <Button variant="ghost" onClick={() => {
        if (!current.next) return
        setCursors([...cursors, current.next])
        focus.current?.focus()
      }}>Mutasi lebih lama</Button>}
    </div>}
  </> : <EmptyState title="Sparepart tidak ditemukan" />

  return <DetailSection title="Riwayat mutasi stok">
    <div ref={focus} tabIndex={-1} role="group" aria-label="Mutasi stok">
      {cursor ? <InventoryRead read={read} label="Mutasi stok">{page}</InventoryRead> : page(item)}
    </div>
  </DetailSection>
}

function StockDetailPage({ path, id }: { path: string; id: string }) {
  const { api, isOwner } = useInventory()
  const reader = useCallback((signal: AbortSignal) => api.getStockDetail(id, signal), [api, id])
  const read = useRead(reader)
  const [opname, setOpname] = useState(false)
  const [notice, setNotice] = useState('')
  const item = read.result.status === 'ready' ? read.result.data : null
  const master = `${sparepartMasterPath}/${id}`
  return <>
    <DetailHeader title={item?.name ?? 'Detail Stok Barang'} description={item?.sku}
      backTo={path} backLabel="Kembali ke Stok Barang"
      action={isOwner && item && <Button aria-haspopup="dialog" onClick={() => { setNotice(''); setOpname(true) }}>Stok Opname</Button>} />
    <p role="status" className={notice ? 'notice' : 'sr-only'}>{notice}</p>
    <InventoryRead read={read} label="Detail stok barang">{(current) => {
      if (!current) return <Card><EmptyState title="Sparepart tidak ditemukan" /></Card>
      const { catalog, physical, unit } = current
      const balance = `${stockAmount(stockMillis(physical))} ${unit.trim()}`
      return <div className="grid min-w-0 gap-4">
        <DetailSection title="Persediaan">
          <InventoryFields values={[
            ['Stok fisik', balance], ['Stok tersedia', balance],
            ['Rak utama', location(catalog)], ['Ketersediaan', <AvailabilityBadge available={catalog.available} />],
            ['Kategori', current.category],
            ...([['Varian sparepart', variantLabel(current)]] as [string, string][]),
            ['Kompatibilitas', compatibleModels(catalog).join(', ') || null],
          ]} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link className="inline-flex min-h-11 items-center text-action underline" to={master}>Lihat Master Sparepart</Link>
            {(catalog.available <= 0) && <ButtonLink variant="ghost" to={procurementForPart(id, '1')}>
              Ajukan pembelian SKU ini
            </ButtonLink>}
          </div>
        </DetailSection>
        <StockHistory item={current} api={api} />
      </div>
    }}</InventoryRead>
    {opname && isOwner && <StockOpnameDialog api={api} id={id} onClose={() => setOpname(false)}
      onSaved={(movement) => { setNotice(opnameConfirmation(movement)); setOpname(false); read.retry() }} />}
  </>
}

function PkbStockReviews({ api, path }: { api: InventoryApi; path: string }) {
  const read = useRead(api.pkbStockReviews)
  const line = (item: { partId: string; sku: string; name: string; pkbId: string; pkbNumber: string; at: string; actor: string | null }, amount: string) => <>
    <Link className="inline-flex min-h-11 items-center font-semibold text-action underline" to={`${path}/${item.partId}`}>{item.sku} · {item.name}</Link>
    <p>{amount}</p>
    <p className="field-hint"><Link className="inline-flex min-h-11 items-center text-action underline" to={`/servis/${item.pkbId}`}>{item.pkbNumber}</Link>
      {` · ${formatWorkshopTimestamp(item.at)}${item.actor ? ` · ${item.actor}` : ''}`}</p>
  </>
  return <InventoryRead read={read} label="Stok dari PKB">{({ uncounted, counted }) => <>
    {uncounted.length > 0 && <details className="mb-3 min-w-0 rounded-lg border border-line px-3">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Belum diopname dari PKB ({uncounted.length})</summary>
      <p className="field-hint">Barang ini terpakai tanpa memotong stok. Lakukan Stok Opname dengan jumlah yang tersisa sekarang.</p>
      <ul className="divided-list" aria-label="Belum diopname dari PKB">{uncounted.map((item) => <li key={item.id} className="min-w-0 wrap-anywhere">
        {line(item, `Terpakai ${stockAmount(stockMillis(item.qty))} ${item.unit}`)}</li>)}</ul>
    </details>}
    {counted.length > 0 && <details className="mb-3 min-w-0 rounded-lg border border-line px-3">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Stok fisik diisi dari PKB ({counted.length})</summary>
      <ul className="divided-list" aria-label="Stok fisik diisi dari PKB">{counted.map((item) => <li key={item.id} className="min-w-0 wrap-anywhere">
        {line(item, `Sistem ${stockAmount(stockMillis(item.before))} → dihitung ${stockAmount(stockMillis(item.counted))} ${item.unit}`)}</li>)}</ul>
    </details>}
  </>}</InventoryRead>
}

function StockDirectoryPage({ path }: { path: string }) {
  const { api, isOwner } = useInventory()
  const read = useRead(api.listParts)
  return <>
    <PageHeader title="Stok Barang" />
    {isOwner && <PkbStockReviews api={api} path={path} />}
    <InventoryRead read={read} label="Stok barang">
      {(items) => <StockDirectory path={path} items={items.filter((item): item is StockItem => item.catalog !== null)} />}
    </InventoryRead>
  </>
}

export default function StockPage({ path, id }: { path: string; id?: string }) {
  return id ? <StockDetailPage path={path} id={id} /> : <StockDirectoryPage path={path} />
}
