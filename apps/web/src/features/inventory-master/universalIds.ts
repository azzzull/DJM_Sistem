const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export type BrandWide = ReadonlyMap<string, { brandId: string; brand: string }>

export function parseBrandWide(data: unknown): BrandWide {
  if (!Array.isArray(data)) throw new Error('Respons sparepart semua model tidak valid.')
  return new Map(data.map((row: Record<string, unknown> | null) => {
    if (![row?.id, row?.brand_id].every((id) => typeof id === 'string' && idPattern.test(id)) || typeof row?.brand !== 'string') {
      throw new Error('Respons sparepart semua model tidak valid.')
    }
    return [row.id as string, { brandId: row.brand_id as string, brand: row.brand }]
  }))
}

export function parseUniversalIds(data: unknown): string[] {
  if (!Array.isArray(data) || data.some((id) => typeof id !== 'string' || !idPattern.test(id))) {
    throw new Error('Respons sparepart universal tidak valid.')
  }
  return data as string[]
}
