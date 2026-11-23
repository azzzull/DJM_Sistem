import { useCallback, useEffect, useRef, useState } from 'react'
import { Wrench } from 'lucide-react'
import { dateTimeInZone, formatDateTime, workshopTimeZone } from '../../shared/ui/dateTime'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import { Button, Card, StatusBadge } from '../../shared/ui/primitives'
import { useAuth } from '../auth/AuthProvider'
import { MechanicCardInfo } from '../mechanics/MechanicPicker'
import { useMechanicManagement } from '../mechanics/mechanicApi'
import { CustomerProfileCard } from './CustomerProfileCard'
import { useCustomerApi } from './customerApi'
import { unavailableContextualApi } from './contextualApi'
import { PkbDetailDialog } from './PkbDetailDialog'
import { pkbStatusLabels, usePkbApi } from './pkbApi'
import { listCustomerVehicles } from './reads'
import { useRead } from './useRead'

export default function PkbDetailPage({ id }: { id: string }) {
  const api = usePkbApi()
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  const { api: mechanicApi } = useMechanicManagement()
  const { getCustomer } = useCustomerApi(unavailableContextualApi)
  const [action, setAction] = useState<{ kind: 'mechanics' | 'diagnosis'; removeId?: string } | null>(null)
  const [notice, setNotice] = useState('')
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const read = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('Layanan detail PKB belum aktif.')
    return api.detail(id, signal)
  }, [api, id])
  const { result, retry } = useRead(api ? read : null)
  const pkb = result.status === 'ready' ? result.data : null
  const customerId = pkb?.customerId ?? null
  const readVehicleCount = useCallback(async (signal: AbortSignal) => {
    if (!customerId) throw new Error('Identitas pelanggan belum tersedia.')
    return (await listCustomerVehicles(token, customerId, signal)).length
  }, [customerId, token])
  const { result: vehicleCount } = useRead(customerId && token && getCustomer ? readVehicleCount : null)
  const canManage = Boolean(api && pkb?.assignment)
  const canAssign = Boolean(canManage && mechanicApi)
  const badge = pkb && <StatusBadge tone="blue">{pkbStatusLabels[pkb.status]}</StatusBadge>
  const assigned = pkb?.assignment?.mechanics ?? pkb?.mechanics.map((name) => ({
    id: null, name, phone: null, specialization: null, active: undefined,
  })) ?? []

  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  function openAction(kind: 'mechanics' | 'diagnosis', removeId?: string) {
    setNotice('')
    setAction({ kind, removeId })
  }

  return <>
    <DetailHeader title={pkb?.number ?? 'Detail PKB'} backTo="/servis" backLabel="Kembali ke Servis" />
    <p ref={noticeRef} tabIndex={-1} className={notice ? 'field-hint wrap-anywhere pb-3' : 'sr-only'} role="status">{notice}</p>
    {result.status === 'idle' && <EmptyState title="Layanan detail PKB belum tersedia" />}
    {result.status === 'loading' && <LoadingState label="Memuat PKB…" />}
    {result.status === 'error' && <ErrorState title="PKB gagal dimuat" description={result.description} onRetry={retry} />}
    {pkb && <div className="stack">
      <section aria-label="Pelanggan">
        {customerId && getCustomer ? <CustomerProfileCard key={customerId} label="Pelanggan" showContactDetails
          customer={{ id: customerId, name: pkb.customer }} getCustomer={getCustomer}
          vehicleCount={vehicleCount.status === 'ready' ? vehicleCount.data : undefined} />
          : <ErrorState title="Profil pelanggan belum tersedia" description="Periksa layanan detail pelanggan, lalu muat ulang PKB."
            onRetry={retry} />}
      </section>
      <DetailSection title="Informasi kendaraan masuk" action={canManage && pkb.status === 'received'
        ? <div className="flex flex-wrap items-center gap-2">{badge}
          <Button variant="ghost" onClick={() => openAction('diagnosis')}>Mulai Diagnosis</Button>
        </div> : badge}>
        <dl className="management-details">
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
      <DetailSection title="Penugasan" action={canAssign &&
        <Button variant="ghost" onClick={() => openAction('mechanics')}>Kelola Mekanik</Button>}>
        {assigned.length ? <ul aria-label="Penugasan mekanik" role="list"
          className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
          {assigned.map((mechanic, index) => <li key={mechanic.id ?? `${mechanic.name}-${index}`} className="min-w-0">
            <Card className="grid h-full min-w-0 gap-2 p-3">
              <MechanicCardInfo mechanic={mechanic} />
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone="blue">Ditugaskan</StatusBadge>
                {mechanic.active === false && <StatusBadge tone="neutral">Nonaktif</StatusBadge>}
                {canAssign && mechanic.id && <Button variant="text" aria-label={`Lepas penugasan ${mechanic.name}`}
                  onClick={() => openAction('mechanics', mechanic.id ?? undefined)}>Lepas</Button>}
              </div>
            </Card>
          </li>)}
        </ul> : <EmptyState icon={Wrench} title="Belum ada mekanik yang ditugaskan." />}
      </DetailSection>
    </div>}
    {api && pkb?.assignment && action && <PkbDetailDialog action={action.kind} api={api} pkbId={pkb.id}
      assignment={pkb.assignment} load={mechanicApi?.listActive} removeId={action.removeId} onDismiss={() => setAction(null)}
      onRefresh={() => {
        setAction(null)
        retry()
      }} onSaved={(message) => {
        setAction(null)
        setNotice(message)
        retry()
      }} />}
  </>
}
