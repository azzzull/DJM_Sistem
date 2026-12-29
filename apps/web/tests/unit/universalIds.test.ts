import assert from 'node:assert/strict'
import test from 'node:test'
import { parseBrandWide, parseUniversalIds } from '../../src/features/inventory-master/universalIds.ts'

test('daftar sparepart universal menerima array UUID dan menolak data lain', () => {
  const id = '00000000-0000-0000-0000-0000000000c1'
  assert.deepEqual(parseUniversalIds([id]), [id])
  assert.deepEqual(parseUniversalIds([]), [])
  assert.throws(() => parseUniversalIds(null))
  assert.throws(() => parseUniversalIds({ id }))
  assert.throws(() => parseUniversalIds(['bukan-uuid']))
  assert.throws(() => parseUniversalIds([1]))
})

test('sparepart semua model menyimpan merek mobilnya dan menolak data lain', () => {
  const id = '00000000-0000-0000-0000-0000000000c1'
  assert.deepEqual(parseBrandWide([{ id, brand_id: id, brand: 'Hyundai' }]).get(id), { brandId: id, brand: 'Hyundai' })
  assert.equal(parseBrandWide([]).size, 0)
  for (const bad of [null, [null], [{ id, brand_id: 'x', brand: 'Hyundai' }], [{ id, brand_id: id }]]) assert.throws(() => parseBrandWide(bad))
})
