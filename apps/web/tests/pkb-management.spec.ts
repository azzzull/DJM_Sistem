import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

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

function activeMechanics(args: Record<string, unknown>) {
  expect(args).toEqual({ p_query: '', p_status: 'active', p_offset: 0, p_limit: 50 })
  const items = mechanics.filter((item) => item.is_active)
  return { status: 200, json: { items, total: items.length } }
}

async function pick(page: Page, name: string) {
  await page.getByRole('checkbox', { name, exact: true }).check()
}

test.describe('P3-02B Detail PKB', () => {
  test.skip(process.env.VITE_DJM_PKB_API !== 'true' || process.env.VITE_DJM_MECHANIC_API !== 'true', 'Flag PKB dan mekanik diperlukan.')

  test('Detail Servis dari daftar membuka profil dengan UUID PKB dan menyegarkan kartu penugasan', async ({ page, context }) => {
    const customerId = '01900000-0000-4000-a000-000000000011'
    const phone = '+6281223000011'
    const address = `Jalan Pelanggan ${'P'.repeat(100)}`
    let assigned = [old.mechanic_id, b.mechanic_id]
    let version = 1
    let blankContacts = false
    const writes: Record<string, unknown>[] = []
    await stubSupabase(context, {
      customer(rpc, args) {
        expect(rpc).toBe('djm_get_customer_detail')
        expect(args).toEqual({ p_customer_id: customerId })
        return { status: 200, json: { id: customerId, name: order.customer, phone: blankContacts ? null : phone,
          whatsapp_phone: blankContacts ? null : phone, address: blankContacts ? null : address,
          is_active: true, note: null, row_version: 1 } }
      },
      vehicles(id) {
        expect(id).toBe(customerId)
        return { status: 200, json: [
          { vehicle_id: '01900000-0000-4000-a000-000000000061', plate: 'B 1991 QA', brand: 'Kia', model: 'Picanto' },
          { vehicle_id: '01900000-0000-4000-a000-000000000062', plate: 'B 1992 QA', brand: 'Hyundai', model: 'Trajet' },
        ] }
      },
      mechanics: activeMechanics,
      pkb(rpc, args, account) {
        expect(account.role).toBe('admin')
        if (rpc === 'djm_list_pkb') return { status: 200, json: { items: [{ ...order, status: 'received' }], total: 1 } }
        expect(args.p_pkb_id).toBe(id)
        if (rpc === 'djm_get_service_order') return { status: 200, json: { ...detail('received', assigned, version),
          customer_id: customerId } }
        expect(rpc).toBe('djm_set_pkb_mechanics')
        writes.push(args)
        assigned = [...(args.p_mechanic_ids as string[])].sort()
        return { status: 200, json: { pkb_id: id, mechanic_ids: assigned, assignment_version: ++version } }
      },
    })
    await login(page, accounts.admin, '/servis')
    await page.getByRole('link', { name: `Buka ${order.order_number}`, exact: true }).click()
    await expect(page).toHaveURL(path)
    await expect(page.getByRole('link', { name: 'Kembali ke Servis' })).toHaveAttribute('href', '/servis')
    const profile = page.getByRole('region', { name: 'Pelanggan', exact: true })
    const vehicle = page.getByRole('region', { name: 'Informasi kendaraan masuk' })
    await expect(profile.getByText(order.customer, { exact: true })).toBeVisible()
    await expect(profile.getByText(`Tel. ${phone}`, { exact: true })).toBeVisible()
    await expect(profile.getByText(`WA ${phone}`, { exact: true })).toBeVisible()
    await expect(profile.getByText(`Alamat ${address}`, { exact: true })).toBeVisible()
    await expect(profile.getByText('2 kendaraan aktif')).toBeVisible()
    await expect(vehicle.getByText(`${order.plate} · ${order.vehicle}`, { exact: true })).toBeVisible()
    await expect(vehicle.getByText(order.customer, { exact: true })).toHaveCount(0)
    await expect(vehicle.getByText('B 1991 QA', { exact: true })).toHaveCount(0)

    const cards = page.getByRole('list', { name: 'Penugasan mekanik' })
    await expect(cards.getByRole('listitem')).toHaveCount(2)
    await expect(cards.getByRole('listitem').filter({ hasText: old.name })).toContainText('Mesin')
    await expect(cards.getByRole('listitem').filter({ hasText: old.name })).toContainText('Nonaktif')
    await expect(cards.getByText('Ditugaskan', { exact: true })).toHaveCount(2)
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await profile.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    }

    const remove = cards.getByRole('button', { name: `Lepas penugasan ${old.name}` })
    const dialog = page.getByRole('dialog', { name: 'Kelola Mekanik' })
    await remove.click()
    await expect(dialog.getByRole('checkbox', { name: old.name })).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Batal' }).click()
    await expect(remove).toBeVisible()
    expect(writes).toHaveLength(0)
    await remove.click()
    await dialog.getByRole('checkbox', { name: c.name }).check()
    await dialog.getByRole('button', { name: 'Simpan' }).click()
    await expect(cards.getByText(c.name, { exact: true })).toBeVisible()
    await expect(cards.getByText(old.name, { exact: true })).toHaveCount(0)
    expect(writes).toEqual([{ p_pkb_id: id, p_expected_version: 1, p_mechanic_ids: [b.mechanic_id, c.mechanic_id] }])

    blankContacts = true
    await page.reload()
    await expect(profile.getByText('Tel. belum tercatat', { exact: true })).toBeVisible()
    await expect(profile.getByText('WA belum tercatat', { exact: true })).toBeVisible()
    await expect(profile.getByText('Alamat belum tercatat', { exact: true })).toBeVisible()
    await expect(cards.getByText(c.name, { exact: true })).toBeVisible()
  })

  test('Admin mempertahankan penugasan saat batal dan menyimpan beberapa mekanik, pengganti, lalu daftar kosong', async ({ page, context }) => {
    const writes: Record<string, unknown>[] = []
    let assigned = [old.mechanic_id]
    let version = 4
    let release = () => {}
    const firstWrite = new Promise<void>((resolve) => { release = resolve })
    await stubSupabase(context, {
      mechanics: activeMechanics,
      async pkb(rpc, args, account) {
        expect(account.role).toBe('admin')
        expect(args.p_pkb_id).toBe(id)
        if (rpc === 'djm_get_service_order') return { status: 200, json: detail('received', assigned, version) }
        expect(rpc).toBe('djm_set_pkb_mechanics')
        expect(args.p_expected_version).toBe(version)
        writes.push(args)
        if (writes.length === 1) await firstWrite
        assigned = [...(args.p_mechanic_ids as string[])].sort()
        return { status: 200, json: { pkb_id: id, assignment_version: ++version, mechanic_ids: assigned } }
      },
    })
    await login(page, accounts.admin, path)
    const open = page.getByRole('button', { name: 'Kelola Mekanik' })
    const dialog = page.getByRole('dialog', { name: 'Kelola Mekanik' })
    const cards = page.getByRole('list', { name: 'Penugasan mekanik' })
    await expect(cards.getByText('Mesin')).toBeVisible()
    await expect(cards.getByText('Ditugaskan')).toBeVisible()
    await expect(cards.getByText('Nonaktif')).toBeVisible()
    await open.click()
    await expect(dialog.getByRole('button', { name: 'Simpan' })).toBeDisabled()
    await expect(dialog.getByRole('combobox')).toHaveCount(0)
    await dialog.getByRole('checkbox', { name: old.name }).uncheck()
    await expect(dialog.getByRole('checkbox', { name: old.name })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Batal' }).click()
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()
    await expect(page.getByText(old.name, { exact: true })).toBeVisible()
    expect(writes).toHaveLength(0)

    await open.click()
    const choice = dialog.getByRole('checkbox', { name: b.name })
    await expect(dialog.getByRole('checkbox', { name: old.name })).toBeChecked()
    await dialog.getByRole('checkbox', { name: old.name }).uncheck()
    await choice.press('Space')
    await expect(choice).toBeChecked()
    await choice.press('Enter')
    expect(writes).toHaveLength(0)
    await pick(page, c.name)
    await dialog.getByRole('button', { name: 'Simpan' }).click()
    try {
      await expect.poll(() => writes.length).toBe(1)
      await expect(dialog.getByRole('button', { name: 'Memproses…' })).toBeDisabled()
      await expect(choice).toBeDisabled()
      await dialog.locator('form').evaluate((form) => (form as HTMLFormElement).requestSubmit())
      expect(writes).toEqual([{ p_pkb_id: id, p_expected_version: 4, p_mechanic_ids: [b.mechanic_id, c.mechanic_id] }])
    } finally {
      release()
    }
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Penugasan mekanik tersimpan.')).toBeVisible()
    await expect(cards.getByText(b.name, { exact: true })).toBeVisible()
    await expect(cards.getByText(c.name, { exact: true })).toBeVisible()

    await cards.getByRole('button', { name: 'Lepas penugasan Mekanik B' }).click()
    await expect(dialog.getByRole('checkbox', { name: b.name })).not.toBeChecked()
    expect(writes).toHaveLength(1)
    await dialog.getByRole('button', { name: 'Simpan' }).click()
    await expect(page.getByText(c.name, { exact: true })).toBeVisible()
    expect(writes[1]).toEqual({ p_pkb_id: id, p_expected_version: 5, p_mechanic_ids: [c.mechanic_id] })
    await open.click()
    await dialog.getByRole('checkbox', { name: c.name }).uncheck()
    await dialog.getByRole('button', { name: 'Simpan' }).click()
    await expect(page.getByText('Belum ada mekanik yang ditugaskan.')).toBeVisible()
    expect(writes[2]).toEqual({ p_pkb_id: id, p_expected_version: 6, p_mechanic_ids: [] })
    await page.reload()
    await expect(page.getByText('Belum ada mekanik yang ditugaskan.')).toBeVisible()
  })

  test('Owner menerima penolakan mekanik nonaktif dan memuat ulang setelah konflik versi', async ({ page, context }) => {
    let attempts = 0
    await stubSupabase(context, {
      mechanics: activeMechanics,
      pkb(rpc, args, account) {
        expect(account.role).toBe('owner')
        if (rpc === 'djm_get_service_order') return { status: 200,
          json: attempts === 2 ? detail('received', [c.mechanic_id], 2) : detail() }
        expect(rpc).toBe('djm_set_pkb_mechanics')
        expect(args).toEqual({ p_pkb_id: id, p_expected_version: 1, p_mechanic_ids: [b.mechanic_id] })
        return ++attempts === 1 ? { status: 400, json: { code: '23514', details: 'pkb_mechanic_inactive' } }
          : { status: 400, json: { code: '40001', details: 'pkb_assignment_stale' } }
      },
    })
    await login(page, accounts.owner, path)
    const open = page.getByRole('button', { name: 'Kelola Mekanik' })
    await open.click()
    await pick(page, b.name)
    const dialog = page.getByRole('dialog', { name: 'Kelola Mekanik' })
    await dialog.getByRole('button', { name: 'Simpan' }).click()
    await expect(dialog.getByRole('alert')).toContainText('sudah tidak aktif')
    await expect(dialog.getByText(b.name, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Simpan' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Penugasan mekanik sudah berubah')
    await expect(dialog.getByRole('button', { name: 'Simpan' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Muat ulang detail' }).click()
    await expect(page.getByText(c.name, { exact: true })).toBeVisible()
    await open.click()
    await expect(dialog.getByRole('checkbox', { name: c.name })).toBeChecked()
    expect(attempts).toBe(2)
  })

  test('Kartu mekanik memuat semua halaman aktif dan dapat dicoba ulang di layar sempit', async ({ page, context }) => {
    const total = 51
    const items = Array.from({ length: total }, (_, index) => mechanic(
      `01900000-0000-4000-a000-${String(index + 1).padStart(12, '0')}`,
      index === total - 1 ? `Mekanik ${'P'.repeat(100)}` : `Mekanik ${index + 1}`, true,
    ))
    const offsets: number[] = []
    await stubSupabase(context, {
      mechanics(args) {
        expect(args).toMatchObject({ p_query: '', p_status: 'active', p_limit: 50 })
        const offset = Number(args.p_offset)
        offsets.push(offset)
        if (offsets.length === 1) return { status: 503, json: { message: 'Layanan tidak tersedia' } }
        return { status: 200, json: { items: items.slice(offset, offset + 50), total } }
      },
      pkb(rpc) {
        expect(rpc).toBe('djm_get_service_order')
        return { status: 200, json: detail() }
      },
    })
    await page.setViewportSize({ width: 320, height: 740 })
    await login(page, accounts.admin, path)
    await page.getByRole('button', { name: 'Kelola Mekanik' }).click()
    const dialog = page.getByRole('dialog', { name: 'Kelola Mekanik' })
    await expect(dialog.getByRole('alert')).toContainText('Mekanik gagal dimuat')
    await dialog.getByRole('button', { name: 'Coba lagi' }).click()
    await expect(dialog.getByRole('checkbox')).toHaveCount(total)
    expect(offsets).toEqual([0, 0, 50])
    await dialog.getByRole('checkbox', { name: /^Mekanik P/ }).press('Space')
    await expect(dialog.getByRole('checkbox', { name: /^Mekanik P/ })).toBeChecked()
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 740 })
      expect(await dialog.evaluate((element) => {
        const body = element.querySelector('.dialog-scroll-body')
        return Math.max(element.scrollWidth - element.clientWidth, (body?.scrollWidth ?? 0) - (body?.clientWidth ?? 0))
      })).toBeLessThanOrEqual(1)
    }
    await dialog.getByRole('button', { name: 'Batal' }).click()
    await expect(dialog).toBeHidden()
  })

  test('Mulai Diagnosis menunggu konfirmasi dan pembacaan ulang sebelum menampilkan status di detail dan Dashboard', async ({ page, context }) => {
    let status = 'received'
    let writes = 0
    let kpiReads = 0
    let release = () => {}
    const delayedDetail = new Promise<void>((resolve) => { release = resolve })
    await stubSupabase(context, {
      async pkb(rpc, args) {
        if (rpc === 'djm_get_service_order') {
          if (status === 'diagnosing') await delayedDetail
          return { status: 200, json: detail(status) }
        }
        if (rpc === 'djm_list_recent_pkb') return { status: 200, json: [{ ...order, status }] }
        if (rpc === 'djm_get_dashboard_pkb_kpis') {
          kpiReads++
          return { status: 200, json: { role: 'admin', checked_in_today: 1, in_progress: 0, awaiting_customer_approval: 0 } }
        }
        expect(rpc).toBe('djm_transition_pkb_status')
        expect(args).toEqual({ p_pkb_id: id, p_expected_status: 'received', p_next_status: 'diagnosing' })
        writes++
        status = 'diagnosing'
        return { status: 200, json: { pkb_id: id, status } }
      },
    })
    await login(page, accounts.admin, path)
    const open = page.getByRole('button', { name: 'Mulai Diagnosis' })
    await open.click()
    const dialog = page.getByRole('dialog', { name: 'Mulai Diagnosis' })
    await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
    expect(writes).toBe(0)
    await open.click()
    await dialog.getByRole('button', { name: 'Mulai diagnosis' }).click()
    try {
      await expect(page.getByText('Memuat PKB…')).toBeVisible()
      await expect(page.getByText('Diagnosis', { exact: true })).toHaveCount(0)
    } finally {
      release()
    }
    await expect(page.getByText('Diagnosis', { exact: true })).toBeVisible()
    await expect(open).toHaveCount(0)
    expect(writes).toBe(1)
    await page.goto('/')
    const recent = page.getByRole('list', { name: 'PKB terbaru' }).getByRole('link', { name: new RegExp(order.order_number) })
    await expect(recent).toContainText('Diagnosis')
    await expect(recent).toHaveAttribute('href', path)
    await expect.poll(() => kpiReads).toBeGreaterThan(0)
    await expect(page.getByText('Belum ada yang dikerjakan')).toBeVisible()
  })

  for (const outcome of ['conflict', 'denied'] as const) {
    test(`Mulai Diagnosis menangani ${outcome === 'conflict' ? 'status berubah di sesi lain' : 'izin ditolak'}`, async ({ page, context }) => {
      let attempts = 0
      await stubSupabase(context, {
        pkb(rpc) {
          if (rpc === 'djm_get_service_order') return { status: 200, json: detail(attempts && outcome === 'conflict' ? 'diagnosing' : 'received') }
          expect(rpc).toBe('djm_transition_pkb_status')
          attempts++
          return outcome === 'conflict' ? { status: 400, json: { code: '40001', details: 'pkb_status_stale' } }
            : { status: 403, json: { code: '42501' } }
        },
      })
      await login(page, accounts.owner, path)
      const open = page.getByRole('button', { name: 'Mulai Diagnosis' })
      await open.click()
      const dialog = page.getByRole('dialog', { name: 'Mulai Diagnosis' })
      await dialog.getByRole('button', { name: 'Mulai diagnosis' }).click()
      if (outcome === 'conflict') {
        await expect(dialog.getByRole('alert')).toContainText('Status PKB sudah berubah')
        await dialog.getByRole('button', { name: 'Muat ulang detail' }).click()
        await expect(page.getByText('Diagnosis', { exact: true })).toBeVisible()
        await expect(open).toHaveCount(0)
      } else {
        await expect(dialog.getByRole('alert')).toContainText('Akses ditolak')
        await expect(dialog.getByRole('button', { name: 'Mulai diagnosis' })).toBeDisabled()
        await dialog.getByRole('button', { name: 'Batal' }).click()
        await expect(page.getByText('Diterima', { exact: true })).toBeVisible()
      }
      expect(attempts).toBe(1)
    })
  }

  test('Staf nonaktif tidak melihat aksi pengelolaan PKB', async ({ page, context }) => {
    await stubSupabase(context)
    await login(page, accounts.inactive, path)
    await expect(page.getByRole('heading', { name: 'Akses ditolak' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Kelola Mekanik' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Mulai Diagnosis' })).toHaveCount(0)
  })
})
