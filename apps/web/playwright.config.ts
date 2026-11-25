import { defineConfig, devices } from '@playwright/test'
import { mockKey, mockUrl } from './tests/supabase-mock'

const output = 'node_modules/.cache/djm-e2e'
const host = '127.0.0.1'
const port = Number(process.env.DJM_E2E_PORT ?? 4173)
const baseURL = `http://${host}:${port}`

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
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js build --mode e2e --outDir ${output} && node node_modules/vite/bin/vite.js preview --mode e2e --outDir ${output} --host ${host} --port ${port} --strictPort`,
    url: baseURL,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: mockUrl,
      VITE_SUPABASE_PUBLISHABLE_KEY: mockKey,
      VITE_SUPABASE_ANON_KEY: '',
      VITE_DJM_CUSTOMER_API: 'true',
      VITE_DJM_CUSTOMER_LIST_API: process.env.DJM_E2E_CUSTOMER_LIST ?? 'true',
      VITE_DJM_VEHICLE_CATALOG_API: process.env.DJM_E2E_VEHICLE_CATALOG ?? 'true',
      VITE_DJM_VEHICLE_REGISTRY_API: process.env.DJM_E2E_VEHICLE_REGISTRY ?? 'true',
      VITE_DJM_VEHICLE_MANAGEMENT_API: process.env.DJM_E2E_VEHICLE_MANAGEMENT ?? 'true',
      VITE_DJM_SERVICE_JOBS_API: process.env.VITE_DJM_SERVICE_JOBS_API ?? 'false',
      VITE_DJM_VEHICLE_OVERNIGHT_API: process.env.VITE_DJM_VEHICLE_OVERNIGHT_API ?? 'false',
      VITE_DJM_VEHICLE_CUSTODY_FLOW: process.env.VITE_DJM_VEHICLE_CUSTODY_FLOW ?? 'false',
      VITE_DJM_WORKSHOP_RECORD_API: process.env.VITE_DJM_WORKSHOP_RECORD_API ?? 'false',
    },
  },
})
