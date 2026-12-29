export const priceListFields = ['part', 'name', 'price', 'category', 'references', 'fitment'] as const
export type PriceListField = typeof priceListFields[number]
export type PriceListColumns = Record<PriceListField, string[]>
export type PriceListProfile = { sheetKey: string; brand: string; columns: PriceListColumns }
export type SheetCells = { sheet: string; data: readonly (readonly unknown[])[] }
export type PriceListRow = {
  row: number; part: string; part_is_number: boolean; name: string; price: string
  category: string | null; references: string | null; fitment: string | null
}

const months = new Set(('JAN FEB MAR APR MEI MAY JUN JUL AGU AGS AUG SEP OKT OCT NOV DES DEC JANUARI FEBRUARI MARET APRIL JUNI JULI AGUSTUS '
  + 'SEPTEMBER OKTOBER NOVEMBER DESEMBER JANUARY FEBRUARY MARCH JUNE JULY AUGUST OCTOBER DECEMBER').split(' '))

/** Judul tanpa angka dan nama bulan, karena pemasok menulis tanggal di judul harga dan nama sheet. */
export function headerKey(value: unknown) {
  return typeof value === 'string' ? value.toUpperCase().split(/[^A-Z0-9]+/).filter((word) => word && !/^\d+$/.test(word) && !months.has(word)).join(' ') : ''
}

const text = (value: unknown) => value === null || value === undefined ? '' : String(value).trim()

/** Baris pertama (20 teratas) yang memuat setiap judul di profil tepat sekali; judul kembar harus dipilih pengguna. */
export function findHeaderRow(data: SheetCells['data'], columns: PriceListColumns) {
  const needed = priceListFields.flatMap((field) => columns[field])
  return data.slice(0, 20).findIndex((row) => { const keys = row.map(headerKey); return needed.every((key) => keys.filter((entry) => entry === key).length === 1) })
}

/** Perkiraan baris judul untuk sheet tanpa profil: baris dengan judul teks terbanyak. */
export function guessHeaderRow(data: SheetCells['data']) {
  const counts = data.slice(0, 20).map((row) => new Set(row.map(headerKey).filter(Boolean)).size)
  return counts.indexOf(Math.max(0, ...counts))
}

export function readRows({ data }: SheetCells, headerRow: number, columns: PriceListColumns): PriceListRow[] {
  const keys = (data[headerRow] ?? []).map(headerKey)
  const at = Object.fromEntries(priceListFields.map((field) => [field, columns[field].map((key) => keys.indexOf(key))])) as Record<PriceListField, number[]>
  const cell = (row: readonly unknown[], field: PriceListField) => row[at[field][0] ?? -1]
  const joined = (row: readonly unknown[], field: PriceListField) => at[field].map((index) => text(row[index])).filter(Boolean).join(', ') || null
  const rows = data.slice(headerRow + 1).map((row, index) => ({
    row: headerRow + index + 2, part: text(cell(row, 'part')), part_is_number: typeof cell(row, 'part') === 'number', name: text(cell(row, 'name')),
    price: text(cell(row, 'price')), category: joined(row, 'category'), references: joined(row, 'references'), fitment: joined(row, 'fitment'),
  }))
  // Kaki tabel (tanggal, total) ada setelah barang terakhir yang berharga.
  const last = rows.findLastIndex((row) => row.part && row.name && row.price)
  return rows.slice(0, last + 1).filter((row) => row.part || row.name || row.price)
}
