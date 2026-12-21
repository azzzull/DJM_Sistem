import { BellOff, BellRing, CheckCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, StatusBadge } from '../../shared/ui/primitives'
import { useRead } from '../pkb/useRead'
import { disablePush, enablePush, publishUnread, pushState, PushSetupError, refreshUnread, useNotificationsApi } from './notificationsApi'
import type { AppNotification, NotificationsApi, PushState } from './notificationsApi'

const pushText: Record<PushState, string> = {
  on: 'Push aktif di perangkat ini.',
  off: 'Push belum aktif di perangkat ini.',
  denied: 'Izin notifikasi diblokir. Buka pengaturan situs di peramban untuk mengizinkan notifikasi.',
  'install-required': 'Di iPhone/iPad, tambahkan DJM ke Layar Utama (Bagikan → Tambah ke Layar Utama), buka dari ikon itu, lalu aktifkan push. Memerlukan iOS 16.4 atau lebih baru.',
  unsupported: 'Peramban ini tidak mendukung push notification.',
}

function PushToggle({ api }: { api: NotificationsApi }) {
  const [state, setState] = useState<PushState | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    pushState().then((value) => { if (active) setState(value) }, () => { if (active) setState('unsupported') })
    return () => { active = false }
  }, [])
  async function toggle() {
    setPending(true)
    setError('')
    try {
      if (state === 'on') await disablePush(api)
      else await enablePush(api)
    } catch (failure) {
      setError(failure instanceof PushSetupError ? failure.message
        : !navigator.onLine ? 'Anda sedang offline. Sambungkan internet dan coba lagi.'
        : 'Push gagal diatur. Coba lagi.')
    }
    setState(await pushState().catch(() => 'unsupported' as const))
    setPending(false)
  }
  if (!state) return null
  return <div className="notification-push">
    <p className="field-hint" role="status">{pushText[state]}</p>
    {(state === 'on' || state === 'off') && <Button variant={state === 'on' ? 'light' : 'primary'} disabled={pending} onClick={() => void toggle()}>
      {state === 'on' ? <BellOff size={16} aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />}
      {pending ? 'Memproses…' : state === 'on' ? 'Matikan push' : 'Aktifkan push di perangkat ini'}
    </Button>}
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
  </div>
}

function NotificationItem({ item, onOpen }: { item: AppNotification; onOpen: (item: AppNotification) => void }) {
  return <li className="min-w-0">
    <button type="button" className={'notification-item' + (item.read ? '' : ' notification-item--unread')} onClick={() => onOpen(item)}>
      <span className="notification-item__head">
        <strong className="wrap-anywhere">{item.title}</strong>
        {item.action_required && (item.resolved ? <StatusBadge tone="green">Selesai</StatusBadge> : <StatusBadge tone="amber">Perlu tindakan</StatusBadge>)}
      </span>
      <span className="wrap-anywhere">{item.body}</span>
      <time className="field-hint" dateTime={item.created_at}>{formatWorkshopTimestamp(item.created_at)}</time>
      {!item.read && <span className="sr-only">Belum dibaca</span>}
    </button>
  </li>
}

/** Isi dialog lonceng: daftar notifikasi peran ini, tandai dibaca, dan pengaturan push perangkat. */
export function NotificationsPanel({ dismiss }: { dismiss: () => void }) {
  const api = useNotificationsApi()
  const navigate = useNavigate()
  const reader = useCallback((signal: AbortSignal) => api!.list(signal), [api])
  const [revision, setRevision] = useState(0)
  const { result, retry } = useRead(api ? reader : null, 0, revision)
  const [error, setError] = useState('')
  const [marking, setMarking] = useState(false)
  useEffect(() => { if (result.status === 'ready') publishUnread(result.data.unread) }, [result])

  if (!api) return <EmptyState title="Notifikasi belum tersedia" />
  function open(item: AppNotification) {
    if (!item.read) void api!.markRead([item.id]).then(refreshUnread, () => undefined)
    dismiss()
    void navigate(item.link)
  }
  async function markAll() {
    setMarking(true)
    setError('')
    try {
      await api!.markRead(null)
      setRevision((value) => value + 1)
      refreshUnread()
    } catch {
      setError('Gagal menandai notifikasi. Coba lagi.')
    }
    setMarking(false)
  }
  const unread = result.status === 'ready' ? result.data.items.some((item) => !item.read) : false
  return <div className="grid min-w-0 gap-3">
    <PushToggle api={api} />
    {result.status === 'error' && <ErrorState title="Notifikasi gagal dimuat" description={result.description} onRetry={retry} />}
    {(result.status === 'loading' || result.status === 'idle') && <LoadingState label="Memuat notifikasi…" />}
    {result.status === 'ready' && (result.data.items.length === 0
      ? <EmptyState title="Belum ada notifikasi" description="Permintaan persetujuan dan keputusan Owner akan muncul di sini." />
      : <>
        {unread && <Button variant="ghost" className="justify-self-start" disabled={marking} onClick={() => void markAll()}>
          <CheckCheck size={16} aria-hidden="true" />{marking ? 'Menandai…' : 'Tandai semua dibaca'}
        </Button>}
        {error && <p role="alert" className="field-error">{error}</p>}
        <ul className="notification-list" aria-label="Daftar notifikasi" role="list">
          {result.data.items.map((item) => <NotificationItem key={item.id} item={item} onOpen={open} />)}
        </ul>
      </>)}
  </div>
}
