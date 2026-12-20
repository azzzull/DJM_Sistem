import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteSheet } from '../../src/features/pkb/quoteSheet.ts'

const line = (label: string, qty: string, price: string, amount: string) => ({
  id: label, kind: 'part', reference_id: label, label, qty, unit: 'pcs', price, amount,
  sku: null, brand: null, part_number: null, verified_fit: true, decision: null, stock: null,
})
const job = (description: string, status: string, lines: ReturnType<typeof line>[]) => ({
  id: description, description, status: 'planned', version: 1, work_approved: false, legacy_quote: false, mechanics: [], issues: [],
  quotes: [{ id: description, version: 1, status, sent_at: '2026-11-25T01:00:00Z', channel: 'whatsapp', configuration_id: null, total: '0', lines }],
})

test('total keseluruhan menjumlahkan baris penawaran terbaru tanpa penawaran yang digantikan', () => {
  const sheet = quoteSheet({ number: 'PKB-1', customer: 'Budi', plate: 'B 1 A', vehicle: 'Kia' } as never, [
    job('Ganti oli', 'sent', [line('Oli', '4.000', '100000.00', '400000.00'), line('Filter', '1.000', '50000.50', '50000.50')]),
    job('Ganti rem', 'sent', [line('Kampas', '2.000', '125000.00', '250000.00')]),
    job('Lama', 'superseded', [line('X', '1', '999', '999')]),
  ] as never)
  assert.equal(sheet.sections.length, 2)
  assert.equal(sheet.sections[0]!.subtotal, 45000050n)
  assert.equal(sheet.total, 70000050n)
})

test('dokumen pelanggan hanya memuat nama item dan harga, tanpa asal harga atau alasan custom', () => {
  const custom = { ...line('Jasa Service', '1.000', '350000.00', '350000.00'), brand: 'Merek X', part_number: 'PN-1',
    price_source: 'OWNER_CUSTOM', price_reason: 'Pelanggan lama' }
  const sheet = quoteSheet({ number: 'PKB-2', customer: 'Budi', plate: 'B 1 A', vehicle: 'Kia' } as never,
    [job('Servis', 'sent', [custom as never])] as never)
  const serialized = JSON.stringify(sheet, (_, value) => typeof value === 'bigint' ? value.toString() : value)
  assert.equal(sheet.sections[0]!.lines[0]!.label, 'Jasa Service')
  for (const secret of ['OWNER_CUSTOM', 'Pelanggan lama', 'Merek X', 'PN-1']) assert.equal(serialized.includes(secret), false)
})
