import type { Customer, SearchCustomers } from './selection'
import type { CandidatePage, FindVehicleCandidates, VehicleDraft } from './vehicleRegistration'

export type CustomerDraft = { name: string; phone: string; whatsappPhone?: string; address: string; note: string }
export type CustomerDetail = CustomerDraft & { id: string; active: boolean; version: number }
export type MasterOption = { id: string; name: string }
export type CatalogCreate = (request: { brandId: string | null; name: string }, signal: AbortSignal) => Promise<MasterOption>
export type VehicleRegistrationResult = { status: 'registered'; vehicleId: string; customerId: string } |
  { status: 'conflict' | 'verification_required'; candidates: CandidatePage }

export type ContextualApi = {
  searchCustomers?: SearchCustomers
  checkCustomer?: (draft: CustomerDraft, signal: AbortSignal, excludeId?: string) => Promise<readonly Customer[]>
  createCustomer?: (draft: CustomerDraft, requestKey: string, signal: AbortSignal) => Promise<Customer>
  getCustomer?: (id: string, signal: AbortSignal) => Promise<CustomerDetail>
  updateCustomer?: (id: string, version: number, draft: CustomerDraft, signal: AbortSignal) => Promise<CustomerDetail>
  deactivateCustomer?: (id: string, version: number, reason: string, signal: AbortSignal) => Promise<CustomerDetail>
  findVehicleCandidates?: FindVehicleCandidates
  registerVehicle?: (customerId: string, draft: VehicleDraft, identityConfirmed: boolean, requestKey: string, signal: AbortSignal) => Promise<VehicleRegistrationResult>
  createCatalogOption?: CatalogCreate
}

export const unavailableContextualApi: ContextualApi = {}

export function customerPrefill(query: string): CustomerDraft {
  const term = query.trim()
  const isPhone = /^[+0-9() .-]+$/.test(term)
  return { name: isPhone ? '' : term, phone: isPhone ? term : '', address: '', note: '' }
}

export function normalizeCustomerPhone(value: string) {
  const term = value.trim()
  if (term.length > 32 || !/^\+?[0-9() .-]+$/.test(term)) return null
  const digits = term.replace(/\D/g, '')
  const canonical = term.startsWith('+') ? digits : digits.replace(/^0/, '62')
  return /^62[1-9][0-9]{6,12}$/.test(canonical) ? `+${canonical}` : null
}

export function sameCustomerPhone(first: string, second: string) {
  const normalized = normalizeCustomerPhone(first)
  return first.trim() === second.trim() || (normalized !== null && normalized === normalizeCustomerPhone(second))
}

export function customerContactDraft(draft: CustomerDraft, mode: 'initial' | 'single' | 'separate', initial?: CustomerDraft): CustomerDraft {
  if (mode === 'separate') return draft
  if (mode === 'initial' && initial && sameCustomerPhone(draft.phone, initial.phone)) {
    return { ...draft, whatsappPhone: initial.whatsappPhone }
  }
  const phone = normalizeCustomerPhone(draft.phone)
  return { ...draft, whatsappPhone: phone && /^\+628[1-9]/.test(phone) ? phone : '' }
}

export function validateCustomer(draft: CustomerDraft, initial?: CustomerDraft): Partial<Record<keyof CustomerDraft, string>> {
  function phoneError(value = '', previous?: string) {
    return value.trim() && value !== previous && !normalizeCustomerPhone(value)
      ? 'Masukkan nomor telepon Indonesia dengan awalan 0 atau +62.' : undefined
  }
  return {
    name: !draft.name.trim() || draft.name.trim().length > 120 ? 'Isi nama pelanggan hingga 120 karakter.' : undefined,
    phone: phoneError(draft.phone, initial?.phone),
    whatsappPhone: phoneError(draft.whatsappPhone, initial?.whatsappPhone),
  }
}
