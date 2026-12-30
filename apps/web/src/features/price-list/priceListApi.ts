import { useMemo } from 'react'
import { masterPath } from '../../app/navigation'
import { useAccessToken, useAuth } from '../auth/AuthProvider'
import { noToken } from '../auth/session-state'
import { catalogRpc } from '../vehicle-catalog/catalogApi'
import { priceListFields } from './priceListFile'
import type { PriceListColumns, PriceListProfile, PriceListRow } from './priceListFile'

export const priceListPath = `${masterPath}/daftar-harga`
export const priceListImportPath = `${priceListPath}/import`
export const importStatuses = { draft: 'Belum disimpan', applying: 'Belum selesai disimpan', applied: 'Tersimpan',
  reverting: 'Belum selesai dibatalkan', reverted: 'Dibatalkan' } as const
export const rowGroups = { all: 'Semua', new: 'Barang baru', up: 'Harga naik', down: 'Harga turun', same: 'Tidak berubah',
  error: 'Bermasalah', unusual: 'Harga tidak wajar' } as const

export type ImportStatus = keyof typeof importStatuses
export type RowGroup = keyof typeof rowGroups
export type PriceListItem = {
  id: string; brand: string; partNumber: string; name: string; category: string | null; references: string | null; fitment: string | null
  models: string[]; supplier: string | null; price: number; priceDate: string; replaced: boolean; master: { id: string; sku: string; unit: string; stock: number } | null
}
/** Nama barang Daftar Harga yang dipakai di PKB tanpa masuk Master; dibatasi seperti nama barang non-stok. */
export function bypassLabel(item: PriceListItem) { return `${item.partNumber} · ${item.name}`.slice(0, 160).trim() }
export type AddedPart = { id: string; sku: string; active: boolean }
export type PriceListHistory = { id: string; price: number; oldPrice: number | null; priceDate: string; fileName: string }
export type PriceListImport = { id: string; fileName: string; priceDate: string; status: ImportStatus; expectedRows: number }
export type ImportRow = {
  id: string; sheet: string; row: number; partNumber: string | null; name: string | null; price: number | null; oldPrice: number | null
  status: RowGroup; unusual: boolean; note: string | null
}
export type ImportPreview = PriceListImport & { counts: Record<Exclude<RowGroup, 'all'> | 'total' | 'applied', number>; matches: number; rows: ImportRow[] }

function invalid(): never { throw new Error('Respons daftar harga tidak valid.') }
function record(value: unknown) { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid() }
function list<T>(value: unknown, parse: (item: unknown) => T) { return Array.isArray(value) ? value.map(parse) : invalid() }
function text(value: unknown) { return typeof value === 'string' ? value : invalid() }
function number(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : invalid() }
function boolean(value: unknown) { return typeof value === 'boolean' ? value : invalid() }
function optional<T>(value: unknown, parse: (value: unknown) => T) { return value === null ? null : parse(value) }
function choice<T extends string>(value: unknown, options: Record<T, string>) { return typeof value === 'string' && value in options ? value as T : invalid() }

/** "ALL" di akhir berarti semua model merek itu; aturan yang sama dipakai `djm_list_brand_wide_spareparts`. "ALL NEW RIO" bukan. */
function brandWide(brand: string, fitment: string | null) {
  return fitment && /(^|,)\s*ALL\s*$/.test(fitment) ? [`Semua model ${brand === 'HMID' ? 'Hyundai' : fitment.split(',')[0]!.trim()}`] : []
}

function item(value: unknown): PriceListItem {
  const row = record(value)
  return { id: text(row.id), brand: text(row.brand), partNumber: text(row.part_number), name: text(row.name), category: optional(row.category, text),
    references: optional(row.reference_numbers, text), fitment: optional(row.fitment, text),
    // Server sebelum migration 069 belum mengirim nama mobil dan pemasok.
    models: [...list(row.models ?? [], text), ...brandWide(text(row.brand), optional(row.fitment, text))], supplier: optional(row.supplier ?? null, text), price: number(row.price), priceDate: text(row.price_date),
    replaced: boolean(row.replaced), master: optional(row.master, (entry) => {
      const part = record(entry)
      return { id: text(part.id), sku: text(part.sku), unit: text(part.unit), stock: number(part.stock) }
    }) }
}
function importRecord(row: Record<string, unknown>): PriceListImport {
  return { id: text(row.id), fileName: text(row.file_name), priceDate: text(row.price_date), status: choice(row.status, importStatuses), expectedRows: number(row.expected_rows) }
}
function importRow(value: unknown): ImportRow {
  const row = record(value)
  return { id: text(row.id), sheet: text(row.sheet), row: number(row.row), partNumber: optional(row.part_number, text), name: optional(row.name, text),
    price: optional(row.price, number), oldPrice: optional(row.old_price, number), status: choice(row.status, rowGroups), unusual: boolean(row.unusual), note: optional(row.note, text) }
}

function createPriceListApi(rpc: ReturnType<typeof catalogRpc>) {
  // Setiap bagian aman diulang, jadi gangguan jaringan sesaat dicoba lagi sebelum pengguna diberi tahu.
  async function step(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await rpc(name, args, AbortSignal.any([signal, AbortSignal.timeout(30_000)]))
      } catch (error) {
        const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0
        if (signal.aborted || attempt === 3 || (status >= 400 && status < 500)) throw error
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
      }
    }
  }
  async function drain(name: string, args: Record<string, unknown>, signal: AbortSignal, onRemaining: (remaining: number) => void) {
    for (;;) {
      const remaining = number(record(await step(name, args, signal)).remaining)
      onRemaining(remaining)
      if (remaining === 0) return
    }
  }
  return {
    async search(query: string, offset: number, signal: AbortSignal) {
      const result = record(await rpc('djm_search_price_list', { p_query: query, p_offset: offset }, signal))
      return { total: number(result.total), items: list(result.items, item) }
    },
    async history(id: string, signal: AbortSignal): Promise<PriceListHistory[]> {
      return list(await rpc('djm_get_price_list_history', { p_item_id: id }, signal), (value) => {
        const row = record(value)
        return { id: text(row.id), price: number(row.price), oldPrice: optional(row.old_price, number), priceDate: text(row.price_date), fileName: text(row.file_name) }
      })
    },
    async addToMaster(key: string, id: string, unit: string, cost: string | null, price: string | null, signal: AbortSignal): Promise<AddedPart> {
      const row = record(await rpc('djm_add_price_list_item_to_master', { p_key: key, p_item_id: id, p_unit: unit, p_unit_cost: cost, p_selling_price: price }, signal))
      return { id: text(row.id), sku: text(row.sku), active: text(row.master_status) === 'active' }
    },
    async profiles(signal: AbortSignal): Promise<PriceListProfile[]> {
      return list(await rpc('djm_list_price_list_profiles', undefined, signal), (value) => {
        const row = record(value)
        const columns = record(row.columns)
        return { sheetKey: text(row.sheet_key), brand: text(row.brand),
          columns: Object.fromEntries(priceListFields.map((field) => [field, list(columns[field], text)])) as PriceListColumns }
      })
    },
    async saveProfile({ sheetKey, brand, columns }: PriceListProfile, signal: AbortSignal) {
      await rpc('djm_save_price_list_profile', { p_sheet_key: sheetKey, p_brand: brand, p_columns: columns }, signal)
    },
    async imports(signal: AbortSignal) {
      return list(await rpc('djm_list_price_list_imports', undefined, signal), (value) => {
        const row = record(value)
        return { ...importRecord(row), createdAt: text(row.created_at), actor: optional(row.actor, text) }
      })
    },
    async upload(id: string, fileName: string, priceDate: string, sheets: { sheet: string; brand: string; rows: PriceListRow[] }[],
      signal: AbortSignal, onSent: (sent: number) => void) {
      await step('djm_start_price_list_import', { p_id: id, p_file_name: fileName, p_price_date: priceDate,
        p_expected_rows: sheets.reduce((total, { rows }) => total + rows.length, 0) }, signal)
      let sent = 0
      for (const { sheet, brand, rows } of sheets) for (let start = 0; start < rows.length; start += 1000) {
        const part = rows.slice(start, start + 1000)
        await step('djm_upload_price_list_rows', { p_id: id, p_sheet: sheet, p_brand: brand, p_rows: part }, signal)
        sent += part.length
        onSent(sent)
      }
    },
    async preview(id: string, group: RowGroup, query: string, offset: number, signal: AbortSignal): Promise<ImportPreview> {
      const row = record(await rpc('djm_get_price_list_import', { p_id: id, p_group: group, p_query: query, p_offset: offset }, signal))
      const counts = record(row.counts)
      const keys = ['new', 'up', 'down', 'same', 'error', 'unusual', 'total', 'applied'] as const
      return { ...importRecord(row), counts: Object.fromEntries(keys.map((key) => [key, number(counts[key])])) as ImportPreview['counts'],
        matches: number(row.matches), rows: list(row.rows, importRow) }
    },
    apply: (id: string, skipUnusual: boolean, signal: AbortSignal, onRemaining: (remaining: number) => void) =>
      drain('djm_apply_price_list_import', { p_id: id, p_skip_unusual: skipUnusual }, signal, onRemaining),
    revert: (id: string, signal: AbortSignal, onRemaining: (remaining: number) => void) =>
      drain('djm_revert_price_list_import', { p_id: id }, signal, onRemaining),
  }
}

export function usePriceList() {
  const { state } = useAuth()
  const token = useAccessToken()
  return { api: useMemo(() => createPriceListApi(catalogRpc(token ?? noToken)), [token]),
    isOwner: state.status === 'authenticated' && state.staff.role === 'owner' }
}

export function addToMasterError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet dan coba lagi.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  switch (code) {
    case 'DJ095': case '23505': return 'Part number ini sudah ada di Master Sparepart. Cari lagi di daftar.'
    case 'PGRST202': return 'Fitur ini belum tersedia pada server.'
    case 'P0002': return 'Barang sudah tidak ada di Daftar Harga. Cari lagi.'
    case '42501': return 'Akses ditolak. Harga hanya boleh diisi Owner.'
    case 'PGRST301': case 'PGRST303': return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
    case '22023': case '23514': case 'DJ060': case 'DJ081': return 'Periksa satuan dan harga, lalu coba lagi.'
    default: return 'Barang belum dipastikan tersimpan. Coba lagi, barang tidak akan dobel.'
  }
}

export function priceListError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet lalu lanjutkan.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  switch (code) {
    case '42501': return 'Akses ditolak. Import hanya untuk Owner.'
    case 'PGRST202': return 'Fitur daftar harga belum tersedia pada server ini.'
    case 'DJ092': return 'Import sebelumnya belum selesai. Buka dari Riwayat import lalu lanjutkan.'
    case 'DJ093': return 'Belum semua baris terkirim. Ulangi dari memilih file.'
    case 'DJ094': return 'Ada import yang lebih baru. Batalkan yang terbaru lebih dulu.'
    case '40001': return 'Status import sudah berubah. Muat ulang halaman.'
    case 'P0002': return 'Import tidak ditemukan. Ulangi dari memilih file.'
    case '22023': case '23514': return 'Server menolak isi file. Periksa merek, tanggal, dan kolom yang dipilih.'
    default: return 'Proses terputus. Bagian yang sudah terkirim aman, coba lanjutkan.'
  }
}
