import { formatPlainDate } from '../../shared/plainDate.ts'
export const oilReminderPath = '/pengingat-oli'

export const reminderViews = ['due', 'upcoming', 'snoozed', 'inactive'] as const
export type ReminderView = (typeof reminderViews)[number]
export const viewText: Record<ReminderView, string> = {
  due: 'Perlu dihubungi', upcoming: 'Belum jatuh tempo', snoozed: 'Janji & ditunda', inactive: 'Nonaktif',
}
export const methodText = { whatsapp: 'WhatsApp', phone: 'Telepon', in_person: 'Datang langsung', other: 'Lainnya' }
export const maintenanceTypes = {
  engine_oil: { label: 'Ganti oli', interval: '6 bulan' }, tune_up: { label: 'Tune up', interval: '6 bulan' }, brake: { label: 'Servis rem', interval: '6 bulan' },
  timing_belt: { label: 'Ganti timing belt', interval: '4 tahun' }, power_steering: { label: 'Ganti oli power steering', interval: '2 tahun' },
} as const
export type MaintenanceType = keyof typeof maintenanceTypes
export const maintenanceOptions = Object.entries(maintenanceTypes).map(([value, { label }]) => ({ value, label }))
export function maintenanceType(value: unknown) { return Object.hasOwn(maintenanceTypes, text(value)) ? value as MaintenanceType : fail() }
/** Nama jenis di tengah kalimat. */
export const maintenanceName = (type: MaintenanceType) => maintenanceTypes[type].label.toLowerCase()
export type ContactMethod = keyof typeof methodText
export const outcomeText: Record<string, string> = {
  visit_agreed: 'Setuju datang', no_response: 'Tidak menjawab', not_ready: 'Belum mau servis', changed_elsewhere: 'Sudah servis di bengkel lain',
  outside_date_unknown: 'Sudah servis di luar, tanggal tidak tahu', opt_out: 'Jangan diingatkan lagi', reactivated: 'Aktifkan kembali',
  contacted_no_outcome: 'Menunggu jawaban', changed_at_djm: 'Sudah servis di DJM',
}

export type Reminder = {
  id: string; type: MaintenanceType; version: number; vehicleId: string; plate: string | null; vehicle: string; customer: string | null; phone: string | null
  waNumber: string | null; lastDate: string | null; source: 'djm' | 'external' | null; dueDate: string | null; nextDate: string | null
  visitDate: string | null; lastContactedAt: string | null; view: ReminderView; overdue: boolean
}
export type ReminderList = { counts: Record<ReminderView, number>; items: Reminder[] }
export type OilEvent = {
  id: string; date: string; source: 'djm' | 'external'; voided: boolean; note: string | null; pkbId: string | null; pkbNumber: string | null
  recordedBy: string | null
}
export type FollowUp = {
  id: string; outcome: string; method: string; at: string; nextDate: string | null; note: string | null; customer: string | null; actor: string | null
}
export type OilHistory = { schedule: Reminder | null; events: OilEvent[]; followups: FollowUp[] }
export type NearestReminder = { type: MaintenanceType; vehicleId: string; plate: string | null; vehicle: string; customer: string | null; nextDate: string; view: ReminderView }
export type Activity = { id: string; title: string; subject: string; link: string; at: string }
export type DashboardSummary = { oilDue: number; oilItems: NearestReminder[]; activities: Activity[] } & (
  { role: 'owner'; cashToday: string; approvals: number } | { role: 'admin'; lowStock: number })

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function fail(): never { throw new Error('Respons server tidak valid.') }
export function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail()
}
export function text(value: unknown) { return typeof value === 'string' ? value : fail() }
export function optional<T>(value: unknown, parse: (value: unknown) => T) { return value === null || value === undefined ? null : parse(value) }
export function uuid(value: unknown) { return uuidPattern.test(text(value)) ? value as string : fail() }
export function day(value: unknown) { return /^\d{4}-\d{2}-\d{2}$/.test(text(value)) ? value as string : fail() }
export function count(value: unknown) { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : fail() }
export function money(value: unknown) { return /^-?\d+(?:\.\d{1,2})?$/.test(text(value)) ? value as string : fail() }
export function list<T>(value: unknown, parse: (value: unknown) => T) { return Array.isArray(value) ? value.map(parse) : fail() }
function time(value: unknown) { return Number.isFinite(Date.parse(text(value))) ? value as string : fail() }
function flag(value: unknown) { return typeof value === 'boolean' ? value : fail() }
function view(value: unknown) { return reminderViews.includes(value as ReminderView) ? value as ReminderView : fail() }
function source(value: unknown) { return value === 'djm' ? 'djm' as const : value === 'external_self_reported' ? 'external' as const : fail() }

function reminder(value: unknown): Reminder {
  const row = record(value)
  return { id: uuid(row.schedule_id), type: maintenanceType(row.maintenance_type), version: count(row.version), vehicleId: uuid(row.vehicle_id), plate: optional(row.plate, text),
    vehicle: text(row.vehicle), customer: optional(row.customer_name, text), phone: optional(row.phone, text),
    waNumber: optional(row.wa_number, (value) => /^62\d{8,13}$/.test(text(value)) ? value as string : fail()),
    lastDate: optional(row.last_actual_date, day), source: optional(row.source, source), dueDate: optional(row.maintenance_due_at, day),
    nextDate: optional(row.next_followup_at, day), visitDate: optional(row.visit_date, day), lastContactedAt: optional(row.last_contacted_at, time), view: view(row.view), overdue: flag(row.overdue) }
}

export function parseReminders(value: unknown): ReminderList {
  const row = record(value)
  const counts = record(row.counts)
  return { counts: { due: count(counts.due), upcoming: count(counts.upcoming), snoozed: count(counts.snoozed), inactive: count(counts.inactive) },
    items: list(row.items, reminder) }
}

export function parseHistory(value: unknown): OilHistory {
  const row = record(value)
  return { schedule: optional(row.schedule, reminder),
    events: list(row.events, (value) => {
      const event = record(value)
      return { id: uuid(event.id), date: day(event.actual_date), source: source(event.source), note: optional(event.notes, text),
        voided: event.status === 'voided' || (event.status === 'confirmed' ? false : fail()), pkbId: optional(event.pkb_id, uuid),
        pkbNumber: optional(event.pkb_number, text), recordedBy: optional(event.recorded_by, text) }
    }),
    followups: list(row.followups, (value) => {
      const log = record(value)
      return { id: uuid(log.id), outcome: text(log.outcome), method: text(log.method), at: time(log.contacted_at),
        nextDate: optional(log.next_followup_at, day), note: optional(log.note, text), customer: optional(log.customer, text), actor: optional(log.actor, text) }
    }) }
}

export function parseSummary(value: unknown, role: 'owner' | 'admin'): DashboardSummary {
  const row = record(value)
  if (row.role !== role) fail()
  const shared = { oilDue: count(row.oil_due),
    oilItems: list(row.oil_items, (value) => {
      const item = record(value)
      return { type: maintenanceType(item.maintenance_type), vehicleId: uuid(item.vehicle_id), plate: optional(item.plate, text), vehicle: text(item.vehicle),
        customer: optional(item.customer_name, text), nextDate: day(item.next_followup_at), view: view(item.view) }
    }),
    activities: list(row.activities, (value) => {
      const item = record(value)
      const link = text(item.link)
      // Hanya tautan di dalam aplikasi.
      return { id: uuid(item.id), title: text(item.title), subject: text(item.subject), link: /^\/(?!\/)/.test(link) ? link : fail(), at: time(item.at) }
    }) }
  return role === 'owner' ? { ...shared, role, cashToday: money(row.cash_today), approvals: count(row.approvals) }
    : { ...shared, role, lowStock: count(row.low_stock) }
}

/** Tambah bulan kalender; tanggal yang tidak ada jatuh ke akhir bulan (31 Agu + 6 → 28/29 Feb), sama dengan server. */
export function addMonths(value: string, months: number) {
  const [year, month, date] = value.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0))
  last.setUTCDate(Math.min(date, last.getUTCDate()))
  return last.toISOString().slice(0, 10)
}

export function addDays(value: string, days: number) {
  return new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Jarak dua tanggal: hari bila belum sebulan, selebihnya dibulatkan ke bulan terdekat. */
export function durationText(from: string, to: string) {
  if (from > to) [from, to] = [to, from]
  const days = (start: string) => (Date.parse(to) - Date.parse(start)) / 86_400_000
  let months = 0
  while (addMonths(from, months + 1) <= to) months++
  if (!months) return `${days(from)} hari`
  if (days(addMonths(from, months)) >= 15) months++
  return [months >= 12 && `${Math.floor(months / 12)} tahun`, months % 12 && `${months % 12} bulan`].filter(Boolean).join(' ')
}

export const sinceText = (date: string, today: string) => date === today ? 'hari ini' : `${durationText(date, today)} lalu`
export const dueText = (date: string, today: string) => date === today ? 'hari ini' : date > today ? `${durationText(today, date)} lagi` : `lewat ${durationText(date, today)}`

/** Pesan siap kirim; dikirim manual oleh staf. Tidak memuat nomor rangka/mesin atau rincian servis lain. */
export function reminderMessage({ type, customer, vehicle, plate, lastDate, visitDate }: Pick<Reminder, 'type' | 'customer' | 'vehicle' | 'plate' | 'lastDate' | 'visitDate'>) {
  const car = [vehicle, plate && `(${plate})`].filter(Boolean).join(' ') || 'Bapak/Ibu'
  const greeting = `Halo ${customer ? `Bapak/Ibu ${customer}` : 'Bapak/Ibu'}, kami dari Diant Jaya Motor.\n\n`
  if (visitDate) return `${greeting}Kami mengingatkan rencana kedatangan untuk ${maintenanceName(type)} kendaraan ${car} pada ${formatPlainDate(visitDate)}.\n\n`
    + 'Apakah Bapak/Ibu jadi datang? Jika berhalangan, mohon infokan tanggal penggantinya. Terima kasih.'
  return `${greeting}${lastDate ? `${maintenanceTypes[type].label} terakhir kendaraan ${car} tercatat pada ${formatPlainDate(lastDate)}. ` : `Kami ingin mengingatkan jadwal ${maintenanceName(type)} kendaraan ${car}. `}`
    + `Sekarang sudah waktunya pengecekan dan ${maintenanceName(type)} berikutnya.\n\n`
    + `Kapan Bapak/Ibu berkenan datang? Jika sudah ${maintenanceName(type)}, mohon infokan tanggalnya agar catatan kami sesuai. Terima kasih.`
}

export function whatsappLink(item: Pick<Reminder, 'type' | 'customer' | 'vehicle' | 'plate' | 'lastDate' | 'visitDate' | 'waNumber'>) {
  return item.waNumber ? `https://wa.me/${item.waNumber}?text=${encodeURIComponent(reminderMessage(item))}` : null
}
