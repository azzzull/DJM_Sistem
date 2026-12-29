import { fitsConfiguration } from '../vehicle-catalog/configurationApi'
import type { Sparepart } from './inventoryApi'
import type { BrandWide } from './universalIds'

export function isPackagedOil(category?: string | null) {
  return category?.trim().replace(/\s+/g, ' ').toLowerCase() === 'oli kemasan'
}

type VehicleScope = { configurationId?: string | null; modelId?: string | null; year?: number | null; universal?: ReadonlySet<string>
  brandId?: string | null; brandWide?: BrandWide }
const fluidCategory = /^(oli|fluida|pelumas|coolant|minyak rem|minyak transmisi|cairan)(\s|$|[&/(-])/i

export function partFitment(part: Sparepart, { configurationId, modelId, year, universal, brandId, brandWide }: VehicleScope) {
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
  // Model tercatat (misalnya dari daftar harga pemasok): ditampilkan lebih dulu, tetapi tetap perlu konfirmasi.
  const listed = modelId && part.catalog?.models.some((row) => row.active && row.model_id === modelId)
  const wide = brandId ? brandWide?.get(part.id) : undefined
  if (!listed && wide?.brandId === brandId && wide) {
    return { status: 'unknown', rank: 1, label: `Semua model ${wide.brand} menurut pemasok, periksa kecocokannya`, listed: true } as const
  }
  return { status: 'unknown', rank: 1, label: listed ? 'Tercatat untuk model mobil ini, periksa kecocokannya' : 'Kecocokan belum terverifikasi', listed: Boolean(listed) } as const
}
