import { modelsForBrand } from './selection.ts'
import type { Brand, CatalogSelection } from './selection'

export const identityFields = ['plate', 'chassis', 'engine'] as const
export type IdentityField = typeof identityFields[number]
export type VehicleIdentity = Record<IdentityField, string | null>
export type VehicleDraft = CatalogSelection & Record<IdentityField | 'year' | 'color', string> & { configurationId?: string | null }
export type DraftField = keyof VehicleDraft | 'identity'

export const emptyVehicleDraft: VehicleDraft = {
  brandId: '', modelId: '', plate: '', chassis: '', engine: '', year: '', color: '',
}

export type VehicleCandidate = {
  vehicleId: string
  ownership: 'same_customer' | 'other_customer' | 'unknown'
  isActive: boolean
  matchedBy: readonly IdentityField[]
  plate: string | null
  brand: string | null
  model: string | null
  year?: number | null
  color?: string | null
  chassisSuffix: string | null
  engineSuffix: string | null
  verifiedChassis: boolean
  plateDiffers: boolean
  chassisDiffers?: boolean
  engineDiffers?: boolean
  matchedHistoricalPlate?: boolean
  matchedHistoricalEngine?: boolean
}

export type CandidateClassification = 'clear' | 'exact' | 'potential' | 'conflicting' | 'multiple'
export type CandidatePage = {
  items: readonly VehicleCandidate[]
  hasMore: boolean
  totalMatches: number
  classification: CandidateClassification
}
export type FindVehicleCandidates = (customerId: string, identity: VehicleIdentity, signal: AbortSignal) => Promise<CandidatePage>

export function candidatesAreClear(page: CandidatePage) {
  return page.classification === 'clear' && page.totalMatches === 0 && page.items.length === 0 && !page.hasMore
}

export function normalizeIdentity(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '') || null
}

export function validateVehicleIdentifier(field: IdentityField, text: string) {
  const value = text.trim()
  if (value && (value.length > (field === 'plate' ? 24 : 64) || !/^[A-Za-z0-9 -]+$/.test(value) || !normalizeIdentity(value))) {
    return 'Gunakan huruf, angka, spasi, atau tanda hubung.'
  }
}

export function validateVehicleDetails(draft: Pick<VehicleDraft, 'brandId' | 'modelId' | 'year' | 'color'>, catalog: readonly Brand[]) {
  const errors: Partial<Record<DraftField, string>> = {}
  if (!catalog.some(({ id }) => id === draft.brandId)) errors.brandId = 'Pilih merek aktif dari katalog.'
  if (draft.modelId && !modelsForBrand(catalog, draft.brandId).some(({ id }) => id === draft.modelId)) {
    errors.modelId = 'Model harus sesuai dengan merek kendaraan.'
  }

  const year = draft.year.trim()
  if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2200)) {
    errors.year = 'Isi tahun 4 digit antara 1900 dan 2200.'
  }
  const color = draft.color.trim()
  if (color.length > 60 || /\p{Cc}/u.test(color)) errors.color = 'Isi warna hingga 60 karakter tanpa karakter kontrol.'
  return errors
}

export function validateVehicleDraft(draft: VehicleDraft, catalog: readonly Brand[]) {
  const errors = validateVehicleDetails(draft, catalog)
  for (const field of identityFields) {
    const error = validateVehicleIdentifier(field, draft[field])
    if (error) errors[field] = error
  }
  const identity: VehicleIdentity = {
    plate: normalizeIdentity(draft.plate),
    chassis: normalizeIdentity(draft.chassis),
    engine: normalizeIdentity(draft.engine),
  }
  if (!identityFields.some((field) => identity[field])) errors.identity = 'Isi minimal satu dari nomor polisi, nomor rangka, atau nomor mesin.'
  return { errors, identity, valid: Object.keys(errors).length === 0 }
}
