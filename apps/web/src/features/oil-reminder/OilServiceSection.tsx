import { useCallback, useState } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DetailSection } from '../../shared/ui/management'
import { FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { maintenanceOptions, maintenanceTypes } from './oilReminder'
import type { MaintenanceType } from './oilReminder'
import { oilReminderError, useOilReminder } from './oilReminderApi'

/** Jenis pengingat pada Detail Jasa. Hanya Owner yang dapat mengubah; backend menegakkannya. */
export function OilServiceSection({ serviceId, isOwner }: { serviceId: string; isOwner: boolean }) {
  const api = useOilReminder()
  const { result, retry } = useRead(useCallback((signal: AbortSignal) => api.serviceType(serviceId, signal), [api, serviceId]))
  const [error, setError] = useState('')
  const command = useCommand()
  const save = (value: string) => {
    setError('')
    void command.execute((signal) => api.markService(serviceId, value === 'none' ? null : value as MaintenanceType, signal), retry,
      (failure) => setError(oilReminderError(failure)))
  }
  const type = result.status === 'ready' ? result.data : null
  return <DetailSection title="Pengingat Servis">
    {result.status === 'error' ? <ErrorState title="Jenis pengingat gagal dimuat" description={result.description} onRetry={retry} />
      : result.status !== 'ready' ? <LoadingState label="Memuat jenis pengingat…" />
      : <div className="grid min-w-0 gap-3">
        <FormField label="Jenis pengingat" hint={type ? `Pekerjaan PKB dengan jasa ini yang selesai membuat pengingat ${maintenanceTypes[type].interval} berikutnya.`
          : 'Pilih jenisnya agar pekerjaan yang selesai membuat pengingat. Pekerjaan yang sudah selesai ikut dicatat.'}>
          {(props) => <SelectField {...props} value={type ?? 'none'} disabled={!isOwner || command.pending} onValueChange={save}
            options={[{ value: 'none', label: 'Tanpa pengingat' }, ...maintenanceOptions]} />}
        </FormField>
        {error && <p role="alert" className="field-error">{error}</p>}
      </div>}
  </DetailSection>
}
