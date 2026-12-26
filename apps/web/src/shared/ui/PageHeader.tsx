import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { PageBackLink } from './PageBackLink'

export function PageHeader({ title, description, action, alignActionWithTitle, back }: {
  title: string
  description?: string
  action?: ReactNode
  alignActionWithTitle?: boolean
  back?: { to: string; label: string }
}) {
  useEffect(() => { document.title = `${title} | Diant Jaya Motor` }, [title])
  const summary = description && <p className="subheading">{description}</p>
  return (
    <header className={alignActionWithTitle ? 'page-heading page-heading--title-action' : 'page-heading'}>
      <div className="min-w-0">
        <div className="page-title">{back && <PageBackLink {...back} />}<h1>{title}</h1></div>
        {!alignActionWithTitle && summary}
      </div>
      {action}
      {alignActionWithTitle && summary}
    </header>
  )
}
