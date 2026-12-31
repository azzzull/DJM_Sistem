import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasUndecidedLine, jobStage, jobStep, reviewGate } from '../../src/features/pkb/jobFlow.ts'
import type { FlowEstimate, FlowJob } from '../../src/features/pkb/jobFlow.ts'

const proposal: FlowJob = { status: 'planned', startBlock: 'approval_required', mechanicsReady: false }
const approved = { outcome: 'approved' as const }
const rejected = { outcome: 'rejected' as const }
const estimate = (quote?: FlowEstimate['quotes'][number], legacy = false): FlowEstimate => ({ legacy_quote: legacy, quotes: quote ? [quote] : [] })
const all = { canWrite: true, canQuote: true, undecided: false }

test('usulan tanpa penawaran meminta penawaran', () => {
  assert.equal(jobStage(proposal, estimate(), true), 'needs_quote')
  assert.equal(jobStep('needs_quote', all), 'quote')
})

test('penawaran terkirim menunggu keputusan pelanggan lalu mencatat keputusan', () => {
  const sent = estimate({ status: 'sent', lines: [{ decision: approved }, { decision: null }] })
  assert.equal(jobStage(proposal, sent, true), 'awaiting_customer')
  assert.equal(hasUndecidedLine(sent), true)
  assert.equal(jobStep('awaiting_customer', { ...all, undecided: true }), 'decision')
  assert.equal(jobStep('awaiting_customer', all), null)
})

test('semua baris ditolak membuka revisi penawaran', () => {
  const declined = estimate({ status: 'sent', lines: [{ decision: rejected }] })
  assert.equal(jobStage(proposal, declined, true), 'rejected')
  assert.equal(jobStep('rejected', all), 'revise')
  assert.equal(jobStage(proposal, estimate({ status: 'rejected', lines: [] }), true), 'rejected')
})

test('tanpa layanan estimasi atau penawaran lama tidak ada langkah penawaran', () => {
  assert.equal(jobStage(proposal, null, false), 'awaiting_customer')
  assert.equal(jobStage(proposal, estimate(undefined, true), true), 'awaiting_customer')
  assert.equal(jobStep('awaiting_customer', { ...all, undecided: hasUndecidedLine(null) }), null)
})

test('pekerjaan disetujui: pilih mekanik, mulai, selesaikan', () => {
  assert.equal(jobStage({ status: 'planned', startBlock: 'mechanic_required', mechanicsReady: false }, null, true), 'needs_mechanic')
  assert.equal(jobStage({ status: 'planned', startBlock: null, mechanicsReady: false }, null, true), 'ready')
  assert.equal(jobStep('ready', all), 'start')
  assert.equal(jobStage({ status: 'in_progress', startBlock: null, mechanicsReady: true }, null, true), 'in_progress')
  assert.equal(jobStage({ status: 'in_progress', startBlock: null, mechanicsReady: false }, null, true), 'needs_mechanic')
  assert.equal(jobStep('in_progress', all), 'complete')
  assert.equal(jobStage({ status: 'completed', startBlock: null, mechanicsReady: true }, null, true), 'completed')
  assert.equal(jobStep('completed', all), null)
})

test('tanpa izin tulis tidak ada langkah', () => {
  const readOnly = { canWrite: false, canQuote: false, undecided: true }
  for (const stage of ['needs_quote', 'awaiting_customer', 'rejected', 'needs_mechanic', 'ready', 'in_progress'] as const) {
    assert.equal(jobStep(stage, readOnly), null)
  }
})

test('tahap PKB diturunkan dari pekerjaan karena status server berhenti di Pengecekan', async () => {
  const { pkbPhase, hasOpenQuote } = await import('../../src/features/pkb/jobFlow.ts')
  assert.equal(pkbPhase('received', []), 'intake')
  assert.equal(pkbPhase('diagnosing', []), 'checking')
  assert.equal(pkbPhase('diagnosing', [{ status: 'planned', stage: 'needs_quote' }]), 'quote')
  assert.equal(pkbPhase('diagnosing', [{ status: 'planned', stage: 'awaiting_customer' }]), 'quote')
  assert.equal(pkbPhase('diagnosing', [{ status: 'planned', stage: 'ready' }, { status: 'planned', stage: 'needs_mechanic' }]), 'approved')
  const working = [{ status: 'in_progress' as const, stage: 'in_progress' as const }, { status: 'planned' as const, stage: 'needs_quote' as const }]
  assert.equal(pkbPhase('diagnosing', working), 'work')
  assert.equal(hasOpenQuote(working), true)
  assert.equal(pkbPhase('diagnosing', [{ status: 'completed', stage: 'completed' }]), 'done')
  assert.equal(pkbPhase('completed', [{ status: 'planned', stage: 'ready' }]), 'done')
  assert.equal(hasOpenQuote([{ status: 'in_progress', stage: 'in_progress' }]), false)
})

test('pekerjaan yang ditolak tidak menahan pekerjaan lain sampai tagihan', async () => {
  const { pkbPhase, hasOpenQuote } = await import('../../src/features/pkb/jobFlow.ts')
  const declined = { status: 'planned' as const, stage: 'rejected' as const }
  assert.equal(pkbPhase('in_progress', [{ status: 'completed', stage: 'completed' }, declined]), 'done')
  assert.equal(pkbPhase('approved', [{ status: 'planned', stage: 'ready' }, declined]), 'approved')
  assert.equal(pkbPhase('approved', [declined]), 'quote')
  assert.equal(hasOpenQuote([{ status: 'completed', stage: 'completed' }, declined]), false)
})

test('gerbang ACC: jawaban pelanggan dicatat hanya setelah Owner setuju atau mode tanpa ACC menyala', () => {
  const gate = (required: boolean, can_decide: boolean, latest: 'pending' | 'approved' | 'returned' | null, unsubmitted = 0) =>
    reviewGate({ required, can_decide, reviews: latest ? [{ status: latest }] : [], unsubmitted: Array(unsubmitted).fill('x') })
  assert.equal(gate(false, false, null, 1), 'submit')
  assert.equal(gate(true, true, 'approved', 1), 'submit')
  assert.equal(gate(false, false, 'pending'), 'wait')
  assert.equal(gate(false, true, 'pending'), 'decide')
  assert.equal(gate(false, false, 'returned'), 'returned')
  assert.equal(gate(true, false, null), 'wait')
  assert.equal(gate(true, false, 'approved'), null)
  assert.equal(gate(false, true, null, 1), null)
  assert.equal(reviewGate(null), null)
})
