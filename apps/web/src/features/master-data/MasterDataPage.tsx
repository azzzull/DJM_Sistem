import { Archive, CarFront, Cog, Layers3, Package, Truck, Users, Wrench } from 'lucide-react'
import { masterPath } from '../../app/navigation'
import { ButtonLink, Card } from '../../shared/ui/primitives'
import { PageHeader } from '../../shared/ui/PageHeader'
import { EmptyState } from '../../shared/ui/feedback'
import { ModuleCard } from '../../shared/ui/management'
import { customerListEnabled } from '../pkb/customerApi'
import { unavailableContextualApi } from '../pkb/contextualApi'
import type { ContextualApi } from '../pkb/contextualApi'
import { vehicleCatalogManagementEnabled } from '../vehicle-catalog/catalogApi'
import { MechanicDirectoryPage, mechanicPath } from '../mechanics/MechanicDirectoryPage'
import { mechanicManagementEnabled } from '../mechanics/mechanicApi'
import { CustomerDirectoryPage, customerPath } from './CustomerDirectoryPage'
import { CustomerDetailPage } from './CustomerDetailPage'
import { VehicleCatalogPage } from './VehicleCatalogPage'
import { vehicleIdPattern, vehicleRegistryEnabled } from '../vehicles/vehicleApi'
import { VehicleDirectoryPage, vehiclePath } from './VehicleDirectoryPage'
import { VehicleDetailPage } from './VehicleDetailPage'

const catalogPath = `${masterPath}/katalog-kendaraan`

const modules = [
  { title: 'Pelanggan', description: 'Kelola kontak, status, dan profil pelanggan.', icon: Users, to: customerPath },
  { title: 'Kendaraan', description: 'Cari dan daftarkan kendaraan, serta lihat identitasnya.', icon: CarFront, to: vehiclePath,
    status: vehicleRegistryEnabled() ? undefined : 'Daftar belum tersedia' },
  { title: 'Merek & Model Kendaraan', description: 'Kelola merek dan model kendaraan.', icon: Layers3, to: catalogPath,
    status: vehicleCatalogManagementEnabled() ? undefined : 'Akses terbatas' },
  { title: 'Mekanik', description: 'Kelola kontak, spesialisasi, dan status mekanik.', icon: Wrench, to: mechanicPath,
    status: mechanicManagementEnabled() ? undefined : 'API belum aktif' },
  { title: 'Supplier', description: 'Kelola kontak pemasok dan mitra bengkel.', icon: Truck, status: 'Belum tersedia' },
  { title: 'Sparepart', description: 'Kelola katalog suku cadang dan satuannya.', icon: Cog, status: 'Belum tersedia' },
  { title: 'Lokasi Rak', description: 'Kelola lokasi penyimpanan suku cadang.', icon: Archive, status: 'Belum tersedia' },
]

export function MasterDataPage({ path, api = unavailableContextualApi }: { path: string; api?: ContextualApi }) {
  if (path === customerPath) return <CustomerDirectoryPage api={api} />
  if (path === vehiclePath) return <VehicleDirectoryPage api={api} />
  if (path === catalogPath) return <VehicleCatalogPage />
  if (path === mechanicPath) return <MechanicDirectoryPage />
  const vehicleId = path.startsWith(`${vehiclePath}/`) ? path.slice(vehiclePath.length + 1) : ''
  if (vehicleIdPattern.test(vehicleId)) return <VehicleDetailPage id={vehicleId.toLowerCase()} />
  const id = path.startsWith(`${customerPath}/`) ? path.slice(customerPath.length + 1) : ''
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return <CustomerDetailPage id={id.toLowerCase()} api={api} />

  if (path === masterPath) return <>
    <PageHeader title="Master Data" description="Kelola data dasar untuk operasional Diant Jaya Motor."
      action={<ButtonLink variant="ghost" to="/lainnya">Kembali</ButtonLink>} />
    <ul className="module-grid" aria-label="Modul Master Data" role="list">
      {modules.map((module) => <li key={module.title}><ModuleCard {...module}
        status={module.to === customerPath && !customerListEnabled() ? 'Daftar belum tersedia' : module.status} /></li>)}
    </ul>
  </>

  const current = modules.find(({ to }) => to === path)
  return <>
    <PageHeader title={current?.title ?? 'Master Data'} description={current?.description}
      action={<ButtonLink variant="ghost" to={masterPath}>Kembali ke Master Data</ButtonLink>} />
    <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6">
      <EmptyState icon={Package} title="Halaman Master Data tidak ditemukan" />
    </Card>
  </>
}
