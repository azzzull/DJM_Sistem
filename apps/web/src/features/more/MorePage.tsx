import { BellRing, CarFront, ChevronRight, Database, Settings, ShoppingCart, Truck } from 'lucide-react'
import { Link } from 'react-router'
import { masterPath, overnightPath, procurementPath, sections, settingsPath } from '../../app/navigation'
import type { Role } from '../../app/navigation'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Card } from '../../shared/ui/primitives'
import { materialPurchasePath } from '../material-purchase/materialPurchaseApi'
import { oilReminderPath } from '../oil-reminder/oilReminder'

export function MorePage({ role }: { role: Role }) {
  return (
    <>
      <PageHeader title="Menu Lainnya" description="Fitur pendukung operasional bengkel." />
      <Card>
        <ul className="menu-list">
          {role === 'owner' && [sections.stock, sections.cashier].map(({ path, label, icon: Icon }) => (
            <li key={path}>
              <Link className="menu-row menu-link" to={path}>
                <span className="menu-icon"><Icon size={20} aria-hidden="true" /></span>
                <strong>{label}</strong>
                <ChevronRight size={18} className="text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
          <li>
            <Link className="menu-row menu-link" to={materialPurchasePath}>
              <span className="menu-icon"><ShoppingCart size={20} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Belanja Material</strong><small>Catat belanja sparepart dan laporan pembelian</small></div>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </Link>
          </li>
          <li>
            <Link className="menu-row menu-link" to={masterPath}>
              <span className="menu-icon"><Database size={20} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Master Data</strong><small>Pelanggan, kendaraan, dan katalog kendaraan</small></div>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </Link>
          </li>
          <li>
            <Link className="menu-row menu-link" to={overnightPath}>
              <span className="menu-icon"><CarFront size={20} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Kendaraan Menginap</strong><small>Mobil yang masih di bengkel setelah tutup</small></div>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </Link>
          </li>
          <li>
            <Link className="menu-row menu-link" to={oilReminderPath}>
              <span className="menu-icon"><BellRing size={20} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Pengingat Servis</strong><small>Oli, tune up, rem, timing belt, power steering</small></div>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </Link>
          </li>
          <li>
            <Link className="menu-row menu-link" to={procurementPath}>
              <span className="menu-icon"><Truck size={20} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Pengadaan</strong><small>Ajukan, beli, dan terima sparepart</small></div>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </Link>
          </li>
          <li>
            <Link className="menu-row menu-link" to={settingsPath}>
              <span className="menu-icon"><Settings size={20} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Pengaturan</strong><small>Akun dan push notification perangkat ini</small></div>
              <ChevronRight size={18} className="text-muted" aria-hidden="true" />
            </Link>
          </li>
        </ul>
      </Card>
    </>
  )
}
