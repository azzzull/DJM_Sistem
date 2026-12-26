import { expect, test } from '@playwright/test'
import { accounts, login, openSection, stubSupabase } from './supabase-mock'

const id = '01900000-0000-4000-a000-000000000021'
const path = `/servis/${id}`
const order = { id, order_number: 'PKB-ABCD2345', checked_in_at: '2026-11-23T02:30:00Z',
  customer: 'Pelanggan Uji', plate: 'B 1901 QA', vehicle: 'Kia Rio', handover_requested: false }
function mechanic(mechanic_id: string, name: string, is_active: boolean) {
  return { mechanic_id, name, is_active, phone: null, specialization: null, row_version: 1 }
}
const old = mechanic('01900000-0000-4000-a000-000000000031', 'Mekanik Lama', false)
const b = mechanic('01900000-0000-4000-a000-000000000032', 'Mekanik B', true)
const c = mechanic('01900000-0000-4000-a000-000000000033', 'Mekanik C', true)
const mechanics = [old, b, c]

function detail(status = 'received', assigned: string[] = [], version = 1) {
  return { ...order, status, odometer_km: null, complaint: '', note: null, entrusted_items: [],
    created_by_name: 'Staf Uji', mechanics: assigned.map((id) => mechanics.find((item) => item.mechanic_id === id)?.name),
    mechanic_ids: assigned, assignment_version: version, mechanic_details: Object.fromEntries(mechanics
      .filter(({ mechanic_id }) => assigned.includes(mechanic_id)).map(({ mechanic_id, is_active }) => [mechanic_id,
        { is_active, phone: null, specialization: mechanic_id === old.mechanic_id ? 'Mesin' : null }])) }
}

test.describe('Detail PKB historis', () => {

  test('Detail Servis dari daftar membuka profil dengan UUID PKB dengan kartu mekanik historis', async ({ page, context }) => {
    const customerId = '01900000-0000-4000-a000-000000000011'
    const phone = '+6281223000011'
    const whatsapp = '+6281223000012'
    const address = `Jalan Pelanggan ${'P'.repeat(100)}`
    const assigned = [old.mechanic_id, b.mechanic_id]
    let contactMode: 'both' | 'telephone' | 'blank' = 'both'
    let vehicleRequests = 0
    await stubSupabase(context, {
      customer(rpc, args) {
        expect(rpc).toBe('djm_get_customer_detail')
        expect(args).toEqual({ p_customer_id: customerId })
        return { status: 200, json: { id: customerId, name: order.customer, phone: contactMode === 'blank' ? null : phone,
          whatsapp_phone: contactMode === 'both' ? whatsapp : null, address: contactMode === 'blank' ? null : address,
          is_active: true, note: null, row_version: 1 } }
      },
      vehicles(id) {
        vehicleRequests += 1
        expect(id).toBe(customerId)
        return { status: 200, json: [
          { vehicle_id: '01900000-0000-4000-a000-000000000061', plate: 'B 1991 QA', brand: 'Kia', model: 'Picanto' },
          { vehicle_id: '01900000-0000-4000-a000-000000000062', plate: 'B 1992 QA', brand: 'Hyundai', model: 'Trajet' },
        ] }
      },
      pkb(rpc, _args, account) {
        expect(account.role).toBe('admin')
        if (rpc === 'djm_list_pkb_scoped') return { status: 200, json: { items: [{ ...order, status: 'received' }], total: 1 } }
        if (rpc === 'djm_get_service_order') return { status: 200, json: { ...detail('received', assigned),
          customer_id: customerId } }
        if (rpc === 'djm_get_workshop_context') return { status: 200, json: { pkb_id: id, inspection: null, custody: null,
          custody_history: [], custody_has_more: false, legacy_handover: null, mechanics: [old, b].map((item) => ({
            id: item.mechanic_id, name: item.name, phone: null, specialization: item === old ? 'Mesin' : null,
            active: item.is_active, tasks: [] })) } }
        throw new Error('Detail historis hanya membaca data.')
      },
    })
    await login(page, accounts.admin, '/servis')
    await page.getByRole('link', { name: `Buka ${order.order_number}`, exact: true }).click()
    await expect(page).toHaveURL(path)
    await expect(page.getByRole('link', { name: 'Kembali ke Servis' })).toHaveAttribute('href', '/servis')
    const profile = page.getByRole('region', { name: 'Pelanggan', exact: true })
    const vehicle = page.getByRole('region', { name: 'Informasi kendaraan masuk' })
    await expect(profile.getByText(order.customer, { exact: true })).toBeVisible()
    await expect(profile.getByText(`WA ${whatsapp}`, { exact: true })).toBeVisible()
    await expect(profile.getByText(phone)).toHaveCount(0)
    await expect(profile.getByText(address, { exact: true })).toBeVisible()
    await expect(profile.locator('.avatar')).toHaveText('PU')
    await expect(profile.getByRole('img')).toHaveCount(0)
    await expect(profile.getByText(/kendaraan aktif/)).toHaveCount(0)
    await expect(vehicle.getByText(`${order.plate} · ${order.vehicle}`, { exact: true })).toBeVisible()
    await expect(vehicle.getByText(order.customer, { exact: true })).toHaveCount(0)
    await expect(vehicle.getByText('B 1991 QA', { exact: true })).toHaveCount(0)

    const history = page.getByRole('region', { name: 'Riwayat' })
    const openMechanics = async () => {
      await openSection(history)
      await history.getByText('Mekanik Terlibat', { exact: true }).click()
    }
    await openMechanics()
    const cards = page.getByRole('list', { name: 'Mekanik terlibat' })
    await expect(cards.getByRole('listitem')).toHaveCount(2)
    await expect(cards.getByRole('listitem').filter({ hasText: old.name })).toContainText('Mesin')
    await expect(cards.getByRole('listitem').filter({ hasText: old.name })).toContainText('Nonaktif')
    await expect(cards.getByText('Riwayat penugasan PKB', { exact: true })).toHaveCount(2)
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await profile.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    }

    await expect(cards.getByRole('button')).toHaveCount(0)

    contactMode = 'telephone'
    await page.reload()
    await expect(profile.getByText(`Tel. ${phone}`, { exact: true })).toBeVisible()
    await expect(profile.getByText(whatsapp)).toHaveCount(0)
    contactMode = 'blank'
    await page.reload()
    await expect(profile.getByText('Memuat profil pelanggan…')).toHaveCount(0)
    await expect(profile.getByText(/^(Tel\.|WA )/)).toHaveCount(0)
    await expect(profile.getByText(address)).toHaveCount(0)
    await openMechanics()
    await expect(cards.getByText(b.name, { exact: true })).toBeVisible()
    expect(vehicleRequests).toBe(0)
  })

  test('Staf nonaktif tidak melihat aksi pengelolaan PKB', async ({ page, context }) => {
    await stubSupabase(context)
    await login(page, accounts.inactive, path)
    await expect(page.getByRole('heading', { name: 'Akses ditolak' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Kelola Mekanik' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Catat Pengecekan' })).toHaveCount(0)
  })
})
