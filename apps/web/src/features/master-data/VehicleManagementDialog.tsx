import { useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { DatePicker } from '../../shared/ui/DatePicker'
import { SelectField } from '../../shared/ui/SelectField'
import { useVehicleReads } from '../pkb/CustomerVehicleFields'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { VehicleCatalogPicker } from '../pkb/VehicleCatalogPicker'
import { identityFields, normalizeIdentity, validateVehicleDetails, validateVehicleIdentifier } from '../pkb/vehicleRegistration'
import type { useVehicleRegistry, VehicleDetail, VehicleIdentityChange } from '../vehicles/vehicleApi'
import { configurationIncludesYear, RegisteredConfigurationField } from '../vehicle-catalog/RegisteredConfigurationField'
import { registeredConfigurationEnabled } from '../vehicle-catalog/registeredConfiguration'

type Registry = NonNullable<ReturnType<typeof useVehicleRegistry>>
export type VehicleManagementAction = 'details' | 'identity' | 'deactivate'
const titles = { details: 'Edit Informasi Umum', identity: 'Edit Identitas Kendaraan', deactivate: 'Nonaktifkan Kendaraan' }
const labels = { plate: 'Nomor polisi', chassis: 'Nomor rangka / VIN', engine: 'Nomor mesin' }
const engineChanges = [
  { value: 'correction', label: 'Koreksi salah input' },
  { value: 'replacement', label: 'Penggantian mesin' },
]

function errorMessage(error: unknown, action: VehicleManagementAction) {
  const code = typeof error === 'object' && error && 'code' in error ? error.code : undefined
  const status = typeof error === 'object' && error && 'status' in error ? error.status : undefined
  if (status === 401) return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  if (status === 403 || code === '42501') return 'Aksi ini memerlukan izin staf yang sesuai.'
  if (code === '40001' || code === 'P0002') return 'Data kendaraan berubah. Muat ulang detail sebelum melanjutkan.'
  if (code === '23505') return 'Identitas ditemukan pada kendaraan lain atau dalam riwayatnya. Periksa kembali isian.'
  if (code === '23514' && action === 'deactivate') return 'Selesaikan PKB, titipan, tagihan, atau pengingat aktif sebelum menonaktifkan.'
  if (code === '55P03') return 'Ada transaksi terkait yang sedang berjalan. Coba lagi.'
  if (code === 'PGRST202') return 'Layanan perubahan kendaraan belum tersedia pada server.'
  if (code === 'DJ076') return 'Pilih konfigurasi yang sesuai dengan merek, model, dan tahun kendaraan.'
  if (code === '22023') return action === 'identity' ? 'Periksa identitas, alasan, jenis perubahan mesin, dan tanggal terhadap histori terakhir.'
    : 'Periksa kelengkapan data dan status aktif merek/model.'
  return 'Perubahan belum terkonfirmasi. Periksa detail sebelum mencoba kembali.'
}

export function VehicleManagementDialog({ action, vehicle, registry, owner, onDismiss, onSaved }: {
  action: VehicleManagementAction; vehicle: VehicleDetail; registry: Registry; owner: boolean
  onDismiss: () => void; onSaved: () => void
}) {
  const { loadCatalog } = useVehicleReads()
  const catalogRead = useRead(action === 'details' ? loadCatalog : null)
  const catalog = catalogRead.result.status === 'ready' ? catalogRead.result.data : []
  const [details, setDetails] = useState({
    brandId: vehicle.brandId ?? '', modelId: vehicle.modelId ?? '', year: vehicle.year?.toString() ?? '', color: vehicle.color ?? '',
  })
  const [configuration, setConfiguration] = useState(vehicle.configuration)
  const original = { plate: vehicle.plate ?? '', chassis: vehicle.chassis ?? '', engine: vehicle.engine ?? '' }
  const [identity, setIdentity] = useState<VehicleIdentityChange>({
    ...original, reason: '', verified: false, effectiveOn: '', engineChange: '',
  })
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const command = useCommand()
  const formId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const generalErrors = validateVehicleDetails(details, catalog)
  const changed = identityFields.filter((field) => normalizeIdentity(identity[field]) !== normalizeIdentity(original[field]))
  const identityErrors = Object.fromEntries(changed.map((field) => [field, validateVehicleIdentifier(field, identity[field])]))
  const existingEngineChanged = Boolean(vehicle.engine && changed.includes('engine'))
  const editingVin = owner || !vehicle.chassis
  const reasonError = !identity.reason.trim() ? 'Isi alasan tindakan.' : undefined
  const identityError = !changed.length ? 'Ubah setidaknya satu identitas.'
    : !identityFields.some((field) => normalizeIdentity(identity[field])) ? 'Sisakan minimal satu identitas kendaraan.'
    : existingEngineChanged && !identity.engineChange ? 'Pilih jenis perubahan nomor mesin.'
    : existingEngineChanged && identity.engineChange === 'replacement' && !identity.engine.trim() ? 'Isi nomor mesin pengganti.'
    : !identity.verified ? 'Konfirmasi verifikasi identitas yang diubah.' : undefined
  const confirm = action === 'deactivate'

  function save(dialog: HTMLDialogElement | null) {
    if (command.pending) return
    setSubmitted(true)
    setError('')
    if ((action === 'details' && Object.keys(generalErrors).length) ||
      (action === 'identity' && (Object.values(identityErrors).some(Boolean) || identityError)) ||
      (action !== 'details' && reasonError)) {
      requestAnimationFrame(() => {
        const form = formRef.current
        const invalidField = form?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form?.querySelector<HTMLElement>('[role="alert"]')
        invalidField?.focus()
      })
      return
    }
    const send = (signal: AbortSignal) => action === 'details' ? registry.updateDetails(vehicle, {
      ...details, configurationId: configuration?.id ?? null,
    }, signal)
      : action === 'identity' ? registry.updateIdentity(vehicle, identity, signal)
      : registry.deactivate(vehicle, identity.reason, signal)
    void command.execute(send, () => { dialog?.close(); onSaved() }, (failure) => setError(errorMessage(failure, action)))
  }

  return <DialogShell open layout="sheet" title={titles[action]} description={vehicle.plate ?? 'Kendaraan tanpa plat'}
    onDismiss={onDismiss} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onDismiss}>Batal</Button>
      <Button type="submit" form={formId} disabled={command.pending || (action === 'details' && catalogRead.result.status !== 'ready')}>
        {command.pending ? 'Memproses…' : confirm ? 'Nonaktifkan Kendaraan' : 'Simpan Perubahan'}
      </Button>
    </>}>
    <form noValidate id={formId} ref={formRef} className="grid min-w-0 gap-4"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.nativeEvent.isComposing ||
          (event.target instanceof HTMLInputElement && event.target.getAttribute('role') === 'combobox'))) event.preventDefault()
      }} onSubmit={(event) => {
      event.preventDefault()
      save(event.currentTarget.closest('dialog'))
    }}>
      {action === 'details' && <>
        {catalogRead.result.status === 'loading' && <LoadingState label="Memuat katalog kendaraan…" />}
        {catalogRead.result.status === 'error' && <ErrorState title="Katalog gagal dimuat" onRetry={catalogRead.retry} />}
        {catalogRead.result.status === 'ready' && <>
          <VehicleCatalogPicker catalog={catalog} loadCatalog={loadCatalog} value={details} disabled={command.pending} onChange={(next) => {
            if (details.brandId !== next.brandId || details.modelId !== next.modelId) setConfiguration(null)
            setDetails((previous) => ({ ...previous, ...next }))
          }} brandError={submitted ? generalErrors.brandId : undefined}
          modelError={submitted ? generalErrors.modelId : undefined} showCreationHint={false} />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Tahun" error={submitted ? generalErrors.year : undefined}>
              {(props) => <Input {...props} inputMode="numeric" maxLength={4} value={details.year} disabled={command.pending}
                onChange={(event) => {
                  const year = event.target.value
                  if (configuration && !configurationIncludesYear(configuration, year)) setConfiguration(null)
                  setDetails({ ...details, year })
                }} />}
            </FormField>
            <FormField label="Warna" error={submitted ? generalErrors.color : undefined}>
              {(props) => <Input {...props} maxLength={60} value={details.color} disabled={command.pending}
                onChange={(event) => setDetails({ ...details, color: event.target.value })} />}
            </FormField>
          </div>
          {registeredConfigurationEnabled && <RegisteredConfigurationField modelId={details.modelId} year={details.year}
            value={configuration} onChange={setConfiguration} disabled={command.pending} />}
        </>}
      </>}
      {action === 'identity' && <>
        <div className="grid gap-3 sm:grid-cols-2">
          {identityFields.map((field) => <FormField key={field} label={labels[field]}
            hint={field === 'chassis' && !editingVin ? 'Koreksi nomor rangka yang sudah tercatat memerlukan Owner.' : undefined}
            error={submitted ? identityErrors[field] : undefined}>
            {(props) => <Input {...props} spellCheck={false} autoCapitalize="characters" maxLength={field === 'plate' ? 24 : 64}
              disabled={command.pending || (field === 'chassis' && !editingVin)} value={identity[field]}
              onChange={(event) => setIdentity({ ...identity, [field]: event.target.value, verified: false })} />}
          </FormField>)}
          <FormField label="Tanggal efektif" hint="Tanggal hari ini digunakan jika kosong.">
            {(props) => <DatePicker {...props} value={identity.effectiveOn} disabled={command.pending} optional placeholder="Hari ini"
              onChange={(effectiveOn) => setIdentity({ ...identity, effectiveOn })} />}
          </FormField>
          {existingEngineChanged && <FormField label="Jenis perubahan nomor mesin" required>
            {(props) => <SelectField {...props} options={engineChanges} value={identity.engineChange} disabled={command.pending}
              onValueChange={(value) => setIdentity({ ...identity, engineChange: value === 'replacement' ? value : 'correction' })} />}
          </FormField>}
        </div>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={identity.verified} disabled={command.pending} className="size-5 shrink-0 accent-action"
            onChange={(event) => setIdentity({ ...identity, verified: event.target.checked })} />
          Saya sudah memverifikasi identitas yang diubah.
        </label>
        {submitted && identityError && <p role="alert" tabIndex={-1} className="field-error">{identityError}</p>}
      </>}
      {confirm && <p>Kendaraan nonaktif tidak muncul di pemilih PKB. Identitas, kepemilikan, dan histori tetap tersimpan.</p>}
      {action !== 'details' && <FormField label={confirm ? 'Alasan penonaktifan' : 'Alasan perubahan'} required error={submitted ? reasonError : undefined}>
        {(props) => <textarea {...props} className="field-control" rows={3} maxLength={250} value={identity.reason} disabled={command.pending}
          onChange={(event) => setIdentity({ ...identity, reason: event.target.value })} />}
      </FormField>}
      {error && <p role="alert" className="field-error">{error}</p>}
    </form>
  </DialogShell>
}
