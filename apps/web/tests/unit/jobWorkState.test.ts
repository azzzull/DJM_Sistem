import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autoWorkState, effectiveWorkState } from '../../src/features/pkb/jobWorkState.ts'

const ordered = { sourcing: 'order' as const, ordered_at: '2026-12-21T01:00:00Z', state: 'authorized' }

test('barang inden yang dipesan dan belum datang menjadi Menunggu sparepart', () => {
  assert.deepEqual(autoWorkState({ undecidedQuote: true, nonStock: [ordered, { ...ordered, state: 'installed' }] }),
    { state: 'waiting_parts', note: '1 barang inden belum datang.' })
  assert.equal(autoWorkState({ undecidedQuote: false, nonStock: [{ ...ordered, ordered_at: null }] }), null)
})

test('penawaran tambahan yang belum diputuskan menjadi Menunggu konfirmasi pelanggan', () => {
  assert.equal(autoWorkState({ undecidedQuote: true, nonStock: [] })?.state, 'waiting_customer')
})

test('status manual diutamakan, kecuali Sedang dikerjakan', () => {
  const auto = autoWorkState({ undecidedQuote: true, nonStock: [] })
  assert.deepEqual(effectiveWorkState({ state: 'on_hold', note: 'Antre lift' }, auto),
    { state: 'on_hold', note: 'Antre lift', automatic: false })
  assert.equal(effectiveWorkState({ state: 'working', note: null }, auto).state, 'waiting_customer')
  assert.equal(effectiveWorkState({ state: 'working', note: null }, auto).automatic, true)
  assert.deepEqual(effectiveWorkState(undefined, null), { state: 'working', note: null, automatic: false })
})
