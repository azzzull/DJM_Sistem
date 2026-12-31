import { useCallback, useEffect } from 'react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader } from '../../shared/ui/management'
import { PageBackLink } from '../../shared/ui/PageBackLink'
import { useMechanicManagement } from '../mechanics/mechanicApi'
import { CustomerProfileCard } from './CustomerProfileCard'
import { useCustomerApi } from './customerApi'
import { unavailableContextualApi } from './contextualApi'
import { usePkbApi } from './pkbApi'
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
  useEffect(() => { if (pkb) document.title = `${pkb.plate ?? pkb.number} | Diant Jaya Motor` }, [pkb])
  const vehicleInfo = pkb && <dl className="management-details">
    <div><dt>Kendaraan</dt><dd>{[pkb.plate, pkb.vehicle].filter(Boolean).join(' · ') || '—'}</dd></div>
    <div><dt>Tanggal dan waktu masuk</dt><dd>{formatWorkshopTimestamp(pkb.checkedInAt)}</dd></div>
    <div><dt>Kilometer masuk</dt><dd>{pkb.odometerKm === null ? '—' : `${pkb.odometerKm.toLocaleString('id-ID')} km`}</dd></div>
    <div><dt>Dicatat oleh</dt><dd>{pkb.creator || '—'}</dd></div>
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
    {pkb ? <header className="page-heading pkb-heading">
      <PageBackLink to="/servis" label="Kembali ke Servis" />
      <h1>
        {pkb.plate && <span className="pkb-plate">{pkb.plate}</span>}{' '}
        <span className="pkb-heading-info"><span>{pkb.vehicle ?? 'Kendaraan belum tercatat'}</span>{' '}
          <span className="subheading">{pkb.customer} · <span className="whitespace-nowrap">{pkb.number}</span></span></span>
      </h1>
    </header> : <DetailHeader title="Detail PKB" backTo="/servis" backLabel="Kembali ke Servis" />}
    {result.status === 'idle' && <EmptyState title="Layanan detail PKB belum tersedia" />}
    {result.status === 'loading' && <LoadingState label="Memuat PKB…" />}
    {result.status === 'error' && <ErrorState title="PKB gagal dimuat" description={result.description} onRetry={retry} />}
    {pkb && api && <div className="stack">
      <ServiceJobsSection key={pkb.id} pkb={pkb} api={api.jobs} cancelPkb={api.cancel}
        vehicleInfo={vehicleInfo} customerSection={customerSection} getCustomer={getCustomer}
        loadMechanics={mechanicApi?.listActive} onRefreshPkb={retry} />
    </div>}
  </>
}
