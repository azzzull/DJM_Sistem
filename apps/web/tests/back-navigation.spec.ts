import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test('panah kembali tidak menambah riwayat sehingga back HP tidak berputar', async ({ page, context }) => {
  await stubSupabase(context, { inventory: () => ({ status: 200, json: [] }) })
  await login(page, accounts.owner, '/')
  await page.goto('/lainnya')
  await page.getByRole('main').getByRole('link', { name: /Master Data/ }).click()
  await page.getByRole('main').getByRole('link', { name: /Supplier/ }).click()
  await page.getByRole('link', { name: 'Kembali ke Master Data' }).click()
  await expect(page).toHaveURL('/lainnya/master-data')
  await page.goBack()
  await expect(page).toHaveURL('/lainnya')
})

test('aplikasi terpasang yang dibuka langsung di halaman dalam kembali ke Beranda, bukan keluar', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.owner, '/')
  const installed = await context.newPage()
  await installed.addInitScript(() => {
    const original = window.matchMedia.bind(window)
    window.matchMedia = (query) => query === '(display-mode: standalone)'
      ? { ...original(query), matches: true } as MediaQueryList : original(query)
  })
  await installed.goto('/lainnya/master-data')
  await expect(installed.getByRole('heading', { name: 'Master Data' })).toBeVisible()
  await installed.goBack()
  await expect(installed).toHaveURL('/')
  await expect(installed.getByRole('heading', { level: 1 })).toBeVisible()
})
