import { ShieldCheck, ShieldOff } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { useAccessToken } from '../auth/AuthProvider'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { catalogRpc } from '../vehicle-catalog/catalogApi'

function parse(value: unknown) {
  const on = (value as { skip_owner_approval?: unknown } | null)?.skip_owner_approval
  if (typeof on !== 'boolean') throw new Error('Respons pengaturan tidak valid.')
  return on
}

/** Khusus Owner (074). Server yang menegakkan; tombol ini hanya mengubah setelannya. */
export function OwnerApprovalToggle() {
  const token = useAccessToken()
  const rpc = useMemo(() => token ? catalogRpc(token) : null, [token])
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const command = useCommand()
  const read = useCallback(async (signal: AbortSignal) => parse(await rpc!('djm_get_workshop_settings', undefined, signal)), [rpc])
  const { result, retry } = useRead(rpc ? read : null, 0, revision)
  if (result.status === 'error') return <ErrorState title="Pengaturan gagal dimuat" description={result.description} onRetry={retry} />
  if (result.status !== 'ready') return <LoadingState label="Memuat pengaturan…" />
  const on = result.data
  const toggle = () => {
    setError('')
    void command.execute(async (signal) => parse(await rpc!('djm_set_owner_approval_skip', { p_on: !on }, signal)),
      () => setRevision((value) => value + 1),
      () => { setError('Pengaturan belum terkonfirmasi. Periksa koneksi, lalu lihat lagi statusnya.'); setRevision((value) => value + 1) })
  }
  return <div className="settings-row">
    <span className="settings-row__icon" aria-hidden="true">{on ? <ShieldOff size={20} /> : <ShieldCheck size={20} />}</span>
    <div className="min-w-0">
      <strong id="skip-label">Selesaikan tagihan tanpa ACC Owner</strong>
      <p className="field-hint" id="skip-status" role="status">{command.pending ? 'Menyimpan…' : on
        ? 'Menyala. Admin boleh menyetujui penawaran, tagihan, dan nota beserta diskonnya. Anda diberi tahu setiap kali.'
        : 'Mati. Tagihan, nota, dan diskon menunggu ACC Anda.'}</p>
      {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    </div>
    <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby="skip-label" aria-describedby="skip-status"
      disabled={command.pending} onClick={toggle}><span className="switch__thumb" /></button>
  </div>
}
