import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/** Bagian lipat dengan gaya kartu. Tertutup secara default; terbuka otomatis bila ada tindakan yang menunggu. */
export function Accordion({ title, summary, badge, attention = false, children }: {
  title: string; summary?: string; badge?: ReactNode; attention?: boolean; children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(attention)
  useEffect(() => { if (attention) setOpen(true) }, [attention])
  return <section className="card management-section" aria-labelledby={id}>
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group">
      <summary className="card-heading cursor-pointer list-none pb-4 group-open:pb-0 [&::-webkit-details-marker]:hidden">
        <h2 id={id} className="min-w-0 flex-1">{title}</h2>
        {summary && <span className="subheading">{summary}</span>}
        {badge}
        <ChevronDown size={18} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="management-section-body">{children}</div>
    </details>
  </section>
}
