import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Package } from 'lucide-react'
import { formatRupiah } from '../../shared/rupiah'
import { EmptyState } from '../../shared/ui/feedback'
import { ModuleCard, Pagination } from '../../shared/ui/management'
import { Button } from '../../shared/ui/primitives'
import type { Sparepart } from './inventoryApi'
import { variantBrandLine } from './sparepartProducts'
import type { SparepartProduct } from './sparepartProducts'

const pageSize = 20
const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })
export type SparepartGroup = { key: string; name: string; parts: Sparepart[]; product?: SparepartProduct }

/** 055: satu kelompok per Barang (termasuk Barang yang belum punya varian), urut nama. */
export function groupByProduct(products: SparepartProduct[], parts: Sparepart[]): SparepartGroup[] {
  const groups = new Map<string, SparepartGroup>(products.map((product) =>
    [product.id, { key: product.id, name: product.name, parts: [], product }]))
  for (const part of parts) {
    const group = part.product_id ? groups.get(part.product_id) : undefined
    if (group) group.parts.push(part)
  }
  const label = (part: Sparepart) => [variantBrandLine(part), part.specification].join(' ')
  for (const group of groups.values()) group.parts.sort((a, b) => label(a).localeCompare(label(b), 'id-ID'))
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'id-ID'))
}

function priceRange(parts: Sparepart[]) {
  const prices = parts.map(({ selling_price: price }) => price).filter((price): price is number => price !== null)
  if (!prices.length) return 'Belum ada harga'
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  return low === high ? formatRupiah(low) : `${formatRupiah(low)} – ${formatRupiah(high)}`
}

function ProductCard({ group, to }: { group: SparepartGroup; to: string }) {
  const { product, parts } = group
  const unit = product?.unit ?? parts[0]?.unit ?? ''
  const stocked = parts.filter(({ catalog }) => catalog)
  const stock = stocked.reduce((total, { catalog }) => total + (catalog?.available ?? 0), 0)
  const brands = [...new Set(parts.map(({ brand }) => brand).filter(Boolean))]
  const pending = parts.filter(({ master_status: status }) => status === 'pending').length
  return <Link to={to} className="card module-card product-card">
    <div className="module-card-top">
      <span className="management-icon"><Package size={22} aria-hidden="true" /></span>
      <ArrowRight className="module-arrow" size={18} aria-hidden="true" />
    </div>
    <h2>{group.name}</h2>
    <p className="subheading">{[product?.category ?? parts[0]?.category, unit && `Satuan ${unit}`].filter(Boolean).join(' · ') || 'Kategori belum diisi'}</p>
    <dl className="product-card-stats">
      <div><dt>Varian</dt><dd>{parts.length}</dd></div>
      <div><dt>Stok</dt><dd>{stocked.length ? `${quantity.format(stock)} ${unit}` : '—'}</dd></div>
      <div className="product-card-price"><dt>Harga jual</dt><dd>{priceRange(parts)}</dd></div>
    </dl>
    {(brands.length > 0 || pending > 0) && <p className="product-card-brands">
      {brands.slice(0, 4).join(' · ')}{brands.length > 4 && ` +${brands.length - 4}`}
      {pending > 0 && <span className="status-badge status-badge--amber">{pending} menunggu ACC</span>}
    </p>}
  </Link>
}

export function groupSpareparts(parts: Sparepart[]) {
  const groups = new Map<string, SparepartGroup>()
  for (const part of parts) {
    const name = part.name.trim().replace(/\s+/g, ' ') || 'Nama belum dicatat'
    const key = name.toLocaleLowerCase('id-ID')
    const group = groups.get(key)
    if (group) group.parts.push(part)
    else groups.set(key, { key, name, parts: [part] })
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'id-ID'))
}

export function stockWarning(part: Sparepart) {
  if (!part.catalog || part.master_status !== 'active' || part.procurement_method === 'by_order') return null
  if (part.catalog.available <= 0) return 'Habis'
  if (part.minimumStock !== null && part.catalog.available <= part.minimumStock) return 'Stok menipis'
  return null
}

export function sparepartGroupSearch(key: string | null, all = false) {
  if (key) return '?' + new URLSearchParams({ jenis: key })
  return all ? '?tampilan=semua' : ''
}

function GroupStockWarning({ name, count }: { name: string; count: number }) {
  const tooltipId = useId()
  const warning = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const hovering = useRef(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !warning.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  return <div ref={warning} className="sparepart-group-warning"
    onPointerEnter={(event) => {
      if (event.pointerType === 'touch') return
      hovering.current = true
      setOpen(true)
    }}
    onPointerLeave={(event) => {
      if (event.pointerType === 'touch') return
      hovering.current = false
      if (!button.current?.matches(':focus-visible')) setOpen(false)
    }}>
    <Button ref={button} variant="text" className="icon-button min-h-11 min-w-11"
      aria-label={`Peringatan stok ${name}`} aria-expanded={open} aria-controls={tooltipId}
      onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setOpen(true) }}
      onBlur={() => { if (!hovering.current) setOpen(false) }}
      onClick={() => setOpen(true)}>
      <span className="sparepart-stock-marker" aria-hidden="true">!</span>
    </Button>
    <div id={tooltipId} role="tooltip" className="sparepart-stock-tooltip" hidden={!open}>{count} varian perlu stok</div>
  </div>
}

export function SparepartGroups({ groups, path, products }: { groups: SparepartGroup[]; path: string; products?: boolean }) {
  const [offset, setOffset] = useState(0)
  const results = useRef<HTMLElement>(null)
  const last = Math.max(0, Math.floor((groups.length - 1) / pageSize) * pageSize)
  const first = Math.min(offset, last)
  const visible = groups.slice(first, first + pageSize)

  return <section className="min-w-0" aria-label="Daftar jenis sparepart" tabIndex={-1} ref={results}>
    {!visible.length ? <EmptyState title={products ? 'Belum ada barang' : 'Belum ada sparepart'}
      description={products ? 'Tambahkan barang, misalnya Oli Mesin 1L, lalu isi varian merek dan spesifikasinya.' : undefined} />
      : <ul className="module-grid" aria-label={products ? 'Barang sparepart' : 'Jenis sparepart'} role="list">
        {visible.map((group) => {
          const { key, name, parts } = group
          const low = parts.filter((part) => stockWarning(part) !== null).length
          return <li key={key} className="relative wrap-anywhere">
            {group.product ? <ProductCard group={group} to={path + sparepartGroupSearch(key)} />
              : <ModuleCard title={name} description={`${parts.length} varian`} icon={Package}
                to={path + sparepartGroupSearch(key)} />}
            {low > 0 && <GroupStockWarning name={name} count={low} />}
          </li>
        })}
      </ul>}
    {groups.length > pageSize && <Pagination count={visible.length} limit={pageSize} offset={first} total={groups.length}
      maxOffset={last} onChange={(next) => { setOffset(next); results.current?.focus() }} />}
  </section>
}
