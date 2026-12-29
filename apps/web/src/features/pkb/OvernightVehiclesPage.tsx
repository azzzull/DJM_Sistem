import { useCallback } from 'react'
import { CarFront } from 'lucide-react'
import { Link } from 'react-router'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Card, StatusBadge } from '../../shared/ui/primitives'
import { usePkbApi } from './pkbApi'
import type { PkbApi, PkbStatus } from './pkbApi'
import { useRead } from './useRead'

type Vehicle = Awaited<ReturnType<PkbApi['overnight']>>['items'][number]

function progress(status: PkbStatus) {
  if (status === 'ready_for_pickup') return { label: 'Siap diambil', tone: 'green' } as const
  return ['in_progress', 'waiting_parts', 'on_hold', 'quality_check'].includes(status)
    ? { label: 'Dalam pengerjaan', tone: 'blue' } as const : { label: 'Belum dikerjakan', tone: 'neutral' } as const
}
const badge = (row: Vehicle) => { const { label, tone } = progress(row.status); return <StatusBadge tone={tone}>{label}</StatusBadge> }
const name = (row: Vehicle) => row.plate || row.vehicle || row.number

const columns: DataColumn<Vehicle>[] = [
  { key: 'vehicle', label: 'Kendaraan', rowHeader: true, render: (row) => <>
    <Link className="management-row-link" to={`/servis/${row.id}`}>{name(row)}</Link>
    {row.plate && row.vehicle && <p className="subheading">{row.vehicle}</p>}</> },
  { key: 'customer', label: 'Pelanggan', render: (row) => row.customer },
  { key: 'number', label: 'Nomor PKB', render: (row) => row.number },
  { key: 'nights', label: 'Menginap', render: (row) => `${row.nights} malam` },
  { key: 'status', label: 'Status', render: badge },
]

/** Kendaraan yang masih di bengkel saat jam tutup terakhir (081). Dihitung server setiap kali halaman dibuka. */
export default function OvernightVehiclesPage() {
  const api = usePkbApi()
  const { result, retry } = useRead(useCallback((signal: AbortSignal) => api!.overnight(signal), [api]))
  return <>
    <PageHeader back={{ to: '/servis', label: 'Kembali ke Servis' }} title="Kendaraan Menginap"
      description="Mobil yang masih di bengkel setelah jam tutup, yang paling lama di atas." />
    <Card>
      {result.status === 'error' ? <ErrorState title="Daftar kendaraan menginap gagal dimuat" description={result.description} onRetry={retry} />
        : result.status !== 'ready' ? <LoadingState label="Memuat kendaraan menginap…" /> : <>
          <div className="card-heading pb-3"><div className="min-w-0"><h2>{result.data.total} kendaraan</h2>
            <p className="subheading">Sejak tutup {formatWorkshopTimestamp(result.data.lastClose)}</p></div></div>
          {!result.data.items.length ? <EmptyState icon={CarFront} title="Tidak ada kendaraan menginap" />
            : <ResponsiveDataList label="Kendaraan menginap" rows={result.data.items} columns={columns} renderCard={(row) =>
              <Link to={`/servis/${row.id}`} className="management-list-card management-list-compact pkb-list-card">
                <div><strong>{name(row)}</strong><p className="subheading">{[row.plate && row.vehicle, row.customer].filter(Boolean).join(' · ')}</p>
                  <p className="subheading">{row.nights} malam · {row.number}</p></div>
                {badge(row)}
              </Link>} />}
          {result.data.items.length < result.data.total && <p className="field-hint">Menampilkan {result.data.items.length} yang paling lama.</p>}
        </>}
    </Card>
    <p className="field-hint mt-3">Mobil sudah dibawa pulang tetapi masih tampil? Buka PKB-nya, lalu catat kendaraan dibawa pulang.</p>
  </>
}
