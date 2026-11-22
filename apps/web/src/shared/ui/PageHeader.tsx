import { useEffect } from 'react'
import type { ReactNode } from 'react'

export function PageHeader({ title, description, action }: {
  title: string
  description?: string
  action?: ReactNode
}) {
  useEffect(() => { document.title = `${title} | Diant Jaya Motor` }, [title])
  return (
    <header className="page-heading">
      <div className="min-w-0">
        <p className="eyebrow">Diant Jaya Motor</p>
        <h1>{title}</h1>
        {description && <p className="subheading">{description}</p>}
      </div>
      {action}
    </header>
  )
}
