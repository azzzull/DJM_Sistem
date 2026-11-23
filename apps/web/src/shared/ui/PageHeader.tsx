import { useEffect } from 'react'
import type { ReactNode } from 'react'

export function PageHeader({ title, description, action, alignActionWithTitle }: {
  title: string
  description?: string
  action?: ReactNode
  alignActionWithTitle?: boolean
}) {
  useEffect(() => { document.title = `${title} | Diant Jaya Motor` }, [title])
  return (
    <header className={alignActionWithTitle ? 'page-heading page-heading--title-action' : 'page-heading'}>
      <div className="min-w-0">
        <p className="eyebrow">Diant Jaya Motor</p>
        <h1>{title}</h1>
        {description && <p className="subheading">{description}</p>}
      </div>
      {action}
    </header>
  )
}
