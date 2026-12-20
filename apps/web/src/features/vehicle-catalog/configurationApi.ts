import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { catalogRpc } from './catalogApi'

declare const __DJM_VEHICLE_CONFIGURATION_API_ENABLED__: boolean
export const vehicleConfigurationEnabled = __DJM_VEHICLE_CONFIGURATION_API_ENABLED__

export const transmissions = {
  unknown: 'Belum diketahui', manual: 'Manual', automatic: 'Otomatis',
  cvt: 'CVT', dct: 'DCT', amt: 'AMT', other: 'Lainnya',
} as const

export type ConfigurationValues = {
  year_from: number | null
  year_to: number | null
  engine_type: string | null
  engine_code: string | null
  displacement_cc: number | null
  transmission: keyof typeof transmissions
  trim: string | null
  generation: string | null
  active: boolean
}
export type VehicleConfiguration = ConfigurationValues & {
  id: string; model_id: string; model: string; brand_id: string; brand: string
  catalog_active: boolean; version: number
}
export type ConfigurationFitment = { configuration_id: string; verified: boolean }
export type LinkedConfiguration = VehicleConfiguration & { verified: boolean }
export type Alternative = {
  id: string; sku: string; name: string; brand: string | null; part_number: string | null; specification: string | null
}

export function configurationLabel(item: VehicleConfiguration, includeModel = true) {
  const year = item.year_from && item.year_to
    ? item.year_from === item.year_to ? String(item.year_from) : `${item.year_from}–${item.year_to}`
    : item.year_from ? `Mulai ${item.year_from}` : item.year_to ? `Sampai ${item.year_to}` : null
  return [includeModel && `${item.brand} ${item.model}`, year, item.engine_type, item.engine_code,
    item.displacement_cc && `${item.displacement_cc} cc`,
    item.transmission !== 'unknown' && transmissions[item.transmission], item.trim, item.generation]
    .filter(Boolean).join(' · ')
}

export function configurationFitmentLabel(item: LinkedConfiguration) {
  return [configurationLabel(item), item.verified ? 'Terverifikasi' : 'Belum terverifikasi',
    !item.catalog_active && 'Nonaktif'].filter(Boolean).join(' · ')
}

export function fitsConfiguration(items: LinkedConfiguration[] | undefined, id: string) {
  return items?.some((item) => item.id === id && item.verified && item.catalog_active) === true
}

function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Data konfigurasi tidak valid.')
  return value as Record<string, unknown>
}

function isText(value: unknown) { return value === null || typeof value === 'string' }
function isInteger(value: unknown) { return value === null || Number.isSafeInteger(value) }

export function parseConfiguration(value: unknown): VehicleConfiguration {
  const item = object(value)
  if ([item.id, item.model_id, item.model, item.brand_id, item.brand, item.transmission].some((entry) => typeof entry !== 'string')
    || !Object.hasOwn(transmissions, item.transmission as string)
    || ![item.year_from, item.year_to, item.displacement_cc].every(isInteger)
    || ![item.engine_type, item.engine_code, item.trim, item.generation].every(isText)
    || !Number.isSafeInteger(item.version) || typeof item.active !== 'boolean' || typeof item.catalog_active !== 'boolean') {
    throw new Error('Data konfigurasi tidak valid.')
  }
  return item as VehicleConfiguration
}

export function parseLinkedConfiguration(value: unknown): LinkedConfiguration {
  const item = object(value)
  if (typeof item.verified !== 'boolean') throw new Error('Status verifikasi konfigurasi tidak valid.')
  return { ...parseConfiguration(item), verified: item.verified }
}

function list<T>(value: unknown, parse: (entry: unknown) => T) {
  if (!Array.isArray(value)) throw new Error('Daftar konfigurasi tidak valid.')
  return value.map(parse)
}

function createConfigurationApi(token: string) {
  const rpc = catalogRpc(token)
  return {
    list: async (signal: AbortSignal, modelId: string | null = null) =>
      list(await rpc('djm_list_vehicle_configurations', { p_model_id: modelId }, signal), parseConfiguration),
    async save(key: string, modelId: string, current: VehicleConfiguration | null, values: ConfigurationValues, signal: AbortSignal) {
      const result = parseConfiguration(await rpc('djm_save_vehicle_configuration', {
        p_request_key: key, p_id: current?.id ?? null, p_model_id: modelId,
        p_version: current?.version ?? null, p_values: values,
      }, signal))
      if (result.model_id !== modelId || (current && result.id !== current.id)) throw new Error('Konfigurasi belum terkonfirmasi.')
      return result
    },
    async reviewLegacy(partId: string, modelId: string, signal: AbortSignal) {
      const result = object(await rpc('djm_review_sparepart_legacy_fitment', { p_sparepart_id: partId, p_model_id: modelId }, signal))
      if (typeof result.configuration_id !== 'string') throw new Error('Pemetaan belum terkonfirmasi.')
    },
    async alternatives(partId: string, configurationId: string, signal: AbortSignal) {
      return list(await rpc('djm_list_sparepart_substitutions', {
        p_part_id: partId, p_configuration_id: configurationId,
      }, signal), (entry): Alternative => {
        const item = object(entry)
        if ([item.id, item.sku, item.name].some((field) => typeof field !== 'string')
          || ![item.brand, item.part_number, item.specification].every(isText)) throw new Error('Data alternatif tidak valid.')
        return item as Alternative
      })
    },
    async saveAlternative(partId: string, alternativeId: string, configurationId: string, active: boolean, signal: AbortSignal) {
      const result = object(await rpc('djm_save_sparepart_substitution', { p_part_id: partId,
        p_alternative_id: alternativeId, p_configuration_id: configurationId, p_active: active }, signal))
      if (result.active !== active) throw new Error('Perubahan alternatif belum terkonfirmasi.')
    },
  }
}

export function useConfigurations() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  const api = useMemo(() => token && vehicleConfigurationEnabled ? createConfigurationApi(token) : null, [token])
  return { api, owner: state.status === 'authenticated' && state.staff.role === 'owner' }
}

export type ConfigurationApi = NonNullable<ReturnType<typeof useConfigurations>['api']>

export function configurationError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet dan coba lagi.'
  if (error instanceof Error && 'status' in error && error.status === 401) return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  const code = error instanceof Error && 'code' in error ? error.code : null
  switch (code) {
    case '23505': return 'Konfigurasi yang sama sudah tercatat.'
    case '23514':
    case '22023': return 'Periksa data konfigurasi dan status SKU yang dipilih.'
    case '40001': return 'Data sudah berubah. Muat ulang sebelum menyimpan.'
    case '42501': return 'Aksi ini hanya tersedia untuk Owner.'
    case 'PGRST301':
    case 'PGRST303': return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
    case 'PGRST202': return 'API konfigurasi belum tersedia pada server ini.'
    case 'DJ064': return 'Konfigurasi ini sudah dipakai. Tambahkan konfigurasi baru untuk spesifikasi yang berbeda.'
    case 'DJ065': return 'Data lama perlu ditinjau. Pemetaan memerlukan satu konfigurasi aktif dengan lingkup yang jelas.'
    default: return 'Perubahan belum terkonfirmasi. Periksa koneksi dan coba lagi.'
  }
}
