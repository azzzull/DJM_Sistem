import { Fragment, useId } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { PageHeader } from '../PageHeader'
import { PageBackLink } from '../PageBackLink'
import { Button, StatusBadge } from '../primitives'

export function ModuleCard({ title, description, icon: Icon, to, status }: {
  title: string; description: string; icon: LucideIcon; to?: string; status?: string
}) {
  const content = <>
    <div className="module-card-top">
      <span className="management-icon"><Icon size={22} aria-hidden="true" /></span>
      {status && <StatusBadge>{status}</StatusBadge>}
      {to && <ArrowRight className="module-arrow" size={18} aria-hidden="true" />}
    </div>
    <h2>{title}</h2>
    <p className="subheading">{description}</p>
  </>
  return to ? <Link to={to} className="card module-card">{content}</Link>
    : <div className="card module-card">{content}</div>
}

export type DataColumn<T> = {
  key: string; label: string; render: (row: T) => ReactNode; width?: string; rowHeader?: boolean
}

type ExpandedDataRow = { id: string; render: (layout: 'table' | 'list') => ReactNode }

export function DataTable<T extends { id: string }>({ label, rows, columns, expanded }: {
  label: string; rows: readonly T[]; columns: readonly DataColumn<T>[]; expanded?: ExpandedDataRow
}) {
  return (
    <table className="management-table">
      <caption className="sr-only">{label}</caption>
      <thead><tr>{columns.map(({ key, label, width }) => <th key={key} scope="col" style={{ width }}>{label}</th>)}</tr></thead>
      <tbody>
        {rows.map((row) => <Fragment key={row.id}>
          <tr>
            {columns.map(({ key, rowHeader, render }) => rowHeader
              ? <th key={key} scope="row">{render(row)}</th> : <td key={key}>{render(row)}</td>)}
          </tr>
          {expanded?.id === row.id && <tr className="management-expanded-row">
            <td colSpan={columns.length}>{expanded.render('table')}</td>
          </tr>}
        </Fragment>)}
      </tbody>
    </table>
  )
}

export function ResponsiveDataList<T extends { id: string }>({ label, rows, columns, renderCard, expanded }: {
  label: string; rows: readonly T[]; columns: readonly DataColumn<T>[]; renderCard: (row: T) => ReactNode
  expanded?: ExpandedDataRow
}) {
  return (
    <div className="responsive-data">
      <div className="management-table-frame">
        <DataTable label={label} rows={rows} columns={columns} expanded={expanded} />
      </div>
      <ul className="management-list" aria-label={label} role="list">
        {rows.map((row) => <li key={row.id}>{renderCard(row)}{expanded?.id === row.id && expanded.render('list')}</li>)}
      </ul>
    </div>
  )
}

export function DataToolbar({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div role="group" aria-label="Filter dan urutan daftar" className={`data-toolbar ${className}`}>{children}</div>
}

export function Pagination({ offset, limit, count, total, maxOffset, onChange }: {
  offset: number; limit: number; count: number; total: number; maxOffset: number; onChange: (offset: number) => void
}) {
  const next = offset + limit
  const capped = next > maxOffset && next < total
  return (
    <nav className="management-pagination" aria-label="Halaman hasil">
      <p className="subheading" role="status">
        {offset + 1}–{offset + count} dari {total.toLocaleString('id-ID')}
        {capped && ' · Persempit pencarian untuk melihat hasil lainnya.'}
      </p>
      <div className="management-page-buttons">
        <Button variant="ghost" className="icon-button" aria-label="Halaman sebelumnya" disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - limit))}><ChevronLeft size={18} aria-hidden="true" /></Button>
        <span aria-label={`Halaman ${Math.floor(offset / limit) + 1}`}>{Math.floor(offset / limit) + 1}</span>
        <Button variant="ghost" className="icon-button" aria-label="Halaman berikutnya" disabled={next >= total || capped}
          onClick={() => onChange(next)}><ChevronRight size={18} aria-hidden="true" /></Button>
      </div>
    </nav>
  )
}

export function DetailHeader({ title, description, backTo, backLabel, action, alignActionWithTitle }: {
  title: string; description?: string; backTo: string; backLabel: string; action?: ReactNode; alignActionWithTitle?: boolean
}) {
  return <>
    <PageBackLink to={backTo}>{backLabel}</PageBackLink>
    <PageHeader title={title} description={description} action={action} alignActionWithTitle={alignActionWithTitle} />
  </>
}

export function DetailSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section className="card management-section" aria-labelledby={id}>
      <header className="card-heading"><h2 id={id}>{title}</h2>{action}</header>
      <div className="management-section-body">{children}</div>
    </section>
  )
}
