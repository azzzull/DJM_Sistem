import { Boxes, ClipboardCheck, Home, Database, LogOut, PanelLeft, PanelTop, Wrench } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { getState, inboxCount, signIn, useData, useSession } from './data/store.ts'
import { Today } from './pages/Today.tsx'
import { Login } from './pages/Login.tsx'
import { ServiceList } from './pages/ServiceList.tsx'
import { Intake } from './pages/Intake.tsx'
import { PkbDetail } from './pages/PkbDetail.tsx'
import { QuoteBuilder } from './pages/QuoteBuilder.tsx'
import { Inbox } from './pages/Inbox.tsx'
import { Stock } from './pages/Stock.tsx'
import { Procurement } from './pages/Procurement.tsx'
import { Master } from './pages/Master.tsx'
import { Proposals } from './pages/Proposals.tsx'

type NavItem = { to: string; label: string; icon: typeof Home; count?: boolean }

function Shell() {
  const session = useSession()
  const count = useData((s) => inboxCount(s))
  const [nav, setNav] = useState<'side' | 'top'>(() => (localStorage.getItem('djm-v2-nav') === 'top' ? 'top' : 'side'))
  const location = useLocation()
  if (!session) return <Navigate to="/masuk" replace state={{ from: location.pathname }} />
  const owner = session.role === 'owner'
  const items: NavItem[] = owner
    ? [{ to: '/persetujuan', label: 'Persetujuan', icon: ClipboardCheck, count: true }, { to: '/servis', label: 'Servis', icon: Wrench }, { to: '/stok', label: 'Stok', icon: Boxes }, { to: '/master', label: 'Data', icon: Database }]
    : [{ to: '/', label: 'Hari Ini', icon: Home }, { to: '/servis', label: 'Servis', icon: Wrench }, { to: '/stok', label: 'Stok', icon: Boxes }, { to: '/master', label: 'Data', icon: Database }]
  const toggle = () => { const n = nav === 'side' ? 'top' : 'side'; setNav(n); try { localStorage.setItem('djm-v2-nav', n) } catch { /* abaikan */ } }
  const links = (cls: string) => items.map((i) => (
    <NavLink key={i.to} to={i.to} end={i.to === '/'} className={cls} aria-current={undefined}>
      <i.icon aria-hidden />{i.label}{i.count && count > 0 ? <span className="nav-count" aria-label={`${count} menunggu`}>{count}</span> : null}
    </NavLink>
  ))
  return (
    <div className="shell" data-nav={nav}>
      <header className="topbar">
        <Link to={owner ? '/persetujuan' : '/'} className="brand">
          <img src="/djm-192.png" alt="" /><span><span className="brand-name">Diant Jaya Motor</span><br /><span className="brand-sub">{owner ? 'Owner' : 'Admin / Kasir'}</span></span>
        </Link>
        <nav className="nav-desktop" aria-label="Menu utama">{links('nav-link')}</nav>
        <div className="topbar-end">
          <button type="button" className="btn btn-ghost btn-sm only-desktop" onClick={toggle} aria-label={nav === 'side' ? 'Pindah menu ke atas' : 'Pindah menu ke samping'}>
            {nav === 'side' ? <PanelTop aria-hidden /> : <PanelLeft aria-hidden />}{nav === 'side' ? 'Menu atas' : 'Menu samping'}
          </button>
          <div className="user-chip"><span className="avatar" aria-hidden>{session.name.slice(0, 2).toUpperCase()}</span><span className="only-desktop"><strong>{session.name}</strong></span></div>
          <button type="button" className="btn btn-text btn-sm" onClick={() => signIn(null)}><LogOut aria-hidden />Keluar</button>
        </div>
      </header>
      <main className="content"><Outlet /></main>
      <nav className="bottom-nav" aria-label="Menu utama">{links('nav-link')}</nav>
    </div>
  )
}

export function App() {
  const session = useSession()
  void getState
  return (
    <Routes>
      <Route path="/masuk" element={<Login />} />
      <Route element={<Shell />}>
        <Route index element={session?.role === 'owner' ? <Navigate to="/persetujuan" replace /> : <Today />} />
        <Route path="servis" element={<ServiceList />} />
        <Route path="servis/baru" element={<Intake />} />
        <Route path="servis/:id" element={<PkbDetail />} />
        <Route path="servis/:id/penawaran" element={<QuoteBuilder />} />
        <Route path="persetujuan" element={<Inbox />} />
        <Route path="stok" element={<Stock />} />
        <Route path="pengadaan" element={<Procurement />} />
        <Route path="master" element={<Navigate to="/master/customers" replace />} />
        <Route path="master/:kind" element={<Master />} />
        <Route path="usulan" element={<Proposals />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
