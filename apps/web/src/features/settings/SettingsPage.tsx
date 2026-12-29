import { ShieldCheck, UserRound } from 'lucide-react'
import { roleLabels } from '../../app/navigation'
import type { Role } from '../../app/navigation'
import { PageHeader } from '../../shared/ui/PageHeader'
import { DetailSection } from '../../shared/ui/management'
import { useNotificationsApi } from '../notifications/notificationsApi'
import { PushToggle } from '../notifications/PushToggle'
import { ClosingTimeField } from './ClosingTimeField'
import { DocumentDetailsForm } from './DocumentDetailsForm'
import { OwnerApprovalToggle } from './OwnerApprovalToggle'

/** Pengaturan pengguna: akun dan push notification per perangkat. */
export default function SettingsPage({ role, name }: { role: Role; name: string }) {
  const api = useNotificationsApi()
  return <>
    <PageHeader title="Pengaturan" description="Akun dan preferensi aplikasi di perangkat ini." />
    <div className="grid min-w-0 gap-4">
      <DetailSection title="Notifikasi">
        <div className="grid min-w-0 gap-3">
          {api ? <PushToggle api={api} />
            : <p className="field-hint">Push notification belum tersedia di versi ini.</p>}
          <p className="field-hint">Push diatur per perangkat. Aktifkan di setiap HP atau komputer yang dipakai.
            {role === 'owner' ? ' Owner menerima permintaan persetujuan.' : ' Admin menerima keputusan Owner.'}</p>
        </div>
      </DetailSection>
      {role === 'owner' && <DetailSection title="Persetujuan Owner"><OwnerApprovalToggle /></DetailSection>}
      {role === 'owner' && <DetailSection title="Dokumen dan rekening"><DocumentDetailsForm /></DetailSection>}
      {role === 'owner' && <DetailSection title="Jam tutup bengkel"><ClosingTimeField /></DetailSection>}
      <DetailSection title="Akun">
        <div className="grid min-w-0 gap-3">
          <div className="settings-row">
            <span className="settings-row__icon" aria-hidden="true"><UserRound size={20} /></span>
            <div className="min-w-0"><strong className="wrap-anywhere">{name}</strong><p className="field-hint">Nama staf</p></div>
          </div>
          <div className="settings-row">
            <span className="settings-row__icon" aria-hidden="true"><ShieldCheck size={20} /></span>
            <div className="min-w-0"><strong>{roleLabels[role]}</strong><p className="field-hint">Hak akses diatur oleh Owner di server.</p></div>
          </div>
        </div>
      </DetailSection>
    </div>
  </>
}
