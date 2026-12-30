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
import { usePageHistory } from '../shared/pageHistory'
import { AppShell } from './AppShell'
import { masterPath, overnightPath, pkbIdPattern, pkbPath, procurementPath, sections, settingsPath } from './navigation'
import { priceListImportPath } from '../features/price-list/priceListApi'
import { materialPurchasePath } from '../features/material-purchase/materialPurchaseApi'
import { oilReminderPath } from '../features/oil-reminder/oilReminder'
import type { Section } from './navigation'

const ModulePage = lazy(() => import('../features/operations/ModulePage'))
const ApprovalsPage = lazy(() => import('../features/approvals/ApprovalsPage').then((module) => ({ default: module.ApprovalsPage })))
const PkbPage = lazy(() => import('../features/pkb/PkbPage'))
const PkbHistoryPage = lazy(() => import('../features/pkb/PkbHistoryPage'))
const OvernightVehiclesPage = lazy(() => import('../features/pkb/OvernightVehiclesPage'))
const PkbDetailPage = lazy(() => import('../features/pkb/PkbDetailPage'))
const MasterDataPage = lazy(() => import('../features/master-data/MasterDataPage').then(({ MasterDataPage }) => ({ default: MasterDataPage })))
const StockPage = lazy(() => import('../features/inventory-stock/StockPage'))
const CashierPage = lazy(() => import('../features/cashier/CashierPage'))
const SettingsPage = lazy(() => import('../features/settings/SettingsPage'))
const ProcurementPage = lazy(() => import('../features/procurement/ProcurementPage'))
const MaterialPurchasePage = lazy(() => import('../features/material-purchase/MaterialPurchasePage'))
const OilReminderPage = lazy(() => import('../features/oil-reminder/OilReminderPage'))
const ReportsPage = lazy(() => import('../features/reports/ReportsPage'))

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
  const history = path === '/servis/riwayat'
  const overnight = path === overnightPath
  const stockPath = sections.stock.path
  const stockId = path.startsWith(`${stockPath}/`) ? path.slice(stockPath.length + 1).toLowerCase() : ''
  const stock = (path === stockPath || pkbIdPattern.test(stockId))
  const masterData = path === masterPath || path.startsWith(`${masterPath}/`)
  const settings = path === settingsPath
  const [requestId, stage, ...remaining] = path.startsWith(procurementPath + '/') ? path.slice(procurementPath.length + 1).split('/') : []
  const requestDetail = requestId && pkbIdPattern.test(requestId) && !remaining.length
  const mode = stage === 'revisi' || stage === 'pembelian' || stage === 'penerimaan' ? stage : undefined
  const requestCreate = path === procurementPath + '/baru'
  const procurement = (path === procurementPath || requestCreate || (requestDetail && (!stage || mode)))
  const belanja = (path === materialPurchasePath || path.startsWith(materialPurchasePath + '/'))
  const oil = path === oilReminderPath
  const section = creatingPkb || readingPkb || history || overnight ? 'service' : stock ? 'stock' : masterData || procurement || settings || belanja || oil ? 'more' : routes.find(([, route]) => route.path === path)?.[0]
  if (!staff) return <AuthStatus />

  const ownerOnly = section === 'approvals' || section === 'reports' || path === priceListImportPath || path.startsWith(`${priceListImportPath}/`)
  const activeSection = ownerOnly && staff.role !== 'owner' ? undefined : section
  const page = history ? <PkbHistoryPage />
    : overnight ? <OvernightVehiclesPage />
    : creatingPkb ? <PkbPage />
    : readingPkb ? <PkbDetailPage id={serviceId} />
    : settings ? <SettingsPage role={staff.role} name={staff.full_name} />
    : masterData ? <MasterDataPage path={path} />
    : stock ? <StockPage path={stockPath} id={stockId || undefined} />
    : belanja ? <MaterialPurchasePage path={path} />
    : oil ? <OilReminderPage />
    : procurement ? <ProcurementPage id={requestDetail ? requestId : undefined} mode={requestCreate ? 'baru' : mode} />
    : section === 'home' ? <Dashboard role={staff.role} />
    : section === 'more' ? <MorePage role={staff.role} />
    : section === 'approvals' ? <ApprovalsPage />
    : section === 'cashier' ? <CashierPage />
    : section === 'reports' ? <ReportsPage />
    : section === 'service' ? <ModulePage />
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
  usePageHistory()
  return (
    <Routes>
      <Route path="/masuk" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="*" element={<OperationalRoutes />} />
      </Route>
    </Routes>
  )
}
