import { useMemo } from 'react'
import { rupiahInputCents } from '../../shared/rupiah'
import { useAccessToken, useAuth } from '../auth/AuthProvider'
import { noToken } from '../auth/session-state'
import type { AccessToken } from '../auth/session-state'
import { supabase } from '../auth/supabase'
import { listVehicleCatalog } from '../vehicle-catalog/catalogApi'
import { parseConfiguration } from '../vehicle-catalog/configurationApi'
import type { VehicleConfiguration } from '../vehicle-catalog/configurationApi'

export type ServiceSummary = {
  id: string; code: string; name: string; category: string | null; active: boolean
  generalTariff: string | null; modelCount: number
  /** 'pending' dan 'pkb_only' = jasa yang diketik di PKB dan belum menjadi bagian Master Jasa. */
  masterStatus: 'active' | 'pending' | 'pkb_only'
}
export type ModelTariff = { modelId: string; modelName: string; brandName: string; modelActive: boolean; tariff: string }
export type ConfigurationTariff = { configuration: VehicleConfiguration; tariff: string }
export type ServiceDetail = ServiceSummary & { notes: string | null; editVersion: number | null; tariffs: ModelTariff[]
  configurationTariffs: ConfigurationTariff[] }
export type ServiceSaveInput = {
  name: string; category: string; notes: string; active: boolean; generalTariff: string | null; generalFree: boolean
  models: { model_id: string; tariff: string; confirmed_free: boolean }[]
  configurations: { configuration_id: string; tariff: string; confirmed_free: boolean }[]
}

export const tariffLabels = {
  CONFIGURATION_SPECIFIC: 'Tarif Khusus Konfigurasi', MODEL_SPECIFIC: 'Tarif Default Model',
  UNAVAILABLE: 'Tarif Belum Tersedia', GENERAL: 'Tarif umum',
} as const

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Respons jasa tidak valid.')
  return value as Record<string, unknown>
}

function tariff(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,16}\.\d{2}$/.test(value) || rupiahInputCents(value) === null) {
    throw new Error('Tarif jasa tidak valid.')
  }
  return value
}

function summary(value: unknown): ServiceSummary {
  const { id, code, name, category, active, general_tariff: general, model_count: modelCount,
    master_status: masterStatus = 'active' } = record(value)
  if (typeof id !== 'string' || !id || typeof code !== 'string' || !code || typeof name !== 'string'
    || (category !== null && typeof category !== 'string') || typeof active !== 'boolean'
    || typeof modelCount !== 'number' || !Number.isSafeInteger(modelCount) || modelCount < 0
    || (masterStatus !== 'active' && masterStatus !== 'pending' && masterStatus !== 'pkb_only')) {
    throw new Error('Katalog jasa tidak valid.')
  }
  return { id, code, name, category, active, generalTariff: general === null ? null : tariff(general), modelCount, masterStatus }
}

function modelTariff(value: unknown): ModelTariff {
  const { model_id: modelId, model_name: modelName, brand_name: brandName, model_active: modelActive, tariff: amount } = record(value)
  if (typeof modelId !== 'string' || !modelId || typeof modelName !== 'string' || typeof brandName !== 'string'
    || typeof modelActive !== 'boolean') throw new Error('Model tarif tidak valid.')
  return { modelId, modelName, brandName, modelActive, tariff: tariff(amount) }
}

function detail(value: unknown): ServiceDetail {
  const item = summary(value)
  const { notes, edit_version: editVersion, model_tariffs: models, configuration_tariffs: configurations } = record(value)
  if ((notes !== null && typeof notes !== 'string') || !Array.isArray(models) || models.length !== item.modelCount
    || (editVersion !== null && (typeof editVersion !== 'number' || !Number.isSafeInteger(editVersion) || editVersion < 1))) {
    throw new Error('Detail jasa tidak valid.')
  }
  if (!Array.isArray(configurations)) throw new Error('Tarif konfigurasi tidak valid.')
  const configurationTariffs = configurations.map((entry) => {
    const row = record(entry)
    return { configuration: parseConfiguration(row.configuration), tariff: tariff(row.tariff) }
  })
  return { ...item, notes, editVersion, tariffs: models.map(modelTariff), configurationTariffs }
}

export function serviceSaveError(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  const message = status === 401 || code === 'PGRST301' || code === 'PGRST303' ? 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
    : code === '42501' || status === 403 ? 'Hanya Owner yang dapat menyimpan perubahan jasa.'
    : code === '23505' ? 'Model atau konfigurasi yang sama hanya boleh memiliki satu tarif untuk jasa ini.'
    : code === '40001' ? 'Jasa sudah berubah. Tutup formulir dan muat ulang detail sebelum mengedit kembali.'
    : code === '22023' ? 'Periksa isian, status model atau konfigurasi, dan konfirmasi tarif gratis.'
    : code === 'PGRST202' ? 'API katalog jasa belum tersedia pada server yang terhubung.' : null
  return { message: message ?? 'Hasil simpan belum terkonfirmasi. Tekan Simpan lagi untuk mengulang permintaan yang sama.',
    uncertain: message === null }
}

export function pkbServiceError(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return code === '23505' ? 'Nama jasa ini sudah ada di Master Jasa. Pilih dari daftar atau pakai nama lain.'
    : code === '22023' ? 'Periksa nama dan harga jasa.'
    : code === '40001' ? 'Jasa sudah berubah. Muat ulang halaman ini.'
    : code === 'DJ074' ? 'PKB sudah ditutup.'
    : code === '42501' ? 'Akun ini tidak boleh melakukan tindakan ini.'
    : code === 'PGRST202' ? 'Jasa manual belum tersedia pada server yang terhubung.'
    : 'Belum tersimpan. Periksa koneksi lalu coba lagi.'
}

function createApi(token: AccessToken) {
  async function rpc(name: string, args: Record<string, unknown> | undefined, signal: AbortSignal) {
    if (!supabase || !token) throw new Error('API katalog jasa belum tersedia.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${await token()}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan jasa gagal.'), { code: error.code, status })
    return data as unknown
  }
  return {
    async list(signal: AbortSignal) {
      const data = await rpc('djm_list_service_catalog', undefined, signal)
      if (!Array.isArray(data)) throw new Error('Daftar jasa tidak valid.')
      return data.map(summary)
    },
    /** Jasa di luar Master yang diketik pada PKB ini. Server lama belum memilikinya. */
    async listPkb(pkbId: string, signal: AbortSignal) {
      try {
        const data = await rpc('djm_list_pkb_services', { p_pkb_id: pkbId }, signal)
        if (!Array.isArray(data)) throw new Error('Daftar jasa PKB tidak valid.')
        return data.map(summary)
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'PGRST202') return []
        throw error
      }
    },
    async savePkbService(pkbId: string, key: string, name: string, price: string, signal: AbortSignal) {
      return summary(await rpc('djm_save_pkb_service', { p_pkb_id: pkbId, p_key: key, p_name: name, p_price: price }, signal))
    },
    async reviewPkbService(id: string, key: string, version: number, accept: boolean, signal: AbortSignal) {
      return summary(await rpc('djm_review_pkb_service', { p_service_id: id, p_key: key, p_expected_version: version, p_accept: accept }, signal))
    },
    async get(id: string, signal: AbortSignal) {
      const data = await rpc('djm_get_service_catalog', { p_service_id: id }, signal)
      if (data === null) return null
      const item = detail(data)
      if (item.id !== id) throw new Error('Identitas jasa tidak sesuai.')
      return item
    },
    models: (signal: AbortSignal) => listVehicleCatalog(token, signal),
    async resolve(id: string, modelId: string, signal: AbortSignal, configurationId: string | null = null) {
      const result = record(await rpc('djm_resolve_service_tariff', { p_service_id: id, p_model_id: modelId,
        p_configuration_id: configurationId,
      }, signal))
      switch (result.source) {
        case 'UNAVAILABLE':
          if (result.tariff !== null) throw new Error('Status tarif jasa tidak valid.')
          return { source: result.source, tariff: null } as const
        case 'MODEL_SPECIFIC':
        case 'CONFIGURATION_SPECIFIC':
        case 'GENERAL': return { source: result.source, tariff: tariff(result.tariff) } as const
        default: throw new Error('Sumber tarif jasa tidak valid.')
      }
    },
    async save(key: string, item: ServiceDetail | undefined, fields: ServiceSaveInput, signal: AbortSignal) {
      const saved = detail(await rpc('djm_save_service_catalog', {
        p_request_key: key, p_service_id: item?.id ?? null, p_expected_version: item?.editVersion ?? null,
        p_name: fields.name, p_category: fields.category, p_notes: fields.notes, p_active: fields.active,
        p_general_tariff: fields.generalTariff, p_general_confirmed_free: fields.generalFree, p_model_tariffs: fields.models,
        p_configuration_tariffs: fields.configurations,
      }, signal))
      if ((item && saved.id !== item.id) || saved.editVersion === null) throw new Error('Penyimpanan jasa tidak terkonfirmasi.')
      return saved
    },
  }
}

export type ServicePricelistApi = ReturnType<typeof createApi>

export function useServicePricelist() {
  const { state } = useAuth()
  const token = useAccessToken()
  const api = useMemo(() => createApi(token ?? noToken), [token])
  return { api, isOwner: state.status === 'authenticated' && state.staff.role === 'owner' }
}
