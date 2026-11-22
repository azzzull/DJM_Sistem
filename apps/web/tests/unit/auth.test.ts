import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '@supabase/supabase-js'
import { readSupabaseConfig } from '../../src/features/auth/config.ts'
import { authReducer, profileFailure, readStaffProfile, routeAccess, sessionOf } from '../../src/features/auth/session-state.ts'
import type { AuthState, Role } from '../../src/features/auth/session-state.ts'

const timing = { now: 1_000, online: true }
const initial: AuthState = { status: 'restoring', revision: 0 }

function session(userId: string, accessToken = `token-${userId}`): Session {
  return {
    access_token: accessToken, refresh_token: 'fixture', token_type: 'bearer', expires_in: 60, expires_at: 60,
    user: { id: userId, aud: 'authenticated', created_at: '', app_metadata: {}, user_metadata: {} },
  }
}

function profile(userId: string, role: Role) {
  return { user_id: userId, full_name: 'Staf Uji', role, is_active: true } as const
}

function authenticated(role: Role) {
  const ownerSession = session(role)
  const checking = authReducer(initial, { type: 'session', session: ownerSession, ...timing })
  return authReducer(checking, {
    type: 'verified', revision: checking.revision, now: timing.now,
    result: { status: 'authenticated', staff: profile(role, role) },
  })
}

test('konfigurasi menerima publishable/legacy anon dan menolak key istimewa atau URL tidak aman', () => {
  const url = 'https://djm.test'
  const anon = (role: string) => `fixture.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.fixture`
  assert.equal(readSupabaseConfig({}), null)
  assert.deepEqual(readSupabaseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture' }), { url, key: 'sb_publishable_fixture' })
  assert.deepEqual(readSupabaseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon('anon') }), { url, key: anon('anon') })
  assert.throws(() => readSupabaseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_fixture' }))
  assert.throws(() => readSupabaseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon('service_role') }))
  assert.throws(() => readSupabaseConfig({ VITE_SUPABASE_URL: 'http://djm.test', VITE_SUPABASE_ANON_KEY: anon('anon') }))
  assert.throws(() => readSupabaseConfig({ VITE_SUPABASE_URL: 'https://user:secret@djm.test', VITE_SUPABASE_ANON_KEY: anon('anon') }))
})

test('profil harus sesuai user sesi, aktif, dan memiliki role yang sah', () => {
  const owner = profile('owner-id', 'owner')
  assert.deepEqual(readStaffProfile(owner, 'owner-id'), owner)
  assert.equal(readStaffProfile(owner, 'other-id'), null)
  assert.equal(readStaffProfile({ ...owner, is_active: false }, 'owner-id'), null)
  assert.equal(readStaffProfile({ ...owner, is_active: 'true' }, 'owner-id'), null)
  assert.equal(readStaffProfile({ ...owner, role: 'mechanic' }, 'owner-id'), null)
  assert.equal(readStaffProfile({ ...owner, full_name: '' }, 'owner-id'), null)
  assert.equal(readStaffProfile(null, 'owner-id'), null)
})

test('hanya role terverifikasi membuka operasi dan hanya Owner membuka rute Owner', () => {
  assert.equal(routeAccess(initial, timing.now), 'restoring')
  assert.equal(routeAccess(authenticated('admin'), timing.now), 'authenticated')
  assert.equal(routeAccess(authenticated('admin'), timing.now, true), 'forbidden')
  assert.equal(routeAccess(authenticated('owner'), timing.now, true), 'authenticated')
  assert.equal(routeAccess(authenticated('owner'), timing.now), 'authenticated')
  assert.equal(routeAccess(authenticated('owner'), 60_000, true), 'anonymous')
})

test('respon profil dan hasil restore lama diabaikan setelah ganti akun', () => {
  const ownerSession = session('owner')
  const ownerCheck = authReducer(initial, { type: 'session', session: ownerSession, ...timing })
  const newSession = session('admin')
  const adminCheck = authReducer(ownerCheck, { type: 'session', session: newSession, ...timing })
  assert.equal(routeAccess(adminCheck, timing.now, true), 'checking')
  assert.equal(authReducer(adminCheck, {
    type: 'verified', revision: ownerCheck.revision, now: timing.now,
    result: { status: 'authenticated', staff: profile('owner', 'owner') },
  }), adminCheck)
  assert.equal(authReducer(adminCheck, {
    type: 'restore-session', revision: initial.revision, session: ownerSession, ...timing,
  }), adminCheck)
  assert.equal(authReducer(adminCheck, { type: 'expired', session: ownerSession }), adminCheck)
})

test('rotasi token, offline, retry, dan logout membuang profil terverifikasi', () => {
  const owner = authenticated('owner')
  const refreshed = authReducer(owner, { type: 'session', session: session('owner', 'new-token'), ...timing })
  assert.equal(routeAccess(refreshed, timing.now), 'checking')
  assert.equal('staff' in refreshed, false)
  const offline = authReducer(owner, { type: 'offline' })
  assert.equal(routeAccess(offline, timing.now), 'error')
  assert.equal('staff' in offline, false)
  const retry = authReducer(offline, { type: 'retry', ...timing })
  assert.equal(routeAccess(retry, timing.now), 'checking')
  const loggingOut = authReducer(owner, { type: 'logout-start' })
  assert.equal('staff' in loggingOut, false)
  assert.equal(sessionOf(loggingOut), undefined)
  assert.equal(authReducer(loggingOut, { type: 'session', session: session('owner'), ...timing }), loggingOut)
  assert.equal(routeAccess(authReducer(loggingOut, {
    type: 'logout-finish', localCleared: false, remoteFailed: true,
  }), timing.now), 'logout-error')
})

test('menolak akses sesuai migration 002 dan menyimpan kegagalan RPC lain sebagai error', () => {
  assert.deepEqual(profileFailure({ code: '42501', message: 'Akses tidak diizinkan.' }), { status: 'denied' })
  assert.deepEqual(profileFailure({ code: '42501', message: 'permission denied for function djm_my_profile' }), { status: 'error', issue: 'profile' })
  assert.deepEqual(profileFailure({ code: 'PGRST202', message: 'Missing function' }), { status: 'error', issue: 'missing-rpc' })
  assert.deepEqual(profileFailure({ code: 'PGRST301', message: 'JWT expired' }), { status: 'anonymous' })
})
