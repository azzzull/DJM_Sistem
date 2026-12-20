declare const __DJM_SPAREPART_VARIANT_API_ENABLED__: boolean
export const sparepartVariantEnabled = __DJM_SPAREPART_VARIANT_API_ENABLED__

export type Variant = {
  brand: string | null
  part_number: string | null
  specification: string | null
}

export type Fitment = {
  model_id: string
  verified: boolean
  year_from: number | null
  year_to: number | null
  engine_type: string | null
  vehicle_variant: string | null
}

export type ModelFitment = Fitment & { id: string; brand: string; name: string; active: boolean; legacyReview?: boolean }
export type VehicleFilter = { model_id: string; year: number | null; engine: string; variant: string }

export function variantLabel(value: Partial<Variant> | null | undefined) {
  return [value?.brand || 'Merek belum dicatat', value?.part_number || 'Nomor part belum dicatat', value?.specification]
    .filter(Boolean).join(' · ')
}

export function fitmentName(model: ModelFitment) {
  return model.brand + ' ' + model.name
}

function fitmentScope(model: ModelFitment) {
  const years = model.year_from && model.year_to ? `${model.year_from}–${model.year_to}`
    : model.year_from ? `mulai ${model.year_from}` : model.year_to ? `sampai ${model.year_to}` : null
  return [years, model.engine_type && `Mesin ${model.engine_type}`, model.vehicle_variant].filter(Boolean).join(' · ')
}

export function fitmentLabel(model: ModelFitment) {
  return [fitmentName(model), fitmentScope(model), model.verified ? 'Terverifikasi' : 'Belum terverifikasi', !model.active && 'Nonaktif']
    .filter(Boolean).join(' · ')
}

export function fitmentSummary(models: ModelFitment[] = []) {
  return models.map(fitmentLabel).join(', ') || 'Kompatibilitas belum dicatat'
}

function matchesRestriction(rule: string | null, value: string) {
  return !rule || rule.trim().toLowerCase() === value.trim().toLowerCase()
}

export function isVerifiedFit(model: ModelFitment, vehicle: VehicleFilter) {
  const yearMatches = (!model.year_from && !model.year_to) || (vehicle.year !== null
    && vehicle.year >= (model.year_from ?? 1900) && vehicle.year <= (model.year_to ?? 2200))
  return model.active && model.verified && model.model_id === vehicle.model_id && yearMatches
    && matchesRestriction(model.engine_type, vehicle.engine) && matchesRestriction(model.vehicle_variant, vehicle.variant)
}
