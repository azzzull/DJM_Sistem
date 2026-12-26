import { defineConfig, devices } from '@playwright/test'
import { mockKey, mockUrl } from './tests/supabase-mock'

const output = 'node_modules/.cache/djm-e2e'
const host = '127.0.0.1'
const port = Number(process.env.DJM_E2E_PORT ?? 4173)
const baseURL = `http://${host}:${port}`
const upgradeBuild = process.env.DJM_E2E_PWA_UPGRADE === 'true'
  ? ' && node node_modules/vite/bin/vite.js build --mode e2e --outDir node_modules/.cache/djm-e2e-next'
  : ''

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  workers: 2,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    baseURL,
    reducedMotion: 'reduce',
    // Zona bengkel: jam tiruan Playwright menggantikan Date sehingga TZDate tidak lagi menggeser zona.
    timezoneId: 'Asia/Jakarta',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js build --mode e2e --outDir ${output}${upgradeBuild} && node node_modules/vite/bin/vite.js preview --mode e2e --outDir ${output} --host ${host} --port ${port} --strictPort`,
    url: baseURL,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: mockUrl,
      VITE_SUPABASE_PUBLISHABLE_KEY: mockKey,
      VITE_SUPABASE_ANON_KEY: '',
    },
  },
})
