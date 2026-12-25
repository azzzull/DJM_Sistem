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
      VITE_DJM_SPAREPART_WORKFLOW_API: process.env.DJM_E2E_SPAREPART_WORKFLOW ?? 'false',
      VITE_DJM_SPAREPART_EDIT_API: process.env.DJM_E2E_SPAREPART_EDIT ?? 'false',
      VITE_DJM_SPAREPART_REFERENCE_API: process.env.DJM_E2E_SPAREPART_REFERENCE ?? 'false',
      VITE_DJM_SPAREPART_REJECT_API: process.env.DJM_E2E_SPAREPART_REJECT ?? 'false',
      VITE_DJM_RACK_MASTER_API: process.env.DJM_E2E_RACK_MASTER ?? 'false',
      VITE_DJM_SERVICE_PRICELIST_API: process.env.DJM_E2E_SERVICE_PRICELIST ?? 'false',
      VITE_DJM_INVENTORY_STOCK_API: process.env.DJM_E2E_INVENTORY_STOCK ?? 'false',
      VITE_DJM_PROCUREMENT_API: process.env.DJM_E2E_PROCUREMENT ?? 'false',
      VITE_DJM_SPAREPART_VARIANT_API: process.env.DJM_E2E_SPAREPART_VARIANT ?? 'false',
      VITE_DJM_SPAREPART_VARIANT_BATCH_API: process.env.DJM_E2E_SPAREPART_VARIANT_BATCH ?? 'false',
      VITE_DJM_VEHICLE_CONFIGURATION_API: process.env.DJM_E2E_VEHICLE_CONFIGURATION ?? 'false',
      VITE_DJM_PKB_STOCK_ISSUE_API: process.env.DJM_E2E_PKB_STOCK_ISSUE ?? 'false',
      VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API: process.env.DJM_E2E_REGISTERED_CONFIGURATION ?? 'false',
      VITE_DJM_WORKSHOP_PARTS_API: process.env.DJM_E2E_WORKSHOP_PARTS ?? 'false',
      VITE_DJM_PKB_COMPLETION_API: process.env.DJM_E2E_PKB_COMPLETION ?? 'false',
      VITE_DJM_PHASE_A_API: process.env.DJM_E2E_PHASE_A ?? 'false',
      VITE_DJM_OWNER_INBOX_API: process.env.DJM_E2E_OWNER_INBOX ?? 'false',
      VITE_DJM_SPAREPART_UNIVERSAL_API: process.env.DJM_E2E_SPAREPART_UNIVERSAL ?? 'false',
      VITE_DJM_QUOTE_OWNER_REVIEW_API: process.env.DJM_E2E_QUOTE_REVIEW ?? 'false',
      VITE_DJM_PKB_FINAL_BILL_API: process.env.DJM_E2E_FINAL_BILL ?? 'false',
      VITE_DJM_PKB_STATUS_SYNC_API: process.env.DJM_E2E_STATUS_SYNC ?? 'false',
      VITE_DJM_CASHIER_API: process.env.DJM_E2E_CASHIER ?? 'false',
      VITE_DJM_NOTIFICATIONS_API: process.env.DJM_E2E_NOTIFICATIONS ?? 'false',
      VITE_DJM_SPAREPART_PRODUCTS_API: process.env.DJM_E2E_SPAREPART_PRODUCTS ?? 'false',
      VITE_DJM_JOB_WORK_STATE_API: process.env.DJM_E2E_JOB_WORK_STATE ?? 'false',
      VITE_DJM_WORKSHOP_PLAN_API: process.env.DJM_E2E_WORKSHOP_PLAN ?? 'false',
      VITE_DJM_MATERIAL_PURCHASE_API: process.env.DJM_E2E_MATERIAL_PURCHASE ?? 'false',
      VITE_DJM_OIL_REMINDER_API: process.env.DJM_E2E_OIL_REMINDER ?? 'false',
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
