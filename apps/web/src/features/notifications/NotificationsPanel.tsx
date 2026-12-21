import { CheckCheck, Settings } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, StatusBadge } from '../../shared/ui/primitives'
import { useRead } from '../pkb/useRead'
import { settingsPath } from '../../app/navigation'
import { publishUnread, refreshUnread, useNotificationsApi } from './notificationsApi'
import type { AppNotification } from './notificationsApi'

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

/** Isi panel lonceng: daftar notifikasi peran ini dan tandai dibaca. Push diatur di halaman Pengaturan. */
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
    <Link className="notification-settings" to={settingsPath} onClick={dismiss}><Settings size={15} aria-hidden="true" /> Atur push notification</Link>
  </div>
}
