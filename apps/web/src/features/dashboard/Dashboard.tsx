import { ArrowRight, Bell, Boxes, CarFront, ChartNoAxesColumn, ClipboardList, Plus, ShieldCheck, Wrench } from 'lucide-react'
import { pkbPath } from '../../app/navigation'
import { EmptyState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ButtonLink, Card, MetricCard } from '../../shared/ui/primitives'
import type { Role } from '../../app/navigation'

const adminMetrics = [
  { title: 'Mobil masuk', icon: CarFront },
  { title: 'Sedang servis', icon: Wrench },
  { title: 'Perlu persetujuan', icon: ClipboardList },
  { title: 'Stok menipis', icon: Boxes },
]

const ownerMetrics = [
  { title: 'Omzet hari ini', icon: ChartNoAxesColumn },
  { title: 'Menunggu persetujuan', icon: ShieldCheck },
  { title: 'Servis aktif', icon: Wrench },
  { title: 'Pengingat oli', icon: Bell },
]

export function Dashboard({ role }: { role: Role }) {
  const owner = role === 'owner'
  return (
    <>
      <PageHeader
        title={owner ? 'Ringkasan Bengkel' : 'Halo, Admin'}
        description="Data operasional bengkel belum tersedia."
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
      <div className="metrics">
        {(owner ? ownerMetrics : adminMetrics).map((metric) => <MetricCard key={metric.title} {...metric} />)}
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
            <EmptyState icon={Wrench} title="Belum ada pekerjaan yang dapat ditampilkan" />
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
