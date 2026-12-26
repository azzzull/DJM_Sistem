import { useCallback, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, Card, StatusBadge } from '../../shared/ui/primitives'
import { custodyLabels, jobPageSize } from './serviceJobsApi'
import type { CustodyEvent, ServiceJobsApi, WorkshopContext } from './serviceJobsApi'
import { useRead } from './useRead'

function CustodyFields({ event }: { event: CustodyEvent }) {
  return <>
    {event.actualAt && <p className="subheading">{event.status === 'left' ? 'Ditinggal' : 'Diambil'} {formatWorkshopTimestamp(event.actualAt)}</p>}
    {event.expectedAt && <p className="subheading">Perkiraan selesai {formatWorkshopTimestamp(event.expectedAt)}</p>}
    {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
    <p className="subheading">Dicatat oleh {event.actor} · {formatWorkshopTimestamp(event.recordedAt)}</p>
  </>
}

function CustodyHistory({ api, pkbId, close }: { api: ServiceJobsApi; pkbId: string; close: () => void }) {
  const [offset, setOffset] = useState(0)
  const read = useCallback((signal: AbortSignal) => api.context(pkbId, offset, signal), [api, pkbId, offset])
  const { result, retry } = useRead(read)
  return <DialogShell title="Riwayat Keberadaan Kendaraan" open layout="compact" onDismiss={close}
    footer={<Button variant="ghost" onClick={(event) => event.currentTarget.closest('dialog')?.close()}>Tutup</Button>}>
    {result.status === 'loading' && <LoadingState label="Memuat riwayat kendaraan…" />}
    {result.status === 'error' && <ErrorState title="Riwayat gagal dimuat" description={result.description} onRetry={retry} />}
    {result.status === 'ready' && <div className="grid min-w-0 gap-2">
      <ol className="grid min-w-0 gap-2" aria-label="Perubahan keberadaan kendaraan" role="list">
        {result.data.custodyHistory.map((event) => <li key={event.version} className="min-w-0">
          <Card className="grid min-w-0 gap-1 wrap-anywhere p-3">
            <p className="font-semibold">{custodyLabels[event.status]}</p>
            <CustodyFields event={event} />
          </Card>
        </li>)}
      </ol>
      {(offset > 0 || result.data.custodyHasMore) && <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" disabled={offset === 0} onClick={() => setOffset(offset - jobPageSize)}>Sebelumnya</Button>
        <Button variant="ghost" disabled={!result.data.custodyHasMore} onClick={() => setOffset(offset + jobPageSize)}>Berikutnya</Button>
      </div>}
    </div>}
  </DialogShell>
}

export function VehicleCustodySection({ api, pkbId, data }: {
  api: ServiceJobsApi; pkbId: string; data: WorkshopContext | null
}) {
  const [history, setHistory] = useState(false)
  if (!data) return null
  return <div className="grid min-w-0 gap-2 wrap-anywhere">
    {data.custody && <>
      <div><StatusBadge tone={data.custody.status === 'left' ? 'blue' : 'neutral'}>
        {custodyLabels[data.custody.status]}
      </StatusBadge></div>
      <CustodyFields event={data.custody} />
      <div><Button variant="text" onClick={() => setHistory(true)}>Lihat Riwayat Keberadaan</Button></div>
    </>}
    {data.legacyHandover && <p className="subheading">
      Riwayat serah terima · Diterima {formatWorkshopTimestamp(data.legacyHandover.receivedAt)}
      {data.legacyHandover.releasedAt && ` · Diserahkan ${formatWorkshopTimestamp(data.legacyHandover.releasedAt)}`}
    </p>}
    {history && <CustodyHistory api={api} pkbId={pkbId} close={() => setHistory(false)} />}
  </div>
}
