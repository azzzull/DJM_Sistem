import { useMemo } from 'react'
import { useAccessToken } from '../auth/AuthProvider'
import { noToken } from '../auth/session-state'
import type { AccessToken } from '../auth/session-state'
import { supabase } from '../auth/supabase'
import { parseReport } from '../reports/reportMath'
import type { ReportUnit } from '../reports/reportMath'
import { maintenanceType, parseHistory, parseReminders, parseSummary, record } from './oilReminder'
import type { ContactMethod, MaintenanceType, Reminder, ReminderView } from './oilReminder'

function createOilReminderApi(token: AccessToken) {
  async function rpc(name: string, args: object, signal: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args).setHeader('Authorization', 'Bearer ' + await token()).abortSignal(signal)
    if (error) throw Object.assign(new Error(error.message), { code: error.code, status, details: error.details })
    return data
  }
  return {
    list: async (view: ReminderView, type: MaintenanceType | 'all', query: string, offset: number, signal: AbortSignal) =>
      parseReminders(await rpc('djm_list_oil_reminders', { p_view: view, p_query: query, p_limit: reminderPageSize, p_offset: offset, p_type: type }, signal)),
    history: async (vehicleId: string, type: MaintenanceType, signal: AbortSignal) => parseHistory(await rpc('djm_get_oil_history', { p_vehicle_id: vehicleId, p_type: type }, signal)),
    followUp: (item: Pick<Reminder, 'id' | 'version'>, outcome: string, method: ContactMethod, next: string | null, note: string, signal: AbortSignal) =>
      rpc('djm_record_oil_followup', { p_schedule_id: item.id, p_expected_version: item.version, p_outcome: outcome, p_contact_method: method,
        p_next_followup: next, p_note: note || null }, signal),
    recordExternal: (key: string, vehicleId: string, type: MaintenanceType, date: string, note: string, method: ContactMethod | null, signal: AbortSignal) =>
      rpc('djm_record_external_oil_change', { p_vehicle_id: vehicleId, p_actual_date: date, p_note: note || null, p_contact_method: method,
        p_request_key: key, p_type: type }, signal),
    correct: (key: string, eventId: string, date: string | null, reason: string, signal: AbortSignal) =>
      rpc('djm_correct_oil_event', { p_event_id: eventId, p_actual_date: date, p_reason: reason, p_request_key: key }, signal),
    serviceType: async (id: string, signal: AbortSignal) => {
      const type = record(await rpc('djm_list_service_maintenance_types', {}, signal))[id]
      return type === undefined ? null : maintenanceType(type)
    },
    markService: (id: string, type: MaintenanceType | null, signal: AbortSignal) => rpc('djm_set_service_maintenance_type', { p_service_id: id, p_type: type }, signal),
    summary: async (role: 'owner' | 'admin', signal: AbortSignal) => parseSummary(await rpc('djm_get_dashboard_summary', {}, signal), role),
    report: async (from: string, to: string, unit: ReportUnit, signal: AbortSignal) =>
      parseReport(await rpc('djm_get_owner_report', { p_from: from, p_to: to, p_unit: unit }, signal)),
  }
}

export const reminderPageSize = 20
export type OilReminderApi = ReturnType<typeof createOilReminderApi>

export function useOilReminder() {
  const token = useAccessToken()
  return useMemo(() => createOilReminderApi(token ?? noToken), [token])
}

export function oilReminderError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet lalu coba lagi.'
  const { code, status, details } = (error && typeof error === 'object' ? error : {}) as { code?: string; status?: number; details?: unknown }
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  if (code === '42501') return 'Akses ditolak. Periksa izin staf.'
  if (code === 'PGRST202') return 'API Pengingat Servis belum tersedia pada server ini.'
  if (error instanceof Error && ((typeof details === 'string' && details.startsWith('oil_')) || code === 'P0002')) return error.message
  if (code === '55P03') return 'Data sedang diproses petugas lain. Coba lagi dengan isian yang sama.'
  return 'Penyimpanan belum terkonfirmasi. Coba lagi dengan isian yang sama.'
}
