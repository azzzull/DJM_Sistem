import { pkbIdPattern } from '../../app/navigation.ts'
import { parseLocalDateTime, workshopTimeZone } from '../../shared/ui/dateTime.ts'

export type PkbDraft = {
  customerId: string
  vehicleId: string
  checkedInAt: string
  odometerKm: number | null
  complaint: string
  note: string
}

export function readPkbDraft(form: FormData, customerId: string, vehicleId: string):
  { draft: PkbDraft } | { error: string } {
  if (!pkbIdPattern.test(customerId) || !pkbIdPattern.test(vehicleId)) {
    return { error: 'Pilih pelanggan dan kendaraan yang akan masuk.' }
  }
  const localTime = String(form.get('checked_in_at') ?? '')
  const time = parseLocalDateTime(localTime, workshopTimeZone)
  if (!time) {
    return { error: 'Pilih tanggal dan waktu masuk yang valid.' }
  }
  const odometer = String(form.get('odometer_km') ?? '')
  const odometerKm = odometer ? Number(odometer) : null
  if (odometerKm !== null && (!Number.isInteger(odometerKm) || odometerKm < 0 || odometerKm > 2147483647)) {
    return { error: 'Kilometer masuk harus berupa bilangan bulat dari 0 sampai 2.147.483.647.' }
  }
  return { draft: {
    customerId, vehicleId,
    checkedInAt: time.toISOString(),
    odometerKm,
    complaint: String(form.get('complaint') ?? '').trim(),
    note: String(form.get('note') ?? '').trim(),
  } }
}
