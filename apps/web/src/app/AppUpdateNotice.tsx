import { useState, useSyncExternalStore } from 'react'
import { Button } from '../shared/ui/primitives'
import { refreshToUpdate, subscribeToUpdate, updateIsAvailable } from './pwaUpdate'

export function AppUpdateNotice() {
  const available = useSyncExternalStore(subscribeToUpdate, updateIsAvailable)
  const [message, setMessage] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  if (!available) return null

  return <aside aria-label="Pembaruan aplikasi" className="offline-notice flex-wrap items-center justify-between">
    <p role="status">{message || 'Versi baru DJM siap. Muat ulang setelah pekerjaan selesai.'}</p>
    <Button variant="ghost" disabled={refreshing} onClick={() => {
      setRefreshing(true)
      void refreshToUpdate().then((reason) => {
        if (reason) { setMessage(reason); setRefreshing(false) }
      })
    }}>{refreshing ? 'Memperbarui…' : 'Muat ulang DJM'}</Button>
  </aside>
}
