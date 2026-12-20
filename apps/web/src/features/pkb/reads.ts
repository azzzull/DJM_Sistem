import { supabase } from '../auth/supabase'
import type { Vehicle } from './selection'
import { parseConfiguration } from '../vehicle-catalog/configurationApi'
import { registeredConfigurationEnabled } from '../vehicle-catalog/registeredConfiguration'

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
    const { vehicle_id, plate, brand, model, brand_id, model_id, year, configuration } = fields(item)
    const vehicle = { id: text(vehicle_id), plate: nullableText(plate), brand: nullableText(brand), model: nullableText(model) }
    if (!registeredConfigurationEnabled) return vehicle
    if (year !== null && (typeof year !== 'number' || !Number.isInteger(year))) throw new Error('Tahun kendaraan tidak valid.')
    return { ...vehicle, brandId: nullableText(brand_id), modelId: nullableText(model_id), year,
      configuration: configuration === null ? null : parseConfiguration(configuration) }
  })
}

