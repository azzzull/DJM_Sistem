import { useEffect, useId, useRef, useState } from 'react'
import { Package } from 'lucide-react'
import { EmptyState } from '../../shared/ui/feedback'
import { ModuleCard, Pagination } from '../../shared/ui/management'
import { Button } from '../../shared/ui/primitives'
import type { Sparepart } from './inventoryApi'

const pageSize = 20
type SparepartGroup = { key: string; name: string; parts: Sparepart[] }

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

export function SparepartGroups({ groups, path }: { groups: SparepartGroup[]; path: string }) {
  const [offset, setOffset] = useState(0)
  const results = useRef<HTMLElement>(null)
  const last = Math.max(0, Math.floor((groups.length - 1) / pageSize) * pageSize)
  const first = Math.min(offset, last)
  const visible = groups.slice(first, first + pageSize)

  return <section className="min-w-0" aria-label="Daftar jenis sparepart" tabIndex={-1} ref={results}>
    {!visible.length ? <EmptyState title="Belum ada sparepart" />
      : <ul className="module-grid" aria-label="Jenis sparepart" role="list">
        {visible.map(({ key, name, parts }) => {
          const low = parts.filter((part) => stockWarning(part) !== null).length
          return <li key={key} className="relative wrap-anywhere">
            <ModuleCard title={name} description={`${parts.length} varian`} icon={Package}
              to={path + sparepartGroupSearch(key)} />
            {low > 0 && <GroupStockWarning name={name} count={low} />}
          </li>
        })}
      </ul>}
    {groups.length > pageSize && <Pagination count={visible.length} limit={pageSize} offset={first} total={groups.length}
      maxOffset={last} onChange={(next) => { setOffset(next); results.current?.focus() }} />}
  </section>
}
