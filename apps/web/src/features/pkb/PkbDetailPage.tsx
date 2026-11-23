import { useCallback } from 'react'
import { dateTimeInZone, formatDateTime, workshopTimeZone } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import { StatusBadge } from '../../shared/ui/primitives'
import { pkbStatusLabels, usePkbApi } from './pkbApi'
import { useRead } from './useRead'

export default function PkbDetailPage({ id }: { id: string }) {
  const api = usePkbApi()
  const read = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('Layanan detail PKB belum aktif.')
    return api.detail(id, signal)
  }, [api, id])
  const { result, retry } = useRead(api ? read : null)
  const pkb = result.status === 'ready' ? result.data : null
  return <>
    <DetailHeader title={pkb?.number ?? 'Detail PKB'} backTo="/servis" backLabel="Kembali ke Servis" />
    {result.status === 'idle' && <EmptyState title="Layanan detail PKB belum tersedia" />}
    {result.status === 'loading' && <LoadingState label="Memuat PKB…" />}
    {result.status === 'error' && <ErrorState title="PKB gagal dimuat" description={result.description} onRetry={retry} />}
    {pkb && <div className="stack">
      <DetailSection title="Informasi kendaraan masuk" action={<StatusBadge tone="blue">{pkbStatusLabels[pkb.status]}</StatusBadge>}>
        <dl className="management-details">
          <div><dt>Pelanggan</dt><dd>{pkb.customer}</dd></div>
          <div><dt>Kendaraan</dt><dd>{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ') || '—'}</dd></div>
          <div><dt>Tanggal dan waktu masuk</dt><dd>{formatDateTime(dateTimeInZone(workshopTimeZone, new Date(pkb.checkedInAt)), true)} WIB</dd></div>
          <div><dt>Kilometer masuk</dt><dd>{pkb.odometerKm === null ? '—' : `${pkb.odometerKm.toLocaleString('id-ID')} km`}</dd></div>
          <div><dt>Kendaraan dititipkan</dt><dd>{pkb.handoverRequested ? 'Ya' : 'Tidak'}</dd></div>
          <div><dt>Dicatat oleh</dt><dd>{pkb.creator || '—'}</dd></div>
          <div className="management-detail-note"><dt>Keluhan pelanggan</dt><dd>{pkb.complaint || '—'}</dd></div>
          <div className="management-detail-note"><dt>Catatan tambahan</dt><dd>{pkb.note || '—'}</dd></div>
          {pkb.entrustedItems.length > 0 && <div className="management-detail-note"><dt>Barang titipan</dt>
            <dd>{pkb.entrustedItems.join('\n')}</dd></div>}
        </dl>
      </DetailSection>
      <DetailSection title="Penugasan">
        <p className="subheading">{pkb.mechanics.length ? pkb.mechanics.join(', ') : 'Belum ada mekanik yang ditugaskan.'}</p>
      </DetailSection>
    </div>}
  </>
}
