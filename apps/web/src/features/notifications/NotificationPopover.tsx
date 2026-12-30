import { X } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

const gap = 8
const margin = 8

/**
 * Panel yang menempel di bawah tombol pemicunya, atau di atasnya bila tombol di separuh bawah layar (Popover API: lapisan atas, klik di luar dan Escape menutup).
 * Bila tombol di separuh kanan layar, panel rata kanan dengan tombol; selain itu rata kiri.
 */
export function AnchoredPopover({ anchor, label, width: maxWidth = 384, onDismiss, children }: {
  anchor: HTMLElement; label: string; width?: number; onDismiss: () => void; children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const dismissRef = useRef(onDismiss)
  useLayoutEffect(() => { dismissRef.current = onDismiss })

  useLayoutEffect(() => {
    const node = panel.current
    if (!node) return
    function place() {
      if (!node) return
      const rect = anchor.getBoundingClientRect()
      const viewport = window.visualViewport
      const width = viewport?.width ?? window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      const size = Math.min(maxWidth, width - margin * 2)
      const right = rect.left + rect.width / 2 > width / 2
      const left = right ? Math.max(margin, rect.right - size) : Math.min(rect.left, width - size - margin)
      const above = rect.top > height / 2
      const space = (above ? rect.top : height - rect.bottom) - gap - margin
      node.style.setProperty('--popover-left', `${Math.max(margin, left)}px`)
      node.style.setProperty('--popover-top', above ? 'auto' : `${rect.bottom + gap}px`)
      node.style.setProperty('--popover-bottom', above ? `${window.innerHeight - rect.top + gap}px` : 'auto')
      node.style.setProperty('--popover-width', `${size}px`)
      node.style.setProperty('--popover-max-height', `${Math.max(200, space)}px`)
    }
    place()
    node.showPopover()
    node.focus({ preventScroll: true })
    const onToggle = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'closed') return
      if (node.contains(document.activeElement) || document.activeElement === document.body) anchor.focus({ preventScroll: true })
      dismissRef.current()
    }
    node.addEventListener('toggle', onToggle)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      node.removeEventListener('toggle', onToggle)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      if (node.matches(':popover-open')) node.hidePopover()
    }
  }, [anchor, maxWidth])

  return <div ref={panel} popover="auto" role="dialog" aria-label={label} tabIndex={-1} className="anchored-popover">
    <header className="anchored-popover__header"><h2>{label}</h2>
      <button type="button" className="anchored-popover__close" aria-label="Tutup" onClick={() => panel.current?.hidePopover()}><X size={18} aria-hidden="true" /></button>
    </header>
    <div className="anchored-popover__body">{children}</div>
  </div>
}
