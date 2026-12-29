import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { masterPath, sparepartMasterPath } from '../../app/navigation'
import { formatPlainDate } from '../../shared/plainDate'
import { formatRupiah } from '../../shared/rupiah'
import { EmptyState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { ButtonLink, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { InventoryFields, InventoryRead } from '../inventory-master/InventoryUi'
import { useRead } from '../pkb/useRead'
import { priceListImportPath, usePriceList } from './priceListApi'
import { AddToMaster } from './PriceListPicker'
import type { PriceListItem } from './priceListApi'

const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })

type Selection = { id: string; mode: 'detail' | 'add' }

function History({ id }: { id: string }) {
  const { api } = usePriceList()
  const reader = useCallback((signal: AbortSignal) => api.history(id, signal), [api, id])
  const read = useRead(reader)
  return <InventoryRead read={read} label="Riwayat harga acuan">{(rows) => <ul aria-label="Riwayat harga acuan" className="grid min-w-0 gap-1 text-sm">
    {rows.map((row) => <li key={row.id} className="wrap-anywhere">
      {row.oldPrice === null ? formatRupiah(row.price) : `${formatRupiah(row.oldPrice)} → ${formatRupiah(row.price)}`}
      <span className="field-hint"> · {formatPlainDate(row.priceDate)} · {row.fileName}</span>
    </li>)}
  </ul>}</InventoryRead>
}

function PriceListTable({ items, onAdded }: { items: PriceListItem[]; onAdded: () => void }) {
  const [selected, setSelected] = useState<Selection | null>(null)
  const item = items.find(({ id }) => id === selected?.id)
  const toggle = (id: string, mode: Selection['mode']) => setSelected((current) => current?.id === id && current.mode === mode ? null : { id, mode })
  const part = (row: PriceListItem) => <button type="button" className="price-list-part" aria-label={`Detail ${row.partNumber}`}
    aria-expanded={selected?.id === row.id && selected.mode === 'detail'} onClick={() => toggle(row.id, 'detail')}>{row.partNumber}</button>
  const stock = (row: PriceListItem) => row.master
    ? <Link className="price-list-action" to={`${sparepartMasterPath}/${row.master.id}`}>{row.master.sku} · Stok {quantity.format(row.master.stock)} {row.master.unit}</Link>
    : <button type="button" className="price-list-action" aria-label={`Masukkan ${row.partNumber} ke Master`}
      aria-expanded={selected?.id === row.id && selected.mode === 'add'} onClick={() => toggle(row.id, 'add')}>Masukkan ke Master</button>
  const columns: DataColumn<PriceListItem>[] = [
    { key: 'part', label: 'Part number', rowHeader: true, width: '18%', render: (row) => <>{part(row)}{row.replaced && <StatusBadge>Nomor sudah diganti</StatusBadge>}</> },
    { key: 'name', label: 'Nama barang', width: '25%', render: (row) => row.name },
    { key: 'brand', label: 'Merek', width: '10%', render: (row) => row.brand },
    { key: 'fitment', label: 'Cocok untuk', width: '16%', render: (row) => <span className="line-clamp-2">{row.fitment ?? '—'}</span> },
    { key: 'price', label: 'Harga acuan', width: '14%', render: (row) => <strong className="whitespace-nowrap">{formatRupiah(row.price)}</strong> },
    { key: 'stock', label: 'Sparepart DJM', width: '17%', render: stock },
  ]
  const panel = item && selected && <div className="price-list-panel">
    {selected.mode === 'add' ? <AddToMaster item={item} onAdded={onAdded} onClose={() => setSelected(null)} /> : <>
      <InventoryFields values={[['Kategori', item.category], ['Nomor referensi', item.references], ['Cocok untuk', item.fitment], ['Harga berlaku', formatPlainDate(item.priceDate)]]} />
      <History id={item.id} />
    </>}
  </div>
  return <div className="price-list">
    <ResponsiveDataList label="Daftar harga pemasok" rows={items} columns={columns}
      expanded={selected && panel ? { id: selected.id, render: () => panel } : undefined}
      renderCard={(row) => <div className="price-list-row">
        {part(row)}<strong className="whitespace-nowrap">{formatRupiah(row.price)}</strong>
        <span>{row.name} · {row.brand}{row.replaced && ' · Nomor sudah diganti'}</span>{stock(row)}
      </div>} />
  </div>
}

export function PriceListPage() {
  const { api, isOwner } = usePriceList()
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const results = useRef<HTMLElement>(null)
  const reader = useCallback((signal: AbortSignal) => api.search(query.trim(), offset, signal), [api, query, offset])
  const read = useRead(reader, 300)
  return <>
    <DetailHeader title="Daftar Harga Pemasok" description="Harga acuan dari Excel pemasok. Harga modal dan harga jual tetap ditetapkan Owner."
      backTo={masterPath} backLabel="Kembali ke Master Data" action={isOwner ? <ButtonLink to={priceListImportPath}>Import Excel</ButtonLink> : undefined} />
    <Card className="management-panel min-w-0">
      <search><DataToolbar>
        <FormField label="Cari part number atau nama">{(props) => <Input {...props} type="search" autoComplete="off" maxLength={100} value={query}
          placeholder="Contoh: 51720-02000" onChange={(event) => { setQuery(event.target.value); setOffset(0) }} />}</FormField>
      </DataToolbar></search>
      <section ref={results} tabIndex={-1} aria-label="Hasil daftar harga">
        <InventoryRead read={read} label="Daftar harga">{({ total, items }) => total === 0
          ? <EmptyState title={query.trim() ? 'Barang tidak ditemukan' : 'Belum ada daftar harga'}
            description={query.trim() ? 'Periksa part number atau coba sebagian namanya.' : 'Owner dapat mengimport Excel dari pemasok.'} />
          : <>
            <PriceListTable items={items} onAdded={read.retry} />
            {total > 20 && <Pagination count={items.length} limit={20} offset={offset} total={total} maxOffset={total - 1}
              onChange={(next) => { setOffset(next); results.current?.focus() }} />}
          </>}</InventoryRead>
      </section>
    </Card>
  </>
}
