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
import { masterPath, pkbPath, primaryNav, procurementPath, roleLabels, sections } from './navigation'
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
  const isPkb = pathname.replace(/\/+$/, '') === pkbPath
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

    function syncKeyboardViewport() {
      if (!region) return
      const revealField = shouldRevealField
      shouldRevealField = false
      const field = document.activeElement
      const editing = mobile.matches && (!viewport || viewport.scale === 1) && main.current?.contains(field) &&
        field?.matches('input:not([type="checkbox"], [type="radio"], [readonly]), textarea:not([readonly]), [contenteditable="true"]')
      const { innerHeight, innerWidth } = window
      const visibleBottom = editing && viewport ? viewport.offsetTop + viewport.height : innerHeight
      const inset = Math.max(0, innerHeight - visibleBottom)
      if (inset > 1) region.style.setProperty('--keyboard-inset', `${inset}px`)
      else region.style.removeProperty('--keyboard-inset')

      // Compare with the last full height for browsers that resize both viewports.
      restingHeight = editing && layoutWidth === innerWidth ? Math.max(restingHeight, innerHeight) : innerHeight
      layoutWidth = innerWidth
      const keyboardOpen = isPkb && editing && restingHeight - (viewport?.height ?? innerHeight) >= 80
      region.toggleAttribute('data-keyboard-open', Boolean(keyboardOpen))

      // DialogShell already fits and scrolls its body against the visual viewport.
      if (!revealField || !editing || !field || (isPkb && !keyboardOpen) || field.closest('dialog')) return
      const scroller = field.closest<HTMLElement>('[popover]') ?? region
      const bottom = Math.min(scroller.getBoundingClientRect().bottom, visibleBottom)
      const padding = parseFloat(getComputedStyle(scroller).scrollPaddingBlockEnd) || 0
      const clipped = field.getBoundingClientRect().bottom - bottom + padding
      if (clipped > 0) scroller.scrollBy({ top: Math.ceil(clipped), behavior: 'instant' })
    }

    function scheduleSync(reveal: boolean) {
      shouldRevealField ||= reveal
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(syncKeyboardViewport)
    }
    const onResize = () => scheduleSync(true)
    const onViewportScroll = () => scheduleSync(!isPkb)
    const onBlur = () => scheduleSync(false)

    window.addEventListener('resize', onResize)
    viewport?.addEventListener('resize', onResize)
    viewport?.addEventListener('scroll', onViewportScroll)
    region.addEventListener('focusin', onResize)
    region.addEventListener('focusout', onBlur)
    onBlur()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
      viewport?.removeEventListener('resize', onResize)
      viewport?.removeEventListener('scroll', onViewportScroll)
      region.removeEventListener('focusin', onResize)
      region.removeEventListener('focusout', onBlur)
      region.style.removeProperty('--keyboard-inset')
      region.removeAttribute('data-keyboard-open')
    }
  }, [isPkb])

  return (
    <>
      <a className="skip-link" href="#konten">Lewati ke konten</a>
      <Sidebar role={role} section={section} desktop={desktop} notify={notify} account={account} name={staffName} />
      <div className={isPkb ? 'shell shell--pkb' : 'shell'} ref={scrollRegion}>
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
