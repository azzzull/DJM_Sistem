import { Bell, ChevronUp, ShieldCheck, ShoppingCart, Truck, Users } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { useAuth, useCurrentStaff } from '../features/auth/AuthProvider'
import { ownerInboxEnabled } from '../features/approvals/approvalsConfig'
import { useInboxBadge, useInboxPolling } from '../features/approvals/approvalsApi'
import { procurementEnabled } from '../features/procurement/procurementConfig'
import { materialPurchaseEnabled, materialPurchasePath } from '../features/material-purchase/materialPurchaseApi'
import { notificationsEnabled } from '../features/notifications/notificationsConfig'
import { useNotificationPolling, useUnreadNotifications } from '../features/notifications/notificationsApi'
import { NotificationsPanel } from '../features/notifications/NotificationsPanel'
import { AnchoredPopover } from '../features/notifications/NotificationPopover'
import { DialogShell } from '../shared/ui/DialogShell'
import { EmptyState, OfflineNotice } from '../shared/ui/feedback'
import { AppUpdateNotice } from './AppUpdateNotice'
import { Button } from '../shared/ui/primitives'
import { focusedTypingField, keyboardThreshold, revealField } from '../shared/ui/keyboard'
import { masterPath, primaryNav, procurementPath, roleLabels, sections } from './navigation'
import type { Role, Section } from './navigation'

const logo = '/djm-logo-official-reference.jpg'

type NavProps = { role: Role; section?: Section }

function NavItems({ role, section, items, desktop = false }: NavProps & {
  items?: readonly Section[]
  desktop?: boolean
}) {
  const { pathname } = useLocation()
  const path = pathname.replace(/\/+$/, '') || '/'
  const current = section && (desktop || primaryNav[role].includes(section) ? section : 'more')
  const badge = useInboxBadge()
  return (
    <ul className="nav-list">
      {(items ?? primaryNav[role]).map((item) => {
        const { path: href, label, icon: Icon } = sections[item]
        const exact = desktop ? path === href : item === section
        return (
          <li key={item}>
            <Link to={href} className="nav-link" aria-current={item === current ? (exact ? 'page' : 'location') : undefined}>
              <Icon aria-hidden="true" />
              <span>{desktop && item === 'service' ? 'Servis / PKB' : label}</span>
              {ownerInboxEnabled && item === 'approvals' && role === 'owner' && badge.count > 0 &&
                <span className={'nav-badge' + (badge.fresh ? ' nav-badge--new' : '')}
                  aria-label={`${badge.count} menunggu keputusan${badge.fresh ? ', ada yang baru' : ''}`}>{badge.count > 99 ? '99+' : badge.count}</span>}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

// Match the existing compact sidebar breakpoint in shell.css.
const desktopQuery = '(width > 850px)'
const isDesktop = () => window.matchMedia(desktopQuery).matches

function subscribeDesktop(onChange: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function Sidebar({ role, section, desktop, notify, account, name }: NavProps & {
  desktop: boolean
  notify: (anchor: HTMLElement) => void
  account: () => void
  name: string
}) {
  const path = useLocation().pathname.replace(/\/+$/, '') || '/'
  const masterActive = path === masterPath || path.startsWith(`${masterPath}/`)
  const procurementActive = path === procurementPath || path.startsWith(procurementPath + '/')
  const belanjaActive = path === materialPurchasePath || path.startsWith(materialPurchasePath + '/')

  return (
    <aside className={`sidebar${desktop ? ' sidebar--desktop' : ''}`}>
      <div className="sidebar-header">
        <Link className="sidebar-brand" to="/" aria-label="Diant Jaya Motor, beranda">
          <img src={logo} alt="" className="brand-desktop" />
          <strong>Diant Jaya Motor</strong>
        </Link>
        {desktop && <NotificationButton onClick={notify} />}
      </div>
      {desktop ? (
        <>
          <nav className="sidebar-scroll" aria-label="Navigasi utama">
            <div>
              <p className="nav-title">Operasional</p>
              <NavItems role={role} section={section} desktop items={['home', 'service', 'stock', 'cashier']} />
            </div>
            {role === 'owner' && <div>
              <p className="nav-title">Pengawasan</p>
              <NavItems role={role} section={section} desktop items={['approvals', 'reports']} />
            </div>}
            <ul className="nav-list sidebar-master">
              {materialPurchaseEnabled && <li><Link to={materialPurchasePath} className="nav-link"
                aria-current={belanjaActive ? (path === materialPurchasePath ? 'page' : 'location') : undefined}>
                <ShoppingCart aria-hidden="true" /><span>Belanja Material</span>
              </Link></li>}
              {procurementEnabled && <li><Link to={procurementPath} className="nav-link"
                aria-current={procurementActive ? (path === procurementPath ? 'page' : 'location') : undefined}>
                <Truck aria-hidden="true" /><span>Pengadaan</span>
              </Link></li>}
              <li><Link to={masterPath} className="nav-link" aria-current={masterActive ? (path === masterPath ? 'page' : 'location') : undefined}>
                <Users aria-hidden="true" /><span>Master Data</span>
              </Link></li>
            </ul>
          </nav>
          <div className="sidebar-profile">
            <Button variant="ghost" aria-label="Akun" aria-haspopup="dialog" className="sidebar-profile-trigger" onClick={account}>
              <span className="avatar" aria-hidden="true">{initials(name)}</span>
              <span className="sidebar-profile-name"><strong title={name}>{name}</strong><small>{roleLabels[role]}</small></span>
              <ChevronUp size={16} aria-hidden="true" />
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="nav-title">Menu utama</p>
          <nav aria-label="Navigasi utama"><NavItems role={role} section={section} /></nav>
          <div className="sidebar-footer">
            <span><ShieldCheck size={14} aria-hidden="true" /> {roleLabels[role]}</span>
            <strong>Ruang kerja bengkel</strong>
          </div>
        </>
      )}
    </aside>
  )
}

export function BottomNav(props: NavProps) {
  return <nav className="bottom-nav" aria-label="Navigasi utama"><NavItems {...props} /></nav>
}

function NotificationButton({ onClick }: { onClick: (anchor: HTMLElement) => void }) {
  const unread = useUnreadNotifications()
  const count = notificationsEnabled ? unread : 0
  return <Button className="icon-button" variant="ghost" aria-label={count > 0 ? `Notifikasi, ${count} belum dibaca` : 'Notifikasi'}
    aria-haspopup="dialog" onClick={(event) => onClick(event.currentTarget)}>
    <Bell size={18} aria-hidden="true" />
    {count > 0 && <span className="notification-dot" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
  </Button>
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toLocaleUpperCase('id-ID')
}

function Topbar({ role, section, notify, account }: NavProps & { notify: (anchor: HTMLElement) => void; account: () => void }) {
  return (
    <header className="topbar">
      <div className="topbar-title">
        <img src={logo} alt="" className="brand-mobile" />
        <div className="min-w-0">
          <span>{section ? sections[section].label : 'Diant Jaya Motor'}</span>
          <small>Operasional Bengkel</small>
        </div>
      </div>
      <div className="topbar-actions">
        <span className="role-chip"><ShieldCheck size={14} aria-hidden="true" /> {roleLabels[role]}</span>
        <NotificationButton onClick={notify} />
        <Button className="avatar account-trigger" variant="ghost" aria-label="Akun" aria-haspopup="dialog" onClick={account}>
          {role === 'owner' ? 'OW' : 'AD'}
        </Button>
      </div>
    </header>
  )
}

function ShellDialogs({ role, staffName, active, anchor, dismiss }: {
  role: Role
  staffName: string
  active: 'notifications' | 'account'
  anchor: HTMLElement | null
  dismiss: () => void
}) {
  const { signOut } = useAuth()
  return active === 'notifications' ? (
    anchor ? <AnchoredPopover anchor={anchor} label="Notifikasi" onDismiss={dismiss}>
      {notificationsEnabled ? <NotificationsPanel dismiss={dismiss} /> : <EmptyState icon={Bell} title="Notifikasi belum tersedia" />}
    </AnchoredPopover> : null
  ) : (
    <DialogShell open onDismiss={dismiss} title="Akun" description={staffName} lightDismiss
      footer={<Button onClick={() => void signOut()}>Keluar</Button>}>
      <p className="subheading">{roleLabels[role]}</p>
    </DialogShell>
  )
}

export function AppShell({ role, section, children }: NavProps & { children: ReactNode }) {
  useInboxPolling(ownerInboxEnabled && role === 'owner')
  useNotificationPolling()
  const { pathname } = useLocation()
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop)
  const staffName = useCurrentStaff()?.full_name || roleLabels[role]
  const [overlay, setOverlay] = useState<{ path: string; type: 'notifications' | 'account'; anchor?: HTMLElement } | null>(null)
  // Klik lonceng saat panel terbuka: popover sudah tertutup oleh klik-di-luar, jadi jangan dibuka lagi.
  const closedAt = useRef<{ anchor: HTMLElement; at: number } | null>(null)
  const notify = (anchor: HTMLElement) => {
    if (closedAt.current?.anchor === anchor && performance.now() - closedAt.current.at < 400) return
    setOverlay({ path: pathname, type: 'notifications', anchor })
  }
  const account = () => setOverlay({ path: pathname, type: 'account' })
  const dismissOverlay = () => {
    if (overlay?.anchor) closedAt.current = { anchor: overlay.anchor, at: performance.now() }
    setOverlay(null)
  }
  const lastPath = useRef(pathname)
  const scrollRegion = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    if (pathname === lastPath.current) return
    lastPath.current = pathname
    setOverlay(null)
    window.scrollTo(0, 0)
    scrollRegion.current?.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [pathname])

  useEffect(() => {
    const region = scrollRegion.current
    if (!region) return
    const mobile = window.matchMedia('(max-width: 700px)')
    const viewport = window.visualViewport
    let frame = 0
    let shouldRevealField = false
    let layoutWidth = window.innerWidth
    let restingHeight = window.innerHeight

    // Berlaku di semua halaman: nav disembunyikan selama keyboard terbuka dan area form menyusut ke atas keyboard.
    function syncKeyboardViewport() {
      if (!region) return
      const reveal = shouldRevealField
      shouldRevealField = false
      const field = mobile.matches && (!viewport || viewport.scale === 1) ? focusedTypingField() : null
      const { innerHeight, innerWidth } = window
      const visibleBottom = field && viewport ? viewport.offsetTop + viewport.height : innerHeight
      const inset = Math.max(0, innerHeight - visibleBottom)
      if (inset > 1) region.style.setProperty('--keyboard-inset', `${inset}px`)
      else region.style.removeProperty('--keyboard-inset')

      // Compare with the last full height for browsers that resize both viewports.
      restingHeight = field && layoutWidth === innerWidth ? Math.max(restingHeight, innerHeight) : innerHeight
      layoutWidth = innerWidth
      const keyboardOpen = field !== null && restingHeight - (viewport?.height ?? innerHeight) >= keyboardThreshold
      region.toggleAttribute('data-keyboard-open', keyboardOpen)

      if (!keyboardOpen) {
        // iOS dapat meninggalkan dokumen tergeser setelah keyboard ditutup, sehingga nav tertahan di atas.
        if (mobile.matches && (!viewport || viewport.scale === 1) && (window.scrollY > 0 || (viewport?.offsetTop ?? 0) > 0)) window.scrollTo(0, 0)
        return
      }
      const popover = field.closest<HTMLElement>('[popover]')
      // DialogShell already fits and scrolls its body against the visual viewport.
      if (reveal && (popover || region.contains(field) && !field.closest('dialog'))) revealField(field, popover ?? region)
    }

    function scheduleSync(reveal: boolean) {
      shouldRevealField ||= reveal
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(syncKeyboardViewport)
    }
    const onResize = () => scheduleSync(true)
    // Geseran viewport tidak menggulir ulang, supaya pengguna bebas menjauh dari isian aktif.
    const onQuietChange = () => scheduleSync(false)

    window.addEventListener('resize', onResize)
    viewport?.addEventListener('resize', onResize)
    viewport?.addEventListener('scroll', onQuietChange)
    document.addEventListener('focusin', onResize)
    document.addEventListener('focusout', onQuietChange)
    onQuietChange()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
      viewport?.removeEventListener('resize', onResize)
      viewport?.removeEventListener('scroll', onQuietChange)
      document.removeEventListener('focusin', onResize)
      document.removeEventListener('focusout', onQuietChange)
      region.style.removeProperty('--keyboard-inset')
      region.removeAttribute('data-keyboard-open')
    }
  }, [])

  return (
    <>
      <a className="skip-link" href="#konten">Lewati ke konten</a>
      <Sidebar role={role} section={section} desktop={desktop} notify={notify} account={account} name={staffName} />
      <div className="shell" ref={scrollRegion}>
        {!desktop && <Topbar role={role} section={section} notify={notify} account={account} />}
        <main className="content" id="konten" tabIndex={-1} ref={main}>
          <OfflineNotice />
          <AppUpdateNotice />
          {children}
        </main>
      </div>
      <BottomNav role={role} section={section} />
      {overlay?.path === pathname && <ShellDialogs key={overlay.type} role={role} staffName={staffName}
        active={overlay.type} anchor={overlay.anchor ?? null} dismiss={dismissOverlay} />}
    </>
  )
}
