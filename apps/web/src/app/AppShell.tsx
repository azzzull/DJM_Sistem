import { Bell, BellRing, CarFront, ChevronUp, Database, LogOut, Settings, ShieldCheck, ShoppingCart, Truck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { useAuth, useCurrentStaff } from '../features/auth/AuthProvider'
import { useInboxBadge, useInboxPolling } from '../features/approvals/approvalsApi'
import { materialPurchasePath } from '../features/material-purchase/materialPurchaseApi'
import { useNotificationPolling, useUnreadNotifications } from '../features/notifications/notificationsApi'
import { oilReminderPath } from '../features/oil-reminder/oilReminder'
import { NotificationsPanel } from '../features/notifications/NotificationsPanel'
import { AnchoredPopover } from '../features/notifications/NotificationPopover'
import { OfflineNotice } from '../shared/ui/feedback'
import { AppUpdateNotice } from './AppUpdateNotice'
import { Button } from '../shared/ui/primitives'
import { focusedTypingField, keyboardThreshold, revealField } from '../shared/ui/keyboard'
import { masterPath, overnightPath, primaryNav, procurementPath, roleLabels, sections, settingsPath } from './navigation'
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
              {(item === 'approvals') && role === 'owner' && badge.count > 0 &&
                <span className={'nav-badge' + (badge.fresh ? ' nav-badge--new' : '')}
                  aria-label={`${badge.count} menunggu keputusan${badge.fresh ? ', ada yang baru' : ''}`}>{badge.count > 99 ? '99+' : badge.count}</span>}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function SideLinks({ links }: { links: readonly (readonly [string, string, LucideIcon])[] }) {
  const path = useLocation().pathname.replace(/\/+$/, '') || '/'
  return <ul className="nav-list">
    {links.map(([href, label, Icon]) => <li key={href}>
      <Link to={href} className="nav-link" aria-current={path === href ? 'page' : path.startsWith(`${href}/`) ? 'location' : undefined}>
        <Icon aria-hidden="true" /><span>{label}</span>
      </Link>
    </li>)}
  </ul>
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
  account: (anchor: HTMLElement) => void
  name: string
}) {
  const overnight = useLocation().pathname.replace(/\/+$/, '') === overnightPath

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
              <NavItems role={role} section={overnight ? undefined : section} desktop items={['home', 'service', 'stock', 'cashier']} />
              <SideLinks links={[[overnightPath, 'Kendaraan Menginap', CarFront], [oilReminderPath, 'Pengingat Servis', BellRing]]} />
            </div>
            {role === 'owner' && <div>
              <p className="nav-title">Pengawasan</p>
              <NavItems role={role} section={section} desktop items={['approvals', 'reports']} />
            </div>}
            <div><p className="nav-title">Pembelian dan data</p>
            <SideLinks links={[[materialPurchasePath, 'Belanja Material', ShoppingCart], [procurementPath, 'Pengadaan', Truck], [masterPath, 'Master Data', Database]]} /></div>
          </nav>
          <div className="sidebar-profile">
            <Button variant="ghost" aria-label="Akun" aria-haspopup="dialog" className="sidebar-profile-trigger" onClick={(event) => account(event.currentTarget)}>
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
  const count = unread
  return <Button className="icon-button" variant="ghost" aria-label={count > 0 ? `Notifikasi, ${count} belum dibaca` : 'Notifikasi'}
    aria-haspopup="dialog" onClick={(event) => onClick(event.currentTarget)}>
    <Bell size={18} aria-hidden="true" />
    {count > 0 && <span className="notification-dot" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
  </Button>
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toLocaleUpperCase('id-ID')
}

function Topbar({ role, section, notify, account }: NavProps & { notify: (anchor: HTMLElement) => void; account: (anchor: HTMLElement) => void }) {
  return (
    <header className="topbar">
      <div className="topbar-title">
        <img src={logo} alt="" className="brand-mobile" />
        <div className="min-w-0">
          <span>{section ? sections[section].label : 'Diant Jaya Motor'}</span>
        </div>
      </div>
      <div className="topbar-actions">
        <span className="role-chip">{roleLabels[role]}</span>
        <NotificationButton onClick={notify} />
        <Button className="avatar account-trigger" variant="ghost" aria-label="Akun" aria-haspopup="dialog" onClick={(event) => account(event.currentTarget)}>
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
  anchor: HTMLElement
  dismiss: () => void
}) {
  const { signOut } = useAuth()
  return active === 'notifications' ? (
    <AnchoredPopover anchor={anchor} label="Notifikasi" onDismiss={dismiss}>
      <NotificationsPanel dismiss={dismiss} />
    </AnchoredPopover>
  ) : (
    <AnchoredPopover anchor={anchor} label="Akun" width={256} onDismiss={dismiss}>
      <p className="wrap-anywhere px-1 pb-2"><strong className="block">{staffName}</strong><small className="text-muted">{roleLabels[role]}</small></p>
      <Link to={settingsPath} className="button button--text w-full justify-start" onClick={dismiss}><Settings size={18} aria-hidden="true" />Pengaturan</Link>
      <Button variant="text" className="w-full justify-start" onClick={() => void signOut()}><LogOut size={18} aria-hidden="true" />Keluar</Button>
    </AnchoredPopover>
  )
}

export function AppShell({ role, section, children }: NavProps & { children: ReactNode }) {
  useInboxPolling(role === 'owner')
  useNotificationPolling()
  const { pathname } = useLocation()
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop)
  const staffName = useCurrentStaff()?.full_name || roleLabels[role]
  const [overlay, setOverlay] = useState<{ path: string; desktop: boolean; type: 'notifications' | 'account'; anchor: HTMLElement } | null>(null)
  // Klik tombol pemicu saat panel terbuka: popover sudah tertutup oleh klik-di-luar, jadi jangan dibuka lagi.
  const closedAt = useRef<{ anchor: HTMLElement; at: number } | null>(null)
  const open = (type: 'notifications' | 'account', anchor: HTMLElement) => {
    if (closedAt.current?.anchor === anchor && performance.now() - closedAt.current.at < 400) return
    setOverlay({ path: pathname, desktop, type, anchor })
  }
  const notify = (anchor: HTMLElement) => open('notifications', anchor)
  const account = (anchor: HTMLElement) => open('account', anchor)
  const dismissOverlay = () => {
    if (overlay) closedAt.current = { anchor: overlay.anchor, at: performance.now() }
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
      {/* Ganti tata letak mengganti tombol pemicunya, jadi panel ikut ditutup. */}
      {overlay?.path === pathname && overlay.desktop === desktop && <ShellDialogs key={overlay.type} role={role} staffName={staffName}
        active={overlay.type} anchor={overlay.anchor} dismiss={dismissOverlay} />}
    </>
  )
}
