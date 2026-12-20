import { expect, test } from '@playwright/test'

test('hub Master Data dan rute Sparepart memuat shell jaringan dengan cadangan offline', async ({ context, page }) => {
  await page.goto('/masuk')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  const hub = '/lainnya/master-data'
  const list = `${hub}/sparepart`
  const detail = `${list}/02800000-0000-4000-a000-000000000012`
  for (const path of [hub, `${hub}/?djm=028`, list, `${detail}?djm=028`]) {
    const upstream = context.waitForEvent('request', (request) => {
      const url = new URL(request.url())
      return Boolean(request.serviceWorker()) && `${url.pathname}${url.search}` === path
    })
    const [response] = await Promise.all([page.goto(path), upstream])
    expect(response?.ok()).toBe(true)
    expect(response?.fromServiceWorker()).toBe(true)
  }

  await context.setOffline(true)
  const offline = await page.goto(detail)
  expect(offline?.ok()).toBe(true)
  expect(offline?.fromServiceWorker()).toBe(true)
  await expect(page.locator('script[type="module"][src^="/assets/"]')).toHaveCount(1)
})
