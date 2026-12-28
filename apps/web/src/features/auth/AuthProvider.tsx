import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import type { AuthError, SupabaseClient } from '@supabase/supabase-js'
import { verifyStaff } from './profile'
import { authReducer, expiration, isLive, sessionOf } from './session-state'
import type { AccessToken, AuthState } from './session-state'

const expiredCodes = new Set(['session_expired', 'session_not_found', 'refresh_token_not_found', 'refresh_token_already_used'])
const verificationTimeout = 10_000

/** Putuskan notifikasi push perangkat ini. Server menghapus alamat yang sudah mati pada pengiriman berikutnya. */
async function endPushSubscription() {
  const registration = await navigator.serviceWorker?.getRegistration()
  await (await registration?.pushManager?.getSubscription())?.unsubscribe()
}
const sessionTiming = () => ({ now: Date.now(), online: navigator.onLine })

type AuthContextValue = {
  state: AuthState
  accessToken: AccessToken | null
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
  const latestSession = useRef(session)
  useLayoutEffect(() => { latestSession.current = session }, [session])

  const userId = state.status === 'authenticated' ? state.session.user.id : null
  const role = state.status === 'authenticated' ? state.staff.role : null
  // Berganti hanya bila akun atau peran berganti; pembaruan token tidak memuat ulang halaman yang sedang diisi.
  const accessToken = useMemo<AccessToken | null>(() => !client || !userId || !role ? null : async () => {
    const current = latestSession.current
    if (current && current.user.id === userId && isLive(current, Date.now())) return current.access_token
    const { data, error } = await client.auth.getSession()
    if (data.session?.user.id === userId) return data.session.access_token
    // Tanpa token permintaan tidak dikirim: gangguan jaringan dilaporkan apa adanya, selain itu sesi memang berakhir.
    throw isAuthRetryableFetchError(error) ? error : Object.assign(new Error('Sesi berakhir.'), { status: 401 })
  }, [client, userId, role])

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
    if (!client || !session) return
    let active = true
    let refreshing = false
    const check = () => {
      if (refreshing || expiration(session) > Date.now()) return
      refreshing = true
      // getSession memperbarui token yang lewat waktu. Sesi berakhir hanya bila server menolak;
      // gangguan jaringan membiarkan halaman terbuka dan dicoba lagi saat online atau aplikasi dibuka.
      void client.auth.getSession().then(({ data, error }) => {
        if (!active) return
        if (data.session) dispatch({ type: 'session', session: data.session, ...sessionTiming() })
        else if (!isAuthRetryableFetchError(error)) dispatch({ type: 'expired', session })
      }).catch(() => undefined).finally(() => { refreshing = false })
    }
    // A browser can suspend timers while the app is in the background.
    const delay = Math.min(Math.max(expiration(session) - Date.now(), 0), 2_147_483_647)
    const timer = window.setTimeout(check, delay)
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('online', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [client, session])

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
    // Tidak ditunggu: menunda Keluar membuat sesi masih ada bila halaman langsung dimuat ulang.
    endPushSubscription().catch(() => undefined)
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

  return <AuthContext.Provider value={{ state, accessToken, signIn, signOut, retry }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('AuthProvider diperlukan.')
  return auth
}

export function useAccessToken() { return useAuth().accessToken }

export function useCurrentStaff() {
  const { state } = useAuth()
  return state.status === 'authenticated' ? state.staff : null
}
