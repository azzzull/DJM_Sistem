import assert from 'node:assert/strict'
import test from 'node:test'
import { parseUniversalIds } from '../../src/features/inventory-master/universalIds.ts'

test('daftar sparepart universal menerima array UUID dan menolak data lain', () => {
  const id = '00000000-0000-0000-0000-0000000000c1'
  assert.deepEqual(parseUniversalIds([id]), [id])
  assert.deepEqual(parseUniversalIds([]), [])
  assert.throws(() => parseUniversalIds(null))
  assert.throws(() => parseUniversalIds({ id }))
  assert.throws(() => parseUniversalIds(['bukan-uuid']))
  assert.throws(() => parseUniversalIds([1]))
})
