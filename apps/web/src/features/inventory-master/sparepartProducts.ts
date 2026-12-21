declare const __DJM_SPAREPART_PRODUCTS_API_ENABLED__: boolean
/** Master Sparepart Barang → Varian dan nama lengkap di dokumen (migration 055). */
export const sparepartProductsEnabled = __DJM_SPAREPART_PRODUCTS_API_ENABLED__

export type SparepartProduct = {
  id: string; name: string; unit: string; category: string | null; version: number
  variantCount: number; unitLocked: boolean
}
export type ProductFields = { name: string; unit: string; category: string }

type Labelled = { name: string; brand?: string | null; series?: string | null; specification?: string | null; display_name?: string | null }

/** "Merek Seri" sebuah varian, misalnya "Shell Helix HX7". */
export function variantBrandLine(item: Labelled) {
  return [item.brand, item.series].map((value) => value?.trim()).filter(Boolean).join(' ')
}

/** Nama lengkap seperti di penawaran/nota: "Oli Mesin 1L - Shell Helix HX7 - 10W-30". */
export function sparepartDisplayName(item: Labelled) {
  if (item.display_name) return item.display_name
  return [item.name.trim(), variantBrandLine(item), item.specification?.trim()].filter(Boolean).join(' - ')
}

/** Judul SKU di daftar/pemilih: nama lengkap bila 055 aktif, selain itu nama lama. */
export function sparepartTitle(item: Labelled) {
  return sparepartProductsEnabled ? sparepartDisplayName(item) : item.name
}
