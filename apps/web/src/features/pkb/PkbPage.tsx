import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { DateTimePicker } from '../../shared/ui/DateTimePicker'
import { PageBackLink } from '../../shared/ui/PageBackLink'
import { PageHeader } from '../../shared/ui/PageHeader'
import { workshopTimeZone } from '../../shared/ui/dateTime'
import { Button, Card, FormField, Input } from '../../shared/ui/primitives'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import { useMechanicManagement } from '../mechanics/mechanicApi'
import type { MechanicOption } from '../mechanics/mechanicApi'
import { CustomerVehicleFields } from './CustomerVehicleFields'
import { unavailableContextualApi } from './contextualApi'
import type { ContextualApi } from './contextualApi'
import { usePkbApi } from './pkbApi'
import { readPkbDraft } from './pkbDraft'
import type { PkbDraft } from './pkbDraft'
import type { PkbSelection } from './selection'
import { useCommand } from './useCommand'

export default function PkbPage({ api = unavailableContextualApi }: { api?: ContextualApi }) {
  const { api: mechanics } = useMechanicManagement()
  const pkb = usePkbApi()
  const navigate = useNavigate()
  const command = useCommand()
  const [selection, setSelection] = useState<PkbSelection>({ customer: null, vehicleId: '' })
  const [selectedMechanics, setSelectedMechanics] = useState<MechanicOption[]>([])
  const [vehicleRevision, refreshVehicles] = useState(0)
  const [mechanicRevision, refreshMechanics] = useState(0)
  const [failure, setFailure] = useState<{ message: string; unconfirmed?: boolean; terminal?: boolean }>()
  const attempt = useRef<{ key: string; draft: PkbDraft } | null>(null)
  const feedback = useRef<HTMLParagraphElement>(null)
  const locked = command.pending || Boolean(failure?.unconfirmed)

  useEffect(() => {
    if (failure) feedback.current?.focus()
  }, [failure])

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pkb || command.pending || failure?.terminal) return
    if (!attempt.current) {
      const input = readPkbDraft(new FormData(event.currentTarget), selection.customer?.id ?? '', selection.vehicleId,
        selectedMechanics.map(({ id }) => id))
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
      navigate(`/servis/${id}`, { replace: true })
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
        case 'pkb_mechanic_inactive':
          attempt.current = null
          refreshMechanics((version) => version + 1)
          setFailure({ message: 'Salah satu mekanik sudah tidak aktif. Perbarui pilihan mekanik.' })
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
      <div className="grid min-w-0 gap-4">
        <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6" inert={locked}>
          <h2 className="font-bold">Pelanggan &amp; Kendaraan</h2>
          <CustomerVehicleFields api={api} customerDialogLayout="popup" selection={selection}
            setSelection={setSelection} refreshVersion={vehicleRevision} />
        </Card>
        <form className="grid min-w-0 gap-4" aria-label="Form Buat PKB" aria-busy={command.pending} onSubmit={save}
          onKeyDown={(event) => {
            const field = event.target
            if (event.key === 'Enter' && field instanceof HTMLInputElement &&
              (event.nativeEvent.isComposing || field.name === 'mechanic_id' || field.getAttribute('role') === 'combobox' || field.closest('dialog, [popover]'))) {
              event.preventDefault()
            }
          }}>
          <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6" inert={locked}>
            <h2 className="font-bold">Informasi Kendaraan Masuk</h2>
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
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" name="handover_requested" className="size-5 accent-action" />
              Kendaraan dititipkan
            </label>
          </Card>
          <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6" inert={locked}>
            <h2 className="font-bold">Penugasan</h2>
            <MechanicPicker key={mechanicRevision} load={mechanics?.listActive} value={selectedMechanics} onChange={setSelectedMechanics} />
            <FormField label="Catatan tambahan">
              {(props) => <textarea {...props} className="field-control" name="note" rows={2} />}
            </FormField>
          </Card>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!pkb || command.pending || failure?.terminal}>{command.pending ? 'Menyimpan PKB…' : 'Simpan PKB'}</Button>
            {failure ? <p ref={feedback} tabIndex={-1} className="field-error min-w-0" role="alert">{failure.message}</p>
              : !pkb && <p className="subheading min-w-0">Penyimpanan menunggu validasi kepemilikan di server.</p>}
          </div>
        </form>
      </div>
    </>
  )
}
