import { AlertCircle, Search, WifiOff } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Button } from './primitives'

export function EmptyState({
  title, description, icon: Icon = Search, action,
}: { title: string; description?: string; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <div className="feedback">
      <Icon size={24} aria-hidden="true" />
      <p className="feedback-title">{title}</p>
      {description && <p className="subheading">{description}</p>}
      {action}
    </div>
  )
}

export function LoadingState({ label = 'Memuat halaman…' }: { label?: string }) {
  return (
    <div className="card loading-state" role="status" aria-busy="true">
      <span>{label}</span>
      <div className="skeleton" aria-hidden="true" />
      <div className="skeleton skeleton--short" aria-hidden="true" />
    </div>
  )
}

export function ErrorState({
  onRetry,
  title = 'Halaman gagal dimuat',
  description = 'Muat ulang halaman untuk mencoba lagi.',
  retryLabel = 'Muat ulang',
  action,
}: { onRetry?: () => void; title?: string; description?: string; retryLabel?: string; action?: ReactNode }) {
  return (
    <div className="card feedback">
      <AlertCircle size={24} aria-hidden="true" />
      <div role="alert">
        <p className="feedback-title">{title}</p>
        <p className="subheading">{description}</p>
      </div>
      {onRetry && <Button variant="ghost" onClick={onRetry}>{retryLabel}</Button>}
      {action}
    </div>
  )
}

function subscribeConnection(listener: () => void) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

function readConnection() {
  return navigator.onLine
}

export function OfflineNotice() {
  const online = useSyncExternalStore(subscribeConnection, readConnection)
  return (
    <div role="status">
      {!online && (
        <div className="offline-notice">
          <WifiOff size={16} aria-hidden="true" />
          <span>Anda sedang offline. Halaman yang tersimpan masih bisa dibuka.</span>
        </div>
      )}
    </div>
  )
}
