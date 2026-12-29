import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { masterPath, sparepartMasterPath } from '../../app/navigation'
import { formatPlainDate } from '../../shared/plainDate'
import { formatRupiah } from '../../shared/rupiah'
import { EmptyState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, Pagination } from '../../shared/ui/management'
import { ButtonLink, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { InventoryRead } from '../inventory-master/InventoryUi'
import { useRead } from '../pkb/useRead'
import { priceListImportPath, usePriceList } from './priceListApi'
import { AddToMaster } from './PriceListPicker'
import type { PriceListItem } from './priceListApi'

const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })

function History({ id }: { id: string }) {
  const { api } = usePriceList()
  const [open, setOpen] = useState(false)
  const reader = useCallback((signal: AbortSignal) => api.history(id, signal), [api, id])
  const read = useRead(open ? reader : null)
  return <details className="min-w-0" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Riwayat harga acuan</summary>
    {open && <InventoryRead read={read} label="Riwayat harga acuan">{(rows) => <ul className="grid min-w-0 gap-2">
      {rows.map((row) => <li key={row.id} className="grid min-w-0 gap-1 border-t border-line pt-2 text-sm wrap-anywhere">
        <span>{row.oldPrice === null ? formatRupiah(row.price) : `${formatRupiah(row.oldPrice)} → ${formatRupiah(row.price)}`}</span>
        <span className="field-hint">{formatPlainDate(row.priceDate)} · {row.fileName}</span>
      </li>)}
    </ul>}</InventoryRead>}
  </details>
}

function Item({ item, onAdded }: { item: PriceListItem; onAdded: () => void }) {
  return <li className="grid min-w-0 gap-1 border-t border-line p-4 wrap-anywhere">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <strong className="text-lg">{item.partNumber}</strong>
      <strong>{formatRupiah(item.price)}</strong>
    </div>
    <span>{item.name}</span>
    <span className="subheading text-sm">{[item.brand, item.category, item.fitment, item.references && `Ref. ${item.references}`].filter(Boolean).join(' · ')}</span>
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      {item.master ? <Link className="text-action underline" to={`${sparepartMasterPath}/${item.master.id}`}>
        {item.master.sku} · Stok {quantity.format(item.master.stock)} {item.master.unit}</Link>
        : <span className="subheading">Stok 0 · belum ada di master</span>}
      {item.replaced && <StatusBadge>Nomor sudah diganti</StatusBadge>}
    </div>
    {!item.master && <AddToMaster item={item} onAdded={onAdded} />}
    <History id={item.id} />
  </li>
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
            <ul aria-label="Daftar harga pemasok">{items.map((item) => <Item key={item.id} item={item} onAdded={read.retry} />)}</ul>
            {total > 20 && <Pagination count={items.length} limit={20} offset={offset} total={total} maxOffset={total - 1}
              onChange={(next) => { setOffset(next); results.current?.focus() }} />}
          </>}</InventoryRead>
      </section>
    </Card>
  </>
}
