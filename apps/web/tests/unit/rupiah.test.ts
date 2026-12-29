import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatRupiah, formatRupiahCents, formatRupiahDraft, formatRupiahInput, minimumSellingCents, parseRupiahInput, rupiahInputCents } from '../../src/shared/rupiah.ts'

test('tampilan Rupiah memakai awalan, titik ribuan, dan koma bila ada pecahan', () => {
  assert.equal(formatRupiah(350_000), 'Rp. 350.000')
  assert.equal(formatRupiah(1_000), 'Rp. 1.000')
  assert.equal(formatRupiah(0), 'Rp. 0')
  assert.equal(formatRupiah(350_000.5), 'Rp. 350.000,5')
  assert.equal(formatRupiah(-350_000), '-Rp. 350.000')
  assert.equal(formatRupiahCents(-25n), '-Rp. 0,25')
})

test('input Rupiah menerima angka atau nominal Indonesia dan hanya mengirim desimal kanonis', () => {
  assert.equal(parseRupiahInput('350000'), '350000')
  assert.equal(parseRupiahInput('Rp. 350.000'), '350000')
  assert.equal(parseRupiahInput('Rp. 350.000,50'), '350000.50')
  assert.equal(parseRupiahInput('350000.50'), '350000.50')
  assert.equal(parseRupiahInput('350.000'), '350000')
  assert.equal(formatRupiahInput('350000,50'), '350.000,5')
  assert.equal(formatRupiahInput('350000,00'), '350.000')
  assert.equal(parseRupiahInput('35.00.000'), null)
  assert.equal(parseRupiahInput('1,000'), '1000')
  assert.equal(parseRupiahInput('1,000.50'), '1000.50')
  assert.equal(parseRupiahInput('1,00,0'), null)
  assert.equal(parseRupiahInput('1e4'), null)
  assert.equal(parseRupiahInput(''), null)
})

test('input aktif mengelompokkan digit sambil menyimpan pecahan dan presisi', () => {
  assert.equal(formatRupiahDraft('50000'), '50.000')
  assert.equal(formatRupiahDraft('5000'), '5.000')
  assert.equal(formatRupiahDraft('5000.'), '5.000,')
  assert.equal(formatRupiahDraft('5000.50'), '5.000,50')
  assert.equal(formatRupiahDraft('9999999999999999.99'), '9.999.999.999.999.999,99')
  assert.equal(parseRupiahInput('9,999,999,999,999,999.99'), '9999999999999999.99')
})

test('maksimum kontrak harga dipertahankan persis saat dipakai untuk laba', () => {
  const amount = rupiahInputCents('9.999.999.999.999.999,99')
  assert.equal(amount, 999_999_999_999_999_999n)
  assert.equal(formatRupiahCents(amount! - 25n), 'Rp. 9.999.999.999.999.999,74')
  assert.equal(parseRupiahInput('99.999.999.999.999.999'), null)
})

test('harga jual minimal non-stok adalah modal x 1,2 dibulatkan ke atas', () => {
  assert.equal(minimumSellingCents('15000'), 1_800_000n)
  assert.equal(minimumSellingCents('10000.01'), 1_200_002n)
  assert.equal(minimumSellingCents('0'), 0n)
  assert.equal(minimumSellingCents(null), null)
})
