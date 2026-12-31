import { useMemo } from 'react'
import { useAccessToken } from '../auth/AuthProvider'
import type { AccessToken } from '../auth/session-state'
import { supabase } from '../auth/supabase'
import type { VehicleRegistrationResult } from '../pkb/contextualApi'
import { candidatesAreClear, identityFields } from '../pkb/vehicleRegistration'
import type { CandidatePage, FindVehicleCandidates, IdentityField, VehicleCandidate, VehicleDraft } from '../pkb/vehicleRegistration'
import { pkbStatusLabels } from '../pkb/pkbApi'
import type { PkbStatus } from '../pkb/pkbApi'
import { parseConfiguration } from '../vehicle-catalog/configurationApi'
import type { VehicleConfiguration } from '../vehicle-catalog/configurationApi'

export const vehiclePageSize = 20
export const vehicleMaxOffset = Math.floor(2147483647 / vehiclePageSize) * vehiclePageSize
export const vehicleIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export type VehicleSort = 'plate_asc' | 'plate_desc' | 'year_desc'
export type VehicleStatus = 'all' | 'active' | 'inactive'
export type VehicleListQuery = { query: string; status: VehicleStatus; sort: VehicleSort; offset: number }
export type VehicleRow = {
  id: string; plate: string | null; brand: string | null; model: string | null
  year: number | null; ownerName: string | null; active: boolean
}
export type IdentityHistory = {
  total: number
  items: readonly { id: string; identifier: string; from: string; to: string | null }[]
}
export type VehicleDetail = VehicleRow & {
  version: number | null; brandId: string | null; modelId: string | null
  color: string | null; chassis: string | null; chassisVerified: boolean; engine: string | null
  ownerSince: string | null; lastOdometer: number | null; plateHistory: IdentityHistory; engineHistory: IdentityHistory
  latestOilChange?: { actualDate: string; source: 'djm' | 'external_self_reported' } | null
  nextOilReminder?: string | null
  configuration: VehicleConfiguration | null
}
export type ServiceVisit = {
  id: string; number: string; status: PkbStatus; checkedInAt: string; odometerKm: number | null; complaint: string | null; previousOwner: boolean
  jobs: readonly { id: string; description: string; done: boolean }[]
  items: readonly { id: string; service: boolean; description: string; qty: string; unit: string }[]
}
export type VehicleIdentityChange = Pick<VehicleDraft, 'plate' | 'chassis' | 'engine'> & {
  reason: string; verified: boolean; effectiveOn: string; engineChange: '' | 'correction' | 'replacement'
}

function invalid(): never { throw new Error('Respons kendaraan tidak valid.') }

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return invalid()
  return value as Record<string, unknown>
}

function string(value: unknown) {
  if (typeof value !== 'string') return invalid()
  return value
}

function optional(value: unknown) { return value === null ? null : string(value) }

function id(value: unknown) {
  const key = string(value)
  if (!vehicleIdPattern.test(key)) return invalid()
  return key
}

function bool(value: unknown) {
  if (typeof value !== 'boolean') return invalid()
  return value
}

function integer(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid()
  return value
}

function optionalInteger(value: unknown) { return value === null ? null : integer(value) }

function dateOnly(value: unknown) {
  const date = string(value)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return invalid()
  const parsed = new Date(date)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return invalid()
  return date
}

function latestOilChange(value: unknown): VehicleDetail['latestOilChange'] {
  if (value == null) return value
  const row = object(value)
  const source = row.source
  if (source !== 'djm' && source !== 'external_self_reported') return invalid()
  return { actualDate: dateOnly(row.actual_date), source }
}

function items<T extends { id: string }>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) return invalid()
  const entries = value.map(parse)
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) return invalid()
  return entries
}

function vehicleRow(value: unknown): VehicleRow {
  const row = object(value)
  return { id: id(row.vehicle_id), plate: optional(row.plate), brand: optional(row.brand), model: optional(row.model),
    year: optionalInteger(row.year), ownerName: optional(row.owner_name), active: bool(row.is_active) }
}

function history(value: unknown): IdentityHistory {
  const row = object(value)
  const total = integer(row.total)
  const entries = items(row.items, (value) => {
    const entry = object(value)
    return { id: id(entry.id), identifier: string(entry.identifier), from: string(entry.valid_from), to: optional(entry.valid_to) }
  })
  if (entries.length !== Math.min(total, 50)) return invalid()
  return { items: entries, total }
}

function candidate(value: unknown): VehicleCandidate {
  const row = object(value)
  const ownership = row.ownership
  if (ownership !== 'same_customer' && ownership !== 'other_customer' && ownership !== 'unknown') return invalid()
  const signals: unknown[] = Array.isArray(row.matched_by) ? row.matched_by : invalid()
  function isIdentityField(field: unknown): field is IdentityField {
    return identityFields.some((identity) => identity === field)
  }
  if (!signals.length || !signals.every(isIdentityField) || new Set(signals).size !== signals.length) return invalid()
  return { vehicleId: id(row.vehicle_id), ownership, isActive: bool(row.is_active), matchedBy: signals,
    plate: optional(row.plate), brand: optional(row.brand), model: optional(row.model),
    year: optionalInteger(row.year ?? null), color: optional(row.color ?? null),
    chassisSuffix: optional(row.chassis_suffix), engineSuffix: optional(row.engine_suffix),
    verifiedChassis: bool(row.verified_chassis), plateDiffers: bool(row.plate_differs),
    chassisDiffers: bool(row.chassis_differs), engineDiffers: bool(row.engine_differs),
    matchedHistoricalPlate: bool(row.matched_historical_plate), matchedHistoricalEngine: bool(row.matched_historical_engine) }
}

function candidatePage(value: unknown): CandidatePage {
  const row = object(value)
  const classification = row.classification
  if (classification !== 'clear' && classification !== 'exact' && classification !== 'potential' &&
      classification !== 'conflicting' && classification !== 'multiple') return invalid()
  const totalMatches = integer(row.total_matches)
  const hasMore = bool(row.has_more)
  const candidates = Array.isArray(row.items) ? row.items.map(candidate) : invalid()
  if (hasMore !== (totalMatches > 20) || candidates.length !== Math.min(totalMatches, 20) ||
      new Set(candidates.map(({ vehicleId }) => vehicleId)).size !== candidates.length ||
      (classification === 'clear') !== (totalMatches === 0) ||
      (classification === 'multiple' && totalMatches < 2) ||
      ((classification === 'exact' || classification === 'potential') && totalMatches !== 1)) return invalid()
  return { items: candidates, hasMore, classification, totalMatches }
}

function visit(value: unknown): ServiceVisit {
  const row = object(value)
  const status = string(row.status)
  if (!Object.hasOwn(pkbStatusLabels, status)) return invalid()
  return { id: id(row.id), number: string(row.number), status: status as PkbStatus, checkedInAt: string(row.checked_in_at),
    odometerKm: optionalInteger(row.odometer_km), complaint: optional(row.complaint), previousOwner: bool(row.previous_owner),
    jobs: items(row.jobs, (value) => { const job = object(value); return { id: id(job.id), description: string(job.description), done: bool(job.done) } }),
    items: items(row.items, (value) => {
      const line = object(value)
      return { id: id(line.id), service: bool(line.service), description: string(line.description), qty: string(line.qty), unit: optional(line.unit) ?? '' }
    }) }
}

function registryApi(token: AccessToken) {
  async function rpc(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${await token()}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan kendaraan gagal.'), { code: error.code, status, details: error.details })
    return data
  }

  const findVehicleCandidates: FindVehicleCandidates = async (customerId, identity, signal) =>
    candidatePage(await rpc('djm_find_vehicle_candidates', {
      p_customer_id: customerId, p_plate: identity.plate, p_chassis: identity.chassis, p_engine: identity.engine,
    }, signal))

  async function mutate(name: string, vehicle: VehicleDetail, payload: Record<string, unknown>, active: boolean, signal: AbortSignal) {
    if (vehicle.version === null) return invalid()
    const row = object(await rpc(name, { ...payload, p_vehicle_id: vehicle.id, p_expected_version: vehicle.version }, signal))
    if (row.vehicle_id !== vehicle.id || row.is_active !== active || integer(row.row_version) < vehicle.version) return invalid()
    return integer(row.row_version)
  }

  return {
    findVehicleCandidates,
    async registerVehicle(customerId: string, draft: VehicleDraft, identityConfirmed: boolean, key: string,
      signal: AbortSignal): Promise<VehicleRegistrationResult> {
      const response = object(await rpc('djm_register_vehicle_checked', {
        p_customer_id: customerId, p_brand_id: draft.brandId, p_model_id: draft.modelId || null, p_request_key: key,
        p_plate: draft.plate.trim() || null, p_chassis: draft.chassis.trim() || null, p_engine: draft.engine.trim() || null,
        p_year: draft.year.trim() ? Number(draft.year) : null, p_color: draft.color.trim() || null,
        p_identity_confirmed: identityConfirmed,
          p_configuration_id: draft.configurationId ?? null,
      }, signal))
      if (response.status === 'registered' && response.customer_id === customerId) {
        return { status: 'registered', vehicleId: id(response.vehicle_id), customerId }
      }
      if (response.status !== 'conflict' && response.status !== 'verification_required') return invalid()
      const candidates = candidatePage(response.candidates)
      if (candidatesAreClear(candidates)) return invalid()
      return { status: response.status, candidates }
    },
    async list({ query, status, sort, offset }: VehicleListQuery, signal: AbortSignal) {
      const response = object(await rpc('djm_list_vehicles', {
        p_query: query, p_status: status, p_sort: sort, p_limit: vehiclePageSize, p_offset: offset,
      }, signal))
      const total = integer(response.total)
      const entries = items(response.items, vehicleRow)
      if (entries.length !== Math.max(0, Math.min(total - offset, vehiclePageSize))) return invalid()
      return { items: entries, total }
    },
    async detail(vehicleId: string, signal: AbortSignal): Promise<VehicleDetail> {
      const response = object(await rpc('djm_get_vehicle_detail', { p_vehicle_id: vehicleId }, signal))
      const row = vehicleRow(response)
      if (row.id !== vehicleId) return invalid()
      return { ...row, latestOilChange: latestOilChange(response.latest_oil_change),
        nextOilReminder: response.next_oil_reminder == null ? response.next_oil_reminder : dateOnly(response.next_oil_reminder),
        color: optional(response.color), chassis: optional(response.chassis_number),
        brandId: response.brand_id == null ? null : id(response.brand_id),
        modelId: response.model_id == null ? null : id(response.model_id),
          configuration: (response.configuration !== null) ? parseConfiguration(response.configuration) : null,
        version: optionalInteger(response.row_version ?? null),
        chassisVerified: bool(response.chassis_verified), engine: optional(response.engine_number),
        ownerSince: optional(response.owner_since), lastOdometer: optionalInteger(response.last_odometer_km),
        plateHistory: history(response.plate_history), engineHistory: history(response.engine_history) }
    },
    updateDetails(vehicle: VehicleDetail, draft: Pick<VehicleDraft, 'brandId' | 'modelId' | 'year' | 'color' | 'configurationId'>, signal: AbortSignal) {
      return mutate('djm_update_vehicle_details', vehicle, {
        p_brand_id: draft.brandId, p_model_id: draft.modelId || null,
        p_year: draft.year.trim() ? Number(draft.year.trim()) : null, p_color: draft.color.trim() || null,
          p_configuration_id: draft.configurationId ?? null,
      }, true, signal)
    },
    updateIdentity(vehicle: VehicleDetail, draft: VehicleIdentityChange, signal: AbortSignal) {
      return mutate('djm_update_vehicle_identity', vehicle, {
        p_plate: draft.plate || null, p_chassis: draft.chassis || null, p_engine: draft.engine || null,
        p_reason: draft.reason.trim(), p_identity_confirmed: draft.verified,
        p_engine_change: draft.engineChange || null, p_effective_on: draft.effectiveOn || null,
      }, true, signal)
    },
    transfer(vehicle: VehicleDetail, customerId: string, note: string, signal: AbortSignal) {
      return mutate('djm_transfer_vehicle_ownership', vehicle, { p_customer_id: customerId, p_identity_confirmed: true, p_note: note }, true, signal)
    },
    async serviceRecord(vehicleId: string, signal: AbortSignal) {
      const row = object(await rpc('djm_get_vehicle_service_record', { p_vehicle_id: vehicleId }, signal))
      return { total: integer(row.total), visits: items(row.visits, visit), owners: items(row.owners, (value) => {
        const owner = object(value)
        return { id: id(owner.id), from: dateOnly(owner.valid_from), to: owner.valid_to === null ? null : dateOnly(owner.valid_to) }
      }) }
    },
    deactivate(vehicle: VehicleDetail, reason: string, signal: AbortSignal) {
      return mutate('djm_deactivate_vehicle', vehicle, { p_reason: reason.trim() }, false, signal)
    },
  }
}

export function useVehicleRegistry() {
  const token = useAccessToken()
  return useMemo(() => token ? registryApi(token) : null, [token])
}
