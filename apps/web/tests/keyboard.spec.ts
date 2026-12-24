import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const height = 780
const inset = 360
const ok = (json: object | null) => ({ status: 200, json })

/** Meniru keyboard iPhone/Android: visual viewport memendek, layout viewport tetap. */
async function keyboard(page: Page, size: number) {
  await page.evaluate((size) => {
    const viewport = window.visualViewport!
    if (size) Object.defineProperty(viewport, 'height', { value: innerHeight - size, configurable: true })
    else Reflect.deleteProperty(viewport, 'height')
    viewport.dispatchEvent(new Event('resize'))
  }, size)
}

async function expectAboveKeyboard(field: Locator) {
  await expect.poll(async () => {
    const { y, height: size } = (await field.boundingBox())!
    return y >= 0 && y + size <= height - inset
  }).toBe(true)
  // Tidak tertutup elemen lain (topbar atau bar tombol).
  expect(await field.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
  })).toBe(true)
}

async function prepare(page: Page, path: string) {
  await stubSupabase(page.context(), { inventory: () => ok([]), servicePricelist: () => ok([]), pkb: () => ok([]),
    customer: () => ok([]), vehicleRegistry: () => ok([]), catalogManagement: () => ok([]), materialPurchase: () => ok([]),
    cashier: () => ok({ total: 0, items: [] }) })
  await page.setViewportSize({ width: 390, height })
  await login(page, accounts.admin, path)
}

for (const path of ['/servis', '/servis/baru', '/lainnya/master-data/pelanggan', '/lainnya/master-data/kendaraan', '/stok', '/kasir', '/belanja/baru']) {
  test(`setiap isian terlihat saat keyboard muncul dan bottom nav kembali ke bawah: ${path}`, async ({ page }) => {
    await prepare(page, path)
    const nav = page.locator('.bottom-nav')
    await expect(nav).toBeVisible()
    await page.waitForLoadState('networkidle')
    const resting = await nav.boundingBox()
    expect(resting!.y + resting!.height).toBe(height)
    await expect(page.locator('#root')).toHaveCSS('position', 'fixed')
    const fields = page.locator('main').locator('input:not([type=checkbox], [type=radio], [type=file], [type=hidden], [readonly], :disabled), textarea').filter({ visible: true })
    const count = await fields.count()
    test.skip(count === 0, 'Fitur halaman ini tidak aktif pada fixture.')
    for (let index = 0; index < count; index += 1) {
      const field = fields.nth(index)
      // Huruf di bawah 16px membuat iPhone memperbesar halaman saat isian difokuskan.
      expect(await field.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16)
      await field.evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }))
      await keyboard(page, inset)
      await expect(nav).toBeHidden()
      await expectAboveKeyboard(field)
      await keyboard(page, 0)
      await expect(nav).toBeVisible()
      expect(await nav.boundingBox()).toEqual(resting)
    }
    // Pindah isian selagi keyboard terbuka.
    await fields.first().focus()
    await keyboard(page, inset)
    await fields.last().evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }))
    await expectAboveKeyboard(fields.last())
    await fields.last().blur()
    await keyboard(page, 0)
    await expect(nav).toBeVisible()
    expect(await nav.boundingBox()).toEqual(resting)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
  })
}

test('isian dialog mengikuti keyboard dan bottom nav kembali setelah dialog ditutup', async ({ page }) => {
  await prepare(page, '/servis/baru')
  const nav = page.locator('.bottom-nav')
  const resting = await nav.boundingBox()
  await page.getByRole('button', { name: /Tambah Pelanggan/ }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Pelanggan' })
  const fields = dialog.locator('input:not([type=checkbox], [type=radio], [type=hidden]), textarea')
  await fields.first().focus()
  await keyboard(page, inset)
  for (let index = 0; index < await fields.count(); index += 1) {
    await fields.nth(index).evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }))
    await expectAboveKeyboard(fields.nth(index))
  }
  await keyboard(page, 0)
  await dialog.getByRole('button', { name: 'Tutup dialog' }).click()
  await expect(dialog).toBeHidden()
  await expect(nav).toBeVisible()
  expect(await nav.boundingBox()).toEqual(resting)
})
