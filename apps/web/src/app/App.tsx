import { Component, lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { useCurrentStaff } from '../features/auth/AuthProvider'
import { AuthStatus } from '../features/auth/AuthScreens'
import { OwnerOnlyRoute, ProtectedRoute } from '../features/auth/guards'
import { LoginPage } from '../features/auth/LoginPage'
import { Dashboard } from '../features/dashboard/Dashboard'
import { MorePage } from '../features/more/MorePage'
import { EmptyState, ErrorState, LoadingState } from '../shared/ui/feedback'
import { PageHeader } from '../shared/ui/PageHeader'
import { ButtonLink, Card } from '../shared/ui/primitives'
import { AppShell } from './AppShell'
import { masterPath, pkbIdPattern, pkbPath, sections } from './navigation'
import type { Section } from './navigation'

const ModulePage = lazy(() => import('../features/operations/ModulePage'))
const PkbPage = lazy(() => import('../features/pkb/PkbPage'))
const PkbDetailPage = lazy(() => import('../features/pkb/PkbDetailPage'))
const MasterDataPage = lazy(() => import('../features/master-data/MasterDataPage').then(({ MasterDataPage }) => ({ default: MasterDataPage })))

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }

  render() {
    return this.state.failed
      ? <ErrorState onRetry={() => window.location.reload()} />
      : this.props.children
  }
}

function UnavailablePage({ denied }: { denied: boolean }) {
  const title = denied ? 'Akses terbatas' : 'Halaman tidak ditemukan'
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState
          title={denied ? 'Halaman ini khusus Owner' : 'Periksa kembali alamat halaman'}
          action={<ButtonLink to="/" variant="ghost">Kembali ke Beranda</ButtonLink>}
        />
      </Card>
    </>
  )
}

const routes = Object.entries(sections) as [Section, (typeof sections)[Section]][]

function OperationalRoutes() {
  const staff = useCurrentStaff()
  const { pathname } = useLocation()
  const path = pathname.replace(/\/+$/, '') || '/'
  const creatingPkb = path === pkbPath || path === '/servis/buat-pkb'
  const serviceId = path.startsWith('/servis/') ? path.slice('/servis/'.length).toLowerCase() : ''
  const readingPkb = pkbIdPattern.test(serviceId)
  const masterData = path === masterPath || path.startsWith(`${masterPath}/`)
  const section = creatingPkb || readingPkb ? 'service' : masterData ? 'more' : routes.find(([, route]) => route.path === path)?.[0]
  if (!staff) return <AuthStatus />

  const ownerOnly = section === 'approvals' || section === 'reports'
  const activeSection = ownerOnly && staff.role !== 'owner' ? undefined : section
  const page = creatingPkb ? <PkbPage />
    : readingPkb ? <PkbDetailPage id={serviceId} />
    : masterData ? <MasterDataPage path={path} />
    : section === 'home' ? <Dashboard role={staff.role} />
    : section === 'more' ? <MorePage role={staff.role} />
    : section ? <ModulePage section={section} />
    : <UnavailablePage denied={false} />

  return (
    <AppShell key={staff.user_id} role={staff.role} section={activeSection}>
      <PageBoundary key={pathname}>
        <Suspense fallback={<LoadingState />}>
          {ownerOnly ? <OwnerOnlyRoute forbidden={<UnavailablePage denied />}>{page}</OwnerOnlyRoute> : page}
        </Suspense>
      </PageBoundary>
    </AppShell>
  )
}

export function App() {
  return (
    <Routes>
      <Route path="/masuk" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="*" element={<OperationalRoutes />} />
      </Route>
    </Routes>
  )
}
