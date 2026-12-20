import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const customer = { id: '01600000-0000-4000-a000-000000000011', name: 'Pelanggan QA', phone: null,
  whatsapp_phone: null, address: null, is_active: true }
const firstVehicle = { vehicle_id: '01600000-0000-4000-a000-000000000021', plate: 'B 1601 QA', brand: 'Kia', model: 'Rio' }
const otherVehicle = { ...firstVehicle, vehicle_id: '01600000-0000-4000-a000-000000000022', plate: 'B 1602 QA' }
const id = '01600000-0000-4000-a000-000000000041'
const summary = { id, order_number: 'PKB-K7Z4P8D3', status: 'received', handover_requested: false,
  checked_in_at: '2026-11-23T02:30:00+00:00', customer: customer.name, plate: firstVehicle.plate, vehicle: 'Kia Rio' }
const created = { pkb_id: id, order_number: summary.order_number, status: summary.status }

function emptyWorkflow(rpc: string, legacy = false) {
  if (rpc === 'djm_list_service_jobs') return { status: 200, json: {
    pkb_id: id, can_write: true, items: [], eligible_mechanics: [], has_more: false,
  } }
  if (rpc === 'djm_get_service_job') return { status: 200, json: { pkb_id: id, inspections: [], has_more: false } }
  if (rpc === 'djm_get_workshop_context') return { status: 200, json: { pkb_id: id, inspection: null, custody: null,
    custody_history: [], custody_has_more: false, legacy_handover: null, mechanics: legacy ? [{
      id: '01600000-0000-4000-a000-000000000061', name: 'Mekanik Historis', phone: null, specialization: null, active: true, tasks: [],
    }] : [],
  } }
}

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

  test('Admin membuat PKB tanpa pilihan mekanik atau titipan dan membuka Detail Servis dari UUID hasil simpan', async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.setFixedTime(new Date(summary.checked_in_at))
    const requests: Record<string, unknown>[] = []
    let mechanicReads = 0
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
      mechanics() {
        mechanicReads += 1
        return { status: 200, json: { items: [], total: 0 } }
      },
      async pkb(rpc, args, account) {
        expect(account.role).toBe('admin')
        const workflow = emptyWorkflow(rpc)
        if (workflow) return workflow
        if (rpc === 'djm_create_service_order') {
          expect(args).toMatchObject({ p_customer_id: customer.id, p_vehicle_id: firstVehicle.vehicle_id,
            p_odometer_km: 42000, p_complaint: 'Bunyi roda', p_note: 'Dongkrak dititipkan',
            p_handover_requested: false, p_mechanic_ids: [] })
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
            customer_id: customer.id, created_by_name: 'Admin Uji', entrusted_items: [], mechanics: [],
            mechanic_ids: [], assignment_version: 1 } }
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
    await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
    await page.getByLabel('Kilometer masuk').fill('42000')
    await page.getByLabel('Keluhan pelanggan').fill('Bunyi roda')
    await page.getByLabel('Catatan tambahan').fill('Dongkrak dititipkan')
    await expect(page.getByLabel('Kendaraan dititipkan')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Penugasan' })).toHaveCount(0)
    const form = page.getByRole('form', { name: 'Form Buat PKB' })
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    }
    expect(requests).toHaveLength(0)
    await expect(page.getByRole('button', { name: 'Simpan PKB' })).toBeEnabled()
    await page.getByRole('button', { name: 'Simpan PKB' }).click()
    try {
      await expect.poll(() => requests.length).toBe(1)
      await expect(page.getByRole('button', { name: 'Menyimpan PKB…' })).toBeDisabled()
      await form.evaluate((node) => (node as HTMLFormElement).requestSubmit())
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
    const intake = page.getByRole('region', { name: 'Informasi kendaraan masuk' })
    await expect(intake.getByText('Dongkrak dititipkan')).toBeVisible()
    await expect(intake.getByText('Kendaraan dititipkan', { exact: true })).toHaveCount(0)
    await expect(intake.getByText('Permintaan titipan kendaraan')).toHaveCount(0)
    if (process.env.VITE_DJM_SERVICE_JOBS_API === 'true') {
      const stage = page.getByRole('region', { name: 'Langkah Berikutnya' })
      await expect(stage.getByRole('button', { name: 'Catat Pengecekan' })).toBeEnabled()
      await stage.getByText('Lainnya', { exact: true }).click()
      await expect(stage.getByRole('button', { name: 'Tambah Rekomendasi' })).toBeEnabled()
    }
    await expect(customerCard.getByText('WA +6281223000012')).toBeVisible()
    await page.getByRole('link', { name: 'Kembali ke Servis' }).click()
    await page.getByRole('link', { name: `Buka ${summary.order_number}` }).click()
    await page.reload()
    await expect(page.getByRole('heading', { name: summary.order_number })).toBeVisible()
    expect(requests).toHaveLength(2)
    expect(mechanicReads).toBe(0)
  })

  test('detail PKB historis mempertahankan permintaan titipan dan daftar barang', async ({ page, context }) => {
    await stubSupabase(context, {
      pkb(rpc, args) {
        const workflow = emptyWorkflow(rpc, true)
        if (workflow) return workflow
        expect(rpc).toBe('djm_get_service_order')
        expect(args.p_pkb_id).toBe(id)
        return { status: 200, json: { ...summary, handover_requested: true, odometer_km: null, complaint: '',
          note: 'Hubungi pelanggan', created_by_name: 'Admin Uji', entrusted_items: ['Dongkrak', 'Kunci roda'],
          mechanics: ['Mekanik Historis'] } }
      },
    })
    await login(page, accounts.admin, `/servis/${id}`)
    const intake = page.getByRole('region', { name: 'Informasi kendaraan masuk' })
    await expect(intake.getByText('Permintaan titipan kendaraan')).toBeVisible()
    await expect(intake.getByText('Tercatat saat penerimaan')).toBeVisible()
    await expect(intake.getByText('Dongkrak Kunci roda')).toBeVisible()
    if (process.env.VITE_DJM_SERVICE_JOBS_API === 'true') {
      await page.getByRole('region', { name: 'Riwayat' }).getByText('Mekanik Terlibat', { exact: true }).click()
    }
    await expect(page.getByRole('list', { name: 'Mekanik terlibat' }).getByText('Mekanik Historis')).toBeVisible()
  })

  test('Owner mempertahankan draft dan memilih ulang kendaraan setelah konflik ownership', async ({ page, context }) => {
    const requests: Record<string, unknown>[] = []
    await stubSupabase(context, {
      customer: () => ({ status: 200, json: { items: [customer] } }),
      vehicles: () => ({ status: 200, json: requests.length ? [otherVehicle] : [firstVehicle] }),
      vehicleRegistry: vehicleDetail,
      pkb(rpc, args, account) {
        expect(account.role).toBe('owner')
        const workflow = emptyWorkflow(rpc)
        if (workflow) return workflow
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
    await expect(page.getByRole('button', { name: 'Lanjut ke Data Masuk' })).toBeDisabled()
    await expect(save).toBeHidden()
    expect(requests).toHaveLength(0)
    await chooseCustomerAndVehicle(page)
    await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
    await page.getByLabel('Keluhan pelanggan').fill('Keluhan tetap ada')
    await save.click()
    await expect(page.getByRole('alert')).toContainText('Pilih kembali kendaraan')
    await expect(page.locator('textarea[name="complaint"]')).toHaveValue('Keluhan tetap ada')
    await expect(page.getByRole('radio', { name: /B 1601 QA/ })).toHaveCount(0)
    await page.getByRole('radio', { name: /B 1602 QA/ }).check()
    await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
    await save.click()
    await expect(page.getByRole('heading', { name: summary.order_number })).toBeVisible()
  })
})
