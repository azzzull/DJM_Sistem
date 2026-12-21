import assert from 'node:assert/strict'
import { test } from 'node:test'
import { averagedCostCents, centsText, decimalCents, lineCents, periodRange, qtyMillis, qtyPayload } from '../../src/features/material-purchase/materialPurchaseMath.ts'

test('jumlah beli: koma/titik desimal, maksimal 3 angka, harus > 0', () => {
  assert.equal(qtyMillis('2'), 2000n)
  assert.equal(qtyMillis('1,5'), 1500n)
  assert.equal(qtyMillis(' 0.125 '), 125n)
  assert.equal(qtyMillis('0'), null)
  assert.equal(qtyMillis('1.2345'), null)
  assert.equal(qtyMillis('-1'), null)
  assert.equal(qtyPayload('1,5'), '1.5')
})

test('subtotal dibulatkan ke sen seperti kolom amount server', () => {
  assert.equal(lineCents(6000n, 6_000_000n), 36_000_000n)
  assert.equal(lineCents(1500n, 3333n), 5000n) // 1,5 × Rp. 33,33 = 49,995 → 50,00
  assert.equal(decimalCents('360000.00'), 36_000_000n)
  assert.equal(decimalCents('4.5'), 450n)
  assert.equal(centsText(36_000_050n), '360000.50')
})

test('modal rata-rata tertimbang sama dengan server', () => {
  // (4 × 50.000 + 6 × 60.000) ÷ 10 = 56.000
  assert.equal(averagedCostCents(4000n, 5_000_000n, 6000n, 6_000_000n), 5_600_000n)
  // Modal kosong atau stok habis → harga beli.
  assert.equal(averagedCostCents(10_000n, null, 5000n, 3_000_000n), 3_000_000n)
  assert.equal(averagedCostCents(0n, 5_000_000n, 1000n, 4_000_000n), 4_000_000n)
  // (1 × 100 + 2 × 101) ÷ 3 = 100,666… → 100,67
  assert.equal(averagedCostCents(1000n, 10_000n, 2000n, 10_100n), 10_067n)
})

test('periode laporan', () => {
  assert.deepEqual(periodRange('month', '2026-12-21'), ['2026-12-01', '2026-12-21'])
  assert.deepEqual(periodRange('last-month', '2026-12-21'), ['2026-11-01', '2026-11-30'])
  assert.deepEqual(periodRange('last-month', '2026-01-05'), ['2025-12-01', '2025-12-31'])
  assert.deepEqual(periodRange('7', '2026-12-21'), ['2026-12-15', '2026-12-21'])
  assert.deepEqual(periodRange('30', '2026-03-01'), ['2026-01-31', '2026-03-01'])
})
