import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const customer = { id: '01600000-0000-4000-a000-000000000011', name: 'Pelanggan QA', phone: null,
  whatsapp_phone: null, address: null, is_active: true }
const firstVehicle = { vehicle_id: '01600000-0000-4000-a000-000000000021', plate: 'B 1601 QA', brand: 'Kia', model: 'Rio' }
const otherVehicle = { ...firstVehicle, vehicle_id: '01600000-0000-4000-a000-000000000022', plate: 'B 1602 QA' }
const id = '01600000-0000-4000-a000-000000000041'
const mechanics = ['P3 Mekanik A', 'P3 Mekanik B'].map((name, index) => ({
  mechanic_id: `01600000-0000-4000-a000-00000000003${index + 1}`, name, phone: null,
  specialization: null, is_active: true, row_version: 1,
}))
const summary = { id, order_number: 'PKB-K7Z4P8D3', status: 'received', handover_requested: true,
  checked_in_at: '2026-11-23T02:30:00+00:00', customer: customer.name, plate: firstVehicle.plate, vehicle: 'Kia Rio' }
const created = { pkb_id: id, order_number: summary.order_number, status: summary.status }

function vehicleDetail(rpc: string, args: Record<string, unknown>) {
  expect(rpc).toBe('djm_get_vehicle_detail')
  const vehicle = [firstVehicle, otherVehicle].find(({ vehicle_id }) => vehicle_id === args.p_vehicle_id)
  expect(vehicle).toBeDefined()
  return { status: 200, json: { ...vehicle, is_active: true, year: null, owner_name: customer.name,
    chassis_number: null, chassis_verified: false, engine_number: null, row_version: 1, brand_id: null, model_id: null,
    color: null, owner_since: null, last_odometer_km: null, plate_history: { items: [], total: 0 },
    engine_history: { items: [], total: 0 }, latest_oil_change: null, next_oil_reminder: null } }
}

async function chooseCustomerAndVehicle(page: Page) {
  await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill(customer.name)
  await page.getByRole('option', { name: /Pelanggan QA/ }).click()
  await page.getByRole('radio', { name: /B 1601 QA/ }).check()
}

test.describe('P3-01 dengan flag PKB aktif', () => {
  test.skip(process.env.VITE_DJM_PKB_API !== 'true', 'Aktifkan flag PKB hanya untuk skenario pengujian ini.')

  test('Admin mengulang penyimpanan yang belum terkonfirmasi dan membuka PKB dari daftar', async ({ page, context }) => {
    test.skip(process.env.VITE_DJM_MECHANIC_API !== 'true', 'Aktifkan flag mekanik untuk menguji pilihan mekanik.')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.setFixedTime(new Date(summary.checked_in_at))
    const requests: Record<string, unknown>[] = []
    let finishFirst = () => {}
    const holdFirst = new Promise<void>((resolve) => { finishFirst = resolve })
    const profile = { ...customer, phone: '+6281223000011', whatsapp_phone: '+6281223000012',
      address: 'Alamat Pelanggan QA', note: null, row_version: 1 }
    await stubSupabase(context, {
      customer(rpc, args) {
        if (rpc === 'djm_search_customers') return { status: 200, json: { items: [
          { id: customer.id, name: customer.name, phone: null },
        ] } }
        expect(rpc).toBe('djm_get_customer_detail')
        expect(args).toEqual({ p_customer_id: customer.id })
        return { status: 200, json: profile }
      },
      vehicles: () => ({ status: 200, json: [firstVehicle] }),
      vehicleRegistry: vehicleDetail,
      mechanics: () => ({ status: 200, json: { items: mechanics, total: mechanics.length } }),
      async pkb(rpc, args, account) {
        expect(account.role).toBe('admin')
        if (rpc === 'djm_create_service_order') {
          expect(args).toMatchObject({ p_customer_id: customer.id, p_vehicle_id: firstVehicle.vehicle_id,
            p_odometer_km: 42000, p_complaint: 'Bunyi roda', p_note: 'Dongkrak dititipkan',
            p_handover_requested: true, p_mechanic_ids: mechanics.map(({ mechanic_id }) => mechanic_id) })
          expect(new Date(String(args.p_checked_in_at)).toISOString()).toBe('2026-11-23T02:30:00.000Z')
          requests.push(args)
          if (requests.length === 1) {
            await holdFirst
            return { status: 503, json: { message: 'Respons transaksi tidak diterima' } }
          }
          expect(args).toEqual(requests[0])
          return { status: 200, json: created }
        }
        if (rpc === 'djm_get_service_order') {
          expect(args.p_pkb_id).toBe(id)
          return { status: 200, json: { ...summary, odometer_km: 42000, complaint: 'Bunyi roda', note: 'Dongkrak dititipkan',
            customer_id: customer.id, created_by_name: 'Admin Uji', entrusted_items: [], mechanics: mechanics.map(({ name }) => name),
            mechanic_ids: mechanics.map(({ mechanic_id }) => mechanic_id), assignment_version: 1 } }
        }
        return { status: 200, json: { items: [summary], total: 1 } }
      },
    })
    await login(page, accounts.admin, '/servis/baru')
    await chooseCustomerAndVehicle(page)
    const customerCard = page.locator('.customer-profile')
    await expect(customerCard.getByText('Tel. +6281223000011')).toBeVisible()
    await expect(customerCard.getByText('WA +6281223000012')).toBeVisible()
    await expect(customerCard.getByText(profile.address)).toBeVisible()
    await page.getByLabel('Kilometer masuk').fill('42000')
    await page.getByLabel('Keluhan pelanggan').fill('Bunyi roda')
    await page.getByLabel('Catatan tambahan').fill('Dongkrak dititipkan')
    await page.getByLabel('Kendaraan dititipkan').check()
    for (const { name } of mechanics) {
      const card = page.getByRole('checkbox', { name, exact: true })
      await card.check()
      await card.press('Enter')
    }
    expect(requests).toHaveLength(0)
    await expect(page.getByRole('button', { name: 'Simpan PKB' })).toBeEnabled()
    await page.getByRole('button', { name: 'Simpan PKB' }).click()
    try {
      await expect.poll(() => requests.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Menyimpan PKB…' })).toBeDisabled()
      await page.getByRole('form', { name: 'Form Buat PKB' }).evaluate((form) => (form as HTMLFormElement).requestSubmit())
      expect(requests).toHaveLength(1)
    } finally {
      finishFirst()
    }
    await expect(page.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
    await expect(page).toHaveURL('/servis/baru')
    await expect(page.locator('textarea[name="note"]')).toHaveValue('Dongkrak dititipkan')
    await page.getByRole('button', { name: 'Simpan PKB' }).click()
    await expect(page).toHaveURL(`/servis/${id}`)
    await expect(page.getByRole('heading', { name: summary.order_number })).toBeVisible()
    await expect(page.getByText('23 Nov 2026, 09:30 WIB')).toBeVisible()
    const assignments = page.getByRole('list', { name: 'Penugasan mekanik' })
    for (const { name } of mechanics) await expect(assignments.getByText(name, { exact: true })).toBeVisible()
    await expect(customerCard.getByText('WA +6281223000012')).toBeVisible()
    await page.getByRole('link', { name: 'Kembali ke Servis' }).click()
    await page.getByRole('link', { name: `Buka ${summary.order_number}` }).click()
    await page.reload()
    await expect(page.getByRole('heading', { name: summary.order_number })).toBeVisible()
    expect(requests).toHaveLength(2)
  })

  test('Owner mempertahankan draft dan memilih ulang kendaraan setelah konflik ownership', async ({ page, context }) => {
    const requests: Record<string, unknown>[] = []
    await stubSupabase(context, {
      customer: () => ({ status: 200, json: { items: [customer] } }),
      vehicles: () => ({ status: 200, json: requests.length ? [otherVehicle] : [firstVehicle] }),
      vehicleRegistry: vehicleDetail,
      pkb(rpc, args, account) {
        expect(account.role).toBe('owner')
        if (rpc === 'djm_get_service_order') return { status: 200, json: { ...summary, plate: otherVehicle.plate,
          odometer_km: null, complaint: 'Keluhan tetap ada', note: null, created_by_name: 'Owner Uji',
          entrusted_items: [], mechanics: [] } }
        requests.push(args)
        if (requests.length === 1) return { status: 409, json: { code: '23514', details: 'pkb_ownership_changed' } }
        expect(args).toMatchObject({ p_vehicle_id: otherVehicle.vehicle_id, p_complaint: 'Keluhan tetap ada', p_mechanic_ids: [] })
        expect(args.p_request_key).not.toBe(requests[0]?.p_request_key)
        return { status: 200, json: created }
      },
    })
    await login(page, accounts.owner, '/servis/baru')
    const save = page.getByRole('button', { name: 'Simpan PKB' })
    await save.click()
    await expect(page.getByRole('alert')).toContainText('Pilih pelanggan dan kendaraan')
    expect(requests).toHaveLength(0)
    await chooseCustomerAndVehicle(page)
    await page.getByLabel('Keluhan pelanggan').fill('Keluhan tetap ada')
    await save.click()
    await expect(page.getByRole('alert')).toContainText('Pilih kembali kendaraan')
    await expect(page.getByLabel('Keluhan pelanggan')).toHaveValue('Keluhan tetap ada')
    await expect(page.getByRole('radio', { name: /B 1601 QA/ })).toHaveCount(0)
    await page.getByRole('radio', { name: /B 1602 QA/ }).check()
    await save.click()
    await expect(page.getByRole('heading', { name: summary.order_number })).toBeVisible()
  })
})
