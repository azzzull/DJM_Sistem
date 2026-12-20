import { useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useCurrentStaff } from '../auth/AuthProvider'
import { Button } from '../../shared/ui/primitives'
import { usePkbApi } from './pkbApi'

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; changed: number } | { kind: 'error'; message: string }

function failure(error: unknown) {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
  if (code === '42501') return 'Hanya Owner yang dapat menyamakan status PKB.'
  if (code === 'PGRST202') return 'Penyamaan status belum tersedia di server. Pastikan migration 049 sudah diterapkan.'
  return 'Status PKB gagal disamakan. Coba lagi.'
}

/** Owner: menyamakan status PKB lama (dibuat sebelum 049) dengan penawaran dan pekerjaannya. Aman diulang. */
export function PkbStatusResync({ onDone }: { onDone: () => void }) {
  const api = usePkbApi()
  const staff = useCurrentStaff()
  const [state, setState] = useState<State>({ kind: 'idle' })
  const controller = useRef<AbortController | null>(null)
  if (!api || staff?.role !== 'owner') return null

  async function run() {
    if (!api) return
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    setState({ kind: 'busy' })
    try {
      const changed = await api.resyncStatuses(abort.signal)
      setState({ kind: 'done', changed })
      onDone()
    } catch (error) {
      if (!abort.signal.aborted) setState({ kind: 'error', message: failure(error) })
    }
  }

  return <div className="pkb-resync">
    <Button variant="light" onClick={run} disabled={state.kind === 'busy'} aria-describedby="pkb-resync-hint">
      <RefreshCw size={16} aria-hidden="true" /> {state.kind === 'busy' ? 'Menyamakan…' : 'Samakan Status PKB'}
    </Button>
    <p id="pkb-resync-hint" className="subheading">Perbarui status PKB lama agar mengikuti penawaran dan pengerjaannya.</p>
    {state.kind === 'done' && <p role="status" className="pkb-resync-result">
      {state.changed ? `${state.changed} PKB diperbarui.` : 'Semua status PKB sudah sesuai.'}</p>}
    {state.kind === 'error' && <p role="alert" className="field-error">{state.message}</p>}
  </div>
}
