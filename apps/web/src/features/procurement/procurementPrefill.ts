import { pkbIdPattern, procurementPath } from '../../app/navigation'

declare const __DJM_PHASE_A_API_ENABLED__: boolean
export const phaseAEnabled = __DJM_PHASE_A_API_ENABLED__

export function procurementForPart(skuId: string, qty: string, pkbNumber?: string, direct = false) {
  const params = new URLSearchParams({ sku: skuId, qty: qty || '1' })
  if (pkbNumber) params.set('pkb', pkbNumber)
  if (direct) params.set('langsung', '1')
  return `${procurementPath}/baru?${params}`
}

export function readProcurementPrefill(search: string) {
  const params = new URLSearchParams(search)
  const id = params.get('sku')
  if (!id || !pkbIdPattern.test(id)) return null
  const qty = params.get('qty') ?? ''
  return { id, qty: /^\d{1,13}(?:[.,]\d{1,3})?$/.test(qty) && Number(qty.replace(',', '.')) > 0
    ? qty.replace(/([.,])0+$/, '') : '1', pkb: params.get('pkb')?.slice(0, 100) ?? '', direct: params.get('langsung') === '1' }
}
