import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const directory = '/lainnya/master-data/pelanggan'

const existing = {
  id: '9d240000-0000-4000-a000-000000000001', name: 'Budi QA', phone: '+6281234567890',
  whatsapp_phone: null, address: null, note: null, is_active: true, row_version: 4,
}
const created = { ...existing, id: '9d240000-0000-4000-a000-000000000002', name: 'Budi QA Baru', row_version: 1, address: 'Jakarta', whatsapp_phone: existing.phone }

test('PKB memakai RPC customer, memperingatkan kontak bersama, dan mengulang create dengan key yang sama', async ({ page, context }) => {
  const requests: unknown[] = []
  const vehicleReads: string[] = []
  let saved = false
  await page.setViewportSize({ width: 320, height: 740 })
  await stubSupabase(context, {
    vehicles: (id) => {
      vehicleReads.push(id)
      return { status: 200, json: [] }
    },
    customer: (rpc, args, account) => {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_search_customers') {
        expect(saved ? ['Bu', 'Budi QA'] : ['Budi QA']).toContain(args.p_query)
        return { status: 200, json: { items: saved ? [existing, created] : [existing], next_offset: null } }
      }
      if (rpc === 'djm_find_customer_candidates') {
        expect(args).toEqual({ p_name: created.name, p_phone: existing.phone, p_whatsapp_phone: existing.phone, p_exclude_id: null })
        return { status: 200, json: { items: [existing], has_more: false } }
      }
      if (rpc === 'djm_create_customer') {
        expect(args).toMatchObject({ p_name: created.name, p_phone: '0812-3456-7890', p_address: 'Jakarta', p_whatsapp_phone: existing.phone })
        expect(args.p_request_key).toMatch(/^[0-9a-f-]{36}$/)
        requests.push(args.p_request_key)
        if (requests.length === 1) return { status: 503, json: { code: '503', message: 'Retry' } }
        saved = true
        return { status: 200, json: created }
      }
      throw new Error(`RPC tak terduga ${rpc}`)
    },
  })
  await login(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'Halo, Admin' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Buat PKB', exact: true })).toHaveAttribute('href', '/servis/baru')
  await expect(page.getByRole('link', { name: 'Buka Servis', exact: true })).toHaveAttribute('href', '/servis')
  await expect(page.getByText('Mobil masuk', { exact: true })).toBeVisible()
  await page.goto('/servis/baru')
  await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill('Budi QA')
  await expect(page.getByRole('option', { name: /Budi QA/ })).toBeVisible()
  await page.getByRole('button', { name: 'Tambah Pelanggan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Pelanggan' })
  await expect(dialog.getByLabel('Nama pelanggan')).toHaveValue('Budi QA')
  await dialog.getByLabel('Nama pelanggan').fill(created.name)
  await dialog.getByLabel('Nomor Telepon / WhatsApp').fill('0812')
  await dialog.getByRole('button', { name: 'Simpan Pelanggan' }).click()
  await expect(dialog.getByLabel('Nomor Telepon / WhatsApp')).toBeFocused()
  await dialog.getByLabel('Nomor Telepon / WhatsApp').fill('0812-3456-7890')
  await dialog.getByLabel('Alamat').fill('Jakarta')
  await dialog.getByRole('button', { name: 'Simpan Pelanggan' }).click()
  await expect(dialog.getByRole('heading', { name: 'Pelanggan Serupa Ditemukan' })).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  const save = dialog.getByRole('button', { name: 'Tetap Tambah Pelanggan' })
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true)
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
  expect(vehicleReads).toEqual([])
  await save.click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.customer-profile')).toContainText(created.name)
  await expect(page.locator('.customer-profile')).toContainText('0 kendaraan aktif')
  await expect.poll(() => vehicleReads).toEqual([created.id])
  expect(requests).toEqual([requests[0], requests[0]])
  await expect(page.getByRole('combobox', { name: 'Cari pelanggan' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ganti Pelanggan' }).click()
  await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill('Bu')
  await expect(page.getByRole('option', { name: /Budi QA Baru/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Lanjut ke Data Masuk' })).toBeDisabled()
})

test('review pelanggan bisa kembali dengan draft utuh atau memilih ID existing tanpa create', async ({ page, context }) => {
  let checks = 0
  let reads = 0
  await stubSupabase(context, {
    customer(rpc) {
      if (rpc === 'djm_search_customers') return { status: 200, json: { items: [] } }
      if (rpc === 'djm_get_customer_detail') return { status: 200, json: existing }
      expect(rpc).toBe('djm_find_customer_candidates')
      return ++checks === 1 ? { status: 200, json: { items: [], has_more: true } }
        : { status: 200, json: { items: [existing], has_more: false } }
    },
    vehicles(id) {
      expect(id).toBe(existing.id)
      reads += 1
      return { status: 200, json: [] }
    },
  })
  await login(page, accounts.admin, '/servis/baru')
  await page.getByRole('button', { name: 'Tambah Pelanggan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Pelanggan' })
  const name = dialog.getByRole('textbox', { name: 'Nama pelanggan' })
  const save = dialog.getByRole('button', { name: 'Simpan Pelanggan' })
  await name.fill('Budi QA')
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Pemeriksaan duplikasi pelanggan gagal')
  await save.click()
  await expect(dialog.getByRole('heading', { name: 'Pelanggan Serupa Ditemukan' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Kembali ke Form' }).click()
  await expect(name).toHaveValue('Budi QA')
  await save.click()
  await dialog.getByRole('button', { name: 'Gunakan Pelanggan Ini' }).click()
  await expect(page.locator('.customer-profile')).toContainText(existing.name)
  await expect.poll(() => reads).toBe(1)
})

test('Tambah Pelanggan di PKB memakai popup terpusat', async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await stubSupabase(context)
  await login(page, accounts.admin, '/servis/baru')
  const trigger = page.getByRole('button', { name: 'Tambah Pelanggan', exact: true })
  await trigger.click()

  const dialog = page.getByRole('dialog', { name: 'Tambah Pelanggan' })
  const panel = dialog.locator('.dialog-panel')
  const close = dialog.getByRole('button', { name: 'Tutup dialog' })
  const save = dialog.getByRole('button', { name: 'Simpan Pelanggan' })
  await expect(close).toBeFocused()
  await expect(page).toHaveURL(/\/servis\/baru$/)
  for (const width of [320, 360, 375, 390, 430, 700, 701, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const box = (await panel.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(12)
    expect(box.y).toBeGreaterThanOrEqual(12)
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2)
    expect(Math.abs(box.y + box.height / 2 - 400)).toBeLessThan(2)
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth === innerWidth)).toBe(true)
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('tambah-pelanggan-mobile.png') })
  }

  await page.setViewportSize({ width: 320, height: 740 })
  const note = dialog.getByRole('textbox', { name: 'Catatan pelanggan' })
  await note.focus()
  await page.setViewportSize({ width: 320, height: 300 })
  const body = dialog.locator('.dialog-scroll-body')
  await expect(note).toBeFocused()
  await expect.poll(async () => {
    const field = (await note.boundingBox())!
    const region = (await body.boundingBox())!
    return field.y >= region.y - 1 && field.y + field.height <= region.y + region.height + 1
  }).toBe(true)
  await expect(close).toBeInViewport({ ratio: 1 })
  await expect(save).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(page).toHaveURL(/\/servis\/baru$/)
})

test('PKB melengkapi profil berdasarkan ID tanpa mengulang pencarian pelanggan', async ({ page, context }, testInfo) => {
  const customerReads: string[] = []
  const detail = { ...existing, address: 'Jl. Melati 12, Jakarta', whatsapp_phone: '+6281234567000' }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.clock.install()
  await stubSupabase(context, {
    customer: (rpc, args) => {
      customerReads.push(rpc)
      if (rpc === 'djm_search_customers') {
        expect(args.p_query).toBe('Budi')
        return { status: 200, json: { items: [{ id: detail.id, name: detail.name, phone: detail.phone }], next_offset: null } }
      }
      expect(rpc).toBe('djm_get_customer_detail')
      expect(args.p_customer_id).toBe(detail.id)
      return { status: 200, json: detail }
    },
    vehicles: (id) => {
      expect(id).toBe(detail.id)
      return { status: 200, json: [{ vehicle_id: 'owned', plate: 'B 2301 QA', brand: 'Kia', model: 'Rio' }] }
    },
  })
  await login(page, accounts.owner, '/servis/baru')
  const search = page.getByRole('combobox', { name: 'Cari Pelanggan' })
  await search.fill('Budi')
  await page.getByRole('option', { name: /Budi QA/ }).click()
  const profile = page.locator('.customer-profile')
  await expect(profile).toContainText(detail.address)
  await expect(profile).toContainText(detail.whatsapp_phone)
  await expect(profile).toContainText(detail.phone)
  await expect(search).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Kendaraan', exact: true })).toBeFocused()
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Servis / PKB' })).toHaveAttribute('aria-current', 'location')
  await page.clock.fastForward(350)
  expect(customerReads).toEqual(['djm_search_customers', 'djm_get_customer_detail'])
  await page.screenshot({ path: testInfo.outputPath('pkb-desktop.png') })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.topbar')).toBeVisible()
  await expect(page.locator('.bottom-nav').getByRole('link', { name: 'Lainnya' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('pkb-mobile.png') })
  await page.getByRole('button', { name: 'Ganti Pelanggan' }).click()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  expect(customerReads).toHaveLength(2)
})

test('Admin dapat membuka edit Master Data dan menerima konflik versi', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: [] }),
    customer: (rpc, args, account) => {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_get_customer_detail') {
        expect(args.p_customer_id).toBe(existing.id)
        return { status: 200, json: existing }
      }
      if (rpc === 'djm_find_customer_candidates') {
        expect(args.p_exclude_id).toBe(existing.id)
        return { status: 200, json: { items: [], has_more: false } }
      }
      if (rpc === 'djm_update_customer') {
        expect(args).toMatchObject({ p_customer_id: existing.id, p_expected_version: 4, p_address: 'Bandung' })
        return { status: 409, json: { code: '40001', message: 'Stale version' } }
      }
      throw new Error(`RPC tak terduga ${rpc}`)
    },
  })
  await login(page, accounts.admin)
  await expect(page.getByRole('heading', { name: 'Halo, Admin' })).toBeVisible()
  await page.goto(directory + '/' + existing.id)
  await page.getByRole('button', { name: 'Edit Pelanggan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Pelanggan' })
  await expect(dialog.getByLabel('Nama pelanggan')).toHaveValue(existing.name)
  await expect(dialog.getByRole('button', { name: 'Nonaktifkan pelanggan' })).toHaveCount(0)
  await dialog.getByLabel('Alamat').fill('Bandung')
  await dialog.getByRole('button', { name: 'Simpan Pelanggan' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Data pelanggan telah berubah')
  await expect(dialog.getByLabel('Alamat')).toHaveValue('Bandung')
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true)
})

test('Owner melihat safeguard deactivation dan status detail mengikuti konfirmasi server', async ({ page, context }) => {
  let attempts = 0
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: [] }),
    customer: (rpc, args, account) => {
      expect(account.role).toBe('owner')
      if (rpc === 'djm_get_customer_detail') return { status: 200, json: attempts > 1 ? { ...existing, is_active: false, row_version: 5 } : existing }
      if (rpc === 'djm_deactivate_customer') {
        expect(args).toEqual({ p_customer_id: existing.id, p_expected_version: 4, p_reason: 'Duplikasi data uji' })
        attempts++
        return attempts === 1 ? { status: 409, json: { code: '23514', message: 'Operational obligations' } }
          : { status: 200, json: { ...existing, is_active: false, row_version: 5 } }
      }
      throw new Error(`RPC tak terduga ${rpc}`)
    },
  })
  await login(page, accounts.owner)
  await expect(page.getByRole('heading', { name: 'Ringkasan Bengkel' })).toBeVisible()
  await page.goto(directory + '/' + existing.id)
  await page.getByRole('button', { name: 'Edit Pelanggan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Pelanggan' })
  await dialog.getByRole('button', { name: 'Nonaktifkan pelanggan' }).click()
  await dialog.getByLabel('Alasan nonaktifkan').fill('Duplikasi data uji')
  const confirm = dialog.getByRole('button', { name: 'Konfirmasi nonaktifkan' })
  await confirm.click()
  await expect(dialog.getByRole('alert')).toContainText('Selesaikan kepemilikan')
  await confirm.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Nonaktif', { exact: true })).toBeVisible()
})

test('hub dan daftar beradaptasi, mengirim pagination/filter/urutan, dan detail memuat kendaraan sesuai ID', async ({ page, context }) => {
  const hub = '/lainnya/master-data'
  const first = { ...existing, address: 'Jakarta Selatan', note: 'Hubungi melalui WhatsApp.', whatsapp_phone: '+6281311003300', vehicle_count: 1 }
  const last = { ...created, name: 'Zaki QA', is_active: false, vehicle_count: 0 }
  const longName = 'NamaPelanggan'.repeat(9)
  const records = [first, ...Array.from({ length: 19 }, (_, index) => ({
    ...first, id: `9d240000-0000-4000-a000-0000000000${String(index + 10)}`,
    name: index === 0 ? longName : `Pelanggan QA ${index + 10}`,
    phone: null, whatsapp_phone: null, vehicle_count: 0,
  })), last]
  const calls: unknown[] = []
  const vehicles: string[] = []
  const screenshots = process.env.DJM_REVIEW_DIR
  await page.setViewportSize({ width: 1440, height: 940 })
  await stubSupabase(context, {
    vehicles(id) {
      vehicles.push(id)
      return { status: 200, json: id === first.id ? [{ vehicle_id: 'v1', brand: 'Hyundai', model: 'Trajet', plate: 'B 1010 QA' }] : [] }
    },
    customer(rpc, args) {
      if (rpc === 'djm_get_customer_detail') {
        const customer = records.find(({ id }) => id === args.p_customer_id)
        if (customer) return { status: 200, json: customer }
      }
      if (rpc === 'djm_list_customers') {
        calls.push(args)
        const { p_query, p_offset, p_status, p_sort } = args
        expect(args.p_limit).toBe(20)
        const matches = records.filter(({ name }) => name.toLowerCase().includes(String(p_query).toLowerCase()))
        const active = matches.filter(({ is_active }) => is_active).length
        const filtered = matches.filter(({ is_active }) => p_status === 'all' || is_active === (p_status === 'active'))
        const ordered = p_sort === 'name_desc' ? [...filtered].reverse() : filtered
        return { status: 200, json: {
          items: ordered.slice(Number(p_offset), Number(p_offset) + 20),
          total_count: filtered.length, active_count: active, inactive_count: matches.length - active,
        } }
      }
      throw new Error(`RPC tak terduga ${rpc}`)
    },
  })
  await login(page, accounts.admin, hub)
  await expect(page.getByRole('heading', { name: 'Master Data' })).toBeVisible()
  await expect(page.getByText('Belum tersedia', { exact: true })).toHaveCount(0)
  if (screenshots) await page.screenshot({ path: `${screenshots}/01-hub-desktop.png`, fullPage: true })
  await page.getByRole('link', { name: /Pelanggan/ }).click()
  const table = page.getByRole('table', { name: 'Daftar pelanggan' })
  await expect(table.getByRole('row')).toHaveCount(21)
  expect(calls[0]).toMatchObject({ p_query: '', p_offset: 0, p_status: 'all', p_sort: 'name_asc' })
  expect(vehicles).toEqual([])
  if (screenshots) await page.screenshot({ path: `${screenshots}/02-pelanggan-desktop.png` })
  await page.getByRole('button', { name: 'Halaman berikutnya' }).click()
  await expect(table.getByRole('rowheader')).toHaveText([last.name])
  expect(calls.at(-1)).toMatchObject({ p_offset: 20 })
  await page.getByRole('combobox', { name: 'Status pelanggan' }).click()
  await page.getByRole('option', { name: 'Nonaktif', exact: true }).click()
  await expect(table.getByRole('rowheader')).toHaveText([last.name])
  // Baris yang tampil sama sebelum dan sesudah filter, jadi tunggu permintaannya.
  await expect.poll(() => calls.at(-1)).toMatchObject({ p_offset: 0, p_status: 'inactive' })
  await page.getByRole('combobox', { name: 'Status pelanggan' }).click()
  await page.getByRole('option', { name: 'Semua status' }).click()
  await page.getByRole('combobox', { name: 'Urutkan pelanggan' }).click()
  await page.getByRole('option', { name: 'Nama Z–A' }).click()
  await expect(table.getByRole('rowheader').first()).toHaveText(last.name)
  await expect.poll(() => calls.at(-1)).toMatchObject({ p_sort: 'name_desc' })
  const search = page.getByRole('searchbox', { name: 'Cari pelanggan' })
  await search.fill('tidak ada')
  await expect(page.getByText('Tidak ada pelanggan yang cocok')).toBeVisible()
  await search.fill(first.name)
  await expect(table.getByRole('rowheader')).toHaveText([first.name])
  // Klik posisi nama untuk menguji area tautan yang merentang di seluruh baris.
  const nameBox = await table.getByRole('rowheader').boundingBox()
  expect(nameBox).not.toBeNull()
  if (!nameBox) throw new Error('Sel nama tidak terlihat')
  await page.mouse.click(nameBox.x + 16, nameBox.y + nameBox.height / 2)
  await expect(page).toHaveURL(directory + '/' + first.id)
  await expect(page.getByRole('heading', { name: first.name })).toBeVisible()
  await expect(page.getByText(first.whatsapp_phone)).toBeVisible()
  await expect(page.getByText(first.address)).toBeVisible()
  await expect(page.getByText(first.note)).toBeVisible()
  await expect(page.getByText('B 1010 QA')).toBeVisible()
  expect(vehicles).toEqual([first.id])
  const addVehicle = page.getByRole('button', { name: 'Tambah Kendaraan' })
  await expect(addVehicle).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Buat PKB' })).toBeDisabled()
  if (screenshots) await page.screenshot({ path: `${screenshots}/03-detail-desktop.png`, fullPage: true })

  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    expect(await noOverflow()).toBe(true)
  }
  await page.getByRole('link', { name: 'Daftar Pelanggan' }).click()
  await expect(search).toHaveValue(first.name)
  await search.fill('')
  await expect(table.getByRole('row')).toHaveCount(21)
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    expect(await noOverflow()).toBe(true)
    if (width <= 430) {
      // Dua ukuran diambil terpisah, jadi ulangi bila tata letak berganti di antaranya.
      await expect(async () => {
        const heading = await page.getByRole('heading', { name: 'Pelanggan', exact: true }).boundingBox()
        const action = await page.getByRole('button', { name: 'Tambah Pelanggan', exact: true }).boundingBox()
        expect(heading && action && heading.y < action.y + action.height && action.y < heading.y + heading.height).toBe(true)
      }).toPass({ timeout: 5000 })
    }
  }

  await page.setViewportSize({ width: 390, height: 850 })
  await expect(table).toBeHidden()
  const cards = page.getByRole('list', { name: 'Daftar pelanggan' })
  await expect(cards).toBeVisible()
  if (screenshots) await page.screenshot({ path: `${screenshots}/04-pelanggan-mobile.png` })
  await search.fill(last.name)
  const item = cards.getByRole('link', { name: new RegExp(last.name) })
  await item.focus()
  await item.press('Enter')
  await expect(page).toHaveURL(directory + '/' + last.id)
  await expect(page.getByText('Tidak ada kendaraan aktif')).toBeVisible()
  await expect(addVehicle).toBeDisabled()
  expect(vehicles).toEqual([first.id, last.id])
  if (screenshots) {
    await page.goto(directory + '/' + first.id)
    await expect(page.getByText('B 1010 QA')).toBeVisible()
    await page.screenshot({ path: `${screenshots}/05-detail-mobile.png`, fullPage: true })
  }
  await page.goto(hub)
  await expect(page.getByRole('heading', { name: 'Master Data' })).toBeVisible()
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    expect(await noOverflow()).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 850 })
  if (screenshots) await page.screenshot({ path: `${screenshots}/06-hub-mobile.png`, fullPage: true })
  const back = page.getByRole('link', { name: 'Kembali ke Lainnya' })
  const hubHeading = page.getByRole('heading', { name: 'Master Data', exact: true })
  expect((await back.boundingBox())!.x).toBeLessThan((await hubHeading.boundingBox())!.x)
  await back.hover()
  await expect(back).toHaveCSS('text-decoration-line', 'none')
  await back.click()
  await expect(page).toHaveURL('/lainnya')
})

test('daftar menampilkan gagal dan retry lalu tambah pelanggan membuka detail hasil server', async ({ page, context }) => {
  let attempts = 0
  await stubSupabase(context, {
    vehicles: () => ({ status: 200, json: [] }),
    customer(rpc, args) {
      if (rpc === 'djm_list_customers') return ++attempts === 1
        ? { status: 503, json: { code: '503', message: 'Coba lagi' } }
        : { status: 200, json: { items: [], total_count: 0, active_count: 0, inactive_count: 0 } }
      if (rpc === 'djm_find_customer_candidates') return { status: 200, json: { items: [], has_more: false } }
      if (rpc === 'djm_create_customer') {
        expect(args.p_name).toBe(created.name)
        return { status: 200, json: created }
      }
      if (rpc === 'djm_get_customer_detail') {
        expect(args.p_customer_id).toBe(created.id)
        return { status: 200, json: created }
      }
      throw new Error(`RPC tak terduga ${rpc}`)
    },
  })
  await login(page, accounts.admin, directory)
  await expect(page.getByRole('alert')).toContainText('Daftar pelanggan gagal dimuat')
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.getByText('Belum ada pelanggan')).toBeVisible()
  await page.getByRole('button', { name: 'Tambah Pelanggan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Pelanggan' })
  await dialog.getByLabel('Nama pelanggan').fill(created.name)
  await dialog.getByRole('button', { name: 'Simpan Pelanggan' }).click()
  await expect(page.getByRole('heading', { name: created.name })).toBeVisible()
  await expect(page).toHaveURL(directory + '/' + created.id)
})

test('PKB memulihkan hasil retry meski API daftar belum siap', async ({ page, context }) => {
  const calls: string[] = []
  const errors = [
    { status: 400, code: '22023', description: 'Permintaan ditolak oleh server' },
    { status: 401, code: 'PGRST301', description: 'Sesi tidak berlaku' },
    { status: 403, code: '42501', description: 'Akses ditolak' },
    { status: 404, code: 'PGRST202', description: 'API ini belum tersedia' },
  ]
  let attempt = 0
  const vehicleReads: string[] = []
  await page.setViewportSize({ width: 320, height: 740 })
  await stubSupabase(context, {
    vehicles(id) {
      vehicleReads.push(id)
      return { status: 200, json: [{ vehicle_id: 'v1', brand: 'Hyundai', model: 'Trajet', plate: 'B 1010 QA' }] }
    },
    vehicleRegistry: () => ({ status: 404, json: { code: 'PGRST202', message: 'missing' } }),
    customer(rpc, args) {
      calls.push(rpc)
      if (rpc === 'djm_list_customers') {
        expect(args).toMatchObject({ p_query: '', p_limit: 20, p_offset: 0 })
        return { status: 404, json: { code: 'PGRST202', message: 'Fixture daftar belum terpasang' } }
      }
      expect(rpc).toBe('djm_search_customers')
      if (args.p_query === 'ZZ') return { status: 200, json: { items: [], next_offset: null } }
      expect(args).toEqual({ p_query: 'Bu' })
      const failure = errors[attempt++]
      return failure
        ? { status: failure.status, json: { code: failure.code, message: 'Detail mentah fixture' } }
        : { status: 200, json: { items: [existing], next_offset: null } }
    },
  })
  await login(page, accounts.admin, directory)
  await expect(page.getByRole('alert')).toContainText('PGRST202')
  await expect(page.getByText('Belum ada pelanggan', { exact: true })).toHaveCount(0)
  expect(calls).toEqual(['djm_list_customers'])

  await page.goto('/servis/baru')
  const search = page.getByRole('combobox', { name: 'Cari pelanggan' })
  await search.fill('Bu')
  await expect(page.getByRole('status').filter({ hasText: 'Mencari pelanggan' })).toBeVisible()
  const retry = page.getByRole('button', { name: 'Coba lagi' })
  for (const failure of errors) {
    await expect(page.getByRole('alert')).toContainText(failure.description)
    await expect(page.getByText('Pelanggan tidak ditemukan', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Detail mentah fixture')).toHaveCount(0)
    await retry.click()
  }
  await expect(search).toBeFocused()
  await page.getByRole('option', { name: /Budi QA/ }).click()
  await expect(page.locator('.customer-profile')).toContainText(existing.name)
  await expect(page.getByRole('radio').first()).toBeEnabled()
  expect(vehicleReads).toEqual([existing.id])
  await page.getByRole('radio').first().check()
  await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
  const draft = page.getByLabel('Keluhan pelanggan')
  await draft.fill('Periksa roda depan')
  await page.getByRole('button', { name: 'Kembali', exact: true }).click()
  await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
  await expect(draft).toHaveValue('Periksa roda depan')
  await page.getByRole('button', { name: 'Kembali', exact: true }).click()
  await page.getByRole('button', { name: 'Ganti Pelanggan' }).click()
  await search.fill('ZZ')
  await expect(page.getByText('Pelanggan tidak ditemukan', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(calls.filter((rpc) => rpc === 'djm_list_customers')).toHaveLength(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true)
})
