import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from './AuthProvider'
import { AuthStatus } from './AuthScreens'
import { routeAccess } from './session-state'

export function ProtectedRoute() {
  const { state } = useAuth()
  const { pathname, search, hash } = useLocation()
  const access = routeAccess(state, Date.now())
  if (access === 'anonymous') {
    const loggedOut = state.status === 'anonymous' && state.loggedOut
    return <Navigate replace to="/masuk" state={loggedOut ? null : { next: pathname + search + hash }} />
  }
  if (access === 'authenticated') return <Outlet />
  return <AuthStatus />
}

export function OwnerOnlyRoute({ children, forbidden }: { children: ReactNode; forbidden: ReactNode }) {
  const { state } = useAuth()
  const access = routeAccess(state, Date.now(), true)
  if (access === 'authenticated') return children
  if (access === 'forbidden') return forbidden
  if (access === 'anonymous') return <Navigate replace to="/masuk" />
  return <AuthStatus />
}
