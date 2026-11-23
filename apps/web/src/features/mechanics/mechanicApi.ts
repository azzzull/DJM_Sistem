import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'

export type MechanicOption = {
  id: string
  name: string
  phone: string | null
  specialization: string | null
  active?: boolean
}

export type Mechanic = MechanicOption & { active: boolean; version: number }
export type MechanicStatusFilter = 'all' | 'active' | 'inactive'
export type MechanicDraft = { name: string; phone: string; specialization: string }

export const mechanicPageSize = 20
export const mechanicMaxOffset = 10_000

declare const __DJM_MECHANIC_API_ENABLED__: boolean
declare const __DJM_MECHANIC_REACTIVATION_API_ENABLED__: boolean

export function mechanicManagementEnabled() {
  return __DJM_MECHANIC_API_ENABLED__
}

function parseMechanic(value: unknown): Mechanic {
  if (!value || typeof value !== 'object') throw new Error('Data mekanik tidak valid.')
  const { mechanic_id: id, name, phone, specialization, is_active: active, row_version: version } = value as Record<string, unknown>
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
    || typeof name !== 'string' || !name.trim() || (phone !== null && typeof phone !== 'string')
    || (specialization !== null && typeof specialization !== 'string') || typeof active !== 'boolean'
    || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('Data mekanik tidak valid.')
  }
  return { id, name, phone, specialization, active, version }
}

function fields(draft: MechanicDraft) {
  return { p_name: draft.name, p_phone: draft.phone || null, p_specialization: draft.specialization || null }
}

function createMechanicApi(token: string) {
  async function rpc(name: string, args: Record<string, string | number | null>, signal: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${token}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan mekanik gagal.'), { code: error.code, status })
    return data
  }

  async function list(query: string, status: MechanicStatusFilter, offset: number, signal: AbortSignal, limit = mechanicPageSize) {
    const data = await rpc('djm_list_mechanics', {
      p_query: query, p_status: status, p_limit: limit, p_offset: offset,
    }, signal)
    if (!data || typeof data !== 'object') throw new Error('Daftar mekanik tidak valid.')
    const { items, total } = data as Record<string, unknown>
    if (!Array.isArray(items) || items.length > limit || typeof total !== 'number' || !Number.isSafeInteger(total) || total < items.length) {
      throw new Error('Daftar mekanik tidak valid.')
    }
    return { items: items.map(parseMechanic), total }
  }

  return {
    list,
    async listActive(signal: AbortSignal) {
      const limit = 50
      const active = new Map<string, Mechanic>()
      let total: number | undefined
      for (let offset = 0; offset <= mechanicMaxOffset; offset += limit) {
        const page = await list('', 'active', offset, signal, limit)
        total ??= page.total
        if (page.total !== total || page.items.length !== Math.min(limit, total - offset)) {
          throw new Error('Daftar mekanik aktif berubah saat dimuat.')
        }
        for (const item of page.items) {
          if (!item.active || active.has(item.id)) throw new Error('Daftar mekanik aktif tidak valid.')
          active.set(item.id, item)
        }
        if (active.size === total) return [...active.values()]
      }
      throw new Error('Seluruh mekanik aktif belum dapat dimuat.')
    },
    async create(draft: MechanicDraft, key: string, signal: AbortSignal) {
      return parseMechanic(await rpc('djm_create_mechanic', { ...fields(draft), p_request_key: key }, signal))
    },
    async update(mechanic: Mechanic, draft: MechanicDraft, signal: AbortSignal) {
      const response = parseMechanic(await rpc('djm_update_mechanic', {
        ...fields(draft), p_mechanic_id: mechanic.id, p_expected_version: mechanic.version,
      }, signal))
      if (response.id !== mechanic.id || response.active !== mechanic.active) throw new Error('Perubahan belum terkonfirmasi.')
      return response
    },
    async setActive(mechanic: Mechanic, active: boolean, signal: AbortSignal) {
      const name = active ? 'djm_reactivate_mechanic' : 'djm_deactivate_mechanic'
      const response = parseMechanic(await rpc(name, {
        p_mechanic_id: mechanic.id, p_expected_version: mechanic.version,
      }, signal))
      if (response.id !== mechanic.id || response.active !== active) throw new Error('Status mekanik belum terkonfirmasi.')
      return response
    },
  }
}

export type MechanicApi = ReturnType<typeof createMechanicApi>
export type LoadActiveMechanics = (signal: AbortSignal) => Promise<MechanicOption[]>

export function useMechanicManagement() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  const api = useMemo(() => token && mechanicManagementEnabled() ? createMechanicApi(token) : null, [token])
  const isOwner = state.status === 'authenticated' && state.staff.role === 'owner'
  return { api, canDeactivate: isOwner, canReactivate: isOwner && __DJM_MECHANIC_REACTIVATION_API_ENABLED__ }
}

export function mechanicWriteError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet dan coba lagi.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  switch (code) {
    case '23505': return 'Nama dan nomor telepon ini sudah tercatat pada mekanik lain. Periksa juga daftar mekanik nonaktif.'
    case '42501': return 'Akses ditolak. Periksa izin staf.'
    case 'PGRST202': return 'API mekanik belum tersedia pada server ini.'
    case '40001':
    case 'P0002': return 'Data mekanik sudah berubah. Tutup dialog dan muat ulang daftar.'
    case '22023': return 'Periksa isian. Gunakan nomor telepon Indonesia yang valid jika diisi.'
    default: return 'Perubahan belum terkonfirmasi. Coba lagi.'
  }
}
