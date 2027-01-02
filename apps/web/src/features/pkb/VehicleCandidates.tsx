import { useCallback, useRef, useState } from 'react'
import { Button, Card, StatusBadge } from '../../shared/ui/primitives'
import { useVehicleRegistry } from '../vehicles/vehicleApi'
import { VehicleServiceRecord } from '../vehicles/VehicleServiceRecord'
import { OwnershipTransferForm } from './OwnershipTransferForm'
import type { Customer } from './selection'
import { useRead } from './useRead'
import { normalizeIdentity } from './vehicleRegistration'
import type { CandidatePage, VehicleCandidate } from './vehicleRegistration'

export const matchLabels = { plate: 'Nomor polisi', chassis: 'Nomor rangka', engine: 'Nomor mesin' }

export function canTransfer(candidate: VehicleCandidate | undefined) {
  return candidate?.isActive === true && candidate.ownership !== 'same_customer'
}

/** Nama pemilik aktif; selama memuat atau gagal tetap "pelanggan lain". */
export function OwnerName({ vehicleId }: { vehicleId: string }) {
  const registry = useVehicleRegistry()
  const read = useCallback((signal: AbortSignal) => registry!.detail(vehicleId, signal), [registry, vehicleId])
  const { result } = useRead(registry ? read : null)
  return result.status === 'ready' && result.data.ownerName ? `${result.data.ownerName} (pemilik lama)` : 'pelanggan lain'
}

export function VehicleCandidates({ result, customer, enteredPlate, startTransfer, onUseExisting }: {
  result: CandidatePage
  customer: Pick<Customer, 'id' | 'name'>
  enteredPlate: string
  startTransfer: boolean
  onUseExisting: (id: string) => void
}) {
  const kind = result.classification
  const panel = useRef<HTMLDivElement>(null)
  const plate = normalizeIdentity(enteredPlate)
  const [transfer, setTransfer] = useState<VehicleCandidate | null>((startTransfer && result.items[0]) || null)
  const selectedTransfer = transfer && result.items.find((item) =>
    item.vehicleId === transfer.vehicleId && canTransfer(item))
  const only = result.totalMatches === 1 ? result.items[0] : undefined
  const plateChanged = only && canTransfer(only) && only.plateDiffers && !only.chassisDiffers && !only.engineDiffers
  if (selectedTransfer) return <div ref={panel}><OwnershipTransferForm vehicleId={selectedTransfer.vehicleId} customer={customer}
    newPlate={plate !== null && normalizeIdentity(selectedTransfer.plate ?? '') !== plate ? enteredPlate.trim().toUpperCase() : undefined}
    onBack={() => setTransfer(null)} onDone={() => {
      panel.current?.closest('dialog')?.close()
      onUseExisting(selectedTransfer.vehicleId)
    }} /></div>

  return (
    <section aria-label="Kandidat duplikasi" className="grid min-w-0 gap-3">
      <p role="status"><StatusBadge tone="amber">{kind === 'exact' ? 'Kecocokan kuat'
        : plateChanged ? 'Plat berbeda, cek pindah tangan'
        : kind === 'conflicting' ? 'Identitas bertentangan'
        : kind === 'multiple' ? 'Beberapa kandidat ditemukan' : 'Kandidat perlu verifikasi'}</StatusBadge></p>
      {result.items.map((candidate) => (
        <CandidateCard key={candidate.vehicleId} candidate={candidate} single={result.items.length === 1}
          canReuse={(kind === 'exact' || (kind === 'potential' && plate !== null && candidate.matchedBy.includes('plate') &&
            normalizeIdentity(candidate.plate ?? '') === plate)) && result.totalMatches === 1 && result.items.length === 1 && !result.hasMore &&
            candidate.isActive && candidate.ownership === 'same_customer' &&
            !candidate.plateDiffers && !candidate.chassisDiffers && !candidate.engineDiffers}
          onUseExisting={onUseExisting} onReview={() => setTransfer(candidate)} />
      ))}
      {result.hasMore && <p className="subheading">Menampilkan {result.items.length} dari {result.totalMatches} kandidat. Verifikasi identitas diperlukan sebelum melanjutkan.</p>}
    </section>
  )
}

export function vehicleSummary(candidate: VehicleCandidate) {
  return [candidate.plate, [candidate.brand, candidate.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Identitas kendaraan tercatat'
}

function CandidateCard({ candidate, single, canReuse, onUseExisting, onReview }: {
  candidate: VehicleCandidate
  single: boolean
  canReuse: boolean
  onUseExisting: (id: string) => void
  onReview: () => void
}) {
  const [showRecord, setShowRecord] = useState(single)
  return (
    <Card className="grid gap-2 p-3">
      <strong>{vehicleSummary(candidate)}</strong>
      {(candidate.year || candidate.color) && <p className="subheading">{[candidate.year, candidate.color].filter(Boolean).join(' · ')}</p>}
      <p className="subheading">{candidate.ownership === 'same_customer' ? 'Pemilik aktif sesuai pelanggan terpilih.'
        : candidate.ownership === 'other_customer' ? <>Milik <OwnerName vehicleId={candidate.vehicleId} /></> : 'Pemilik aktif belum tercatat.'}</p>
      <p className="subheading">Kecocokan {candidate.matchedBy.map((field) => matchLabels[field]).join(', ')}</p>
      {candidate.matchedHistoricalPlate && <p className="subheading">Plat ditemukan dalam riwayat kendaraan.</p>}
      {candidate.matchedHistoricalEngine && <p className="subheading">Nomor mesin ditemukan dalam riwayat kendaraan.</p>}
      {(candidate.chassisSuffix || candidate.engineSuffix) && (
        <p className="subheading">
          {[candidate.chassisSuffix && `Rangka …${candidate.chassisSuffix}`, candidate.engineSuffix && `Mesin …${candidate.engineSuffix}`].filter(Boolean).join(' · ')}
        </p>
      )}
      {candidate.plateDiffers && <p className="subheading">Nomor plat berbeda dari plat aktif kendaraan.</p>}
      {candidate.chassisDiffers && <p className="subheading">Nomor rangka berbeda dari data kendaraan.</p>}
      {candidate.engineDiffers && <p className="subheading">Nomor mesin berbeda dari nomor mesin aktif kendaraan.</p>}
      {!candidate.isActive && <p className="subheading">Kendaraan nonaktif. Hubungi pengelola untuk peninjauan data.</p>}
      {canReuse ? (
        <div className="grid justify-items-start gap-2">
          <p>Kendaraan sudah terdaftar</p>
          <Button variant="ghost" onClick={(event) => {
            event.currentTarget.closest('dialog')?.close()
            onUseExisting(candidate.vehicleId)
          }}>Gunakan Kendaraan Ini</Button>
        </div>
      ) : candidate.ownership === 'other_customer' || canTransfer(candidate) ? (
        <div className="grid justify-items-start gap-2">
          {candidate.ownership === 'other_customer' && <p>Kendaraan terdaftar dengan kepemilikan berbeda.</p>}
          {canTransfer(candidate) && <Button variant="ghost" onClick={onReview}>Pindah Tangan</Button>}
        </div>
      ) : <p className="subheading">Cocokkan identitas dan kepemilikan secara manual sebelum melanjutkan.</p>}
      <Button variant="text" className="justify-self-start" aria-expanded={showRecord} onClick={() => setShowRecord(!showRecord)}>
        {showRecord ? 'Sembunyikan Riwayat' : 'Lihat Riwayat & Kepemilikan'}</Button>
      {showRecord && <VehicleServiceRecord vehicleId={candidate.vehicleId} version={null} embedded />}
    </Card>
  )
}
