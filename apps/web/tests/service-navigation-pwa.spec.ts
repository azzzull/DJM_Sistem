import { expect, test } from '@playwright/test'

test('navigasi Servis memakai shell jaringan dengan cadangan precache ketika offline', async ({ context, page }) => {
  await page.goto('/masuk')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  const detailPath = '/servis/02700000-0000-4000-a000-000000000012'
  const paths = ['/servis', '/servis/baru', detailPath]
  for (const path of paths) {
    const request = context.waitForEvent('request', (candidate) =>
      Boolean(candidate.serviceWorker()) && new URL(candidate.url()).pathname === path)
    const [response] = await Promise.all([page.goto(path), request])
    expect(response?.ok()).toBe(true)
    expect(response?.fromServiceWorker()).toBe(true)
  }

  await context.setOffline(true)
  const offline = await page.goto(detailPath)
  expect(offline?.ok()).toBe(true)
  expect(offline?.fromServiceWorker()).toBe(true)
  await expect(page.locator('script[type="module"][src^="/assets/"]')).toHaveCount(1)
})
