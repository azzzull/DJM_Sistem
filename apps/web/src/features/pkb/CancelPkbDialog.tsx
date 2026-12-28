import { useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import type { PkbApi, PkbDetail } from './pkbApi'
import { useCommand } from './useCommand'

const reasons: Record<string, string> = {
  cancel_bill_exists: 'Tagihan aktual sudah diajukan, jadi PKB tidak dapat dibatalkan.',
  cancel_job_completed: 'Ada pekerjaan yang sudah selesai, jadi PKB tidak dapat dibatalkan. Lanjutkan ke tagihan aktual.',
  cancel_paid: 'Uang muka belum dikembalikan. Kembalikan dana di halaman Kasir, lalu batalkan lagi.',
  cancel_stock_out: 'Ada sparepart yang sudah keluar. Catat returnya dulu, lalu batalkan lagi.',
  cancel_non_stock: 'Ada barang non-stok yang sudah dibeli atau dipesan. Selesaikan dulu retur atau pembatalannya.',
}

function cancelError(error: unknown) {
  const { code, details, status } = (error ?? {}) as { code?: unknown; details?: unknown; status?: unknown }
  if (typeof details === 'string' && reasons[details]) return reasons[details]
  if (status === 401) return 'Sesi tidak berlaku. Masuk kembali.'
  if (code === '42501') return 'Hanya Owner yang dapat membatalkan PKB.'
  if (code === 'DJ074') return 'PKB sudah ditutup. Muat ulang halaman.'
  if (code === 'PGRST202') return 'Pembatalan PKB belum tersedia di server (migration 061).'
  return 'Pembatalan belum terkonfirmasi. Tekan Batalkan PKB lagi.'
}

export function CancelPkbDialog({ cancel, pkb, onDismiss, onSaved }: {
  cancel: PkbApi['cancel']; pkb: PkbDetail; onDismiss: () => void; onSaved: () => void
}) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const command = useCommand()
  const send = () => {
    if (note.trim().length < 3) { setError('Isi alasan pembatalan minimal 3 karakter.'); return }
    setError('')
    void command.execute((signal) => cancel(pkb.id, key, note.trim(), signal), onSaved, (failure) => setError(cancelError(failure)))
  }
  return <DialogShell open layout="popup" title="Batalkan PKB?"
    description={`${[pkb.number, pkb.plate, pkb.customer].filter(Boolean).join(' · ')}. PKB ditutup tanpa tagihan dan tidak dapat dibuka lagi.`}
    onDismiss={onDismiss} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onDismiss}>Kembali</Button>
      <Button disabled={command.pending} onClick={send}>{command.pending ? 'Menyimpan…' : 'Batalkan PKB'}</Button>
    </>}>
    <FormField label="Alasan" required>{(props) => <Input {...props} value={note} maxLength={500} disabled={command.pending}
      onChange={(event) => { setKey(crypto.randomUUID()); setError(''); setNote(event.target.value) }} />}</FormField>
    {error && <p role="alert" className="field-error mt-3 wrap-anywhere">{error}</p>}
  </DialogShell>
}
