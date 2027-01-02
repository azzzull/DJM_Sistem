import { useCallback, useState } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField } from '../../shared/ui/primitives'
import { useVehicleRegistry } from '../vehicles/vehicleApi'
import type { Customer } from './selection'
import { useCommand } from './useCommand'
import { useRead } from './useRead'

function errorMessage(error: unknown) {
  const { code, status, details } = (error && typeof error === 'object' ? error : {}) as { code?: string; status?: number; details?: unknown }
  if (status === 401) return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  if (code === '42501') return 'Akses ditolak. Periksa izin staf.'
  if (code === '23505') return 'Plat baru sudah tercatat pada kendaraan lain.'
  if (code === '40001' || code === 'P0002') return 'Data kendaraan berubah. Kembali, lalu periksa lagi.'
  if (details === 'transfer_active_pkb') return 'Kendaraan masih punya PKB yang belum selesai atau belum diserahkan. Selesaikan dulu, lalu pindahkan.'
  if (details === 'transfer_customer') return 'Pelanggan tujuan tidak aktif. Pilih pelanggan lain.'
  if (code === '55P03') return 'Data sedang diproses petugas lain. Coba lagi.'
  if (code === 'PGRST202') return 'Layanan pindah tangan belum tersedia pada server.'
  return 'Pindah tangan belum terkonfirmasi. Coba lagi dengan isian yang sama.'
}

/** Pemilik lama ditutup dengan tanggal hari ini; riwayat servis tetap menempel di kendaraan. */
export function OwnershipTransferForm({ vehicleId, customer, newPlate, onBack, onDone }: {
  vehicleId: string; customer: Pick<Customer, 'id' | 'name'>; newPlate?: string; onBack: () => void; onDone: () => void
}) {
  const registry = useVehicleRegistry()
  const read = useCallback((signal: AbortSignal) => registry!.detail(vehicleId, signal), [registry, vehicleId])
  const { result, retry } = useRead(registry ? read : null)
  const [verified, setVerified] = useState(false)
  const [changePlate, setChangePlate] = useState(Boolean(newPlate))
  const [moved, setMoved] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  const back = <Button variant="ghost" disabled={command.pending} onClick={moved ? onDone : onBack}>{moved ? 'Lanjut Tanpa Ganti Plat' : 'Kembali'}</Button>
  if (result.status === 'error') return <div className="grid justify-items-start gap-3">
    <ErrorState title="Data kendaraan gagal dimuat" description={result.description} onRetry={retry} />{back}</div>
  if (result.status !== 'ready') return <LoadingState label="Memuat data kendaraan…" />
  const vehicle = result.data

  function save() {
    if (!verified || !note.trim()) { setError(verified ? 'Isi alasan pindah tangan.' : 'Cocokkan identitas kendaraan, lalu centang.'); return }
    setError('')
    let transferred = false
    // Mengulang aman: server mengenali pemilik yang sudah berpindah dan hanya mengembalikan versi terbarunya.
    void command.execute(async (signal) => {
      const version = await registry!.transfer(vehicle, customer.id, note.trim(), signal)
      transferred = true
      if (newPlate && changePlate) await registry!.updateIdentity({ ...vehicle, version }, { plate: newPlate, chassis: vehicle.chassis ?? '',
        engine: vehicle.engine ?? '', reason: note.trim(), verified: true, effectiveOn: '', engineChange: '' }, signal)
    }, onDone, (failure) => {
      if (transferred) setMoved(true)
      setError(transferred ? `Kendaraan sudah dipindahkan, tetapi plat belum berubah. ${errorMessage(failure)}` : errorMessage(failure))
    })
  }

  return <section aria-label="Pindah tangan kendaraan" className="grid min-w-0 gap-4">
    <dl className="management-details">
      <div><dt>Kendaraan</dt><dd>{[vehicle.plate, vehicle.brand, vehicle.model].filter(Boolean).join(' · ') || '—'}</dd></div>
      <div><dt>Nomor rangka / VIN</dt><dd>{vehicle.chassis || 'Belum tercatat'}</dd></div>
      <div><dt>Dari</dt><dd>{vehicle.ownerName ? `${vehicle.ownerName} (pemilik lama)` : 'Pemilik belum tercatat'}</dd></div>
      <div><dt>Ke</dt><dd>{customer.name} (pemilik baru)</dd></div>
    </dl>
    {!vehicle.chassis && <p className="notice">Nomor rangka belum tercatat. Setelah dipindahkan, lengkapi lewat Edit Identitas supaya riwayatnya mudah dicari.</p>}
    <p className="subheading">Riwayat servis tetap menempel di kendaraan. PKB dan kwitansi lama tetap atas nama pemilik sebelumnya. Pengingat oli berikutnya ke pemilik baru.</p>
    <FormField label="Alasan pindah tangan" required hint="Misalnya: dibeli dari pemilik lama">{(props) => <textarea {...props} className="field-control" rows={2}
      maxLength={250} value={note} disabled={command.pending} onChange={(event) => { setError(''); setNote(event.target.value.replace(/\s/g, ' ')) }} />}</FormField>
    <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={verified} disabled={command.pending} className="size-5 shrink-0 accent-action"
        onChange={(event) => { setError(''); setVerified(event.target.checked) }} />
      Plat dan nomor rangka sudah saya cocokkan dengan STNK atau kendaraan.
    </label>
    {newPlate && <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={changePlate} disabled={command.pending} className="size-5 shrink-0 accent-action"
        onChange={(event) => { setError(''); setChangePlate(event.target.checked) }} />
      <span className="wrap-anywhere">Sekalian ganti plat {vehicle.plate ? `${vehicle.plate} ` : ''}menjadi {newPlate}</span>
    </label>}
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className="flex flex-wrap gap-2">{back}
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : moved ? 'Coba Lagi' : 'Pindahkan Kendaraan'}</Button></div>
  </section>
}
