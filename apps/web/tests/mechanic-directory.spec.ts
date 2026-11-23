import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test('Tambah Mekanik menempel di bawah pada mobile dan di tengah pada desktop', async ({ page, context }) => {
  test.skip(process.env.VITE_DJM_MECHANIC_API !== 'true', 'Aktifkan API mekanik pada build pengujian.')
  await stubSupabase(context)
  await login(page, accounts.admin, '/lainnya/master-data/mekanik')
  const launch = page.getByRole('button', { name: 'Tambah Mekanik' })
  for (const { width, height } of [{ width: 320, height: 740 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize({ width, height })
    await launch.click()
    const dialog = page.getByRole('dialog', { name: 'Tambah Mekanik' })
    await expect(dialog.getByRole('textbox', { name: 'Nama mekanik' })).toBeFocused()
    const panel = dialog.locator('.dialog-panel')
    expect(await panel.evaluate((element, mobile) => {
      const { top, bottom, left, right } = element.getBoundingClientRect()
      const verticallyAligned = mobile ? Math.abs(bottom - innerHeight) < 1 : Math.abs(top + bottom - innerHeight) < 1
      return verticallyAligned && left >= 0 && right <= innerWidth && element.scrollWidth <= element.clientWidth
    }, width <= 700)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(launch).toBeFocused()
  }
})
