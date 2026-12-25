import { useState } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailSection } from '../../shared/ui/management'
import { Button, StatusBadge } from '../../shared/ui/primitives'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { oilReminderError, useOilReminder } from './oilReminderApi'

/** Penanda "ganti oli mesin" pada Detail Jasa. Hanya Owner yang dapat mengubah; backend menegakkannya. */
export function OilServiceSection({ serviceId, isOwner }: { serviceId: string; isOwner: boolean }) {
  const api = useOilReminder()
  const { result, retry } = useRead(api.serviceIds)
  const [error, setError] = useState('')
  const command = useCommand()
  const marked = result.status === 'ready' && result.data.includes(serviceId)
  const toggle = () => {
    setError('')
    void command.execute((signal) => api.markService(serviceId, !marked, signal), retry, (failure) => setError(oilReminderError(failure)))
  }
  return <DetailSection title="Pengingat Ganti Oli">
    {result.status === 'error' ? <ErrorState title="Penanda gagal dimuat" description={result.description} onRetry={retry} />
      : result.status !== 'ready' ? <LoadingState label="Memuat penanda…" />
      : <div className="grid justify-items-start gap-3">
        <StatusBadge tone={marked ? 'green' : 'neutral'}>{marked ? 'Dihitung sebagai ganti oli mesin' : 'Bukan jasa ganti oli'}</StatusBadge>
        <p className="subheading">{marked ? 'Pekerjaan PKB dengan jasa ini yang selesai membuat pengingat 6 bulan berikutnya.'
          : 'Tandai jika jasa ini mencakup ganti oli mesin, agar pekerjaan yang selesai membuat pengingat.'}</p>
        {isOwner && <Button variant="ghost" disabled={command.pending} onClick={toggle}>
          {command.pending ? 'Menyimpan…' : marked ? 'Lepas Penanda' : 'Tandai sebagai Ganti Oli'}</Button>}
        {error && <p role="alert" className="field-error">{error}</p>}
      </div>}
  </DetailSection>
}
