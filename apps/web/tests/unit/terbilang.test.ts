import assert from 'node:assert/strict'
import test from 'node:test'
import { terbilang } from '../../src/features/cashier/terbilang.ts'

test('terbilang Rupiah untuk kwitansi dan nota', () => {
  assert.equal(terbilang(0n), 'Nol rupiah')
  assert.equal(terbilang(100n), 'Satu rupiah')
  assert.equal(terbilang(1100n), 'Sebelas rupiah')
  assert.equal(terbilang(1900n), 'Sembilan belas rupiah')
  assert.equal(terbilang(10000n), 'Seratus rupiah')
  assert.equal(terbilang(100000n), 'Seribu rupiah')
  assert.equal(terbilang(4050000n), 'Empat puluh ribu lima ratus rupiah')
  assert.equal(terbilang(15000000n), 'Seratus lima puluh ribu rupiah')
  assert.equal(terbilang(125050075n), 'Satu juta dua ratus lima puluh ribu lima ratus rupiah')
  assert.equal(terbilang(211100000000n), 'Dua miliar seratus sebelas juta rupiah')
})
