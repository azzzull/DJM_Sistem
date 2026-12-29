import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAccessToken } from '../auth/AuthProvider'
import { catalogRpc } from '../vehicle-catalog/catalogApi'
import { parseBrandWide, parseUniversalIds } from './universalIds'
import type { BrandWide } from './universalIds'

export function universalError(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet dan coba lagi.'
  const code = error instanceof Error && 'code' in error ? error.code : null
  switch (code) {
    case '22023': return 'Hanya sparepart aktif yang bisa ditandai universal.'
    case '42501': return 'Aksi ini hanya tersedia untuk staf bengkel.'
    case 'PGRST202': return 'Fitur sparepart universal belum tersedia pada server ini.'
    default: return 'Perubahan belum terkonfirmasi. Periksa koneksi dan coba lagi.'
  }
}

const none: ReadonlySet<string> = new Set()
const noBrandWide: BrandWide = new Map()

/** Sparepart yang ditulis pemasok untuk semua model satu merek mobil. Hanya pelengkap: bila gagal dimuat, barang tetap bisa dicari. */
export function useBrandWideParts() {
  const token = useAccessToken()
  const [parts, setParts] = useState(noBrandWide)
  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    catalogRpc(token)('djm_list_brand_wide_spareparts', undefined, controller.signal)
      .then((data) => setParts(parseBrandWide(data))).catch(() => undefined)
    return () => controller.abort()
  }, [token])
  return parts
}

/** Daftar sparepart yang berlaku untuk semua kendaraan. Kosong bila flag mati. */
export function useUniversalParts() {
  const token = useAccessToken()
  const rpc = useMemo(() => token ? catalogRpc(token) : null, [token])
  const [ids, setIds] = useState<ReadonlySet<string>>(none)
  const [version, setVersion] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!rpc) return
    const controller = new AbortController()
    rpc('djm_list_universal_spareparts', undefined, controller.signal)
      .then((data) => { setIds(new Set(parseUniversalIds(data))); setFailed(false) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [rpc, version])

  const set = useCallback(async (id: string, universal: boolean, reason: string | null) => {
    if (!rpc) throw new Error('Fitur belum aktif.')
    const result = await rpc('djm_set_sparepart_universal',
      { p_sparepart_id: id, p_universal: universal, p_reason: reason }, new AbortController().signal)
    if (!result || typeof result !== 'object' || (result as { fits_all_vehicles?: unknown }).fits_all_vehicles !== universal) {
      throw new Error('Perubahan belum terkonfirmasi.')
    }
    setVersion((value) => value + 1)
  }, [rpc])

  return { ids, failed, enabled: Boolean(rpc), set }
}
