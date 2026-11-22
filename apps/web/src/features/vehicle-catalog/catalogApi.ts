import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import type { CatalogCreate } from '../pkb/contextualApi'
import type { Brand } from '../pkb/selection'
import { vehicleManagementEnabled } from '../vehicles/managementConfig'

export type CatalogRecord = { id: string; name: string; active: boolean; version: number }
export type CatalogBrand = CatalogRecord & { modelCount: number }
export type CatalogModel = CatalogRecord & { brandId: string }

declare const __DJM_VEHICLE_CATALOG_API_ENABLED__: boolean

export function vehicleCatalogManagementEnabled() {
  return __DJM_VEHICLE_CATALOG_API_ENABLED__
}

function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Format katalog tidak valid.')
  return value as Record<string, unknown>
}

function list<T>(value: unknown, parse: (item: unknown) => T) {
  if (!Array.isArray(value)) throw new Error('Daftar katalog tidak valid.')
  return value.map(parse)
}

function identity(value: unknown) {
  const { id, name } = row(value)
  if (typeof id !== 'string' || !id || typeof name !== 'string' || !name.trim()) {
    throw new Error('Identitas katalog tidak valid.')
  }
  return { id, name }
}

function option(value: unknown) {
  const { is_active: active } = row(value)
  if (typeof active !== 'boolean') throw new Error('Status katalog tidak valid.')
  return { ...identity(value), active }
}

function record(value: unknown): CatalogRecord {
  const { version } = row(value)
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('Versi katalog tidak valid.')
  }
  return { ...option(value), version }
}

class InactiveCatalogOption extends Error {}

export function catalogWriteError(error: unknown, fallback: string) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet dan coba lagi.'
  if (error instanceof InactiveCatalogOption) return 'Nama ini sudah terdaftar sebagai data nonaktif.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 401) return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  switch (code) {
    case '23505': return 'Nama ini sudah digunakan dalam katalog.'
    case '23514': return 'Data ini masih digunakan oleh model atau kendaraan aktif.'
    case '42501': return 'Akses ditolak. Periksa sesi dan izin staf.'
    case 'PGRST301':
    case 'PGRST303': return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
    case 'PGRST202': return 'API pengelolaan katalog belum tersedia pada server ini.'
    case '40001': return 'Katalog sudah berubah. Muat ulang daftar atau tutup dan buka kembali dialog.'
    case 'P0002': return 'Data katalog tidak ditemukan. Muat ulang daftar.'
    case '22023': return 'Periksa nama yang diisi dan status aktif merek, lalu coba lagi.'
    default: return fallback
  }
}

function catalogRpc(token: string) {
  return async (name: string, args: Record<string, string | number> | undefined, signal: AbortSignal) => {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${token}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan katalog gagal.'), { code: error.code, status })
    return data as unknown
  }
}

export async function listVehicleCatalog(token: string, signal: AbortSignal): Promise<Brand[]> {
  const data = await catalogRpc(token)('djm_list_vehicle_catalog', undefined, signal)
  return list(data, (brand) => ({ ...identity(brand), models: list(row(brand).models, identity) }))
}

function createCatalogApi(token: string) {
  const rpc = catalogRpc(token)
  const create: CatalogCreate = async ({ brandId, name }, signal) => {
    const response = brandId
      ? await rpc('djm_create_vehicle_model', { p_brand_id: brandId, p_name: name }, signal)
      : await rpc('djm_create_vehicle_brand', { p_name: name }, signal)
    const result = option(response)
    if (brandId && row(response).brand_id !== brandId) throw new Error('Merek pada respons tidak sesuai.')
    if (!result.active) throw new InactiveCatalogOption()
    return result
  }

  return {
    create,
    listBrands: async (signal: AbortSignal): Promise<CatalogBrand[]> =>
      list(await rpc('djm_list_vehicle_brands', undefined, signal), (value) => {
        const { model_count: modelCount } = row(value)
        if (typeof modelCount !== 'number' || !Number.isSafeInteger(modelCount) || modelCount < 0) {
          throw new Error('Jumlah model tidak valid.')
        }
        return { ...record(value), modelCount }
      }),
    listModels: async (brandId: string, signal: AbortSignal): Promise<CatalogModel[]> =>
      list(await rpc('djm_list_vehicle_models', { p_brand_id: brandId }, signal), (value) => {
        if (row(value).brand_id !== brandId) throw new Error('Merek pada respons tidak sesuai.')
        return { ...record(value), brandId }
      }),
    async change(target: 'brand' | 'model', previous: CatalogRecord, name: string | null, signal: AbortSignal) {
      const args = { p_id: previous.id, p_expected_version: previous.version }
      const response = name === null
        ? await rpc(`djm_deactivate_vehicle_${target}`, args, signal)
        : await rpc(`djm_update_vehicle_${target}`, { ...args, p_name: name }, signal)
      const result = option(response)
      if (result.id !== previous.id || result.active !== (name !== null)) throw new Error('Perubahan katalog tidak terkonfirmasi.')
      return result
    },
  }
}

export function useVehicleCatalogManagement() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  const api = useMemo(() => token && vehicleCatalogManagementEnabled() ? createCatalogApi(token) : null, [token])
  const owner = state.status === 'authenticated' && state.staff.role === 'owner'
  return { api, canEdit: owner || (state.status === 'authenticated' && vehicleManagementEnabled()),
    canDeactivate: owner && vehicleManagementEnabled() }
}
