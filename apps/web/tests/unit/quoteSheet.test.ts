import assert from 'node:assert/strict'
import test from 'node:test'
import { flatBill, quoteDiscount, quoteSheet } from '../../src/features/pkb/quoteSheet.ts'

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
  ] as never, [])
  assert.deepEqual(sheet.sections.map(({ title, lines, total }) => [title, lines.length, total]), [['Sparepart', 3, 70000050n]])
  assert.equal(sheet.total, 70000050n)
})

test('dokumen pelanggan hanya memuat nama item dan harga, tanpa asal harga atau alasan custom', () => {
  const custom = { ...line('Jasa Service', '1.000', '350000.00', '350000.00'), brand: 'Merek X', part_number: 'PN-1',
    price_source: 'OWNER_CUSTOM', price_reason: 'Pelanggan lama' }
  const sheet = quoteSheet({ number: 'PKB-2', customer: 'Budi', plate: 'B 1 A', vehicle: 'Kia' } as never,
    [job('Servis', 'sent', [custom as never])] as never, [])
  const serialized = JSON.stringify(sheet, (_, value) => typeof value === 'bigint' ? value.toString() : value)
  assert.equal(sheet.sections[0]!.lines[0]!.label, 'Jasa Service')
  for (const secret of ['OWNER_CUSTOM', 'Pelanggan lama', 'Merek X', 'PN-1']) assert.equal(serialized.includes(secret), false)
})

test('PDF membuang item yang ditolak dan memotong diskon ACC Owner', () => {
  const pkb = { number: 'PKB-3', customer: 'Budi', plate: 'B 1 A', vehicle: 'Kia' } as never
  const review = (value: Partial<Record<string, unknown>>) => ({ status: 'approved', estimate_ids: ['Oli', 'Rem'], discount_type: 'percent',
    discount_value: '10.00', line_discounts: [{ line_id: 'Filter', amount: '10000.00' }], ...value }) as never
  const jobs = (outcome: 'approved' | 'rejected' | null) => [
    job('Oli', 'sent', [line('Oli mesin', '1.000', '300000.00', '300000.00'), line('Filter', '1.000', '60000.00', '60000.00')]),
    job('Rem', 'sent', [{ ...line('Kampas', '1.000', '250000.00', '250000.00'), decision: outcome && { outcome } } as never]),
  ] as never
  // Tanpa penolakan: sama dengan grand_total ACC Owner, (610.000 − 10.000) × 90%.
  const full = quoteSheet(pkb, jobs(null), [review({})])
  assert.deepEqual([full.subtotal, full.discount, full.total], [61000000n, { item: 1000000n, order: 6000000n }, 54000000n])
  const partial = quoteSheet(pkb, jobs('rejected'), [review({})])
  assert.deepEqual(partial.sections.map(({ lines }) => lines.map(({ label }) => label)), [['Oli mesin', 'Filter']])
  assert.equal(partial.total, 31500000n)
  assert.equal(quoteSheet(pkb, jobs('rejected'), [review({ discount_type: 'amount', discount_value: '999999.00' })]).total, 0n)
  // Pengajuan yang belum di-ACC atau versi penawaran lain tidak memotong apa pun.
  assert.equal(quoteSheet(pkb, jobs(null), [review({ status: 'returned' }), review({ estimate_ids: ['Lama'] })]).total, 61000000n)
})

test('diskon 10% untuk dua pekerjaan hanya tersisa di pekerjaan yang belum direvisi', () => {
  // ACC Owner atas 175.000 + 87.654,30; pekerjaan kedua lalu direvisi menjadi 50.000 tanpa ACC baru.
  const review = { status: 'approved', estimate_ids: ['q1', 'q2'], discount_type: 'percent', discount_value: '10.00', line_discounts: [] } as never
  const discount = quoteDiscount([{ id: 'a', quoteId: 'q1', amount: 17500000n }, { id: 'b', quoteId: 'q3', amount: 5000000n }], [review])
  assert.deepEqual(discount, { item: 0n, order: 1750000n })
})

test('borongan: nama jasa tanpa harga, satu harga keseluruhan jasa, total sama dengan ACC Owner', () => {
  const pkb = { number: 'PKB-4', customer: 'Budi', plate: 'B 1 A', vehicle: 'Kia' } as never
  const labor = (label: string, amount: string) => ({ ...line(label, '1.000', amount, amount), kind: 'labor' })
  const jobs = [job('Mesin', 'sent', [labor('Bongkar', '300000.00'), line('Oli', '1.000', '100000.00', '100000.00')]),
    job('Kaki', 'sent', [labor('Pasang', '200000.00')])] as never
  const review = { status: 'approved', labor_flat: true, estimate_ids: ['Mesin', 'Kaki'], discount_type: 'percent', discount_value: '10.00',
    line_discounts: [{ line_id: 'Bongkar', amount: '60000.00' }, { line_id: 'Pasang', amount: '40000.00' }, { line_id: 'Oli', amount: '5000.00' }] } as never
  const sheet = quoteSheet(pkb, jobs, [review])
  assert.deepEqual(sheet.sections.map(({ title, lines, total }) => [title, lines.map(({ label, priced }) => [label, priced]), total]),
    [['Jasa', [['Bongkar', false], ['Pasang', false]], 40000000n], ['Sparepart', [['Oli', true]], 10000000n]])
  // 500.000 − 100.000 = 400.000 jasa; + oli 100.000 − 5.000, lalu diskon 10%.
  assert.deepEqual([sheet.subtotal, sheet.discount, sheet.total], [50000000n, { item: 500000n, order: 4950000n }, 44550000n])
  assert.equal(quoteSheet(pkb, jobs, [{ ...(review as object), labor_flat: false } as never]).total, sheet.total)

  const lines = [{ kind: 'labor', amount: '300000.00', discount: '100000.00' }, { kind: 'part', amount: '100000.00', discount: '5000.00' }] as never
  const flat = flatBill({ lines, labor_flat: true })
  assert.deepEqual([flat.labor.length, flat.others.length, flat.cut, flat.net], [1, 1, 10000000n, 20000000n])
  assert.deepEqual([flatBill({ lines, labor_flat: false }).cut, flatBill({ lines, labor_flat: false }).labor.length], [0n, 0])
})

test('jasa bukan borongan: setiap jasa ditulis dengan harganya sendiri', () => {
  const labor = (label: string, amount: string) => ({ ...line(label, '1.000', amount, amount), kind: 'labor' })
  const sheet = quoteSheet({ number: 'PKB-5', customer: 'Budi', plate: 'B 1 A', vehicle: 'Kia' } as never,
    [job('Servis', 'sent', [labor('Jasa oli', '70000.00') as never, labor('Jasa rem', '50000.00') as never])] as never, [])
  assert.deepEqual(sheet.sections.map(({ title, lines, total }) => [title, lines.map(({ priced, amount }) => [priced, amount]), total]),
    [['Jasa', [[true, 7000000n], [true, 5000000n]], 12000000n]])
})
