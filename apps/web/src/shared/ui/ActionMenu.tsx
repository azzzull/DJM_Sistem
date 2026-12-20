import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

export type ActionMenuItem = { key: string; label: string; onSelect: () => void; disabled?: boolean }

/** Menu aksi sekunder. Hanya tombol biasa di dalam <details>; ditutup dengan Escape, klik di luar, atau saat memilih. */
export function ActionMenu({ label = 'Lainnya', items, className = '' }: {
  label?: string; items: readonly ActionMenuItem[]; className?: string
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      root.current?.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  if (!items.length) return null
  return <details ref={root} open={open} className={`relative min-w-0 ${className}`}
    onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="button button--ghost list-none [&::-webkit-details-marker]:hidden">
      {label}<ChevronDown size={16} aria-hidden="true" />
    </summary>
    <ul className="absolute right-0 z-20 mt-1 grid min-w-48 max-w-[min(20rem,calc(100vw-2rem))] gap-1 rounded-lg border border-line bg-surface p-1 shadow-card" role="list">
      {items.map((item) => <li key={item.key} className="min-w-0">
        <button type="button" disabled={item.disabled}
          className="button button--text w-full min-w-0 justify-start text-start"
          onClick={() => { setOpen(false); item.onSelect() }}>{item.label}</button>
      </li>)}
    </ul>
  </details>
}
