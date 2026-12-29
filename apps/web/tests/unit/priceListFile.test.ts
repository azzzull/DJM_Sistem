import assert from 'node:assert/strict'
import test from 'node:test'
import { findHeaderRow, guessHeaderRow, headerKey, readRows } from '../../src/features/price-list/priceListFile.ts'

const columns = { part: ['PART NO'], name: ['PART NAME'], price: ['HET TERMASUK PPN'], category: ['PRODUCT'], references: ['PART REFF', 'BEFORE PART'], fitment: [] }
const data = [
  ['PT Contoh', null], [null],
  ['No.', 'PART NO.', 'PART NAME', 'HET 01 Nov 2026 (Termasuk PPN)', 'BEFORE PART', 'PART REFF.', 'PRODUCT', 'OH 10.12.2026'],
  [1, '00123', 'BUSI', 978000, null, 'R1', 'IGNITION', 8],
  [2, 456, 'BELT', 12.5, 'B1', 'R2', null, 0],
  [null], [3, 'X1', 'TANPA HARGA', null], [4, 'X2', 'BAUT', 'abc'],
  [null], ['04.03.2026', null], ['Total', 'Items', 4],
]

test('judul berisi tanggal tetap dikenali di file berikutnya', () => {
  assert.equal(headerKey('HET 01 Nov 2026 (Termasuk PPN)'), headerKey('HET 15 Mei 2027 (Termasuk PPN)'))
  assert.equal(headerKey('R Price _260304'), 'R PRICE')
  assert.equal(findHeaderRow(data, columns), 2)
  assert.equal(findHeaderRow(data, { ...columns, price: ['HARGA'] }), -1)
  assert.equal(guessHeaderRow(data), 2)
  // Dua kolom harga yang hanya berbeda tanggal tidak boleh ditebak.
  assert.equal(findHeaderRow([[...data[2]!, 'HET 01 Des 2026 (Termasuk PPN)']], columns), -1)
})

test('part number tetap teks, angka ditandai, kaki tabel dibuang, kolom stok tidak ikut', () => {
  const rows = readRows({ sheet: 'MANDO', data }, 2, columns)
  assert.deepEqual(rows.map(({ row, part, part_is_number }) => [row, part, part_is_number]),
    [[4, '00123', false], [5, '456', true], [7, 'X1', false], [8, 'X2', false]])
  assert.deepEqual(rows[1], { row: 5, part: '456', part_is_number: true, name: 'BELT', price: '12.5', category: null, references: 'R2, B1', fitment: null })
})
