import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, relative, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_PWA_UPGRADE !== 'true', 'Uji upgrade membutuhkan dua build di origin yang sama.')

// Portable model of the legacy cache-first Workbox shell. A prior artifact can replace it.
const legacyShell = '<!doctype html><html><body><label>Email<input></label><script>navigator.serviceWorker.register("/sw.js")</script></body></html>'
const legacyWorker = `const name='workbox-precache-v2-'+self.registration.scope;
self.addEventListener('install',event=>event.waitUntil(caches.open(name).then(cache=>cache.add('/index.html'))));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{if(event.request.mode==='navigate')event.respondWith(caches.open(name).then(cache=>cache.match('/index.html')))});`
const contentTypes: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg', '.png': 'image/png',
}

const workerBuild = (page: Page) => page.evaluate(() => new Promise((resolve) => {
  const channel = new MessageChannel()
  const timer = setTimeout(() => { channel.port1.close(); resolve(null) }, 700)
  channel.port1.onmessage = ({ data }) => { clearTimeout(timer); channel.port1.close(); resolve(data) }
  navigator.serviceWorker.controller?.postMessage('DJM_RELEASE', [channel.port2])
}))

test('upgrade dari PWA lama lalu dari rilis modern mempertahankan draf sampai pengguna memilih muat ulang', async ({ context, page }) => {
  test.setTimeout(65_000)
  const current = resolve('node_modules/.cache/djm-e2e')
  const next = resolve('node_modules/.cache/djm-e2e-next')
  const previous = process.env.DJM_E2E_PRIOR_BUILD ? resolve(process.env.DJM_E2E_PRIOR_BUILD) : null
  const currentId = JSON.parse(await readFile(resolve(current, 'release.json'), 'utf8')).id
  const nextId = JSON.parse(await readFile(resolve(next, 'release.json'), 'utf8')).id
  expect(currentId).not.toBe(nextId)
  let root = previous
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const path = extname(url.pathname) ? url.pathname : '/index.html'
    let content: string | Buffer
    try {
      if (root) {
        const file = resolve(root, `.${path}`)
        if (relative(root, file).startsWith('..')) throw new Error('Outside build')
        content = await readFile(file)
      } else {
        content = path === '/sw.js' ? legacyWorker : legacyShell
      }
      response.writeHead(200, { 'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
      response.end(content)
    } catch { response.writeHead(404).end() }
  })
  await new Promise<void>((start) => server.listen(0, '127.0.0.1', start))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const path = `${origin}/lainnya/master-data/sparepart`
  try {
    // A real prior release uses production configuration. Keep this isolated test offline from that backend.
    await context.route('https://*.supabase.co/**', (route) => route.abort())
    await stubSupabase(context, { inventory: () => ({ status: 200, json: [] }) })
    await page.goto(`${origin}/masuk`)
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    const oldDraft = page.getByRole('textbox', { name: 'Email', exact: true })
    await oldDraft.fill('draft@example.test', { timeout: 8000 })

    root = current
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update().then(() => undefined))
    await expect.poll(() => workerBuild(page)).toBe(currentId)
    await expect(oldDraft).toHaveValue('draft@example.test')
    expect(await page.evaluate(() => caches.has(`workbox-precache-v2-${location.origin}/`))).toBe(true)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-djm-build', currentId)

    await login(page, accounts.owner, path)
    await expect(page.getByRole('heading', { name: 'Master Sparepart' })).toBeVisible()
    await page.evaluate(() => {
      const form = document.createElement('form')
      form.innerHTML = '<label>Draf uji<input></label>'
      document.querySelector('main')?.append(form)
    })
    const draft = page.getByLabel('Draf uji')
    await draft.fill('Pekerjaan belum disimpan')
    const otherTab = await context.newPage()
    await otherTab.goto(path)
    await expect(otherTab.getByRole('heading', { name: 'Master Sparepart' })).toBeVisible()

    root = next
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update().then(() => undefined))
    const refresh = page.getByRole('button', { name: 'Muat ulang DJM' })
    await expect(refresh).toBeVisible()
    await expect(draft).toHaveValue('Pekerjaan belum disimpan')
    await refresh.click()
    await expect(page.getByText('Selesaikan pekerjaan dan tutup formulir sebelum memuat ulang.')).toBeVisible()
    await expect(draft).toHaveValue('Pekerjaan belum disimpan')
    await expect(page.locator('html')).toHaveAttribute('data-djm-build', currentId)

    await draft.evaluate((input) => (input as HTMLInputElement).form?.reset())
    await refresh.click()
    await expect(page.getByText(/Selesaikan pekerjaan di tab DJM lain/)).toBeVisible()
    await expect(otherTab.locator('html')).toHaveAttribute('data-djm-build', currentId)
    await otherTab.close()
    await refresh.click()
    await expect(page.locator('html')).toHaveAttribute('data-djm-build', nextId)
    await expect.poll(() => workerBuild(page)).toBe(nextId)
    expect(await page.evaluate(() => caches.has(`workbox-precache-v2-${location.origin}/`))).toBe(false)

    // Root navigation must reach the network instead of Workbox's directoryIndex rule.
    const upstream = context.waitForEvent('request', (req) => req.url() === `${origin}/` && Boolean(req.serviceWorker()))
    const [online] = await Promise.all([page.goto(`${origin}/`), upstream])
    expect(online?.fromServiceWorker()).toBe(true)
    await context.setOffline(true)
    const offline = await page.goto(path)
    expect(offline?.ok() && offline.fromServiceWorker()).toBe(true)
    await expect(page.locator('html')).toHaveAttribute('data-djm-build', nextId)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((close) => server.close(() => close()))
  }
})
