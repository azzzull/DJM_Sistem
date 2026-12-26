import { createContext, useContext, useEffect, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
import type { AuthError, SupabaseClient } from '@supabase/supabase-js'
import { verifyStaff } from './profile'
import { authReducer, expiration, routeAccess, sessionOf } from './session-state'
import type { AuthState } from './session-state'

const expiredCodes = new Set(['session_expired', 'session_not_found', 'refresh_token_not_found', 'refresh_token_already_used'])
const verificationTimeout = 10_000
const sessionTiming = () => ({ now: Date.now(), online: navigator.onLine })

type AuthContextValue = {
  state: AuthState
  signIn: (email: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  retry: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function loginError(error?: AuthError) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet dan coba lagi.'
  if (error?.code === 'invalid_credentials' || error?.code === 'email_not_confirmed') {
    return 'Email atau kata sandi tidak dapat digunakan. Periksa kredensial Anda.'
  }
  if (error?.status === 429) return 'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.'
  return 'Tidak dapat terhubung untuk masuk. Coba lagi.'
}

export function AuthProvider({ client, children }: { client: SupabaseClient | null; children: ReactNode }) {
  const [state, dispatch] = useReducer(authReducer, { status: client ? 'restoring' : 'unconfigured', revision: 0 })
  const pendingLogout = useRef<{ cleared: boolean } | null>(null)
  const session = sessionOf(state)

  useEffect(() => {
    if (!client) return
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      // getSession reports initialization failures. The SDK's initial event can return null for those failures.
      if (event === 'INITIAL_SESSION') return
      if (pendingLogout.current) {
        if (event === 'SIGNED_OUT') pendingLogout.current.cleared = true
        return
      }

      // Keep this callback synchronous. Profile requests run after React applies the session update.
      dispatch({
        type: 'session', session, ...sessionTiming(),
        force: event === 'USER_UPDATED',
        ended: event === 'SIGNED_OUT',
      })
    })
    const offline = () => dispatch({ type: 'offline' })
    window.addEventListener('offline', offline)
    return () => {
      subscription.unsubscribe()
      window.removeEventListener('offline', offline)
    }
  }, [client])

  useEffect(() => {
    if (!client || state.status !== 'restoring') return
    let active = true
    const revision = state.revision
    const failed = () => {
      if (active) dispatch({ type: 'restore-error', revision, issue: navigator.onLine ? 'restore' : 'offline' })
    }
    const timer = window.setTimeout(failed, verificationTimeout)
    void client.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error && !expiredCodes.has(error.code ?? '') && error.name !== 'AuthSessionMissingError') {
        failed()
        return
      }
      dispatch({ type: 'restore-session', revision, session: data.session, ...sessionTiming() })
    }).catch(failed)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [client, state])

  useEffect(() => {
    if (!client || !(state.status === 'checking' || (state.status === 'authenticated' && state.recheck))) return
    const revision = state.revision
    const request = new AbortController()
    const timeout = window.setTimeout(() => {
      request.abort()
      dispatch({
        type: 'verified', revision, now: Date.now(),
        result: { status: 'error', issue: navigator.onLine ? 'timeout' : 'offline' },
      })
    }, verificationTimeout)

    void verifyStaff(client, state.session, request.signal).then((result) => {
      if (!request.signal.aborted) dispatch({ type: 'verified', revision, result, now: Date.now() })
    })
    return () => {
      request.abort()
      window.clearTimeout(timeout)
    }
  }, [client, state])

  useEffect(() => {
    if (!session) return
    const check = () => {
      if (expiration(session) <= Date.now()) dispatch({ type: 'expired', session })
    }
    // A browser can suspend timers while the app is in the background.
    const delay = Math.min(Math.max(expiration(session) - Date.now(), 0), 2_147_483_647)
    const timer = window.setTimeout(check, delay)
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [session])

  async function signIn(email: string, password: string) {
    if (!client || pendingLogout.current || !navigator.onLine) return loginError()
    try {
      const { data, error } = await client.auth.signInWithPassword({ email, password })
      return error || !data.session ? loginError(error ?? undefined) : null
    } catch {
      return loginError()
    }
  }

  async function signOut() {
    if (!client || pendingLogout.current) return
    const request = { cleared: false }
    pendingLogout.current = request
    dispatch({ type: 'logout-start' })
    let remoteFailed = true
    try {
      const { error } = await client.auth.signOut({ scope: 'local' })
      remoteFailed = Boolean(error)
    } catch {
      remoteFailed = true
    } finally {
      pendingLogout.current = null
      dispatch({ type: 'logout-finish', localCleared: request.cleared || !remoteFailed, remoteFailed })
    }
  }

  function retry() { dispatch({ type: 'retry', ...sessionTiming() }) }

  return <AuthContext.Provider value={{ state, signIn, signOut, retry }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('AuthProvider diperlukan.')
  return auth
}

export function useCurrentStaff() {
  const { state } = useAuth()
  return state.status === 'authenticated' && routeAccess(state, Date.now()) === 'authenticated' ? state.staff : null
}
