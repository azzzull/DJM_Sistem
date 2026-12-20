/**
 * Aturan "Langkah Berikutnya" untuk satu pekerjaan PKB.
 * Murni logika tampilan: sumber status tetap server (service job + penawaran). Tidak ada akses jaringan di sini.
 */
export type FlowDecision = { outcome: 'approved' | 'rejected' }
export type FlowQuote = { status: 'sent' | 'accepted' | 'rejected' | 'superseded'; lines: readonly { decision: FlowDecision | null }[] }
export type FlowEstimate = { legacy_quote: boolean; quotes: readonly FlowQuote[] }
export type FlowJob = {
  status: 'planned' | 'in_progress' | 'completed'
  startBlock: string | null
  mechanicsReady: boolean
}

export type JobStage = 'needs_quote' | 'awaiting_customer' | 'rejected' | 'needs_mechanic' | 'ready' | 'in_progress' | 'completed'
export type JobStep = 'quote' | 'revise' | 'decision' | 'assign' | 'start' | 'complete'

export const stageLabels: Record<JobStage, string> = {
  needs_quote: 'Perlu penawaran',
  awaiting_customer: 'Menunggu pelanggan',
  rejected: 'Ditolak pelanggan',
  needs_mechanic: 'Pilih mekanik',
  ready: 'Siap dikerjakan',
  in_progress: 'Sedang dikerjakan',
  completed: 'Selesai',
}
export const stageTones: Record<JobStage, 'neutral' | 'red' | 'green' | 'amber' | 'blue'> = {
  needs_quote: 'amber', awaiting_customer: 'amber', rejected: 'red', needs_mechanic: 'amber',
  ready: 'blue', in_progress: 'blue', completed: 'green',
}
export const stageHints: Record<JobStage, string> = {
  needs_quote: 'Belum ada penawaran untuk pekerjaan ini.',
  awaiting_customer: 'Menunggu persetujuan pelanggan.',
  rejected: 'Pelanggan menolak penawaran. Revisi penawaran bila perlu.',
  needs_mechanic: 'Pilih mekanik yang mengerjakan.',
  ready: 'Sudah disetujui. Siap dimulai.',
  in_progress: 'Catat progres, lalu selesaikan bila pekerjaan beres.',
  completed: '',
}
export const stepLabels: Record<JobStep, string> = {
  quote: 'Buat Penawaran',
  revise: 'Revisi Penawaran',
  decision: 'Catat Keputusan',
  assign: 'Pilih Mekanik',
  start: 'Mulai Pengerjaan',
  complete: 'Selesaikan Pekerjaan',
}

export function hasUndecidedLine(estimate: FlowEstimate | null | undefined) {
  const latest = estimate?.quotes[0]
  return latest?.status === 'sent' && latest.lines.some(({ decision }) => !decision)
}

export function jobStage(job: FlowJob, estimate: FlowEstimate | null | undefined, estimationEnabled: boolean): JobStage {
  if (job.status === 'completed') return 'completed'
  if (job.status === 'in_progress') return job.mechanicsReady ? 'in_progress' : 'needs_mechanic'
  if (job.startBlock === 'mechanic_required') return 'needs_mechanic'
  if (job.startBlock === 'approval_required') {
    if (!estimationEnabled || !estimate || estimate.legacy_quote) return 'awaiting_customer'
    const latest = estimate.quotes[0]
    if (!latest) return 'needs_quote'
    const decided = latest.lines.length > 0 && latest.lines.every(({ decision }) => decision)
    if (latest.status === 'rejected' || (decided && latest.lines.every(({ decision }) => decision?.outcome === 'rejected'))) {
      return 'rejected'
    }
    return 'awaiting_customer'
  }
  return 'ready'
}

export function jobStep(stage: JobStage, flags: { canWrite: boolean; canQuote: boolean; undecided: boolean }): JobStep | null {
  switch (stage) {
    case 'needs_quote': return flags.canQuote ? 'quote' : null
    case 'awaiting_customer': return flags.canQuote && flags.undecided ? 'decision' : null
    case 'rejected': return flags.canQuote ? 'revise' : null
    case 'needs_mechanic': return flags.canWrite ? 'assign' : null
    case 'ready': return flags.canWrite ? 'start' : null
    case 'in_progress': return flags.canWrite ? 'complete' : null
    case 'completed': return null
  }
}
