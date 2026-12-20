import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isIPv4 } from 'node:net'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { productionFlags, target } from './target.ts'

const { values } = parseArgs({ options: {
  'worker-version': { type: 'string' }, artifact: { type: 'string', default: 'dist' }, smoke: { type: 'string' },
  'owner-session': { type: 'string' }, 'admin-session': { type: 'string' }, 'wrangler-js': { type: 'string' }, 'edge-ip': { type: 'string' },
} })
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
assert(uuid.test(values['worker-version'] ?? '') && values.smoke, 'Gunakan --worker-version <UUID> dan --smoke <file.json>.')

const artifact = resolve(values.artifact)
const release = JSON.parse(await readFile(resolve(artifact, 'release.json'), 'utf8'))
const routes = JSON.parse(await readFile(resolve(values.smoke), 'utf8'))
assert(Array.isArray(routes) && routes.length > 0, 'Sebutkan rute yang berubah.')
for (const smoke of routes) {
  assert(/^\/(?!\/)[a-z0-9/-]*$/i.test(smoke.path), 'Rute smoke harus berada di aplikasi DJM.')
  assert((smoke.readRpc ?? []).every((name) => /^djm_(?:list|get|search|find)_[a-z0-9_]+$/.test(name)), 'Smoke hanya menerima RPC baca.')
}

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const checkedAssets = new Map()
const labelText = (label) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*\\*)?$`)

function checkWorker() {
  assert(values['wrangler-js'] || process.env.npm_execpath, 'Jalankan melalui npm run release:check.')
  const cli = values['wrangler-js'] ? [resolve(values['wrangler-js'])]
    : [process.env.npm_execpath, 'exec', '--yes', `--package=wrangler@${target.wrangler}`, '--', 'wrangler']
  const result = spawnSync(process.execPath, [...cli, 'deployments', 'list', '--name', target.worker, '--config', 'wrangler.jsonc', '--json'],
  { encoding: 'utf8', timeout: 45_000, windowsHide: true })
  const npmError = result.stderr?.match(/npm error code ([A-Z0-9_]+)/)?.[1]
  assert(result.status === 0, `Wrangler gagal membaca deployment Worker${npmError ? ` (${npmError})` : ''}. Gunakan --wrangler-js untuk CLI yang sudah tersedia.`)
  const latest = JSON.parse(result.stdout).sort((a, b) => b.created_on.localeCompare(a.created_on))[0]
  assert.equal(latest?.versions?.length, 1, 'Trafik Worker dibagi ke beberapa versi.')
  assert.equal(latest.versions[0].version_id, values['worker-version'], 'Versi Worker aktif berbeda.')
  assert.equal(latest.versions[0].percentage, 100, 'Worker belum melayani 100% trafik.')
  console.log(`PASS Worker ${target.worker} ${latest.versions[0].version_id} · ${latest.created_on}`)
}

async function verifyAsset(page, path) {
  assert(path === '/sw.js' || /^\/assets\/[\w.-]+\.js$/.test(path), 'Path aset build tidak valid.')
  const actual = await page.evaluate(async (path) => {
    const response = await fetch(path, { cache: 'no-store', credentials: 'omit', redirect: 'error' })
    if (!response.ok) return null
    const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }, path)
  assert.equal(actual, digest(await readFile(resolve(artifact, path.slice(1)))), `Checksum browser berbeda untuk ${path}.`)
}

function checkAsset(page, path) {
  if (!checkedAssets.has(path)) checkedAssets.set(path, verifyAsset(page, path))
  return checkedAssets.get(path)
}

async function checkRuntime(page) {
  await page.waitForFunction((id) => document.documentElement.dataset.djmBuild === id, release.id, { timeout: 12_000 })
  const scripts = await page.locator('script[type="module"][src]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('src')))
  assert(scripts.length > 0, 'Aplikasi tidak memuat JavaScript build.')
  await Promise.all(scripts.map((path) => checkAsset(page, path)))
}

async function serviceWorkerRelease(page) {
  // A fresh browser must download the entire precache before the worker can claim it.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 45_000 })
  return page.evaluate(() => new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => { channel.port1.close(); resolve(null) }, 4000)
    channel.port1.onmessage = ({ data }) => { clearTimeout(timer); channel.port1.close(); resolve(data) }
    navigator.serviceWorker.controller.postMessage('DJM_RELEASE', [channel.port2])
  }))
}

async function checkNavigation(browser) {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await page.goto(`${target.origin}/masuk`, { waitUntil: 'domcontentloaded' })
    await checkRuntime(page)
    const manifest = await page.evaluate(async () => {
      const response = await fetch('/release.json', { cache: 'no-store', credentials: 'omit', redirect: 'error' })
      return response.ok ? response.json() : null
    })
    assert.deepEqual(manifest, release, 'Identitas build atau flag pada edge berbeda.')
    await checkAsset(page, '/sw.js')
    assert.equal(await serviceWorkerRelease(page), release.id, 'Service worker aktif tertinggal dari JavaScript.')
    console.log(`PASS build ${release.id}, service worker dan ${Object.keys(release.flags).length} flag`)
    for (const smoke of routes) {
      const url = `${target.origin}${smoke.path}`
      const network = context.waitForEvent('request', { predicate: (request) => request.url() === url && request.serviceWorker(), timeout: 12_000 })
      const [response] = await Promise.all([page.goto(url, { waitUntil: 'domcontentloaded' }), network])
      assert(response?.ok() && response.fromServiceWorker(), `Navigasi jaringan PWA gagal: ${smoke.path}.`)
      await page.getByRole('heading', { name: smoke.publicHeading ?? 'Masuk', exact: true }).waitFor({ timeout: 12_000 })
      await checkRuntime(page)
      await context.setOffline(true)
      const offline = await page.goto(url, { waitUntil: 'domcontentloaded' })
      assert(offline?.ok() && offline.fromServiceWorker(), `Cadangan offline gagal: ${smoke.path}.`)
      await page.waitForFunction((id) => document.documentElement.dataset.djmBuild === id, release.id, { timeout: 12_000 })
      await context.setOffline(false)
      console.log(`PASS browser ${smoke.path} · shell jaringan, proteksi sesi dan cadangan offline`)
    }
  } finally { await context.close() }
}

async function checkRole(browser, role, storageState) {
  const checks = routes.filter((smoke) => smoke.roles?.[role])
  if (!checks.length) return true
  if (!storageState) {
    console.log(`UNVERIFIED UI ${role} · sesi produksi tidak tersedia (${checks.map(({ path }) => path).join(', ')})`)
    return false
  }
  const context = await browser.newContext({ storageState })
  try {
    const reads = new Set(['djm_my_profile', ...checks.flatMap((smoke) => smoke.readRpc ?? [])])
    // Vary auth state only through the supplied browser session. Permit only named read RPCs for business data.
    await context.route(`${target.supabase}/**`, (route) => {
      const request = route.request()
      const { pathname, searchParams } = new URL(request.url())
      const method = request.method()
      const isRead = pathname.startsWith('/rest/v1/rpc/') && reads.has(pathname.split('/').at(-1)) && ['GET', 'POST'].includes(method)
      const refresh = pathname === '/auth/v1/token' && searchParams.get('grant_type') === 'refresh_token' && method === 'POST'
      return isRead || refresh || method === 'OPTIONS' ? route.continue() : route.abort('blockedbyclient')
    })
    const page = await context.newPage()
    const profile = page.waitForResponse((response) => response.url() === `${target.supabase}/rest/v1/rpc/djm_my_profile` && response.ok(), { timeout: 12_000 })
      .then((response) => response.json()).catch(() => null)
    const [, staff] = await Promise.all([page.goto(`${target.origin}${checks[0].path}`, { waitUntil: 'domcontentloaded' }), profile])
    if (staff?.role !== role || staff.is_active !== true) {
      console.log(`UNVERIFIED UI ${role} · sesi tidak menghasilkan profil aktif dengan role yang diharapkan`)
      return false
    }
    for (const smoke of checks) {
      if (smoke !== checks[0]) await page.goto(`${target.origin}${smoke.path}`, { waitUntil: 'domcontentloaded' })
      await checkRuntime(page)
      await page.getByRole('heading', { name: smoke.heading, exact: true }).waitFor({ timeout: 12_000 })
      const interaction = smoke.roles[role]
      if (interaction.open) await page.getByRole('button', { name: interaction.open, exact: true }).click({ timeout: 12_000 })
      const scope = interaction.dialog ? page.getByRole('dialog', { name: interaction.dialog, exact: true }) : page
      for (const label of interaction.labels ?? []) await scope.getByLabel(labelText(label)).waitFor({ timeout: 8000 })
      for (const label of interaction.absentLabels ?? []) assert.equal(await scope.getByLabel(labelText(label)).count(), 0)
      for (const action of interaction.absentActions ?? []) {
        assert.equal(await scope.getByRole('button', { name: action, exact: true }).count(), 0, `Aksi ${action} tampil untuk ${role}.`)
      }
      for (const label of interaction.unchecked ?? []) {
        const box = scope.getByRole('checkbox', { name: label, exact: true })
        await box.waitFor({ timeout: 8000 })
        assert.equal(await box.isChecked(), false, `${label} harus kosong saat form dibuka.`)
      }
      if (interaction.action) await scope.getByRole('button', { name: interaction.action, exact: true }).waitFor({ timeout: 8000 })
      console.log(`PASS UI ${role} ${smoke.path} · interaksi baca-saja`)
    }
    return true
  } finally { await context.close() }
}

assert.equal(release.environment, 'production')
assert(uuid.test(release.id))
assert.deepEqual(release.flags, productionFlags, 'Flag artefak berbeda dari kontrak produksi.')
checkWorker()

const args = []
if (values['edge-ip']) {
  const hostname = new URL(target.origin).hostname
  const edge = values['edge-ip']
  assert(isIPv4(edge), 'Gunakan alamat IPv4 edge yang valid.')
  const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${hostname}&type=A`, {
    headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(12_000),
  })
  assert(response.ok && (await response.json()).Answer?.some(({ type, data }) => type === 1 && data === edge),
    'IP tidak cocok dengan DNS HTTPS Cloudflare saat ini.')
  args.push(`--host-resolver-rules=MAP ${hostname} ${edge}`)
  console.log('Smoke memakai jawaban DNS HTTPS Cloudflare khusus profil Chrome uji dengan validasi TLS standar.')
}
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', args })
try {
  await checkNavigation(browser)
  const roles = await Promise.all(['owner', 'admin'].map((role) => checkRole(browser, role, values[`${role}-session`])))
  if (roles.some((verified) => !verified)) process.exitCode = 2
} finally { await browser.close() }
