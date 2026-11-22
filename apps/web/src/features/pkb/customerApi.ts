import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import type { ContextualApi, CustomerDetail, CustomerDraft } from './contextualApi'
import type { Customer } from './selection'

declare const __DJM_CUSTOMER_API_ENABLED__: boolean
declare const __DJM_CUSTOMER_LIST_ENABLED__: boolean

export function customerApiEnabled() { return __DJM_CUSTOMER_API_ENABLED__ }
export function customerListEnabled() { return __DJM_CUSTOMER_LIST_ENABLED__ }

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Respons pelanggan tidak valid.')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Respons pelanggan tidak valid.')
  return value
}

function optional(value: unknown): string {
  return value === null ? '' : text(value)
}

function customer(value: unknown): Customer {
  const entry = object(value)
  const id = text(entry.id)
  const name = text(entry.name)
  if (!id || !name.trim()) throw new Error('Respons pelanggan tidak valid.')
  return { id, name, phone: optional(entry.phone) || null, active: entry.is_active !== false,
    whatsappPhone: 'whatsapp_phone' in entry ? optional(entry.whatsapp_phone) || null : undefined,
    address: 'address' in entry ? optional(entry.address) || null : undefined }
}

function detail(value: unknown): CustomerDetail {
  const entry = object(value)
  if (typeof entry.is_active !== 'boolean' || typeof entry.row_version !== 'number' ||
    !Number.isSafeInteger(entry.row_version) || entry.row_version < 1) throw new Error('Versi pelanggan tidak valid.')
  return { ...customer(entry), phone: optional(entry.phone), whatsappPhone: optional(entry.whatsapp_phone),
    address: optional(entry.address), note: optional(entry.note), active: entry.is_active, version: entry.row_version }
}

function list(value: unknown) {
  const { items } = object(value)
  if (!Array.isArray(items)) throw new Error('Daftar pelanggan tidak valid.')
  return items.map(customer)
}

function payload(draft: CustomerDraft) {
  return { p_name: draft.name, p_phone: draft.phone || null, p_whatsapp_phone: draft.whatsappPhone || null,
    p_address: draft.address || null, p_note: draft.note || null }
}

function rpcFor(token: string) {
  return async (name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> => {
    if (!supabase || !token) throw new Error('Sesi pelanggan belum tersedia.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${token}`).abortSignal(signal)
    if (error) throw Object.assign(new Error('Permintaan pelanggan gagal.'), { code: error.code, status })
    return data
  }
}

export function createCustomerApi(token: string): ContextualApi {
  const rpc = rpcFor(token)
  return {
    searchCustomers: async (query, signal) => list(await rpc('djm_search_customers', { p_query: query }, signal)),
    getCustomer: async (id, signal) => detail(await rpc('djm_get_customer_detail', { p_customer_id: id }, signal)),
    async checkCustomer(draft, signal, excludeId) {
      const response = object(await rpc('djm_find_customer_candidates', {
        p_name: draft.name, p_phone: draft.phone || null, p_whatsapp_phone: draft.whatsappPhone || null, p_exclude_id: excludeId ?? null,
      }, signal))
      if (typeof response.has_more !== 'boolean' || !Array.isArray(response.items) ||
          response.items.length > 20 || (response.has_more && response.items.length !== 20) ||
          response.items.some((entry) => typeof object(entry).is_active !== 'boolean')) {
        throw new Error('Kandidat pelanggan tidak valid.')
      }
      return list(response)
    },
    createCustomer: async (draft, key, signal) => detail(await rpc('djm_create_customer', { ...payload(draft), p_request_key: key }, signal)),
    updateCustomer: async (id, version, draft, signal) => detail(await rpc('djm_update_customer',
      { ...payload(draft), p_customer_id: id, p_expected_version: version }, signal)),
    deactivateCustomer: async (id, version, reason, signal) => detail(await rpc('djm_deactivate_customer',
      { p_customer_id: id, p_expected_version: version, p_reason: reason }, signal)),
  }
}

export type CustomerListItem = Customer & { whatsappPhone: string; active: boolean; vehicleCount: number }
export type CustomerStatusFilter = 'all' | 'active' | 'inactive'
export type CustomerSort = 'name_asc' | 'name_desc'
export const customerPageSize = 20
export const customerMaxOffset = 10000

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Jumlah pelanggan atau kendaraan tidak valid.')
  }
  return value
}

export function useCustomerListApi() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => {
    if (!customerListEnabled() || !token) return null
    const rpc = rpcFor(token)
    return async ({ query, status, sort, offset }: {
      query: string; status: CustomerStatusFilter; sort: CustomerSort; offset: number
    }, signal: AbortSignal) => {
      const data = object(await rpc('djm_list_customers', {
        p_query: query, p_status: status, p_sort: sort, p_limit: customerPageSize, p_offset: offset,
      }, signal))
      if (!Array.isArray(data.items) || data.items.length > customerPageSize) throw new Error('Halaman pelanggan tidak valid.')
      const items: CustomerListItem[] = data.items.map((value) => {
        const row = object(value)
        if (typeof row.is_active !== 'boolean') throw new Error('Status pelanggan tidak valid.')
        return { ...customer(row), active: row.is_active, whatsappPhone: optional(row.whatsapp_phone), vehicleCount: count(row.vehicle_count) }
      })
      return { items, total: count(data.total_count), active: count(data.active_count), inactive: count(data.inactive_count) }
    }
  }, [token])
}

export function useCustomerApi(base: ContextualApi) {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return useMemo(() => customerApiEnabled() && token && !base.searchCustomers ? { ...base, ...createCustomerApi(token) } : base, [base, token])
}
