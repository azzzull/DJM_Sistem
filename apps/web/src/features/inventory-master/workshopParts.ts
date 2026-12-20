import { fitsConfiguration } from '../vehicle-catalog/configurationApi'
import type { Sparepart } from './inventoryApi'
import { variantLabel } from './sparepartVariant'

declare const __DJM_WORKSHOP_PARTS_API_ENABLED__: boolean
export const workshopPartsEnabled = __DJM_WORKSHOP_PARTS_API_ENABLED__

export function isPackagedOil(category?: string | null) {
  return workshopPartsEnabled && category?.trim().replace(/\s+/g, ' ').toLowerCase() === 'oli kemasan'
}

type VehicleScope = { configurationId?: string | null; modelId?: string | null; year?: number | null; universal?: ReadonlySet<string> }
const fluidCategory = /^(oli|fluida|pelumas|coolant|minyak rem|minyak transmisi|cairan)(\s|$|[&/(-])/i

export function partFitment(part: Sparepart, { configurationId, modelId, year, universal }: VehicleScope) {
  if (universal?.has(part.id)) return { status: 'verified', rank: 0, label: 'Berlaku untuk semua kendaraan' } as const
  const configurations = part.catalog?.configurations ?? []
  const models = part.catalog?.models.filter((row) => row.active && row.verified) ?? []
  const exact = configurationId && fitsConfiguration(configurations, configurationId)
  if (fluidCategory.test(part.category?.trim() ?? '') && (!exact || !part.specification?.trim())) {
    return { status: 'fluid_unverified', rank: 2, label: 'Spesifikasi fluida belum terverifikasi' } as const
  }
  if (exact) {
    return { status: 'verified', rank: 0, label: 'Kecocokan terverifikasi' } as const
  }
  const verified = configurations.filter((row) => row.verified && row.catalog_active)
  const pending = configurations.some((row) => row.catalog_active && (configurationId ? row.id === configurationId : row.model_id === modelId))
  const modelMatch = models.some((row) => row.model_id === modelId &&
    (year == null || (year >= (row.year_from ?? 1900) && year <= (row.year_to ?? 2200))))
  if (!pending && ((configurationId && verified.length > 0) || (modelId && !modelMatch && (verified.length > 0 || models.length > 0)))) {
    return { status: 'incompatible', rank: 2, label: 'Tidak cocok untuk kendaraan ini' } as const
  }
  return { status: 'unknown', rank: 1, label: 'Kecocokan belum terverifikasi' } as const
}

export function workshopPartOptions(parts: Sparepart[], scope: VehicleScope, stockLabel?: (part: Sparepart) => string) {
  return parts.map((part) => {
    const fitment = partFitment(part, scope)
    return { id: part.id, rank: fitment.rank, search: [part.sku, part.name, part.brand, part.part_number, part.specification],
      label: [part.sku, part.name, isPackagedOil(part.category) ? [part.brand, part.specification].filter(Boolean).join(' · ') : variantLabel(part),
        stockLabel?.(part), fitment.label].filter(Boolean).join(' · ') }
  }).sort((a, b) => a.rank - b.rank)
}
