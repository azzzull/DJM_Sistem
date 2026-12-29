import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectionSheet, kilometerText } from '../../src/features/pkb/inspectionSheet.ts'
import type { WorkshopPlan } from '../../src/features/pkb/workshopPlanApi.ts'

const pkb = { number: 'PKB-1', customer: 'Budi', plate: 'B 1 AA', vehicle: 'Avanza', customerPhone: '0812', odometerKm: 45200 }
const base = { recordId: 'r1', source: 'inspection' as const, recordedAt: '2026-12-21T02:00:00Z', summary: 'Mobil limbung.' }
const plans: WorkshopPlan[] = [
  { ...base, jobId: 'j1', finding: 'Tie rod oblak', service: { id: 's1', code: 'JAS-1', name: 'Perbaikan kaki-kaki', category: null },
    parts: [{ sparepartId: 'p1', sku: 'SKU-1', name: 'Tie rod - 555', unit: 'pcs', qty: '2.000' },
      { sparepartId: null, sku: null, name: 'Bushing arm', unit: null, qty: '1.500' }] },
  { ...base, jobId: 'j2', finding: null, service: { id: 's2', code: null, name: 'Ganti oli', category: null }, parts: [] },
  { ...base, jobId: 'j3', recordId: 'r2', source: 'direct_request', finding: null, summary: null,
    service: { id: 's3', code: null, name: 'Cuci', category: null }, parts: [] },
]
const records = [
  { id: 'r1', source: 'inspection', occurredAt: base.recordedAt, mechanics: [{ name: 'Joko' }, { name: 'Andi' }], photos: ['f1', 'f2'] },
  { id: 'r2', source: 'direct_request', occurredAt: base.recordedAt, mechanics: [], photos: [] },
]

test('PDF Hasil Pemeriksaan hanya memuat rekomendasi pengecekan, tanpa harga, dengan komponen bebas', () => {
  const sheet = inspectionSheet(pkb, plans, records)
  assert.equal(sheet.groups.length, 2)
  assert.deepEqual(sheet.groups[0], { service: 'Perbaikan kaki-kaki', finding: 'Tie rod oblak', parts: [
    { name: 'Tie rod - 555', code: 'SKU-1', qty: '2 pcs' }, { name: 'Bushing arm', code: '-', qty: '1,5' }] })
  assert.deepEqual([sheet.phone, kilometerText(sheet.odometerKm), kilometerText(null)], ['0812', '45.200 km', 'Belum tercatat'])
  assert.deepEqual(sheet.mechanics, ['Joko', 'Andi'])
  assert.deepEqual(sheet.photoIds, ['f1', 'f2'])
  assert.equal(sheet.summary, 'Mobil limbung.')
  assert.ok(!JSON.stringify(sheet).includes('price'))
})
