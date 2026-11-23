import { useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { Button } from '../../shared/ui/primitives'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics } from '../mechanics/mechanicApi'
import type { PkbApi, PkbDetail } from './pkbApi'
import { useCommand } from './useCommand'

type Action = 'mechanics' | 'diagnosis'
type Failure = { message: string; next: 'edit' | 'refresh' | 'close' }

function writeFailure(action: Action, error: unknown): Failure {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') {
    return { message: 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.', next: 'close' }
  }
  if (status === 403 || code === '42501') return { message: 'Akses ditolak. Periksa izin staf.', next: 'close' }
  if (code === 'PGRST202') return { message: 'API pengelolaan PKB belum tersedia.', next: 'close' }
  if (code === '40001' || code === 'P0002') {
    const data = action === 'mechanics' ? 'Penugasan mekanik' : 'Status PKB'
    return { message: `${data} sudah berubah. Muat ulang detail untuk melihat data terbaru.`, next: 'refresh' }
  }
  if (action === 'mechanics' && code === '23514') {
    return { message: 'Salah satu mekanik dalam pilihan sudah tidak aktif atau tidak ditemukan. Tinjau pilihan sebelum menyimpan.', next: 'edit' }
  }
  return { message: 'Perubahan belum terkonfirmasi. Muat ulang detail untuk memeriksa hasilnya.', next: 'refresh' }
}

export function PkbDetailDialog({ action, api, pkbId, assignment, load, removeId, onDismiss, onRefresh, onSaved }: {
  action: Action
  api: PkbApi
  pkbId: string
  assignment: NonNullable<PkbDetail['assignment']>
  load?: LoadActiveMechanics
  removeId?: string
  onDismiss: () => void
  onRefresh: () => void
  onSaved: (message: string) => void
}) {
  const editingMechanics = action === 'mechanics'
  const [selected, setSelected] = useState(() => assignment.mechanics.filter(({ id }) => id !== removeId))
  const [failure, setFailure] = useState<Failure | null>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const form = useId()
  const command = useCommand()
  const unchanged = assignment.mechanics.length === selected.length &&
    assignment.mechanics.every(({ id }) => selected.some((item) => item.id === id))
  const blocked = command.pending || (editingMechanics && (!load || unchanged)) ||
    failure?.next === 'close' || failure?.next === 'refresh'

  return <DialogShell open title={editingMechanics ? 'Kelola Mekanik' : 'Mulai Diagnosis'}
    description={editingMechanics ? undefined : 'Mulai diagnosis untuk PKB ini?'}
    layout={editingMechanics ? 'compact' : 'popup'} initialFocusRef={cancel}
    onDismiss={onDismiss} allowClose={() => !command.pending} footer={<>
      <Button ref={cancel} variant="ghost" disabled={command.pending} onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
        onDismiss()
      }}>Batal</Button>
      {failure?.next === 'refresh' ? <Button onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
        onRefresh()
      }}>Muat ulang detail</Button>
        : <Button type="submit" form={form} disabled={blocked}>{command.pending ? 'Memproses…'
          : editingMechanics ? 'Simpan' : 'Mulai diagnosis'}</Button>}
    </>}>
    <form id={form} method="post" className="grid min-w-0 gap-3" aria-busy={command.pending}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.name === 'mechanic_id') {
          event.preventDefault()
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (blocked) return
        const dialog = event.currentTarget.closest('dialog')
        setFailure(null)
        void command.execute((signal) => editingMechanics
          ? api.setMechanics(pkbId, assignment.version, selected.map(({ id }) => id), signal)
          : api.startDiagnosis(pkbId, signal), () => {
          dialog?.close()
          onSaved(editingMechanics ? 'Penugasan mekanik tersimpan.' : 'Diagnosis dimulai.')
        }, (error) => setFailure(writeFailure(action, error)))
      }}>
      {editingMechanics && <MechanicPicker load={load} value={selected} assigned={assignment.mechanics}
        disabled={command.pending || failure?.next === 'refresh' || failure?.next === 'close'} onChange={(value) => {
          setSelected(value)
          setFailure(null)
        }} />}
      {failure && <p role="alert" className="field-error">{failure.message}</p>}
    </form>
  </DialogShell>
}
