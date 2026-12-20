import { Archive, CarFront, Cog, Layers3, Package, Truck, Users, Wrench } from 'lucide-react'
import { masterPath, sparepartMasterPath as sparepartPath } from '../../app/navigation'
import { Card } from '../../shared/ui/primitives'
import { EmptyState } from '../../shared/ui/feedback'
import { DetailHeader, ModuleCard } from '../../shared/ui/management'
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
import { SparepartDirectoryPage, SparepartDetailPage } from '../inventory-master/SparepartPages'
import { SupplierDirectoryPage, SupplierDetailPage } from '../inventory-master/SupplierPages'
import { RackDirectoryPage, RackDetailPage } from '../inventory-master/RackPages'
import { rackMasterEnabled } from '../inventory-master/inventoryApi'
import { ServiceCatalogPage, ServiceCatalogDetailPage, serviceCatalogPath } from '../service-pricelist/ServiceCatalogPages'
import { servicePricelistEnabled } from '../service-pricelist/servicePricelistApi'

const catalogPath = `${masterPath}/katalog-kendaraan`
const supplierPath = `${masterPath}/supplier`
const rackPath = `${masterPath}/rak`

const modules = [
  { title: 'Pelanggan', description: 'Kelola kontak, status, dan profil pelanggan.', icon: Users, to: customerPath },
  { title: 'Kendaraan', description: 'Cari dan daftarkan kendaraan, serta lihat identitasnya.', icon: CarFront, to: vehiclePath,
    status: vehicleRegistryEnabled() ? undefined : 'Daftar belum tersedia' },
  { title: 'Merek & Model Kendaraan', description: 'Kelola merek dan model kendaraan.', icon: Layers3, to: catalogPath,
    status: vehicleCatalogManagementEnabled() ? undefined : 'Akses terbatas' },
  { title: 'Mekanik', description: 'Kelola kontak, spesialisasi, dan status mekanik.', icon: Wrench, to: mechanicPath,
    status: mechanicManagementEnabled() ? undefined : 'API belum aktif' },
  { title: 'Supplier', description: 'Kelola kontak pemasok dan mitra bengkel.', icon: Truck, to: supplierPath },
  { title: 'Sparepart', description: 'Kelola katalog suku cadang dan satuannya.', icon: Cog, to: sparepartPath },
  { title: 'Lokasi Rak', description: 'Kelola lokasi penyimpanan suku cadang.', icon: Archive,
    to: rackMasterEnabled ? rackPath : undefined, status: rackMasterEnabled ? undefined : 'Belum tersedia' },
  ...(servicePricelistEnabled ? [{ title: 'Jasa Servis', description: 'Lihat katalog dan tarif jasa per model kendaraan.',
    icon: Wrench, to: serviceCatalogPath }] : []),
]

export function MasterDataPage({ path, api = unavailableContextualApi }: { path: string; api?: ContextualApi }) {
  return <MasterDataContent path={path} api={api} />
}

function MasterDataContent({ path, api }: { path: string; api: ContextualApi }) {
  if (path === customerPath) return <CustomerDirectoryPage api={api} />
  if (path === vehiclePath) return <VehicleDirectoryPage api={api} />
  if (path === catalogPath) return <VehicleCatalogPage />
  if (path === mechanicPath) return <MechanicDirectoryPage />
  if (path === sparepartPath) return <SparepartDirectoryPage path={sparepartPath} />
  if (path === supplierPath) return <SupplierDirectoryPage path={supplierPath} />
  if (rackMasterEnabled && path === rackPath) return <RackDirectoryPage path={rackPath} />
  const rackId = path.startsWith(`${rackPath}/`) ? path.slice(rackPath.length + 1) : ''
  if (rackMasterEnabled && vehicleIdPattern.test(rackId)) {
    return <RackDetailPage key={rackId} path={rackPath} sparepartPath={sparepartPath} id={rackId.toLowerCase()} />
  }
  if (servicePricelistEnabled && path === serviceCatalogPath) return <ServiceCatalogPage />
  const serviceId = path.startsWith(`${serviceCatalogPath}/`) ? path.slice(serviceCatalogPath.length + 1) : ''
  if (servicePricelistEnabled && vehicleIdPattern.test(serviceId)) {
    return <ServiceCatalogDetailPage key={serviceId} id={serviceId.toLowerCase()} />
  }
  const sparepartId = path.startsWith(`${sparepartPath}/`) ? path.slice(sparepartPath.length + 1) : ''
  if (vehicleIdPattern.test(sparepartId)) return <SparepartDetailPage path={sparepartPath} supplierPath={supplierPath} id={sparepartId.toLowerCase()} />
  const supplierId = path.startsWith(`${supplierPath}/`) ? path.slice(supplierPath.length + 1) : ''
  if (vehicleIdPattern.test(supplierId)) return <SupplierDetailPage path={supplierPath} id={supplierId.toLowerCase()} />
  const vehicleId = path.startsWith(`${vehiclePath}/`) ? path.slice(vehiclePath.length + 1) : ''
  if (vehicleIdPattern.test(vehicleId)) return <VehicleDetailPage id={vehicleId.toLowerCase()} />
  const id = path.startsWith(`${customerPath}/`) ? path.slice(customerPath.length + 1) : ''
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return <CustomerDetailPage id={id.toLowerCase()} api={api} />

  if (path === masterPath) return <>
    <DetailHeader title="Master Data" description="Kelola data dasar untuk operasional Diant Jaya Motor."
      backTo="/lainnya" backLabel="Kembali ke Lainnya" />
    <ul className="module-grid" aria-label="Modul Master Data" role="list">
      {modules.map((module) => <li key={module.title}><ModuleCard {...module}
        status={module.to === customerPath && !customerListEnabled() ? 'Daftar belum tersedia' : module.status} /></li>)}
    </ul>
  </>

  const current = modules.find(({ to }) => to === path)
  return <>
    <DetailHeader title={current?.title ?? 'Master Data'} description={current?.description}
      backTo={masterPath} backLabel="Kembali ke Master Data" />
    <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6">
      <EmptyState icon={Package} title="Halaman Master Data tidak ditemukan" />
    </Card>
  </>
}
