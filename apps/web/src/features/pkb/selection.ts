import type { VehicleConfiguration } from '../vehicle-catalog/configurationApi'

export type Customer = { id: string; name: string; phone?: string | null; whatsappPhone?: string | null; address?: string | null; active?: boolean }
export type SearchCustomers = (query: string, signal: AbortSignal) => Promise<readonly Customer[]>

export function customerPrimaryContact(customer: Customer) {
  const whatsapp = customer.whatsappPhone?.trim()
  const telephone = customer.phone?.trim()
  return whatsapp ? `WA ${whatsapp}` : telephone ? `Tel. ${telephone}` : null
}

export type Vehicle = { id: string; plate: string | null; brand: string | null; model: string | null
  brandId?: string | null; modelId?: string | null; year?: number | null; configuration?: VehicleConfiguration | null }
export type Brand = { id: string; name: string; models: readonly { id: string; name: string }[] }

export type PkbSelection = { customer: Customer | null; vehicleId: string }
export type CatalogSelection = { brandId: string; modelId: string }

export function selectCustomer(state: PkbSelection, customer: Customer): PkbSelection {
  return { customer, vehicleId: state.customer?.id === customer.id ? state.vehicleId : '' }
}

export function selectVehicle(state: PkbSelection, customerId: string, vehicles: readonly Vehicle[], vehicleId: string): PkbSelection {
  if (state.customer?.id !== customerId || !vehicles.some(({ id }) => id === vehicleId)) return state
  return { ...state, vehicleId }
}

export function modelsForBrand(catalog: readonly Brand[], brandId: string) {
  return catalog.find(({ id }) => id === brandId)?.models ?? []
}

export function selectBrand(catalog: readonly Brand[], brandId: string): CatalogSelection {
  return { brandId: catalog.some(({ id }) => id === brandId) ? brandId : '', modelId: '' }
}

export function selectModel(state: CatalogSelection, catalog: readonly Brand[], modelId: string): CatalogSelection {
  return { ...state, modelId: modelsForBrand(catalog, state.brandId).some(({ id }) => id === modelId) ? modelId : '' }
}
