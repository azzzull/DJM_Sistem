import { useCallback, useMemo } from 'react'
import { useAccessToken } from '../auth/AuthProvider'
import { loadOvernightLetterLogo } from '../pkb/overnightLetter'
import { catalogRpc } from '../vehicle-catalog/catalogApi'

export function parseWorkshopSettings(value: unknown) {
  const row = value as { skip_owner_approval?: unknown; phone?: unknown; payment_info?: unknown; closing_time?: unknown } | null
  if (typeof row?.skip_owner_approval !== 'boolean') throw new Error('Respons pengaturan tidak valid.')
  const text = (item: unknown) => typeof item === 'string' ? item : ''
  return { skipOwnerApproval: row.skip_owner_approval, phone: text(row.phone), paymentInfo: text(row.payment_info), closingTime: text(row.closing_time) }
}

export function useWorkshopRpc() {
  const token = useAccessToken()
  return useMemo(() => token ? catalogRpc(token) : null, [token])
}

/** Kop dokumen: logo, kontak bengkel, dan rekening dari Pengaturan. Gagal dibaca = dokumen tidak dibuat, supaya rekening tidak hilang diam-diam. */
export type Letterhead = { logo: ArrayBuffer; contact: string; paymentInfo: string }
export function useLetterhead() {
  const rpc = useWorkshopRpc()
  return useCallback(async (signal: AbortSignal): Promise<Letterhead> => {
    const [logo, settings] = await Promise.all([loadOvernightLetterLogo(signal), rpc!('djm_get_workshop_settings', undefined, signal)])
    const { phone, paymentInfo } = parseWorkshopSettings(settings)
    return { logo, contact: phone && `Tel./WhatsApp ${phone}`, paymentInfo }
  }, [rpc])
}
