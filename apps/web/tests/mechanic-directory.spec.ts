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

test.describe('Aktifkan kembali mekanik', () => {
  test.skip(process.env.VITE_DJM_MECHANIC_API !== 'true' || process.env.VITE_DJM_MECHANIC_REACTIVATION_API !== 'true',
    'Aktifkan kedua API mekanik pada build pengujian.')

  const inactive = {
    mechanic_id: '01700000-0000-4000-a000-000000000021', name: 'Mekanik Uji', phone: '+6281230000170',
    specialization: 'Pemeriksaan sistem kelistrikan kendaraan', is_active: false, row_version: 2,
  }

  test('Owner dapat mengaktifkan kembali dari filter Nonaktif dan daftar dimuat ulang', async ({ page, context }) => {
    let mechanic = inactive
    let attempts = 0
    await stubSupabase(context, {
      mechanics: ({ p_status }) => {
        const items = p_status === 'all' || mechanic.is_active === (p_status === 'active') ? [mechanic] : []
        return { status: 200, json: { items, total: items.length } }
      },
      reactivateMechanic: (args, account) => {
        expect(account.role).toBe('owner')
        expect(args).toEqual({ p_mechanic_id: inactive.mechanic_id, p_expected_version: inactive.row_version })
        attempts++
        if (attempts === 1) return { status: 503, json: { message: 'Service unavailable' } }
        mechanic = { ...mechanic, is_active: true, row_version: 3 }
        return { status: 200, json: mechanic }
      },
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await login(page, accounts.owner, '/lainnya/master-data/mekanik')
    const status = page.getByRole('combobox', { name: 'Status mekanik' })
    await status.click()
    await page.getByRole('option', { name: 'Nonaktif', exact: true }).click()
    const launch = page.getByRole('button', { name: 'Aktifkan kembali Mekanik Uji' })
    await launch.click()
    const dialog = page.getByRole('dialog', { name: 'Aktifkan Kembali Mekanik' })
    await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(launch).toBeFocused()
    expect(attempts).toBe(0)

    await page.setViewportSize({ width: 320, height: 740 })
    await expect(launch).toHaveText('Aktifkan kembali')
    expect(await page.locator('.mechanic-list-card').evaluate((card) => card.scrollWidth <= card.clientWidth)).toBe(true)
    await launch.click()
    const confirm = dialog.getByRole('button', { name: 'Aktifkan kembali', exact: true })
    await confirm.click()
    await expect(dialog.getByRole('alert')).toContainText('Perubahan belum terkonfirmasi')
    await confirm.click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Mekanik Uji berhasil diaktifkan kembali.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Hasil daftar mekanik' })).toBeFocused()
    await expect(page.getByText('Tidak ada mekanik yang cocok')).toBeVisible()
    await status.click()
    await page.getByRole('option', { name: 'Aktif', exact: true }).click()
    await expect(page.getByText('Mekanik Uji', { exact: true }).filter({ visible: true })).toBeVisible()
    await expect(launch).toHaveCount(0)
    expect(attempts).toBe(2)
  })

  test('Admin dapat melihat mekanik nonaktif tanpa aksi pengaktifan', async ({ page, context }) => {
    await stubSupabase(context, { mechanics: () => ({ status: 200, json: { items: [inactive], total: 1 } }) })
    await login(page, accounts.admin, '/lainnya/master-data/mekanik')
    await expect(page.getByText('Mekanik Uji', { exact: true }).filter({ visible: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Aktifkan kembali Mekanik Uji' })).toHaveCount(0)
  })
})
