import { chromium, expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const viewports = [320, 360, 375, 390, 430, 700, 701, 768, 850, 851, 1024, 1440]
const adminPages = [
  ['/', 'Halo, Admin'],
  ['/servis', 'Pekerjaan Servis'],
  ['/stok', 'Stok Barang'],
  ['/kasir', 'Kasir'],
  ['/lainnya', 'Menu Lainnya'],
] as const
test.beforeEach(({ context }) => stubSupabase(context))

async function enterShell(page: Page, role: 'owner' | 'admin' = 'admin') {
  await login(page, accounts[role])
  await expect(page.getByRole('navigation', { name: 'Navigasi utama' })).toBeVisible()
}

async function assertNoOverflow(page: Page) {
  const widths = await page.evaluate(() => {
    const region = document.querySelector('.shell, .auth-screen')!
    const viewport = document.documentElement.clientWidth
    return {
      viewport,
      page: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      region: region.scrollWidth,
      regionViewport: region.clientWidth,
      outside: Array.from(document.querySelectorAll('main :is(a, button, input, h1, h2, .card)'))
        .filter((element) => {
          const rect = element.getBoundingClientRect()
          return rect.width > 0 && (rect.left < -1 || rect.right > viewport + 1)
        })
        .map((element) => element.tagName + ' ' + element.className),
    }
  })
  expect(widths.page).toBeLessThanOrEqual(widths.viewport)
  expect(widths.body).toBeLessThanOrEqual(widths.viewport)
  expect(widths.region).toBeLessThanOrEqual(widths.regionViewport)
  expect(widths.outside).toEqual([])
}

async function assertFits(locator: Locator, page: Page) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  const viewport = page.viewportSize()!
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1)
  const noOverflow = await locator.evaluate((element) => element.scrollWidth <= element.clientWidth)
  expect(noOverflow).toBe(true)
}

test('Buat PKB sejajar dengan judul Admin dan fokus navigasi bebas bingkai halaman', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await enterShell(page)
  const main = page.getByRole('main')
  const greeting = page.getByRole('heading', { name: 'Halo, Admin', exact: true })
  const create = main.getByRole('link', { name: 'Buat PKB', exact: true })
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 780 })
    // Dua pembacaan terpisah: tunggu tata letak selesai berganti setelah lebar layar berubah.
    await expect.poll(async () => {
      const [titleBox, actionBox] = await Promise.all([greeting.boundingBox(), create.boundingBox()])
      return titleBox && actionBox && titleBox.x < actionBox.x &&
        Math.abs(titleBox.y + titleBox.height / 2 - actionBox.y - actionBox.height / 2) < 8
    }).toBe(true)
    await assertNoOverflow(page)
  }

  await page.setViewportSize({ width: 390, height: 780 })
  await create.click()
  await expect(page).toHaveURL('/servis/baru')
  await expect(main).toBeFocused()
  await expect(main).toHaveCSS('outline-style', 'none')
  await page.getByRole('navigation', { name: 'Navigasi utama' }).getByRole('link', { name: 'Beranda' }).click()
  await expect(main).toBeFocused()
  await expect(main).toHaveCSS('outline-style', 'none')

  const skip = page.getByRole('link', { name: 'Lewati ke konten' })
  await skip.focus()
  await skip.press('Enter')
  await expect(main).toBeFocused()
  await expect(greeting).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Tab')
  await expect(create).toBeFocused()
  await expect(create).toHaveCSS('outline-style', 'solid')
})

for (const width of viewports) {
  test(`audit shell dan overlay pada ${width}px`, async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width, height: 780 })
    await enterShell(page)

    for (const [path, heading] of adminPages) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible()
      await expect(page.locator('.topbar')).toHaveCount(width > 850 ? 0 : 1)
      await assertNoOverflow(page)
      if (path === '/') await page.screenshot({ path: testInfo.outputPath('beranda.png'), fullPage: true })
    }

    await page.goto('/stok')
    const select = page.getByRole('combobox', { name: 'Ketersediaan' })
    await select.focus()
    await page.keyboard.press('ArrowDown')
    const listbox = page.getByRole('listbox')
    await expect(listbox).toBeVisible()
    await assertFits(listbox, page)
    await assertNoOverflow(page)
    await page.screenshot({ path: testInfo.outputPath('dropdown.png') })
    await page.keyboard.press('Escape')
    await expect(listbox).toBeHidden()
    await expect(select).toBeFocused()

    const mobile = width <= 700
    const root = page.locator(mobile ? '.bottom-nav' : '.sidebar')
    const nav = page.getByRole('navigation', { name: 'Navigasi utama' })
    await expect(root).toBeVisible()
    await expect(page.locator(mobile ? '.sidebar' : '.bottom-nav')).toBeHidden()
    await expect(nav.getByRole('link')).toHaveCount(width > 850 ? 9 : 5)
    await expect(nav.getByRole('link', { name: 'Lainnya' })).toHaveCount(width > 850 ? 0 : 1)
    await expect(nav.getByRole('link', { name: 'Master Data' })).toHaveCount(width > 850 ? 1 : 0)
    await expect(nav.getByRole('link', { name: 'Stok' })).toHaveAttribute('aria-current', 'page')

    await page.setViewportSize({ width, height: mobile ? 550 : 420 })
    await page.goto('/lainnya')
    const before = await root.boundingBox()
    const scrollRegion = page.locator(mobile ? '.shell' : 'html')
    await scrollRegion.evaluate((element) => element.scrollTo(0, element.scrollHeight))
    await expect.poll(() => scrollRegion.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    const after = await root.boundingBox()
    expect(after?.y).toBe(before?.y)
    if (mobile) {
      const scrollBox = await scrollRegion.boundingBox()
      expect(scrollBox!.y + scrollBox!.height).toBeLessThanOrEqual(after!.y)
      const end = await page.locator('.menu-list > li').last().boundingBox()
      expect(end!.y + end!.height).toBeLessThanOrEqual(after!.y)
    } else {
      expect(after?.y).toBe(0)
    }

    await nav.getByRole('link', { name: /^Servis/ }).click()
    await expect(page).toHaveURL(/\/servis$/)
    await expect(page.getByRole('main')).toBeFocused()
    const input = page.getByRole('searchbox')
    await input.fill('u'.repeat(250))
    await expect(input).toBeFocused()
    const inputBox = await input.boundingBox()
    if (mobile) expect(inputBox!.y + inputBox!.height).toBeLessThan(after!.y)
    await assertNoOverflow(page)
    expect(errors).toEqual([])
  })
}

test('Pengaturan dibuka dari menu akun di ponsel dan desktop', async ({ page }) => {
  await enterShell(page, 'owner')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Akun', exact: true }).click()
    const menu = page.getByRole('dialog', { name: 'Akun' })
    await assertFits(menu, page)
    await assertNoOverflow(page)
    if (process.env.DJM_SHOT) await page.screenshot({ path: `${process.env.DJM_SHOT}/akun-${width}.png` })
    await menu.getByRole('link', { name: 'Pengaturan' }).click()
    await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
    await expect(menu).toHaveCount(0)
  }
})

test('panel akun dan notifikasi menutup saat tablet diputar ke tata letak lain', async ({ page }) => {
  await enterShell(page, 'owner')
  for (const name of ['Akun', 'Notifikasi']) {
    await page.setViewportSize({ width: 820, height: 1180 })
    await page.getByRole('button', { name, exact: true }).click()
    const panel = page.getByRole('dialog', { name })
    await expect(panel).toBeVisible()
    await page.setViewportSize({ width: 1180, height: 820 })
    await expect(panel).toHaveCount(0)
    await page.getByRole('button', { name, exact: true }).click()
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
  }
})

test('dialog informatif memblokir scroll halaman, mendukung klik luar dan reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 520 })
  await enterShell(page)
  const trigger = page.getByRole('button', { name: 'Notifikasi', exact: true })
  await trigger.click()
  const panel = page.getByRole('dialog', { name: 'Notifikasi' })
  await expect(panel).toHaveCSS('animation-name', 'none')
  const shell = page.locator('.shell')
  const start = await shell.evaluate((element) => element.scrollTop)
  await page.mouse.move(3, 100)
  await page.mouse.wheel(0, 300)
  await page.mouse.click(3, 100)
  await expect(panel).toBeHidden()
  // Lonceng mengabaikan klik 400 ms setelah panel ditutup klik luar.
  await expect(async () => {
    await trigger.click()
    await expect(panel).toBeVisible({ timeout: 300 })
  }).toPass()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(await shell.evaluate((element) => element.scrollTop)).toBe(start)
})

test('navigasi dan shell khusus Owner tersedia pada ponsel dan desktop', async ({ page }, testInfo) => {
  await enterShell(page, 'owner')
  for (const width of viewports) {
    await page.setViewportSize({ width, height: 780 })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Ringkasan Bengkel' })).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Navigasi utama' })
    await expect(nav.getByRole('link')).toHaveText(width > 850
      ? ['Beranda', 'Servis / PKB', 'Stok', 'Kasir', 'Kendaraan Menginap', 'Pengingat Servis', 'Persetujuan', 'Laporan', 'Belanja Material', 'Pengadaan', 'Master Data']
      : ['Beranda', 'Persetujuan', 'Servis', 'Laporan', 'Lainnya'])
    await expect(page.getByRole('button', { name: 'Notifikasi', exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Akun', exact: true })).toHaveCount(1)
    await assertNoOverflow(page)
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath(`owner-${width}.png`), fullPage: true })
    }
    await nav.getByRole('link', { name: 'Persetujuan' }).click()
    await expect(page.getByRole('heading', { name: 'Persetujuan', exact: true })).toBeVisible()
    await assertNoOverflow(page)
    await nav.getByRole('link', { name: 'Laporan' }).click()
    await expect(page.getByRole('heading', { name: 'Laporan Bengkel' })).toBeVisible()
    await assertNoOverflow(page)
  }

  for (const [path, heading] of [['/persetujuan', 'Persetujuan'], ['/laporan', 'Laporan Bengkel']] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
  }

  await page.setViewportSize({ width: 390, height: 780 })
  await page.getByRole('navigation').getByRole('link', { name: 'Lainnya' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Stok' }).click()
  await expect(page.getByRole('heading', { name: 'Stok Barang' })).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Lainnya' })).toHaveAttribute('aria-current', 'location')
})

test('kontrol desktop tetap terlihat saat sidebar digulir dan mengembalikan fokus dialog', async ({ page, context }) => {
  await stubSupabase(context, {
    catalog: () => ({ status: 200, json: [] }),
    catalogManagement: () => ({ status: 200, json: [] }),
  })
  await page.setViewportSize({ width: 1024, height: 390 })
  await enterShell(page, 'owner')
  const nav = page.getByRole('navigation', { name: 'Navigasi utama' })
  const profile = page.locator('.sidebar-profile').getByRole('button', { name: 'Akun' })
  const bell = page.locator('.sidebar-header').getByRole('button', { name: 'Notifikasi' })
  await expect(profile).toContainText('Owner Uji')
  await nav.evaluate((element) => element.scrollTo(0, element.scrollHeight))
  expect(await nav.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(profile).toBeInViewport({ ratio: 1 })
  await expect(bell).toBeInViewport({ ratio: 1 })
  await bell.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Notifikasi' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bell).toBeFocused()
  await profile.click()
  const menu = page.getByRole('dialog', { name: 'Akun' })
  await expect(menu.getByRole('button', { name: 'Keluar' })).toBeInViewport({ ratio: 1 })
  await expect(menu.getByRole('link', { name: 'Pengaturan' })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(profile).toBeFocused()
  await nav.getByRole('link', { name: 'Master Data' }).click()
  await expect(nav.getByRole('link', { name: 'Master Data' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: 'Merek & Model Kendaraan' }).click()
  await expect(nav.getByRole('link', { name: 'Master Data' })).toHaveAttribute('aria-current', 'location')
  await expect(page.locator('.topbar')).toHaveCount(0)
})

test('Admin melihat halaman akses terbatas dan 404 yang dapat dinavigasi', async ({ page }) => {
  await enterShell(page)
  for (const path of ['/persetujuan', '/laporan']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Akses terbatas' })).toBeVisible()
    await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(9)
  }
  await page.goto('/tidak-ada')
  await expect(page.getByRole('heading', { name: 'Halaman tidak ditemukan' })).toBeVisible()
  await page.getByRole('link', { name: 'Kembali ke Beranda' }).click()
  await expect(page.getByRole('heading', { name: 'Halo, Admin' })).toBeVisible()
})

test('keyboard simulasi PKB mengisolasi scroll form dan memulihkan posisi bottom nav', async ({ page }) => {
  const customerId = '7f64c85c-d92e-4a93-9b41-5cdc849ad001'
  const vehicle = { vehicle_id: '7f64c85c-d92e-4a93-9b41-5cdc849ad002', brand: 'Kia', model: 'Rio', plate: 'B 1601 QA' }
  await stubSupabase(page.context(), {
    vehicles: () => ({ status: 200, json: [vehicle] }),
    customer: (rpc) => ({ status: 200, json: rpc === 'djm_search_customers'
      ? { items: [{ id: customerId, name: 'Pelanggan QA', phone: null }] }
      : { id: customerId, name: 'Pelanggan QA', phone: null, whatsapp_phone: null, address: null, note: null, is_active: true, row_version: 1 } }),
    vehicleRegistry: () => ({ status: 200, json: { ...vehicle, is_active: true, year: null, owner_name: 'Pelanggan QA', chassis_number: null,
      chassis_verified: false, engine_number: null, row_version: 1, brand_id: null, model_id: null, color: null, owner_since: null,
      last_odometer_km: null, plate_history: { items: [], total: 0 }, engine_history: { items: [], total: 0 }, latest_oil_change: null, next_oil_reminder: null } }),
  })
  await page.setViewportSize({ width: 390, height: 780 })
  await login(page, accounts.admin, '/servis/baru')
  await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill('Pelanggan QA')
  await page.getByRole('option', { name: /Pelanggan QA/ }).click()
  await page.getByRole('radio', { name: /B 1601 QA/ }).check()
  await page.getByRole('button', { name: 'Lanjut ke Data Masuk' }).click()
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /interactive-widget=resizes-visual/)
  const shell = page.locator('.shell')
  const nav = page.locator('.bottom-nav')
  const note = page.getByRole('textbox', { name: 'Catatan tambahan' })
  const navGeometry = () => nav.evaluate((element) => {
    const { top, bottom, height } = element.getBoundingClientRect()
    return { top, bottom, height }
  })
  const originalNav = await navGeometry()
  expect(originalNav.bottom).toBe(780)
  expect(originalNav.height).toBe(52)
  await expect(nav).toHaveCSS('padding-top', '6px')
  await expect(nav).toHaveCSS('padding-bottom', '2px')
  expect(await nav.getByRole('link').first().evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)

  async function simulateKeyboard(inset: number, offsetTop = 0) {
    await page.evaluate(({ inset, offsetTop }) => {
      const viewport = window.visualViewport!
      if (inset) {
        Object.defineProperty(viewport, 'height', { value: innerHeight - inset, configurable: true })
        Object.defineProperty(viewport, 'offsetTop', { value: offsetTop, configurable: true })
      } else {
        Reflect.deleteProperty(viewport, 'height')
        Reflect.deleteProperty(viewport, 'offsetTop')
      }
      viewport.dispatchEvent(new Event(offsetTop ? 'scroll' : 'resize'))
    }, { inset, offsetTop })
  }

  await expect(page.locator('#root')).toHaveCSS('position', 'fixed')
  await note.focus()
  await note.fill('Hubungi sebelum estimasi')
  for (const inset of [320, 360]) {
    await simulateKeyboard(inset)
    await expect(nav).toBeHidden()
    await expect.poll(async () => (await shell.boundingBox())!.height).toBe(780 - inset)
    await expect.poll(async () => {
      const { y, height } = (await note.boundingBox())!
      return y + height
    }).toBeLessThanOrEqual(780 - inset)
    await shell.evaluate((element) => { element.scrollTop = 0 })
    await simulateKeyboard(inset, 32)
    await expect.poll(async () => (await shell.boundingBox())!.height).toBe(780 - inset + 32)
    expect(await shell.evaluate((element) => element.scrollTop)).toBe(0)
    // The browser must let the user scroll away from the active field.
    await page.mouse.move(190, 160)
    await page.mouse.wheel(0, 500)
    await expect.poll(() => shell.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    await expect(nav).toBeHidden()
    await simulateKeyboard(0)
    await expect(nav).toBeVisible()
    await expect.poll(async () => (await shell.boundingBox())!.height).toBe(originalNav.top)
    expect(await navGeometry()).toEqual(originalNav)
  }
  await expect(note).toHaveValue('Hubungi sebelum estimasi')

  // Some platforms shrink the layout viewport too.
  await page.setViewportSize({ width: 390, height: 420 })
  await expect(nav).toBeHidden()
  await page.setViewportSize({ width: 390, height: 780 })
  await expect(nav).toBeVisible()
  expect(await navGeometry()).toEqual(originalNav)

  // Recover on blur even if the browser hasn't reported the full viewport yet.
  await simulateKeyboard(320)
  await expect(nav).toBeHidden()
  await note.blur()
  await expect(nav).toBeVisible()
  expect(await navGeometry()).toEqual(originalNav)
  await simulateKeyboard(0)

  await page.getByRole('button', { name: 'Tanggal dan waktu masuk' }).click()
  const picker = page.getByRole('dialog', { name: 'Pilih tanggal dan waktu' })
  const hour = picker.getByRole('textbox', { name: 'Jam (00–23)' })
  await hour.focus()
  await simulateKeyboard(360)
  await expect(nav).toBeHidden()
  await expect.poll(async () => {
    const { y, height } = (await hour.boundingBox())!
    return y + height
  }).toBeLessThanOrEqual(420)
  await simulateKeyboard(0)
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(nav).toBeVisible()
  expect(await navGeometry()).toEqual(originalNav)
  await shell.evaluate((element) => { element.scrollTop = 0 })
  await page.mouse.move(190, 160)
  await page.mouse.wheel(0, 500)
  await expect.poll(() => shell.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect(await navGeometry()).toEqual(originalNav)
  await assertNoOverflow(page)
})

test('safe area simulasi memisahkan bottom nav dan form saat viewport memendek', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await enterShell(page)
  await page.getByRole('link', { name: 'Servis', exact: true }).click()
  await page.addStyleTag({ content: ':root { --safe-top: 24px; --safe-left: 16px; --safe-right: 16px; --safe-bottom: 34px }' })

  const input = page.getByRole('searchbox')
  await input.focus()
  await page.setViewportSize({ width: 320, height: 360 })
  await expect(input).toBeFocused()
  await expect(page.locator('.topbar')).toHaveCSS('padding-top', '24px')
  const bottom = page.locator('.bottom-nav')
  const lastTab = bottom.getByRole('link', { name: 'Lainnya' })
  await expect(bottom).toHaveCSS('padding-bottom', '34px')
  // Keyboard yang memendekkan layout: nav hilang dan isian tetap terlihat.
  await expect(bottom).toBeHidden()
  await expect.poll(async () => {
    const field = (await input.boundingBox())!
    return field.y + field.height
  }).toBeLessThanOrEqual(360)
  await input.blur()
  await expect(bottom).toBeVisible()
  const tab = (await lastTab.boundingBox())!
  expect(tab.y + tab.height).toBeLessThanOrEqual(360 - 34)
  await assertNoOverflow(page)
})

test('Chrome mendeteksi PWA yang dapat dipasang pada profil reguler', async ({ baseURL }) => {
  const installed = await chromium.launchPersistentContext('', {
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    baseURL,
  })
  try {
    const page = installed.pages()[0] ?? await installed.newPage()
    await page.goto('/')
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
    const cdp = await installed.newCDPSession(page)
    expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([])
    await cdp.detach()
  } finally {
    await installed.close()
  }
})

test('aset PWA tersedia offline dan rute terlindungi memerlukan verifikasi ulang', async ({ page, context, request }) => {
  const manifest = await request.get('/manifest.webmanifest')
  expect(manifest.ok()).toBe(true)
  expect(await manifest.json()).toMatchObject({
    name: 'Diant Jaya Motor',
    display: 'standalone',
    theme_color: '#ED1B24',
    icons: [{ sizes: '192x192' }, { sizes: '512x512' }],
  })
  await enterShell(page)
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  // At least one authenticated profile request has completed before inspecting the precache.
  const cachedPaths = await page.evaluate(async () => {
    const names = await caches.keys()
    const entries = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()))
    return entries.flat().map(({ url }) => new URL(url))
      .map(({ origin, pathname }) => ({ sameOrigin: origin === location.origin, pathname }))
  })
  expect(cachedPaths).toContainEqual({ sameOrigin: true, pathname: '/index.html' })
  expect(cachedPaths.filter(({ sameOrigin, pathname }) => !sameOrigin || /^\/(api|auth|rest)\//.test(pathname))).toEqual([])
  await context.setOffline(true)
  await page.goto('/stok')
  await expect(page.getByRole('alert')).toContainText('Anda sedang offline')
  for (const width of viewports) {
    await page.setViewportSize({ width, height: 780 })
    await assertNoOverflow(page)
  }
  await expect(page.getByRole('heading', { name: 'Stok Barang' })).toHaveCount(0)
  await expect.poll(() => page.locator('.auth-logo').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await context.setOffline(false)
  await page.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(page.getByRole('heading', { name: 'Stok Barang' })).toBeVisible()
})

test.describe('status saat memuat modul', () => {
  test.use({ serviceWorkers: 'block' })

  test('tampilkan loading, error, dan coba ulang tanpa overflow', async ({ page }, testInfo) => {
    let release: () => void = () => {}
    const paused = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/assets/ModulePage-*.js', async (route) => {
      await paused
      await route.abort()
    }, { times: 1 })
    await enterShell(page)
    await page.getByRole('navigation').getByRole('link', { name: /^Servis/ }).click()
    await expect(page.getByText('Memuat halaman…')).toBeVisible()
    for (const width of viewports) {
      await page.setViewportSize({ width, height: 780 })
      await assertNoOverflow(page)
      if (width === 320) await page.screenshot({ path: testInfo.outputPath('loading-320.png') })
    }
    release()
    await expect(page.getByRole('alert')).toContainText('Halaman gagal dimuat')
    for (const width of viewports) {
      await page.setViewportSize({ width, height: 780 })
      await assertNoOverflow(page)
      if (width === 320) await page.screenshot({ path: testInfo.outputPath('error-320.png') })
    }
    await page.getByRole('button', { name: 'Muat ulang' }).click()
    await expect(page.getByRole('heading', { name: 'Pekerjaan Servis' })).toBeVisible()
  })
})
