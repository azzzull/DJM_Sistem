import { useCallback } from 'react'
import { Wrench } from 'lucide-react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import { Card, StatusBadge } from '../../shared/ui/primitives'
import { MechanicCardInfo } from '../mechanics/MechanicPicker'
import { useMechanicManagement } from '../mechanics/mechanicApi'
import { CustomerProfileCard } from './CustomerProfileCard'
import { useCustomerApi } from './customerApi'
import { unavailableContextualApi } from './contextualApi'
import { pkbStatusLabels, pkbStatusTone, usePkbApi } from './pkbApi'
import { ServiceJobsSection } from './ServiceJobsSection'
import { useRead } from './useRead'

export default function PkbDetailPage({ id }: { id: string }) {
  const api = usePkbApi()
  const { api: mechanicApi } = useMechanicManagement()
  const { getCustomer } = useCustomerApi(unavailableContextualApi)
  const read = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('Layanan detail PKB belum aktif.')
    return api.detail(id, signal)
  }, [api, id])
  const { result, retry } = useRead(api ? read : null)
  const pkb = result.status === 'ready' ? result.data : null
  const customerId = pkb?.customerId ?? null
  const badge = pkb && <StatusBadge tone={pkbStatusTone(pkb.status)}>{pkbStatusLabels[pkb.status]}</StatusBadge>
  const assigned = pkb?.assignment?.mechanics ?? pkb?.mechanics.map((name) => ({
    id: null, name, phone: null, specialization: null, active: undefined,
  })) ?? []

  const legacyMechanics = (
    <DetailSection title="Ringkasan Servis">
      {assigned.length ? <ul aria-label="Mekanik terlibat" role="list"
        className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
        {assigned.map((mechanic, index) => <li key={mechanic.id ?? `${mechanic.name}-${index}`} className="min-w-0">
          <Card className="grid h-full min-w-0 gap-2 p-3">
            <MechanicCardInfo mechanic={mechanic} />
            <div className="flex flex-wrap items-center gap-2">
              <p className="subheading">Riwayat penugasan PKB</p>
              {mechanic.active === false && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
            </div>
          </Card>
        </li>)}
      </ul> : <EmptyState icon={Wrench} title="Belum ada mekanik yang ditugaskan." />}
    </DetailSection>
  )
  const vehicleInfo = pkb && <dl className="management-details">
    <div><dt>Kendaraan</dt><dd>{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ') || '—'}</dd></div>
    <div><dt>Tanggal dan waktu masuk</dt><dd>{formatWorkshopTimestamp(pkb.checkedInAt)}</dd></div>
    <div><dt>Kilometer masuk</dt><dd>{pkb.odometerKm === null ? '—' : `${pkb.odometerKm.toLocaleString('id-ID')} km`}</dd></div>
    {pkb.handoverRequested && !api?.jobs && <div><dt>Permintaan titipan kendaraan</dt><dd>Tercatat saat penerimaan</dd></div>}
    <div><dt>Dicatat oleh</dt><dd>{pkb.creator || '—'}</dd></div>
    {!api?.jobs && <div className="management-detail-note"><dt>Keluhan pelanggan</dt><dd>{pkb.complaint || '—'}</dd></div>}
    <div className="management-detail-note"><dt>Catatan tambahan</dt><dd>{pkb.note || '—'}</dd></div>
    {pkb.entrustedItems.length > 0 && <div className="management-detail-note"><dt>Barang titipan</dt>
      <dd>{pkb.entrustedItems.join('\n')}</dd></div>}
  </dl>

  const customerSection = pkb && <section aria-label="Pelanggan">
    {customerId && getCustomer ? <CustomerProfileCard key={customerId} label="Pelanggan" serviceDetail
      customer={{ id: customerId, name: pkb.customer }} getCustomer={getCustomer} />
      : <ErrorState title="Profil pelanggan belum tersedia" description="Periksa layanan detail pelanggan, lalu muat ulang PKB."
        onRetry={retry} />}
  </section>

  return <>
    <DetailHeader title={pkb?.number ?? 'Detail PKB'} backTo="/servis" backLabel="Kembali ke Servis" />
    {result.status === 'idle' && <EmptyState title="Layanan detail PKB belum tersedia" />}
    {result.status === 'loading' && <LoadingState label="Memuat PKB…" />}
    {result.status === 'error' && <ErrorState title="PKB gagal dimuat" description={result.description} onRetry={retry} />}
    {pkb && <div className="stack">
      {api?.jobs ? <ServiceJobsSection key={pkb.id} pkb={pkb} api={api.jobs}
        vehicleInfo={vehicleInfo} customerSection={customerSection} getCustomer={getCustomer}
        loadMechanics={mechanicApi?.listActive} onRefreshPkb={retry} /> : <>
        {customerSection}
        <DetailSection title="Informasi kendaraan masuk">{vehicleInfo}</DetailSection>
        <DetailSection title="Tahap Servis" action={badge}>Data tugas bengkel belum tersedia.</DetailSection>
        {legacyMechanics}
      </>}
    </div>}
  </>
}
