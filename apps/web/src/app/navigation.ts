import { ChartNoAxesColumn, Ellipsis, House, Package, Receipt, ShieldCheck, Wrench } from 'lucide-react'
import type { Role } from '../features/auth/session-state'
export type { Role } from '../features/auth/session-state'

export const roleLabels: Record<Role, string> = { admin: 'Admin / Kasir', owner: 'Owner' }
export const pkbPath = '/servis/baru'
export const pkbIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
export const masterPath = '/lainnya/master-data'
export const sparepartMasterPath = `${masterPath}/sparepart`
export const procurementPath = '/pengadaan'
export const overnightPath = '/servis/menginap'
export const settingsPath = '/lainnya/pengaturan'

export const sections = {
  home: { path: '/', label: 'Beranda', icon: House },
  service: { path: '/servis', label: 'Servis', icon: Wrench },
  stock: { path: '/stok', label: 'Stok', icon: Package },
  cashier: { path: '/kasir', label: 'Kasir', icon: Receipt },
  approvals: { path: '/persetujuan', label: 'Persetujuan', icon: ShieldCheck },
  reports: { path: '/laporan', label: 'Laporan', icon: ChartNoAxesColumn },
  more: { path: '/lainnya', label: 'Lainnya', icon: Ellipsis },
} as const

export type Section = keyof typeof sections

export const primaryNav: Record<Role, readonly Section[]> = {
  admin: ['home', 'service', 'stock', 'cashier', 'more'],
  owner: ['home', 'approvals', 'service', 'reports', 'more'],
}
