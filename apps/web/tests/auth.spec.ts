import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, logout, stubSupabase, submitLogin, tokenResponse } from './supabase-mock'

function heldRequest() {
  let release = () => {}
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { release, wait }
}

async function noShell(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Navigasi utama' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toHaveCount(0)
}

test('login Owner dan restore dari refresh melindungi deep link selama verifikasi', async ({ page, context }) => {
  const check = heldRequest()
  await stubSupabase(context, {
    async profile() { await check.wait; return undefined },
  })

  await login(page, accounts.owner, '/persetujuan')
  await expect(page.getByText('Memverifikasi profil staf…')).toBeVisible()
  await noShell(page)
  check.release()
  await expect(page).toHaveURL(/\/persetujuan$/)
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Akun', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Akun' })).toContainText('Owner Uji')
})

test('login Admin memberi akses operasional dan menolak URL khusus Owner', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.admin, '/servis')
  await expect(page.getByRole('heading', { name: 'Pekerjaan Servis' })).toBeVisible()
  await page.goto('/persetujuan')
  await expect(page.getByRole('heading', { name: 'Akses terbatas' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toHaveCount(0)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Persetujuan' })).toHaveCount(0)
})

for (const [kind, account] of [['nonaktif', accounts.inactive], ['tidak terdaftar', accounts.unknown]] as const) {
  test(`akun ${kind} ditolak oleh RPC dan dapat keluar`, async ({ page, context }) => {
    await stubSupabase(context)
    await login(page, account, '/persetujuan')
    await expect(page.getByRole('heading', { name: 'Akses ditolak' })).toBeVisible()
    await noShell(page)
    await page.getByRole('button', { name: 'Keluar' }).click()
    await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  })
}

test('kredensial salah, autofill, dan toggle kata sandi pada tampilan 320 px', async ({ page, context }, testInfo) => {
  await stubSupabase(context)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/')
  const email = page.getByLabel('Email')
  const password = page.getByLabel(/^Kata sandi(?: \*)?$/)
  await expect(email).toHaveAttribute('autocomplete', 'username')
  await expect(password).toHaveAttribute('autocomplete', 'current-password')
  await page.screenshot({ path: testInfo.outputPath('login-320.png') })
  await page.getByRole('button', { name: 'Tampilkan kata sandi' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Sembunyikan kata sandi' }).click()
  await expect(password).toHaveAttribute('type', 'password')
  await submitLogin(page, accounts.admin, 'invalid-fixture')
  await expect(page.getByRole('alert')).toContainText('Email atau kata sandi')
  await noShell(page)
  await page.setViewportSize({ width: 320, height: 260 })
  await password.focus()
  const screen = page.locator('.auth-screen')
  expect(await screen.evaluate((element) => element.scrollWidth)).toBe(await screen.evaluate((element) => element.clientWidth))
  await expect(page.getByRole('button', { name: 'Masuk', exact: true })).toBeEnabled()
})

test('RPC gagal dan RPC belum tersedia tetap tertutup lalu dapat dicoba ulang', async ({ page, context }) => {
  let calls = 0
  await stubSupabase(context, {
    profile() {
      calls += 1
      if (calls === 1) return { status: 500, json: { code: 'XX000', message: 'Fixture' } }
      if (calls === 2) return { status: 404, json: { code: 'PGRST202', message: 'Fixture' } }
    },
  })
  await login(page, accounts.owner)
  await expect(page.getByRole('alert')).toContainText('Akses belum bisa diverifikasi')
  await noShell(page)
  await page.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(page.getByRole('alert')).toContainText('Fungsi djm_my_profile belum tersedia')
  await noShell(page)
  await page.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(page.getByRole('heading', { name: 'Ringkasan Bengkel' })).toBeVisible()
})

test('timeout profil memblokir shell sampai verifikasi ulang berhasil', async ({ page, context }) => {
  const stalled = heldRequest()
  let calls = 0
  await page.clock.install()
  await stubSupabase(context, {
    async profile() {
      calls += 1
      if (calls === 1) await stalled.wait
      return undefined
    },
  })
  await login(page, accounts.owner, '/persetujuan')
  await expect.poll(() => calls).toBe(1)
  await noShell(page)
  await page.clock.fastForward(11_000)
  await expect(page.getByRole('alert')).toContainText('melewati batas waktu')
  await noShell(page)
  await page.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  stalled.release()
})

test('sesi melewati kedaluwarsa dan refresh yang ditolak menutup halaman Owner', async ({ page, context }) => {
  await page.clock.install()
  await stubSupabase(context, {
    refresh: () => ({ status: 400, json: { error_code: 'session_expired', msg: 'Fixture session expired' } }),
  })
  await login(page, accounts.owner, '/persetujuan')
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  await page.clock.fastForward(3_601_000)
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await expect(page.getByText('Sesi berakhir. Silakan masuk kembali.')).toBeVisible()
  await noShell(page)
  // Sesi yang habis sendiri kembali ke halaman terakhir.
  await page.clock.setSystemTime(new Date())
  await submitLogin(page, accounts.owner)
  await expect(page).toHaveURL('/persetujuan')
})

test('logout memblokir rute dan refresh tidak memulihkan akun lama', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.owner, '/persetujuan')
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  await logout(page)
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await page.goto('/persetujuan')
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await noShell(page)
})

test('setelah Keluar, login berikutnya mulai dari Beranda', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.owner, '/persetujuan')
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  await logout(page)
  await submitLogin(page, accounts.admin)
  await expect(page.getByRole('navigation', { name: 'Navigasi utama' }).first()).toBeVisible()
  await expect(page).toHaveURL('/')
})

test('Keluar memutus langganan push perangkat walau server tidak terjangkau', async ({ page, context }) => {
  await stubSupabase(context, { logout: () => ({ status: 500, json: { msg: 'Server tidak terjangkau' } }) })
  await page.addInitScript(() => {
    const subscription = { unsubscribe: async () => { sessionStorage.setItem('push-off', '1'); return true } }
    navigator.serviceWorker.getRegistration = (async () => ({ pushManager: { getSubscription: async () => subscription } })) as never
  })
  await login(page, accounts.owner)
  await logout(page)
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('push-off'))).toBe('1')
})

test('logout lokal saat pencabutan server gagal tetap menghapus sesi perangkat', async ({ page, context }) => {
  await stubSupabase(context, {
    logout: () => ({ status: 500, json: { msg: 'Fixture tidak dapat mencabut refresh token' } }),
  })
  await login(page, accounts.owner)
  await expect(page.getByRole('heading', { name: 'Ringkasan Bengkel' })).toBeVisible()
  await logout(page)
  await expect(page.getByText('Pencabutan sesi di server belum terkonfirmasi.', { exact: false })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await noShell(page)
})

test('respons profil Owner yang tertunda tidak berlaku setelah akun lintas tab berganti', async ({ page, context }) => {
  const delayed = heldRequest()
  let holdOwner = false
  let requestStarted = false
  await stubSupabase(context, {
    async profile(account, request) {
      if (holdOwner && account.role === 'owner' && request.frame().page() === page) {
        requestStarted = true
        await delayed.wait
      }
      return undefined
    },
  })
  await login(page, accounts.owner, '/persetujuan')
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('heading', { name: 'Ringkasan Bengkel' })).toBeVisible()
  holdOwner = true
  await page.reload()
  await expect.poll(() => requestStarted).toBe(true)
  await noShell(page)
  await logout(other)
  await expect(other.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  // Simulate the auth event reaching this tab before the new token is visible in browser storage.
  await page.evaluate(() => {
    const getItem = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      return this === localStorage && key === 'sb-djm-auth-auth-token' ? null : getItem.call(this, key)
    }
  })
  await submitLogin(other, accounts.admin)
  await expect(other.getByRole('heading', { name: 'Halo, Admin' })).toBeVisible()
  delayed.release()
  await expect(page.getByRole('heading', { name: 'Akses terbatas' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Akun', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Akun' })).toContainText('Admin Uji')
})

test('offline sebentar dan token yang diperbarui tidak menutup form yang sedang diisi', async ({ page, context }) => {
  let checks = 0
  await page.clock.install()
  await stubSupabase(context, { inventory: () => ({ status: 200, json: [] }), profile() { checks += 1; return undefined } })
  await login(page, accounts.owner, '/lainnya/master-data/supplier')
  await page.getByRole('button', { name: 'Tambah Supplier' }).click()
  const name = page.getByRole('dialog', { name: 'Tambah Supplier' }).getByLabel(/^Nama supplier/)
  await name.fill('Supplier belum disimpan')
  await context.setOffline(true)
  await page.clock.fastForward(35_000)
  await expect(name).toHaveValue('Supplier belum disimpan')
  await context.setOffline(false)
  const before = checks
  const refreshed = page.waitForResponse((response) => response.url().includes('grant_type=refresh_token'))
  await page.clock.fastForward(3_540_000)
  await refreshed
  await expect.poll(() => checks).toBeGreaterThan(before)
  await expect(name).toHaveValue('Supplier belum disimpan')
})

test('HP terkunci lebih dari satu jam: gangguan jaringan dan token baru tidak menghapus isian Catat Belanja', async ({ page, context }) => {
  let down = false
  let renewals = 0
  let reads = 0
  const used: string[] = []
  await page.clock.install()
  await stubSupabase(context, {
    refresh() { renewals += 1; return down ? { status: 503, json: { msg: 'Fixture unavailable' } }
      : { status: 200, json: tokenResponse(accounts.owner, Date.now() + 4_000_000) } },
    materialPurchase: (rpc) => { if (rpc === 'djm_list_material_parts') reads += 1; return { status: 200, json: [] } },
    inventory: () => ({ status: 200, json: [] }),
  })
  page.on('request', (request) => { if (request.url().includes('/rpc/')) used.push(request.headers().authorization ?? '') })
  await login(page, accounts.owner, '/belanja/baru')
  const note = page.getByLabel(/^Catatan/)
  await note.fill('Belum disimpan')
  const before = reads
  down = true
  await page.clock.fastForward(3_700_000)
  await expect.poll(() => renewals).toBeGreaterThan(0)
  await expect(note).toHaveValue('Belum disimpan')
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toHaveCount(0)
  down = false
  const failed = renewals
  await page.clock.fastForward(120_000)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => renewals).toBeGreaterThan(failed)
  await expect(note).toHaveValue('Belum disimpan')
  expect(reads).toBe(before)
  expect(used).not.toContain('Bearer ')
})
