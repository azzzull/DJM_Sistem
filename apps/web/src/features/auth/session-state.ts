import type { Session } from '@supabase/supabase-js'

export type Role = 'owner' | 'admin'

export type StaffProfile = {
  user_id: string
  full_name: string
  role: Role
  is_active: true
}

export type AuthIssue = 'offline' | 'restore' | 'timeout' | 'profile' | 'missing-rpc'
export type ProfileResult =
  | { status: 'authenticated'; staff: StaffProfile }
  | { status: 'denied' }
  | { status: 'anonymous' }
  | { status: 'error'; issue: AuthIssue }

/** Membaca token terbaru saat permintaan dikirim, supaya objek API tidak dibuat ulang tiap token berganti. */
export type AccessToken = () => Promise<string>
export const noToken: AccessToken = async () => ''

type SessionState = { session: Session; revision: number }

export type AuthState =
  | { status: 'unconfigured' | 'restoring' | 'signing-out' | 'logout-error'; revision: number }
  // loggedOut: tombol Keluar ditekan, jadi login berikutnya mulai dari Beranda.
  | { status: 'anonymous'; revision: number; notice?: 'ended' | 'local-logout'; loggedOut?: boolean }
  | { status: 'error'; revision: number; issue: AuthIssue; session?: Session }
  | ({ status: 'checking' | 'denied' } & SessionState)
  // recheck: profil diperiksa ulang di belakang layar; halaman dan isian form tetap terbuka.
  | ({ status: 'authenticated'; staff: StaffProfile; recheck?: boolean } & SessionState)

type AuthAction =
  | { type: 'session'; session: Session | null; now: number; online: boolean; force?: boolean; ended?: boolean }
  | { type: 'restore-session'; revision: number; session: Session | null; now: number; online: boolean }
  | { type: 'restore-error'; revision: number; issue: AuthIssue }
  | { type: 'verified'; revision: number; result: ProfileResult; now: number }
  | { type: 'expired'; session: Session }
  | { type: 'offline' }
  | { type: 'retry'; now: number; online: boolean }
  | { type: 'logout-start' }
  | { type: 'logout-finish'; localCleared: boolean; remoteFailed: boolean }

export function readStaffProfile(data: unknown, userId: string): StaffProfile | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const { user_id, role, is_active, full_name } = data as Record<string, unknown>
  if (user_id !== userId || !userId || (role !== 'owner' && role !== 'admin') ||
    is_active !== true || typeof full_name !== 'string' || !full_name.trim()) return null
  return { user_id: userId, role, is_active, full_name: full_name.trim() }
}

export function profileFailure(error: { code: string; message: string }): ProfileResult {
  if (error.code === '42501' && error.message === 'Akses tidak diizinkan.') return { status: 'denied' }
  if (['PGRST301', 'PGRST303'].includes(error.code) ||
    (error.code === '42501' && error.message === 'Login diperlukan.')) return { status: 'anonymous' }
  return { status: 'error', issue: error.code === 'PGRST202' ? 'missing-rpc' : 'profile' }
}

export function expiration(session: Session) {
  return (session.expires_at ?? 0) * 1000
}

export function isLive(session: Session, now: number) {
  const deadline = expiration(session)
  return Number.isFinite(deadline) && deadline > now && Boolean(session.user?.id && session.access_token)
}

export function sessionOf(state: AuthState) {
  return 'session' in state ? state.session : undefined
}

function beginCheck(session: Session, revision: number, now: number, online: boolean): AuthState {
  if (!isLive(session, now)) return { status: 'anonymous', notice: 'ended', revision }
  return online
    ? { status: 'checking', session, revision }
    : { status: 'error', session, revision, issue: 'offline' }
}

export function authReducer(state: AuthState, action: AuthAction): AuthState {
  const revision = state.revision + 1
  const current = sessionOf(state)
  switch (action.type) {
    case 'session': {
      if (state.status === 'signing-out' || state.status === 'unconfigured') return state
      if (!action.session) {
        const ended = action.ended && state.status !== 'logout-error'
        return { status: 'anonymous', revision, notice: ended ? 'ended' : undefined }
      }
      if (state.status === 'logout-error') return state
      if (!action.force && current?.user?.id === action.session.user?.id &&
        current?.access_token === action.session.access_token) return state
      if (state.status === 'authenticated' && state.session.user.id === action.session.user?.id &&
        isLive(action.session, action.now)) return { ...state, session: action.session, revision, recheck: true }
      return beginCheck(action.session, revision, action.now, action.online)
    }
    case 'restore-session':
      if (state.status !== 'restoring' || state.revision !== action.revision) return state
      return action.session
        ? beginCheck(action.session, revision, action.now, action.online)
        : { status: 'anonymous', revision }
    case 'restore-error':
      return state.status === 'restoring' && state.revision === action.revision
        ? { status: 'error', revision, issue: action.issue }
        : state
    case 'verified':
      if (state.revision !== action.revision ||
        !(state.status === 'checking' || (state.status === 'authenticated' && state.recheck))) return state
      // Token lewat waktu di tengah pemeriksaan ulang (HP terkunci): halaman tetap, token baru memicu pemeriksaan berikutnya.
      if (state.status === 'authenticated' && action.result.status !== 'denied' && !isLive(state.session, action.now)) {
        return { ...state, recheck: false }
      }
      if (action.result.status === 'anonymous' || !isLive(state.session, action.now)) {
        return { status: 'anonymous', revision, notice: 'ended' }
      }
      // Gangguan jaringan saat pemeriksaan ulang tidak menutup halaman; backend tetap memeriksa akses tiap permintaan.
      if (state.status === 'authenticated' && action.result.status === 'error') return { ...state, recheck: false }
      return { ...action.result, revision, session: state.session }
    case 'expired':
      return current === action.session ? { status: 'anonymous', revision, notice: 'ended' } : state
    case 'offline':
      if (state.status === 'authenticated') return state
      return current ? { status: 'error', revision, session: current, issue: 'offline' } : state
    case 'retry':
      if (state.status !== 'error') return state
      return current
        ? beginCheck(current, revision, action.now, action.online)
        : { status: 'restoring', revision }
    case 'logout-start':
      return { status: 'signing-out', revision }
    case 'logout-finish':
      if (state.status !== 'signing-out') return state
      return action.localCleared
        ? { status: 'anonymous', revision, notice: action.remoteFailed ? 'local-logout' : undefined, loggedOut: true }
        : { status: 'logout-error', revision }
  }
}

// Token yang lewat waktu tidak menutup halaman: AuthProvider memintanya diperbarui dan server menolak token basi.
export function routeAccess(state: AuthState, ownerOnly = false) {
  if (state.status !== 'authenticated') return state.status
  return ownerOnly && state.staff.role !== 'owner' ? 'forbidden' : 'authenticated'
}
