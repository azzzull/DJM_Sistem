import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_STATUS_SYNC !== 'true', 'Aktifkan flag status PKB otomatis (049).')

const id = (n: number) => '04800000-0000-4000-a000-' + String(n).padStart(12, '0')
const row = (n: number, status: string, number: string) => ({ id: id(n), order_number: number, status, checked_in_at: '2026-12-20T03:00:00Z',
  handover_requested: false, customer: 'Pelanggan Uji', plate: 'B 048 QA', vehicle: 'Pabrikan Uji Model Uji' })

test('Daftar Servis hanya PKB aktif dan Riwayat memuat yang selesai', async ({ page, context }) => {
  const scopes: string[] = []
  await stubSupabase(context, {
    pkb(rpc, args) {
      if (rpc === 'djm_list_pkb_scoped') {
        scopes.push(String(args.p_scope))
        return { status: 200, json: args.p_scope === 'history'
          ? { total: 1, items: [row(2, 'completed', 'PKB-SELESAI')] }
          : { total: 1, items: [row(1, 'awaiting_customer_approval', 'PKB-AKTIF')] } }
      }
      return { status: 200, json: { total: 0, items: [] } }
    },
  })
  await login(page, accounts.admin, '/servis')
  await expect(page.getByText('PKB-AKTIF').first()).toBeVisible()
  await expect(page.getByText('Menunggu persetujuan pelanggan').first()).toBeVisible()
  await expect(page.getByText('PKB-SELESAI')).toHaveCount(0)
  await page.getByRole('link', { name: 'Riwayat Servis' }).click()
  await expect(page.getByRole('heading', { name: 'Riwayat Servis' })).toBeVisible()
  await expect(page.getByText('PKB-SELESAI').first()).toBeVisible()
  expect(scopes).toContain('active')
  expect(scopes).toContain('history')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('Owner menyamakan status PKB lama lalu daftar dimuat ulang', async ({ page, context }) => {
  let synced = false
  let resyncCalls = 0
  await stubSupabase(context, {
    pkb(rpc) {
      if (rpc === 'djm_resync_pkb_statuses') { resyncCalls += 1; synced = true; return { status: 200, json: { changed: 2 } } }
      if (rpc === 'djm_list_pkb_scoped') return { status: 200, json: { total: 1,
        items: [row(1, synced ? 'awaiting_customer_approval' : 'received', 'PKB-LAMA')] } }
      return { status: 200, json: { total: 0, items: [] } }
    },
  })
  await login(page, accounts.owner, '/servis')
  await expect(page.getByText('Diterima').first()).toBeVisible()
  await page.getByRole('button', { name: 'Samakan Status PKB' }).click()
  await expect(page.getByRole('status').filter({ hasText: '2 PKB diperbarui.' })).toBeVisible()
  await expect(page.getByText('Menunggu persetujuan pelanggan').first()).toBeVisible()
  expect(resyncCalls).toBe(1)
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow ${width}px`).toBe(0)
  }
})

test('Admin tidak melihat tombol samakan status', async ({ page, context }) => {
  await stubSupabase(context, { pkb: () => ({ status: 200, json: { total: 0, items: [] } }) })
  await login(page, accounts.admin, '/servis')
  await expect(page.getByText('Belum ada PKB yang cocok')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Samakan Status PKB' })).toHaveCount(0)
})
