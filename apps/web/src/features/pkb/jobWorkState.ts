import type { WorkState } from './serviceJobsApi.ts'

declare const __DJM_JOB_WORK_STATE_API_ENABLED__: boolean

/** Status pengerjaan per pekerjaan (migration 056): manual dari kartu, plus status otomatis dari data penawaran/barang. */
export const jobWorkStateEnabled = typeof __DJM_JOB_WORK_STATE_API_ENABLED__ !== 'undefined' && __DJM_JOB_WORK_STATE_API_ENABLED__

export const workStateLabels: Record<WorkState, string> = {
  working: 'Sedang dikerjakan',
  waiting_parts: 'Menunggu sparepart',
  waiting_customer: 'Menunggu konfirmasi pelanggan',
  on_hold: 'Ditunda',
}
export const workStateTones: Record<WorkState, 'blue' | 'amber' | 'red'> = {
  working: 'blue', waiting_parts: 'amber', waiting_customer: 'amber', on_hold: 'red',
}

export type AutoStateInput = {
  undecidedQuote: boolean
  nonStock: readonly { sourcing?: 'direct' | 'order'; ordered_at?: string | null; state: string }[]
}

/** Status otomatis pekerjaan yang sedang dikerjakan, dari data yang sudah ada di server. */
export function autoWorkState({ undecidedQuote, nonStock }: AutoStateInput): { state: WorkState; note: string } | null {
  const ordered = nonStock.filter(({ ordered_at: ordered, state }) => ordered && state === 'authorized')
  if (ordered.length) return { state: 'waiting_parts', note: `${ordered.length} barang inden belum datang.` }
  if (undecidedQuote) return { state: 'waiting_customer', note: 'Penawaran tambahan belum diputuskan pelanggan.' }
  return null
}

/** Status manual selain "Sedang dikerjakan" diutamakan; jika tidak ada, pakai status otomatis. */
export function effectiveWorkState(manual: { state: WorkState; note: string | null } | undefined,
  auto: { state: WorkState; note: string } | null) {
  if (manual && manual.state !== 'working') return { ...manual, automatic: false }
  if (auto) return { ...auto, automatic: true }
  return { state: 'working' as const, note: null, automatic: false }
}
