import assert from 'node:assert/strict'
import { test } from 'node:test'
import { centsValue, computeDiscount, lineDiscountPayload, percentOf, toCents } from '../../src/features/pkb/discountMath.ts'

test('konversi sen', () => {
  assert.equal(toCents('150000'), 15000000n)
  assert.equal(toCents('150000.5'), 15000050n)
  assert.equal(toCents('1.000'), 100n)
  assert.equal(centsValue(1234550n), '12345.50')
  assert.equal(centsValue(5n), '0.05')
})

test('persen dibulatkan setengah ke atas seperti PostgreSQL', () => {
  assert.equal(percentOf(26000000n, '10'), 2600000n)
  assert.equal(percentOf(333n, '50'), 167n)
  assert.equal(percentOf(100n, '100.01'), null)
  assert.equal(percentOf(100n, '1.234'), null)
})

test('diskon item lalu persen dari sisa (skenario uji SQL 048 langkah 10)', () => {
  const lines = [{ id: 'jasa', amount: 10000000n }, { id: 'oli', amount: 10000000n }, { id: 'rem', amount: 7000000n }]
  const result = computeDiscount(27000000n, lines, { oli: '10000' }, 'percent', '10')
  assert.deepEqual([result.lineTotal, result.order, result.grand, result.error], [1000000n, 2600000n, 23400000n, null])
  assert.deepEqual(lineDiscountPayload(lines, { oli: '10000', jasa: '0', rem: '' }), [{ line_id: 'oli', amount: '10000.00' }])
})

test('diskon item atau total berlebih ditolak', () => {
  const lines = [{ id: 'a', amount: 5000000n }]
  const tooMuch = computeDiscount(5000000n, lines, { a: '50000.01' }, 'none', '')
  assert.deepEqual(tooMuch.invalidLines, ['a'])
  assert.match(tooMuch.error ?? '', /melebihi nilai item/)
  assert.match(computeDiscount(5000000n, lines, { a: '10000' }, 'amount', '40000.01').error ?? '', /melebihi sisa/)
  assert.equal(computeDiscount(5000000n, lines, { a: '10000' }, 'amount', '40000').grand, 0n)
  assert.match(computeDiscount(5000000n, lines, {}, 'percent', '').error ?? '', /persentase/)
})
