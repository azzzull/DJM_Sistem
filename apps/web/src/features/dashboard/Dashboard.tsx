import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Bell, Boxes, CarFront, ChartNoAxesColumn, ClipboardList, Plus, ShieldCheck, Wrench } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { pkbPath } from '../../app/navigation'
import { dateTimeInZone, formatDateTime, formatWorkshopTimestamp, workshopTimeZone } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ButtonLink, Card, MetricCard, StatusBadge } from '../../shared/ui/primitives'
import type { Role } from '../../app/navigation'
import { pkbStatusLabels, pkbStatusTone, usePkbApi } from '../pkb/pkbApi'
import type { DashboardPkbCounts, PkbSummary } from '../pkb/pkbApi'
import { useRead } from '../pkb/useRead'
import { formatPlainDate } from '../../shared/plainDate'
import { formatRupiahCents } from '../../shared/rupiah'
import { oilReminderEnabled, oilReminderPath } from '../oil-reminder/oilReminder'
import type { DashboardSummary } from '../oil-reminder/oilReminder'
import { useOilReminder } from '../oil-reminder/oilReminderApi'
import { signedCents } from '../reports/reportMath'

declare const __DJM_DASHBOARD_KPI_API_ENABLED__: boolean
declare const __DJM_DASHBOARD_RECENT_PKB_API_ENABLED__: boolean

type Metric = { title: string; icon: LucideIcon; note: string; to?: string } & (
  { key: keyof DashboardPkbCounts; empty: string }
  | { key?: undefined; read?: undefined }
  | { key?: undefined; read: (summary: DashboardSummary) => number | string | undefined; empty: string })

const adminMetrics: Metric[] = [
  { title: 'Mobil masuk', icon: CarFront, key: 'checkedInToday', note: 'Hari ini · WIB', empty: 'Belum ada hari ini · WIB' },
  { title: 'Sedang servis', icon: Wrench, key: 'inProgress', note: 'Sedang dikerjakan', empty: 'Belum ada yang dikerjakan' },
  { title: 'Perlu persetujuan', icon: ClipboardList, key: 'awaitingCustomer', note: 'Estimasi pelanggan', empty: 'Tidak ada estimasi menunggu' },
  { title: 'Stok menipis', icon: Boxes, note: 'Data stok belum terhubung' },
]
const oilMetric: Metric = { title: 'Pengingat oli', icon: Bell, note: 'Perlu dihubungi', empty: 'Tidak ada yang perlu dihubungi', to: oilReminderPath, read: (data) => data.oilDue }

/** Kartu yang tersambung (059): tiap kartu membuka daftar sumber angkanya. */
const connectedMetrics: Record<Role, Metric[]> = {
  admin: [...adminMetrics.slice(0, 3).map((metric) => ({ ...metric, to: '/servis' })),
    { title: 'Stok menipis', icon: Boxes, note: 'Di batas minimum atau habis', empty: 'Semua di atas minimum', to: '/stok?stok=menipis',
      read: (data) => data.role === 'admin' ? data.lowStock : undefined },
    oilMetric],
  owner: [
    { title: 'Uang masuk hari ini', icon: ChartNoAxesColumn, note: 'Pembayaran diterima · WIB', empty: '', to: '/laporan',
      read: (data) => data.role === 'owner' ? formatRupiahCents(signedCents(data.cashToday)) : undefined },
    { title: 'Menunggu persetujuan', icon: ShieldCheck, note: 'Perlu keputusan Owner', empty: 'Tidak ada yang menunggu', to: '/persetujuan',
      read: (data) => data.role === 'owner' ? data.approvals : undefined },
    { title: 'Servis aktif', icon: Wrench, key: 'active', note: 'Semua tanggal', empty: 'Belum ada PKB aktif', to: '/servis' },
    oilMetric],
}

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

function SummaryState({ result, onRetry }: { result: ReturnType<typeof useRead<DashboardSummary>>['result']; onRetry: () => void }) {
  return result.status === 'error' ? <ErrorState title="Ringkasan gagal dimuat" description={result.description} onRetry={onRetry} />
    : <LoadingState label="Memuat ringkasan…" />
}

function SummaryPanels({ owner, result, onRetry }: { owner: boolean; result: ReturnType<typeof useRead<DashboardSummary>>['result']; onRetry: () => void }) {
  const data = result.status === 'ready' ? result.data : null
  return <div className="stack">
    <section className="alert-card">
      <div className="alert-label"><Bell size={17} aria-hidden="true" /> Pengingat Ganti Oli</div>
      {!data ? <SummaryState result={result} onRetry={onRetry} /> : <>
        <h2>{data.oilDue ? `${data.oilDue.toLocaleString('id-ID')} pelanggan perlu dihubungi` : 'Tidak ada yang perlu dihubungi'}</h2>
        {data.oilItems.length > 0 && <ul className="dashboard-links" aria-label="Pengingat terdekat">{data.oilItems.map((item) => <li key={item.vehicleId}>
          <Link to={item.view === 'due' ? oilReminderPath : `${oilReminderPath}?daftar=${item.view}`}>
            <strong>{item.plate || item.vehicle}</strong>
            <span className="subheading">{[item.customer, formatPlainDate(item.nextDate)].filter(Boolean).join(' · ')}</span></Link></li>)}</ul>}
      </>}
      <ButtonLink variant="ghost" to={oilReminderPath}>Buka Pengingat <ArrowRight size={15} aria-hidden="true" /></ButtonLink>
    </section>
    <Card>
      <div className="card-heading"><h2>{owner ? 'Persetujuan Owner' : 'Aktivitas penting'}</h2></div>
      {!data ? <p className="subheading p-4">{result.status === 'error' ? 'Belum dapat dimuat.' : 'Memuat…'}</p>
        : !data.activities.length ? <EmptyState icon={owner ? ShieldCheck : ClipboardList} title={owner ? 'Tidak ada yang menunggu keputusan' : 'Tidak ada yang perlu ditindaklanjuti'} />
        : <ul className="dashboard-links" aria-label={owner ? 'Pengajuan terbaru' : 'Aktivitas terbaru'}>{data.activities.map((item) => <li key={item.id}>
          <Link to={item.link}><strong>{item.title}</strong><span className="subheading">{item.subject}</span>
            <time className="subheading" dateTime={item.at}>{formatWorkshopTimestamp(item.at)}</time></Link></li>)}</ul>}
    </Card>
  </div>
}

export function Dashboard({ role }: { role: Role }) {
  const owner = role === 'owner'
  const api = usePkbApi()
  const enabled = __DJM_DASHBOARD_KPI_API_ENABLED__ && Boolean(api)
  const recentEnabled = __DJM_DASHBOARD_RECENT_PKB_API_ENABLED__ && Boolean(api)
  const refreshEnabled = enabled || recentEnabled || oilReminderEnabled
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

  const oilApi = useOilReminder()
  const readSummary = useCallback((signal: AbortSignal) => oilApi.summary(role, signal), [oilApi, role])
  const { result: summary, retry: retrySummary } = useRead(oilReminderEnabled ? readSummary : null, 0, revision)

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
      <div className={oilReminderEnabled && !owner ? 'metrics metrics--five' : 'metrics'} aria-busy={result.status === 'loading' || summary.status === 'loading'}>
        {(oilReminderEnabled ? connectedMetrics[role] : owner ? ownerMetrics : adminMetrics).map((metric) => {
          const { title, icon, to } = metric
          if (metric.key) {
            const value = result.status === 'ready' ? result.data[metric.key] : undefined
            return <MetricCard key={title} title={title} icon={icon} to={to} value={value} note={value === undefined ? pendingNote : value === 0 ? metric.empty : metric.note} />
          }
          if (!metric.read) return <MetricCard key={title} title={title} icon={icon} note={metric.note} />
          const value = summary.status === 'ready' ? metric.read(summary.data) : undefined
          return <MetricCard key={title} title={title} icon={icon} to={to} value={value}
            note={value === undefined ? summary.status === 'error' ? 'Gagal dimuat' : 'Memuat…' : value === 0 ? metric.empty : metric.note} />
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
        {oilReminderEnabled ? <SummaryPanels owner={owner} result={summary} onRetry={retrySummary} /> : <div className="stack">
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
        </div>}
      </div>
    </>
  )
}
