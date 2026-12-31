import { useCallback } from 'react'
import { Link } from 'react-router'
import { formatPlainDate } from '../../shared/plainDate'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailSection } from '../../shared/ui/management'
import { StatusBadge } from '../../shared/ui/primitives'
import { stockAmount, stockMillis } from '../inventory-stock/StockQuantityInput'
import { pkbStatusLabels, pkbStatusTone } from '../pkb/pkbApi'
import { useRead } from '../pkb/useRead'
import { useVehicleRegistry } from './vehicleApi'
import type { ServiceVisit } from './vehicleApi'

function Visit({ visit, linked }: { visit: ServiceVisit; linked: boolean }) {
  const services = visit.items.filter(({ service }) => service)
  const parts = visit.items.filter(({ service }) => !service)
  // Selama tagihan belum disetujui, yang bisa ditunjukkan baru daftar pekerjaannya.
  const work = visit.items.length ? services.map(({ description }) => description) : visit.jobs.map(({ description, done }) => done ? description : `${description} (belum selesai)`)
  return <li className="service-visit">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <strong>{formatWorkshopTimestamp(visit.checkedInAt)}</strong>
      <StatusBadge tone={pkbStatusTone(visit.status)}>{pkbStatusLabels[visit.status]}</StatusBadge>
      {visit.previousOwner && <StatusBadge>Pemilik sebelumnya</StatusBadge>}
    </div>
    <p className="field-hint">{visit.odometerKm === null ? 'KM belum tercatat' : `${visit.odometerKm.toLocaleString('id-ID')} km`} · {linked ? <Link className="underline" to={`/servis/${visit.id}`}>{visit.number}</Link> : visit.number}</p>
    {visit.complaint && <p>Keluhan: {visit.complaint}</p>}
    {work.length > 0 && <div><h3 className="text-sm font-semibold">Pekerjaan</h3><ul className="service-lines">{work.map((text, index) => <li key={index}>{text}</li>)}</ul></div>}
    {parts.length > 0 && <div><h3 className="text-sm font-semibold">Sparepart</h3><ul className="service-lines">{parts.map((part) =>
      <li key={part.id}>{part.description} · {stockAmount(stockMillis(part.qty))} {part.unit}</li>)}</ul></div>}
  </li>
}

/** `embedded` dipakai di dalam form: kepemilikan tampil dulu dan tanpa tautan supaya isian tidak hilang. */
export function VehicleServiceRecord({ vehicleId, version, embedded = false }: { vehicleId: string; version: number | null; embedded?: boolean }) {
  const registry = useVehicleRegistry()
  const read = useCallback((signal: AbortSignal) => registry!.serviceRecord(vehicleId, signal), [registry, vehicleId])
  const { result, retry } = useRead(registry ? read : null, 0, version ?? 0)
  const record = result.status === 'ready' ? result.data : null
  const owners = record && record.owners.length > (embedded ? 0 : 1) && <div><h3 className="belanja-title">Periode kepemilikan</h3><ul className="service-lines">{record.owners.map((owner) =>
    <li key={owner.id}>{owner.to ? 'Pemilik sebelumnya' : 'Pemilik saat ini'} · {formatPlainDate(owner.from)} – {owner.to ? formatPlainDate(owner.to) : 'sekarang'}</li>)}</ul></div>
  const body = <>
    {result.status === 'error' ? <ErrorState title="Riwayat servis gagal dimuat" description={result.description} onRetry={retry} />
      : !record ? <LoadingState label="Memuat riwayat servis…" /> : <div className="grid min-w-0 gap-4">
        {embedded && owners}
        <p className="subheading">Semua servis kendaraan ini, termasuk dari pemilik sebelumnya. Nama, telepon, dan biaya tidak ditampilkan.</p>
        {record.visits.length === 0 ? <EmptyState title="Belum ada servis tercatat" /> : <ul className="service-visits" aria-label="Riwayat servis">
          {record.visits.map((visit) => <Visit key={visit.id} visit={visit} linked={!embedded} />)}</ul>}
        {record.total > record.visits.length && <p className="subheading">Menampilkan {record.visits.length} dari {record.total} servis terbaru.</p>}
        {!embedded && owners}
      </div>}
  </>
  return embedded ? <section aria-label="Riwayat kendaraan" className="min-w-0">{body}</section>
    : <DetailSection title="Riwayat servis">{body}</DetailSection>
}
