import { useState } from 'react'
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

export default function PkbPage({ api = unavailableContextualApi }: { api?: ContextualApi }) {
  const { api: mechanics } = useMechanicManagement()
  const [selectedMechanics, setSelectedMechanics] = useState<MechanicOption[]>([])
  return (
    <>
      <PageBackLink to="/servis">Kembali ke Servis</PageBackLink>
      <PageHeader title="Buat PKB" description="Catat kendaraan masuk dan pilih pelanggan serta kendaraannya." />
      <div className="grid min-w-0 gap-4">
        <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6">
          <h2 className="font-bold">Pelanggan &amp; Kendaraan</h2>
          <CustomerVehicleFields api={api} customerDialogLayout="popup" />
        </Card>
        <form className="grid min-w-0 gap-4" aria-label="Form Buat PKB" onSubmit={(event) => event.preventDefault()}>
          <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6">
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
          <Card className="grid min-w-0 gap-4 p-4 min-[701px]:p-6">
            <h2 className="font-bold">Penugasan</h2>
            <MechanicPicker search={mechanics?.searchActive} value={selectedMechanics} onChange={setSelectedMechanics} />
            <FormField label="Catatan tambahan">
              {(props) => <textarea {...props} className="field-control" name="note" rows={2} />}
            </FormField>
          </Card>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled>Simpan PKB</Button>
            <p className="subheading min-w-0">Penyimpanan menunggu validasi kepemilikan di server.</p>
          </div>
        </form>
      </div>
    </>
  )
}
