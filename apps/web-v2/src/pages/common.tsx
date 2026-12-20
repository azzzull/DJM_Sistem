import { Link, NavLink } from 'react-router'
import { Badge } from '../ui.tsx'
import { pkbStatus, statusLabels, useData } from '../data/store.ts'
import { dateTime } from '../data/format.ts'
import type { Pkb, PkbStatus } from '../data/types.ts'

const tone: Record<PkbStatus, string> = { received: 'badge', diagnosing: 'badge-warn', awaiting: 'badge-info', approved: 'badge-ok', in_progress: 'badge-red', completed: 'badge-ok' }
export function StatusBadge({ pkb }: { pkb: Pkb }) { const s = pkbStatus(pkb); return <Badge tone={tone[s]}>{statusLabels[s]}</Badge> }

export function usePkbInfo(pkb: Pkb) {
  return useData((s) => ({ customer: s.customers.find((c) => c.id === pkb.customerId), vehicle: s.vehicles.find((v) => v.id === pkb.vehicleId) }))
}
export function PkbRow({ pkb, to, current, onSelect }: { pkb: Pkb; to?: string; current?: boolean; onSelect?: () => void }) {
  const { customer, vehicle } = usePkbInfo(pkb)
  const body = (
    <>
      <span className="row-between"><span className="item-title">{vehicle?.plate} · {vehicle?.brand} {vehicle?.model}</span><StatusBadge pkb={pkb} /></span>
      <span className="hint">{customer?.name} · {pkb.number}</span>
      <span className="hint">{pkb.complaint || 'Tanpa keluhan'} · {dateTime(pkb.checkedInAt)}</span>
      {pkb.custody.status === 'left' ? <span><Badge tone="badge-info">Ditinggal di bengkel</Badge></span> : null}
    </>
  )
  return to ? <Link to={to} className="item" aria-current={current ? 'true' : undefined}>{body}</Link> : <button type="button" className="item" aria-current={current ? 'true' : undefined} onClick={onSelect}>{body}</button>
}
export function BackLink({ to, children }: { to: string; children: string }) { return <Link className="back" to={to}>← {children}</Link> }

export function StockTabs() {
  return <div className="seg-tabs" style={{ maxInlineSize: '22rem' }} role="navigation" aria-label="Bagian stok">
    <NavLink to="/stok" className="seg-link">Barang</NavLink><NavLink to="/pengadaan" className="seg-link">Pengadaan</NavLink></div>
}
