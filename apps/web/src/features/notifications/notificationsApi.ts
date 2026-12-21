import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import { notificationsEnabled } from './notificationsConfig'
import { parseNotifications, parseOwnerLinks } from './notificationsParse'

export type { AppNotification, NotificationFeed, OwnerLink } from './notificationsParse'

function createNotificationsApi(token: string) {
  async function rpc(name: string, args: object, signal?: AbortSignal) {
    if (!supabase) throw new Error('Layanan notifikasi belum tersedia.')
    const query = supabase.schema('public').rpc(name, args).setHeader('Authorization', 'Bearer ' + token)
    if (signal) query.abortSignal(signal)
    const { data, error, status } = await query
    if (error) throw Object.assign(new Error('Permintaan notifikasi gagal.'), { code: error.code, status })
    return data as unknown
  }
  return {
    async list(signal: AbortSignal) { return parseNotifications(await rpc('djm_list_notifications', { p_limit: 50 }, signal)) },
    async unread(signal: AbortSignal) {
      const value = await rpc('djm_notification_unread_count', {}, signal)
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Jumlah notifikasi tidak valid.')
      return value
    },
    async markRead(ids: string[] | null) { await rpc('djm_mark_notifications_read', { p_ids: ids }) },
    async ownerLinks(signal: AbortSignal) { return parseOwnerLinks(await rpc('djm_owner_inbox_links', {}, signal)) },
    async publicKey() {
      const value = await rpc('djm_push_public_key', {})
      return typeof value === 'string' && value ? value : null
    },
    async saveSubscription(subscription: PushSubscriptionJSON) {
      await rpc('djm_save_push_subscription', { p_endpoint: subscription.endpoint, p_p256dh: subscription.keys?.p256dh,
        p_auth: subscription.keys?.auth, p_user_agent: navigator.userAgent.slice(0, 300) })
    },
    async deleteSubscription(endpoint: string) { await rpc('djm_delete_push_subscription', { p_endpoint: endpoint }) },
  }
}
export type NotificationsApi = ReturnType<typeof createNotificationsApi>

export function useNotificationsApi() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => notificationsEnabled && token && supabase ? createNotificationsApi(token) : null, [token])
}

// Jumlah belum dibaca dibagikan ke lonceng di topbar dan sidebar.
let unread = 0
const listeners = new Set<() => void>()
const refreshers = new Set<() => void>()
export function publishUnread(count: number) {
  unread = count
  listeners.forEach((listener) => listener())
}
export function useUnreadNotifications() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => unread)
}
/** Minta lonceng memuat ulang jumlah (mis. setelah notifikasi ditandai dibaca). */
export function refreshUnread() { refreshers.forEach((refresh) => refresh()) }

/** Dipasang sekali di AppShell: memuat jumlah saat masuk, tiap menit, saat tab aktif, dan saat push diterima. */
export function useNotificationPolling() {
  const api = useNotificationsApi()
  useEffect(() => {
    if (!api) return
    let controller: AbortController | null = null
    function load() {
      if (document.visibilityState === 'hidden') return
      controller?.abort()
      controller = new AbortController()
      const current = controller
      api!.unread(current.signal).then((count) => { if (!current.signal.aborted) publishUnread(count) }, () => undefined)
    }
    function onMessage(event: MessageEvent) { if (event.data === 'DJM_NOTIFICATION') load() }
    load()
    refreshers.add(load)
    const timer = window.setInterval(load, 60_000)
    document.addEventListener('visibilitychange', load)
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => {
      refreshers.delete(load)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
      controller?.abort()
    }
  }, [api])
}

// Push notification ---------------------------------------------------------------------------------------------
export type PushState = 'unsupported' | 'install-required' | 'denied' | 'off' | 'on'

const standalone = () => window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true
const appleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)

async function registration() {
  if (!('serviceWorker' in navigator)) return null
  return await navigator.serviceWorker.getRegistration() ?? null
}

export async function pushState(): Promise<PushState> {
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) {
    return appleMobile() && !standalone() ? 'install-required' : 'unsupported'
  }
  if (Notification.permission === 'denied') return 'denied'
  const reg = await registration()
  if (!reg) return 'off'
  return await reg.pushManager.getSubscription() && Notification.permission === 'granted' ? 'on' : 'off'
}

export function base64UrlToBytes(value: string) {
  const padded = (value + '='.repeat((4 - value.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index)
  return bytes
}

export class PushSetupError extends Error {}

/** Minta izin, berlangganan dengan kunci VAPID server, lalu simpan langganan. Gagal = langganan lokal dibatalkan. */
export async function enablePush(api: NotificationsApi) {
  const reg = await registration()
  if (!reg) throw new PushSetupError('Aplikasi belum terpasang lengkap. Muat ulang halaman lalu coba lagi.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new PushSetupError('Izin notifikasi tidak diberikan di peramban ini.')
  const key = await api.publicKey()
  if (!key) throw new PushSetupError('Server push belum siap. Hubungi Owner untuk mengaktifkan layanan push.')
  const ready = await navigator.serviceWorker.ready
  let subscription = await ready.pushManager.getSubscription()
  if (subscription) await subscription.unsubscribe()
  subscription = await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(key) })
  try {
    await api.saveSubscription(subscription.toJSON())
  } catch (error) {
    await subscription.unsubscribe()
    throw error
  }
}

export async function disablePush(api: NotificationsApi) {
  const reg = await registration()
  const subscription = await reg?.pushManager.getSubscription()
  if (!subscription) return
  await api.deleteSubscription(subscription.endpoint)
  await subscription.unsubscribe()
}
