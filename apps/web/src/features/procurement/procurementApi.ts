import { useMemo } from 'react'
import { pkbIdPattern } from '../../app/navigation'
import { useAccessToken } from '../auth/AuthProvider'
import { noToken } from '../auth/session-state'
import type { AccessToken } from '../auth/session-state'
import { supabase } from '../auth/supabase'
import type { Variant } from '../inventory-master/sparepartVariant'

export const procurementStatuses = {
  pending: 'Menunggu ACC', approved: 'Disetujui', rejected: 'Ditolak',
  purchased: 'Menunggu barang', partial: 'Diterima sebagian', received: 'Diterima lengkap',
} as const
export type ProcurementStatus = keyof typeof procurementStatuses
type Decision = 'pending' | 'approved' | 'rejected'
export type Reference = { id: string; name: string }
export type PkbVehicle = { model_id: string | null; vehicle_name: string; year: number | null; configuration_id?: string | null }
type ItemIdentity = { name: string; sku?: string; variant?: Variant | null }
type Summary = {
  id: string; number: string; created_at: string; reason: string; requester: string;
  supplier: string | null; status: ProcurementStatus
}
export type RequestedItem = {
  id: string; sparepart_id: string; name: string; sku: string; unit: string; requested: string
  variant?: Variant | null
  whole_quantity?: boolean
  purchase_line_id: string | null; purchased: string | null; received: string | null; outstanding: string | null
  rack: string | null; unit_price: string | null; amount: string | null
}
type Receipt = {
  id: string; number: string; at: string; receiver: string; note: string | null
  items: (ItemIdentity & { id: string; sparepart_id: string; unit: string; qty: string; rack: string | null })[]
}
export type Procurement = Summary & {
  version: number; decision: Decision; supplier_id: string | null; pkb: { id: string; number: string } | null;
  note: string | null; estimated: string | null; budget: string | null; buyer: string | null; receiver: string | null
  buyer_id: string | null; receiver_id: string | null; decided_by: string | null; decided_at: string | null
  decision_note: string | null; can_decide: boolean; can_revise: boolean; can_buy: boolean; can_receive: boolean
  items: RequestedItem[];
  purchase: { id: string; number: string; supplier: string; date: string; buyer: string; total: string | null;
    receiving_revision: number; has_evidence: boolean; reference: string | null; note: string | null; deviation: string | null } | null;
  receipts: Receipt[]
  versions: { version: number; decision: Decision; submitted_at: string; submitted_by: string; decided_at: string | null;
    decided_by: string | null; decision_note: string | null; budget: string | null;
    items: (ItemIdentity & { id: string; unit: string; qty: string })[] }[]
}
type Authorization = { budget: string | null; buyer_id: string | null; receiver_id: string | null }
export type RequestArgs = {
  p_id: string | null; p_expected_version: number | null; p_supplier: string | null; p_pkb_number: string | null
  p_reason: string; p_note: string | null; p_estimate: string | null
  p_items: { sparepart_id: string; qty: string; unit: string }[]; p_authorization: Authorization | null
}
export type DecisionArgs = {
  p_id: string; p_version: number; p_approve: boolean; p_budget: string | null; p_buyer: string | null
  p_receiver: string | null; p_note: string | null
}
export type PurchaseArgs = {
  p_id: string; p_version: number; p_supplier: string | null; p_date: string; p_reference: string | null
  p_occasional_supplier?: string
  p_evidence_type: string | null; p_evidence_base64: string | null; p_note: string | null
  p_deviation: string | null; p_items: { item_id: string; qty: string; unit_price: string }[]
}
export type ReceiptArgs = { p_id: string; p_purchase: string; p_revision: number; p_note: string | null;
  p_items: { purchase_line_id: string; qty: string }[] }

export const evidenceExtensions = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' } as const

function receiptId(response: { id?: string } | null) {
  if (typeof response?.id !== 'string' || !pkbIdPattern.test(response.id)) throw new Error('Respons simpan belum terkonfirmasi.')
  return response.id
}

function createProcurementApi(token: AccessToken) {
  async function rpc<T>(name: string, args: object, signal?: AbortSignal): Promise<T> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const query = supabase.schema('public').rpc(name, args).setHeader('Authorization', 'Bearer ' + await token())
    if (signal) query.abortSignal(signal)
    const { data, error, status } = await query
    if (error) throw Object.assign(new Error(error.message), { code: error.code, status })
    return data as T
  }

  async function write(name: string, key: string, args: object, signal: AbortSignal) {
    return receiptId(await rpc<{ id: string } | null>(name, { p_key: key, ...args }, signal))
  }

  return {
    list: (offset: number, signal: AbortSignal) =>
      rpc<{ rows: Summary[]; has_more: boolean }>('djm_list_procurements', { p_offset: offset }, signal),
    staff: (signal: AbortSignal) => rpc<Reference[]>('djm_list_procurement_staff', {}, signal),
    pkbVehicle: (number: string, signal: AbortSignal) =>
      rpc<PkbVehicle | null>('djm_get_procurement_pkb_vehicle', { p_number: number }, signal),
    detail: (id: string, signal: AbortSignal) => rpc<Procurement | null>('djm_get_procurement', { p_id: id }, signal),
    save: (key: string, args: RequestArgs, signal: AbortSignal) => write('djm_save_procurement_request', key, args, signal),
    decide: (key: string, args: DecisionArgs, signal: AbortSignal) => write('djm_decide_procurement', key, args, signal),
    buy: (key: string, args: PurchaseArgs, signal: AbortSignal) => write('djm_record_procurement_purchase', key, args, signal),
    receive: (key: string, args: ReceiptArgs, signal: AbortSignal) => write('djm_receive_procurement_goods', key, args, signal),
    evidence: (id: string) => rpc<{ type: keyof typeof evidenceExtensions; data: string } | null>(
      'djm_get_procurement_evidence', { p_purchase: id }),
  }
}

export type ProcurementApi = ReturnType<typeof createProcurementApi>

export function useProcurement() {
  const token = useAccessToken()
  return useMemo(() => createProcurementApi(token ?? noToken), [token])
}

export function procurementError(error: unknown, writing = false) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet lalu coba lagi.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  if (status === 403 || code === '42501') return 'Akses ditolak. Periksa penugasan dan izin staf.'
  switch (code) {
    case 'DJ080': return 'Jumlah oli kemasan harus berupa bilangan bulat.'
    case 'PGRST202': return 'API Pengadaan belum tersedia pada server ini.'
    case 'DJ051':
    case '40001': return 'Data pengadaan berubah. Muat ulang halaman untuk memeriksa status terbaru.'
    case 'DJ052': return 'Jumlah, anggaran, atau supplier melampaui ACC. Simpan revisi pengajuan untuk ditinjau Owner.'
    case 'DJ053': return 'Isi alasan selisih jumlah atau nilai pembelian.'
    case 'DJ054': return 'Jumlah diterima melebihi sisa pembelian. Muat ulang dan periksa riwayat penerimaan.'
    case 'DJ055': return 'Sisa penerimaan berubah. Periksa riwayat dan buka kembali formulir.'
    case '55P03': return 'Transaksi sedang diproses petugas lain. Coba kembali dengan isian yang sama.'
    case '22023':
    case '22P02': return 'Server menolak isian atau kunci simpan. Periksa kembali formulir dan data yang tersimpan.'
    default: return writing ? 'Penyimpanan belum terkonfirmasi. Coba lagi dengan isian yang sama.' : 'Data pengadaan gagal dimuat.'
  }
}

