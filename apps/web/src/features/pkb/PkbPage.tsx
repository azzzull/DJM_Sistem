import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { DateTimePicker } from '../../shared/ui/DateTimePicker'
import { PageBackLink } from '../../shared/ui/PageBackLink'
import { PageHeader } from '../../shared/ui/PageHeader'
import { workshopTimeZone } from '../../shared/ui/dateTime'
import { Button, Card, FormField, Input } from '../../shared/ui/primitives'
import { CustomerVehicleFields } from './CustomerVehicleFields'
import { unavailableContextualApi } from './contextualApi'
import type { ContextualApi } from './contextualApi'
import { usePkbApi } from './pkbApi'
import { readPkbDraft } from './pkbDraft'
import type { PkbDraft } from './pkbDraft'
import type { PkbSelection } from './selection'
import { useCommand } from './useCommand'

declare const __DJM_VEHICLE_CUSTODY_FLOW_ENABLED__: boolean

const steps = ['Pelanggan & Kendaraan', 'Data Masuk'] as const

export default function PkbPage({ api = unavailableContextualApi }: { api?: ContextualApi }) {
  const pkb = usePkbApi()
  const navigate = useNavigate()
  const command = useCommand()
  const [selection, setSelection] = useState<PkbSelection>({ customer: null, vehicleId: '' })
  const [vehicleRevision, refreshVehicles] = useState(0)
  const [leaveVehicle, setLeaveVehicle] = useState(false)
  const [step, setStep] = useState<1 | 2>(1)
  const ready = Boolean(selection.customer && selection.vehicleId)
  const custodyFlow = __DJM_VEHICLE_CUSTODY_FLOW_ENABLED__
  const [failure, setFailure] = useState<{ message: string; unconfirmed?: boolean; terminal?: boolean }>()
  const attempt = useRef<{ key: string; draft: PkbDraft } | null>(null)
  const feedback = useRef<HTMLParagraphElement>(null)
  const locked = command.pending || Boolean(failure?.unconfirmed)

  useEffect(() => {
    if (!ready && step === 2) setStep(1)
  }, [ready, step])

  useEffect(() => {
    if (failure) feedback.current?.focus()
  }, [failure])

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pkb || command.pending || failure?.terminal) return
    if (!attempt.current) {
      const input = readPkbDraft(new FormData(event.currentTarget), selection.customer?.id ?? '', selection.vehicleId)
      if ('error' in input) {
        setFailure({ message: input.error })
        return
      }
      attempt.current = { key: crypto.randomUUID(), draft: input.draft }
    }
    const { draft, key } = attempt.current
    const previouslyUnconfirmed = Boolean(failure?.unconfirmed)
    setFailure(undefined)
    void command.execute((signal) => pkb.create(draft, key, signal), ({ id }) => {
      navigate(custodyFlow && leaveVehicle ? `/servis/${id}?titip=1` : `/servis/${id}`, { replace: true })
    }, (error) => {
      const response = error as { code?: string; details?: string; status?: number } | null
      switch (response?.details) {
        case 'pkb_customer_inactive':
          attempt.current = null
          setSelection({ customer: null, vehicleId: '' })
          setFailure({ message: 'Pelanggan sudah tidak aktif. Pilih pelanggan aktif untuk melanjutkan.' })
          return
        case 'pkb_vehicle_inactive':
        case 'pkb_ownership_changed':
          attempt.current = null
          setSelection((current) => ({ ...current, vehicleId: '' }))
          refreshVehicles((version) => version + 1)
          setFailure({ message: 'Kendaraan sudah tidak tersedia untuk pelanggan ini. Pilih kembali kendaraan.' })
          return
        case 'pkb_request_mismatch':
          setFailure({ message: 'Kunci ini sudah terhubung dengan PKB lain. Periksa daftar Servis sebelum membuat PKB baru.',
            unconfirmed: true, terminal: true })
          return
      }
      if (response?.code === '22023') {
        attempt.current = null
        setFailure({ message: 'Data check-in ditolak. Periksa kembali isian PKB.' })
      } else if (response?.code === '42501' || response?.status === 401 || response?.status === 403 ||
        response?.code === 'PGRST202') {
        if (!previouslyUnconfirmed) attempt.current = null
        setFailure({
          message: response.code === 'PGRST202' ? 'Layanan simpan PKB belum tersedia pada server ini.'
            : 'Akses simpan PKB ditolak. Periksa sesi dan izin staf.',
          unconfirmed: previouslyUnconfirmed,
        })
      } else {
        setFailure({ message: 'Penyimpanan belum terkonfirmasi. Tekan Simpan PKB untuk mengulang permintaan yang sama.', unconfirmed: true })
      }
    })
  }

  return (
    <>
      <PageBackLink to="/servis">Kembali ke Servis</PageBackLink>
      <PageHeader title="Buat PKB" description="Catat kendaraan masuk dan pilih pelanggan serta kendaraannya." />
      {failure && <p ref={feedback} tabIndex={-1} className="field-error mb-4 min-w-0" role="alert">{failure.message}</p>}
      <ol className="stepper" aria-label="Langkah Buat PKB">
        {steps.map((label, index) => <li key={label} className="stepper-item"
          aria-current={step === index + 1 ? 'step' : undefined} data-done={step > index + 1 ? 'true' : undefined}>
          <span className="stepper-dot" aria-hidden="true">{step > index + 1 ? '✓' : index + 1}</span>
          <span className="min-w-0 wrap-anywhere">{label}</span>
        </li>)}
      </ol>
      <div className="grid min-w-0 gap-4">
        <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6" inert={locked} hidden={step !== 1}>
          <h2 className="font-bold">Pelanggan &amp; Kendaraan</h2>
          <CustomerVehicleFields api={api} customerDialogLayout="popup" selection={selection}
            setSelection={setSelection} refreshVersion={vehicleRevision} />
          <div className="action-bar">
            <Button disabled={!ready} onClick={() => setStep(2)}>Lanjut ke Data Masuk</Button>
            {!ready && <p className="field-hint">Pilih pelanggan dan kendaraan dulu.</p>}
          </div>
        </Card>
        <form className="grid min-w-0 gap-4" hidden={step !== 2} aria-label="Form Buat PKB" aria-busy={command.pending} onSubmit={save}
          onKeyDown={(event) => {
            const field = event.target
            if (event.key === 'Enter' && field instanceof HTMLInputElement &&
              (event.nativeEvent.isComposing || field.getAttribute('role') === 'combobox' || field.closest('dialog, [popover]'))) {
              event.preventDefault()
            }
          }}>
          <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6" inert={locked}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold">Informasi Kendaraan Masuk</h2>
              {selection.customer && <p className="subheading min-w-0 wrap-anywhere">{selection.customer.name}</p>}
            </div>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <FormField label="Kilometer masuk">
                {(props) => <Input {...props} type="number" inputMode="numeric" min={0} max={2147483647} step={1} name="odometer_km" />}
              </FormField>
              <FormField label="Tanggal dan waktu masuk" hint="Waktu Indonesia Barat (WIB)">
                {(props) => <DateTimePicker {...props} name="checked_in_at" timeZone={workshopTimeZone} />}
              </FormField>
            </div>
            <FormField label="Keluhan pelanggan">
              {(props) => <textarea {...props} className="field-control" name="complaint" rows={3} />}
            </FormField>
            <FormField label="Catatan tambahan">
              {(props) => <textarea {...props} className="field-control" name="note" rows={2} />}
            </FormField>
            {custodyFlow && <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 size-4 accent-action" checked={leaveVehicle}
                onChange={(event) => setLeaveVehicle(event.target.checked)} />
              <span><span className="font-semibold">Kendaraan ditinggal di bengkel</span>
                <span className="field-hint block">Setelah PKB tersimpan, form Catat Titip (ceklis barang di kendaraan) langsung terbuka.</span></span>
            </label>}
          </Card>
          <div className="action-bar">
            <Button variant="ghost" disabled={command.pending} onClick={() => setStep(1)}>Kembali</Button>
            <Button type="submit" disabled={!pkb || command.pending || failure?.terminal}>{command.pending ? 'Menyimpan PKB…' : 'Simpan PKB'}</Button>
            {!failure && !pkb && <p className="subheading min-w-0">Penyimpanan menunggu validasi kepemilikan di server.</p>}
          </div>
        </form>
      </div>
    </>
  )
}
