import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ChevronRight } from 'lucide-react'
import { useCommand } from '../pkb/useCommand'
import type { useRead } from '../pkb/useRead'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DataToolbar, Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import type { SelectOption } from '../../shared/ui/SelectField'
import { inventoryWriteError } from './inventoryApi'

type Read<T> = ReturnType<typeof useRead<T>>

/** Part number ditonjolkan, SKU internal menyusul. */
export function PartCodes({ item }: { item: { part_number?: string | null; sku: string } }) {
  return <>{item.part_number && <><strong>{item.part_number}</strong>{' · '}</>}{item.sku}</>
}

export function InventoryRead<T>({ read, label, children }: {
  read: Read<T>; label: string; children: (data: T) => ReactNode
}) {
  if (read.result.status === 'ready') return children(read.result.data)
  if (read.result.status === 'error') {
    return <ErrorState title={`${label} gagal dimuat`} description={read.result.description} onRetry={read.retry} />
  }
  return <LoadingState label={`Memuat ${label.toLowerCase()}…`} />
}

const pageSize = 20
type DirectoryFilter<T> = { label: string; options: SelectOption[]; matches: (item: T, value: string) => boolean }

export function InventoryDirectory<T extends { id: string; name: string }>({
  items, label, path, columns, options, statusOf, searchValues, cardSummary, filters = [],
  searchPlaceholder, statusLabel = 'Status', allStatusLabel = 'Semua status', itemHref, cardTitle,
}: {
  items: T[]; label: string; path: string; columns: DataColumn<T>[]; options: SelectOption[]
  statusOf: (item: T) => string; searchValues: (item: T) => (string | null)[]; cardSummary: (item: T) => ReactNode
  filters?: DirectoryFilter<T>[]; searchPlaceholder?: string; statusLabel?: string; allStatusLabel?: string
  itemHref?: (item: T) => string; cardTitle?: (item: T) => ReactNode
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [offset, setOffset] = useState(0)
  const resultsRef = useRef<HTMLElement>(null)
  const search = query.trim().toLocaleLowerCase('id-ID')
  const filtered = items.filter((item) => (status === 'all' || statusOf(item) === status)
    && filters.every(({ label, matches }) => !selected[label] || selected[label] === 'all' || matches(item, selected[label]))
    && (!search || searchValues(item).some((value) => value?.toLocaleLowerCase('id-ID').includes(search))))
  const rows = filtered.slice(offset, offset + pageSize)

  return <Card className="management-panel min-w-0">
    <search>
      <DataToolbar className={filters.length ? 'data-toolbar--extended' : undefined}>
        <FormField label={`Cari ${label.toLowerCase()}`}>{(props) => <Input {...props} type="search" autoComplete="off" value={query}
          placeholder={searchPlaceholder}
          onChange={(event) => { setQuery(event.target.value); setOffset(0) }} />}</FormField>
        <FormField label={statusLabel}>{(props) => <SelectField {...props} value={status} options={[{ value: 'all', label: allStatusLabel }, ...options]}
          onValueChange={(value) => { setStatus(value); setOffset(0) }} />}</FormField>
        {filters.map(({ label, options }) => <FormField key={label} label={label}>
          {(props) => <SelectField {...props} value={selected[label] ?? 'all'} options={options}
            onValueChange={(value) => { setSelected({ ...selected, [label]: value }); setOffset(0) }} />}
        </FormField>)}
      </DataToolbar>
    </search>
    <section aria-label={`Hasil ${label.toLowerCase()}`} ref={resultsRef} tabIndex={-1}>
      {!rows.length ? <EmptyState title={!items.length ? `Belum ada ${label.toLowerCase()}` : `${label} tidak ditemukan`} />
        : <ResponsiveDataList label={`Daftar ${label.toLowerCase()}`} rows={rows} columns={columns} renderCard={(item) => (
          <Link to={itemHref?.(item) ?? `${path}/${item.id}`} className="management-list-card">
            <div className="min-w-0 wrap-anywhere">
              <strong>{cardTitle?.(item) ?? item.name}</strong>
              <div className="management-list-meta subheading">{cardSummary(item)}</div>
            </div>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        )} />}
      {filtered.length > pageSize && <Pagination count={rows.length} limit={pageSize} offset={offset} total={filtered.length}
        maxOffset={filtered.length - 1} onChange={(next) => { setOffset(next); resultsRef.current?.focus() }} />}
    </section>
  </Card>
}

export function InventoryFields({ values }: { values: [string, ReactNode][] }) {
  return <dl className="grid min-w-0 grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-4 wrap-anywhere">
    {values.map(([label, value]) => <div key={label} className="min-w-0 has-[input,details]:col-span-full">
      <dt className="subheading text-sm">{label}</dt>
      <dd>{value ?? '—'}</dd>
    </div>)}
  </dl>
}

export function InventoryDialog<T>({ title, description, submit, ready = true, focusError = false, onClose, onSave, onSaved, children }: {
  title: string; description?: string; submit?: string; ready?: boolean; focusError?: boolean; onClose: () => void
  onSave: (values: FormData, signal: AbortSignal) => Promise<T>; onSaved: (result: T) => void; children: ReactNode
}) {
  const formId = useId()
  const [error, setError] = useState('')
  const errorRef = useRef<HTMLParagraphElement>(null)
  const { pending, execute } = useCommand()
  useEffect(() => {
    if (focusError && error) errorRef.current?.focus()
  }, [error, focusError])
  return <DialogShell open title={title} description={description} layout="popup" onDismiss={onClose} allowClose={() => !pending}
    footer={<>
      <Button variant="ghost" disabled={pending} onClick={onClose}>Batal</Button>
      <Button form={formId} type="submit" disabled={pending || !ready}>{pending ? 'Menyimpan…' : submit ?? 'Simpan'}</Button>
    </>}>
    <form id={formId} method="post" aria-label={title} onSubmit={(event) => {
      event.preventDefault()
      event.stopPropagation()
      if (!ready) return
      const values = new FormData(event.currentTarget)
      setError('')
      void execute((signal) => onSave(values, signal), onSaved, (failure) => {
        setError(inventoryWriteError(failure))
      })
    }}>
      <fieldset className="grid min-w-0 gap-4" disabled={pending}>
        {children}
      </fieldset>
      {error && <p ref={errorRef} tabIndex={focusError ? -1 : undefined} className="field-error mt-3 wrap-anywhere" role="alert">{error}</p>}
    </form>
  </DialogShell>
}

export function field(values: FormData, name: string) {
  const value = values.get(name)
  return typeof value === 'string' ? value.trim() : ''
}
