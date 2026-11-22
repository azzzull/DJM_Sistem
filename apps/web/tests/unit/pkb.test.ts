import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelsForBrand, selectBrand, selectCustomer, selectModel, selectVehicle } from '../../src/features/pkb/selection.ts'
import type { Brand, PkbSelection, Vehicle } from '../../src/features/pkb/selection.ts'
import { candidatesAreClear, emptyVehicleDraft, validateVehicleDraft } from '../../src/features/pkb/vehicleRegistration.ts'
import type { VehicleCandidate } from '../../src/features/pkb/vehicleRegistration.ts'
import { customerPrefill, normalizeCustomerPhone, validateCustomer } from '../../src/features/pkb/contextualApi.ts'

const customerA = { id: 'a', name: 'Pelanggan A' }
const customerB = { id: 'b', name: 'Pelanggan B' }
const vehicle: Vehicle = { id: 'vehicle-a', brand: 'Hyundai', model: 'Trajet', plate: null }
const catalog: Brand[] = [
  { id: 'hyundai', name: 'Hyundai', models: [{ id: 'trajet', name: 'Trajet' }] },
  { id: 'kia', name: 'Kia', models: [{ id: 'rio', name: 'Rio' }] },
]

test('perubahan pelanggan mereset kendaraan dan menolak pilihan lama', () => {
  const initial: PkbSelection = { customer: customerA, vehicleId: '' }
  const selected = selectVehicle(initial, customerA.id, [vehicle], vehicle.id)
  assert.equal(selected.vehicleId, vehicle.id)
  const changed = selectCustomer(selected, customerB)
  assert.deepEqual(changed, { customer: customerB, vehicleId: '' })
  assert.equal(selectVehicle(changed, customerA.id, [vehicle], vehicle.id), changed)
  assert.equal(selectVehicle(changed, customerB.id, [], vehicle.id), changed)
  assert.equal(selectCustomer(selected, customerA).vehicleId, vehicle.id)
})

test('perubahan merek mengosongkan model dan hanya menerima model merek aktif', () => {
  const hyundai = selectBrand(catalog, 'hyundai')
  const selected = selectModel(hyundai, catalog, 'trajet')
  assert.equal(selected.modelId, 'trajet')
  const kia = selectBrand(catalog, 'kia')
  assert.equal(kia.modelId, '')
  assert.deepEqual(modelsForBrand(catalog, kia.brandId).map(({ id }) => id), ['rio'])
  assert.equal(selectModel(kia, catalog, selected.modelId).modelId, '')
  assert.equal(selectModel(kia, catalog, 'rio').modelId, 'rio')
  assert.deepEqual(selectBrand(catalog, 'unknown'), { brandId: '', modelId: '' })
})

test('registrasi memerlukan merek dan satu identitas bermakna; model dapat kosong', () => {
  assert.deepEqual(Object.keys(validateVehicleDraft(emptyVehicleDraft, catalog).errors), ['brandId', 'identity'])
  const oldChassis = validateVehicleDraft({ ...emptyVehicleDraft, brandId: 'hyundai', chassis: ' ab-123 ' }, catalog)
  assert.equal(oldChassis.valid, true)
  assert.deepEqual(oldChassis.identity, { plate: null, chassis: 'AB123', engine: null })
  assert.equal(validateVehicleDraft({ ...emptyVehicleDraft, brandId: 'kia', plate: ' B 1 QA ' }, catalog).valid, true)
  assert.equal(validateVehicleDraft({ ...emptyVehicleDraft, brandId: 'kia', engine: ' 000-1 ' }, catalog).valid, true)
  assert.equal(validateVehicleDraft({ ...emptyVehicleDraft, brandId: 'kia', plate: ' - ' }, catalog).valid, false)
})

test('menolak model beda merek, karakter identitas, tahun, dan warna tidak valid', () => {
  const draft = { ...emptyVehicleDraft, brandId: 'kia', modelId: 'trajet', plate: 'B @1', year: '1899', color: 'x'.repeat(61) }
  assert.deepEqual(Object.keys(validateVehicleDraft(draft, catalog).errors).sort(), ['color', 'modelId', 'plate', 'year'])
  const valid = { ...emptyVehicleDraft, brandId: 'kia', modelId: 'rio', plate: 'B-1', year: '2200', color: ' putih ' }
  assert.equal(validateVehicleDraft(valid, catalog).valid, true)
  assert.equal(validateVehicleDraft({ ...valid, year: '20.5' }, catalog).valid, false)
})

test('prefill pelanggan membedakan nama dan telepon, validasi tidak menyamakan nama dengan duplikat', () => {
  const phone = customerPrefill('+62 812-345')
  assert.equal(phone.phone, '+62 812-345')
  assert.ok(validateCustomer(phone).name)
  assert.equal(validateCustomer({ ...phone, name: 'Budi' }).name, undefined)
  assert.equal(customerPrefill('Budi').name, 'Budi')
})

test('menormalisasi nomor Indonesia dan mempertahankan nomor historis yang tidak diedit', () => {
  for (const value of ['0812 3456-7890', '+62 (812) 3456-7890', '6281234567890']) {
    assert.equal(normalizeCustomerPhone(value), '+6281234567890')
  }
  for (const value of ['+081234567890', '+1 81234567890', '0812', '0812 x 34567890']) {
    assert.equal(normalizeCustomerPhone(value), null)
  }
  const initial = { name: 'Budi', phone: '000123', whatsappPhone: '012', address: '', note: '' }
  assert.equal(validateCustomer({ ...initial, address: 'Jakarta' }, initial).phone, undefined)
  assert.ok(validateCustomer({ ...initial, whatsappPhone: '011' }, initial).whatsappPhone)
})

test('keputusan simpan gagal tertutup untuk hasil yang bertentangan, terpotong, atau tidak konsisten', () => {
  const plate: VehicleCandidate = {
    vehicleId: 'a', ownership: 'same_customer', isActive: true, matchedBy: ['plate'],
    plate: 'B 1', brand: null, model: null, chassisSuffix: null, engineSuffix: null, verifiedChassis: false, plateDiffers: false,
  }
  const clear = { items: [], hasMore: false, totalMatches: 0, classification: 'clear' } as const
  assert.equal(candidatesAreClear(clear), true)
  assert.equal(candidatesAreClear({ ...clear, hasMore: true }), false)
  assert.equal(candidatesAreClear({ ...clear, totalMatches: 21 }), false)
  assert.equal(candidatesAreClear({ ...clear, items: [plate] }), false)
  assert.equal(candidatesAreClear({ ...clear, classification: 'conflicting' }), false)
})
