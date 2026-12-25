import { ArrowRight, Bell, FileText, Settings, ShoppingCart, Truck, Users } from 'lucide-react'
import { Link } from 'react-router'
import { masterPath, procurementPath, sections, settingsPath } from '../../app/navigation'
import type { Role } from '../../app/navigation'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Card, StatusBadge } from '../../shared/ui/primitives'
import { materialPurchaseEnabled, materialPurchasePath } from '../material-purchase/materialPurchaseApi'
import { oilReminderEnabled, oilReminderPath } from '../oil-reminder/oilReminder'
import { procurementEnabled } from '../procurement/procurementConfig'

const supportingModules = [
  { label: 'Pengingat Ganti Oli', description: 'Tindak lanjut pelanggan', icon: Bell },
  { label: 'Pembelian & Jasa Luar', description: 'Part dan jasa bengkel rekanan', icon: Truck },
  { label: 'Dokumen Bengkel', description: 'PKB, kwitansi, nota, dan surat titipan', icon: FileText },
]

export function MorePage({ role }: { role: Role }) {
  return (
    <>
      <PageHeader title="Menu Lainnya" description="Fitur pendukung operasional bengkel." />
      <Card>
        <ul className="menu-list">
          {role === 'owner' && [sections.stock, sections.cashier].map(({ path, label, icon: Icon }) => (
            <li key={path}>
              <Link className="menu-row menu-link" to={path}>
                <span className="menu-icon"><Icon size={21} aria-hidden="true" /></span>
                <strong>{label}</strong>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            </li>
          ))}
          {materialPurchaseEnabled && <li>
            <Link className="menu-row menu-link" to={materialPurchasePath}>
              <span className="menu-icon"><ShoppingCart size={21} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Belanja Material</strong><small>Catat belanja sparepart dan laporan pembelian</small></div>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </li>}
          <li>
            <Link className="menu-row menu-link" to={masterPath}>
              <span className="menu-icon"><Users size={21} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Master Data</strong><small>Pelanggan, kendaraan, dan katalog kendaraan</small></div>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </li>
          {supportingModules.map(({ label, description, icon: Icon }) => procurementEnabled && Icon === Truck ? (
            <li key={label}><Link className="menu-row menu-link" to={procurementPath}>
              <span className="menu-icon"><Truck size={21} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Pengadaan</strong><small>Ajukan, beli, dan terima sparepart</small></div>
              <ArrowRight size={17} aria-hidden="true" />
            </Link></li>
          ) : oilReminderEnabled && Icon === Bell ? (
            <li key={label}><Link className="menu-row menu-link" to={oilReminderPath}>
              <span className="menu-icon"><Bell size={21} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>{label}</strong><small>{description}</small></div>
              <ArrowRight size={17} aria-hidden="true" />
            </Link></li>
          ) : (
            <li key={label}>
              <div className="menu-row">
                <span className="menu-icon"><Icon size={21} aria-hidden="true" /></span>
                <div className="min-w-0">
                  <strong>{label}</strong>
                  <small>{description}</small>
                </div>
                <StatusBadge>Belum tersedia</StatusBadge>
              </div>
            </li>
          ))}
          <li>
            <Link className="menu-row menu-link" to={settingsPath}>
              <span className="menu-icon"><Settings size={21} aria-hidden="true" /></span>
              <div className="min-w-0"><strong>Pengaturan</strong><small>Akun dan push notification perangkat ini</small></div>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </li>
        </ul>
      </Card>
    </>
  )
}
