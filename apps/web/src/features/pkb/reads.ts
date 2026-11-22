import { supabase } from '../auth/supabase'
import type { Vehicle } from './selection'

function requireClient() {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  return supabase.schema('public')
}

function rows(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Format respons RPC tidak valid.')
  return value
}

function fields(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw new Error('Format baris RPC tidak valid.')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Teks RPC tidak valid.')
  return value
}

function nullableText(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new Error('Teks RPC tidak valid.')
  return value.trim() || null
}

export async function listCustomerVehicles(token: string, customerId: string, signal: AbortSignal): Promise<Vehicle[]> {
  const { data, error } = await requireClient().rpc('djm_list_customer_vehicles', { p_customer_id: customerId })
    .setHeader('Authorization', `Bearer ${token}`).abortSignal(signal)
  if (error) throw error

  return rows(data).map((item) => {
    const { vehicle_id, plate, brand, model } = fields(item)
    return { id: text(vehicle_id), plate: nullableText(plate), brand: nullableText(brand), model: nullableText(model) }
  })
}

