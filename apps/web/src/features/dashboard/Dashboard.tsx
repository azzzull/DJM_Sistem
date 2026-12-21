import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Bell, Boxes, CarFront, ChartNoAxesColumn, ClipboardList, Plus, ShieldCheck, Wrench } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { pkbPath } from '../../app/navigation'
import { dateTimeInZone, formatDateTime, workshopTimeZone } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ButtonLink, Card, MetricCard, StatusBadge } from '../../shared/ui/primitives'
import type { Role } from '../../app/navigation'
import { pkbStatusLabels, pkbStatusTone, usePkbApi } from '../pkb/pkbApi'
import type { DashboardPkbCounts, PkbSummary } from '../pkb/pkbApi'
import { useRead } from '../pkb/useRead'

declare const __DJM_DASHBOARD_KPI_API_ENABLED__: boolean
declare const __DJM_DASHBOARD_RECENT_PKB_API_ENABLED__: boolean

type Metric = { title: string; icon: LucideIcon; note: string } &
  ({ key: keyof DashboardPkbCounts; empty: string } | { key?: undefined })

const adminMetrics: Metric[] = [
  { title: 'Mobil masuk', icon: CarFront, key: 'checkedInToday', note: 'Hari ini · WIB', empty: 'Belum ada hari ini · WIB' },
  { title: 'Sedang servis', icon: Wrench, key: 'inProgress', note: 'Sedang dikerjakan', empty: 'Belum ada yang dikerjakan' },
  { title: 'Perlu persetujuan', icon: ClipboardList, key: 'awaitingCustomer', note: 'Estimasi pelanggan', empty: 'Tidak ada estimasi menunggu' },
  { title: 'Stok menipis', icon: Boxes, note: 'Data stok belum terhubung' },
]

const ownerMetrics: Metric[] = [
  { title: 'Omzet hari ini', icon: ChartNoAxesColumn, note: 'Menunggu invoice dan pembayaran' },
  { title: 'Menunggu persetujuan', icon: ShieldCheck, note: 'Persetujuan Owner belum terhubung' },
  { title: 'Servis aktif', icon: Wrench, key: 'active', note: 'Semua tanggal', empty: 'Belum ada PKB aktif' },
  { title: 'Pengingat oli', icon: Bell, note: 'Ringkasan pengingat belum terhubung' },
]

function RecentPkb({ result, onRetry }: {
  result: ReturnType<typeof useRead<PkbSummary[]>>['result']; onRetry: () => void
}) {
  if (result.status === 'idle') return <EmptyState icon={Wrench} title="Daftar PKB terbaru belum aktif" />
  if (result.status === 'loading') return <LoadingState label="Memuat PKB terbaru…" />
  if (result.status === 'error') return <ErrorState title="PKB terbaru gagal dimuat" description={result.description} onRetry={onRetry} />
  if (!result.data.length) return <EmptyState icon={Wrench} title="Belum ada PKB" />
  return <ol className="grid gap-2 p-3" aria-label="PKB terbaru">
    {result.data.map((row) => (
      <li key={row.id}>
        <Link to={`/servis/${row.id}`} className="management-list-card management-list-compact pkb-list-card wrap-anywhere">
          <div>
            <strong>{row.number}</strong>
            <p className="subheading">{row.customer}</p>
            {(row.vehicle || row.plate) && <p className="subheading">{[row.vehicle, row.plate].filter(Boolean).join(' · ')}</p>}
            <time className="subheading" dateTime={row.checkedInAt}>
              {formatDateTime(dateTimeInZone(workshopTimeZone, new Date(row.checkedInAt)), true)} WIB
            </time>
          </div>
          <StatusBadge tone={pkbStatusTone(row.status)}>{pkbStatusLabels[row.status]}</StatusBadge>
        </Link>
      </li>
    ))}
  </ol>
}

export function Dashboard({ role }: { role: Role }) {
  const owner = role === 'owner'
  const api = usePkbApi()
  const enabled = __DJM_DASHBOARD_KPI_API_ENABLED__ && Boolean(api)
  const recentEnabled = __DJM_DASHBOARD_RECENT_PKB_API_ENABLED__ && Boolean(api)
  const refreshEnabled = enabled || recentEnabled
  const [revision, setRevision] = useState(0)
  const read = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('Layanan KPI PKB belum aktif.')
    return api.dashboardKpis(role, signal)
  }, [api, role])
  const { result } = useRead(enabled ? read : null, 0, revision)
  const readRecent = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('Layanan PKB terbaru belum aktif.')
    return api.recent(signal)
  }, [api])
  const { result: recent, retry: retryRecent } = useRead(recentEnabled ? readRecent : null, 0, revision)

  useEffect(() => {
    if (!refreshEnabled) return
    const refreshWhenVisible = () => {
      if (!document.hidden) setRevision((current) => current + 1)
    }
    const interval = window.setInterval(refreshWhenVisible, 60_000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    window.addEventListener('online', refreshWhenVisible)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      window.removeEventListener('online', refreshWhenVisible)
    }
  }, [refreshEnabled])

  const error = result.status === 'error' ? `KPI PKB gagal dimuat. ${result.description}` : ''
  const pendingNote = result.status === 'error' ? 'Gagal dimuat' : result.status === 'loading' ? 'Memuat…' : 'KPI PKB belum aktif'

  return (
    <>
      <PageHeader
        title={owner ? 'Ringkasan Bengkel' : 'Halo, Admin'}
        description={error || 'Ringkasan pekerjaan servis bengkel.'}
        alignActionWithTitle={!owner}
        action={owner ? (
          <ButtonLink to="/persetujuan">
            Buka Persetujuan <ArrowRight size={16} aria-hidden="true" />
          </ButtonLink>
        ) : (
          <ButtonLink to={pkbPath}>
            <Plus size={16} aria-hidden="true" /> Buat PKB
          </ButtonLink>
        )}
      />
      <span className="sr-only" role="status">{error}</span>
      <div className="metrics" aria-busy={result.status === 'loading'}>
        {(owner ? ownerMetrics : adminMetrics).map((metric) => {
          const value = metric.key && result.status === 'ready' ? result.data[metric.key] : undefined
          const note = !metric.key ? metric.note : value === undefined ? pendingNote : value === 0 ? metric.empty : metric.note
          return <MetricCard key={metric.title} title={metric.title} icon={metric.icon} value={value} note={note} />
        })}
      </div>
      <div className="dashboard-columns">
        <div className="stack">
          <section className="hero-strip">
            <h2>Pekerjaan Servis</h2>
            <p>Lihat ruang kerja servis dan progres kendaraan.</p>
            <ButtonLink to="/servis" variant="ghost">Buka Servis <ArrowRight size={16} aria-hidden="true" /></ButtonLink>
          </section>
          <Card>
            <div className="card-heading">
              <h2>Pekerjaan terbaru</h2>
              {owner && <ButtonLink variant="text" to="/servis">Lihat semua <ArrowRight size={15} aria-hidden="true" /></ButtonLink>}
            </div>
            <RecentPkb result={recent} onRetry={retryRecent} />
          </Card>
        </div>
        <div className="stack">
          <section className="alert-card">
            <div className="alert-label"><Bell size={17} aria-hidden="true" /> Pengingat Ganti Oli</div>
            <h2>Pengingat belum tersedia</h2>
            <ButtonLink variant="ghost" to="/lainnya">Buka Lainnya <ArrowRight size={15} aria-hidden="true" /></ButtonLink>
          </section>
          <Card>
            <div className="card-heading"><h2>{owner ? 'Persetujuan Owner' : 'Aktivitas penting'}</h2></div>
            <EmptyState
              icon={owner ? ShieldCheck : ClipboardList}
              title="Belum ada aktivitas yang dapat ditampilkan"
            />
          </Card>
        </div>
      </div>
    </>
  )
}
