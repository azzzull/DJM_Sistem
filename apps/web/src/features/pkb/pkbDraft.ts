import { TZDate } from '@daypicker/react'
import { pkbIdPattern } from '../../app/navigation.ts'
import { formatDateTime, workshopTimeZone } from '../../shared/ui/dateTime.ts'

export type PkbDraft = {
  customerId: string
  vehicleId: string
  checkedInAt: string
  odometerKm: number | null
  complaint: string
  note: string
  handoverRequested: boolean
  mechanicIds: readonly string[]
}

export function readPkbDraft(form: FormData, customerId: string, vehicleId: string, mechanicIds: readonly string[]):
  { draft: PkbDraft } | { error: string } {
  if (!pkbIdPattern.test(customerId) || !pkbIdPattern.test(vehicleId)) {
    return { error: 'Pilih pelanggan dan kendaraan yang akan masuk.' }
  }
  const localTime = String(form.get('checked_in_at') ?? '')
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(localTime)
  if (!parts) return { error: 'Pilih tanggal dan waktu masuk yang valid.' }
  const time = TZDate.tz(workshopTimeZone, Number(parts[1]), Number(parts[2]) - 1,
    Number(parts[3]), Number(parts[4]), Number(parts[5]))
  if (!Number.isFinite(time.getTime()) || formatDateTime(time) !== localTime) {
    return { error: 'Pilih tanggal dan waktu masuk yang valid.' }
  }
  const odometer = String(form.get('odometer_km') ?? '')
  const odometerKm = odometer ? Number(odometer) : null
  if (odometerKm !== null && (!Number.isInteger(odometerKm) || odometerKm < 0 || odometerKm > 2147483647)) {
    return { error: 'Kilometer masuk harus berupa bilangan bulat dari 0 sampai 2.147.483.647.' }
  }
  return { draft: {
    customerId, vehicleId, mechanicIds,
    checkedInAt: time.toISOString(),
    odometerKm,
    complaint: String(form.get('complaint') ?? '').trim(),
    note: String(form.get('note') ?? '').trim(),
    handoverRequested: form.has('handover_requested'),
  } }
}
