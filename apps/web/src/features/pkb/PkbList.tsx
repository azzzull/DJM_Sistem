import { useCallback, useState } from 'react'
import { Link } from 'react-router'
import { dateTimeInZone, formatDateTime, workshopTimeZone } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, StatusBadge } from '../../shared/ui/primitives'
import { pkbStatusLabels, usePkbApi } from './pkbApi'
import type { PkbStatus, PkbSummary } from './pkbApi'
import { useRead } from './useRead'

const pageSize = 20
const maxOffset = 2147483620
const columns: DataColumn<PkbSummary>[] = [
  { key: 'number', label: 'Nomor PKB', rowHeader: true, render: (row) =>
    <Link className="management-row-link" to={`/servis/${row.id}`} aria-label={`Buka ${row.number}`}>{row.number}</Link> },
  { key: 'customer', label: 'Pelanggan', render: (row) => row.customer },
  { key: 'vehicle', label: 'Kendaraan', render: (row) => [row.plate, row.vehicle].filter(Boolean).join(' · ') || '—' },
  { key: 'time', label: 'Masuk (WIB)', render: (row) => formatDateTime(dateTimeInZone(workshopTimeZone, new Date(row.checkedInAt)), true) },
  { key: 'status', label: 'Status', render: (row) => <StatusBadge tone={row.status === 'completed' ? 'green' : 'blue'}>{pkbStatusLabels[row.status]}</StatusBadge> },
]

export function PkbList({ query, status, scope }: { query: string; status: PkbStatus | ''; scope?: 'active' | 'history' }) {
  const api = usePkbApi()
  const [offset, setOffset] = useState(0)
  const read = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('Layanan daftar PKB belum aktif.')
    return scope && !status ? api.listScoped(scope, query, pageSize, offset, signal) : api.list(query, status, pageSize, offset, signal)
  }, [api, offset, query, status, scope])
  const { result, retry } = useRead(api ? read : null, query ? 250 : 0)
  if (result.status === 'idle') return <EmptyState title="Daftar PKB belum tersedia" />
  if (result.status === 'loading') return <LoadingState label="Memuat daftar PKB…" />
  if (result.status === 'error') return <ErrorState title="Daftar PKB gagal dimuat" description={result.description} onRetry={retry} />
  if (!result.data.items.length) return <EmptyState title={offset ? 'Halaman hasil kosong' : 'Belum ada PKB yang cocok'}
    action={offset > 0 && <Button variant="ghost" onClick={() => setOffset(0)}>Ke halaman pertama</Button>} />
  return <>
    <ResponsiveDataList label="Daftar PKB" rows={result.data.items} columns={columns} renderCard={(row) =>
      <Link to={`/servis/${row.id}`} className="management-list-card management-list-compact">
        <div><strong>{row.number}</strong><p className="subheading">{row.customer}{row.plate && ` · ${row.plate}`}</p></div>
        <StatusBadge tone={row.status === 'completed' ? 'green' : 'blue'}>{pkbStatusLabels[row.status]}</StatusBadge>
      </Link>
    } />
    <Pagination offset={offset} limit={pageSize} count={result.data.items.length} total={result.data.total}
      maxOffset={maxOffset} onChange={setOffset} />
  </>
}
