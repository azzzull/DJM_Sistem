import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.describe('KPI PKB dari Supabase', () => {
  test.skip(process.env.VITE_DJM_PKB_API !== 'true' || process.env.VITE_DJM_DASHBOARD_KPI_API !== 'true',
    'Aktifkan API PKB dan KPI pada build pengujian.')

  test('Admin melihat gagal muat, nol yang valid, dan angka terbaru saat kembali dari Servis', async ({ page, context }) => {
    let kpis = { role: 'admin', checked_in_today: 0, in_progress: 0, awaiting_customer_approval: 0 }
    let fail = true
    let release = () => {}
    const hold = new Promise<void>((resolve) => { release = resolve })
    await stubSupabase(context, {
      async pkb(rpc, args, account) {
        if (rpc === 'djm_list_pkb') return { status: 200, json: { items: [], total: 0 } }
        expect(rpc).toBe('djm_get_dashboard_pkb_kpis')
        expect(account.role).toBe('admin')
        expect(args).toEqual({})
        if (fail) {
          await hold
          return { status: 503, json: { message: 'Backend unavailable' } }
        }
        return { status: 200, json: kpis }
      },
    })
    await login(page, accounts.admin)
    const checkIn = page.locator('.metric').filter({ hasText: 'Mobil masuk' })
    try {
      await expect(checkIn.getByText('Memuat…', { exact: true })).toBeVisible()
      await expect(checkIn.locator('.metric-value')).toHaveText('—')
    } finally {
      release()
    }
    await expect(checkIn.getByText('Gagal dimuat')).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'KPI PKB gagal dimuat' })).toHaveCount(1)
    fail = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(checkIn.locator('.metric-value')).toHaveText('0')
    await expect(checkIn.getByText('Belum ada hari ini · WIB')).toBeVisible()
    await page.getByRole('link', { name: 'Buka Servis', exact: true }).click()
    await expect(page).toHaveURL('/servis')
    kpis = { ...kpis, checked_in_today: 3, in_progress: 2, awaiting_customer_approval: 1 }
    await page.goBack()
    await expect(checkIn.locator('.metric-value')).toHaveText('3')
    await expect(page.locator('.metric').filter({ hasText: 'Sedang servis' }).locator('.metric-value')).toHaveText('2')
    await expect(page.locator('.metric').filter({ hasText: 'Perlu persetujuan' }).locator('.metric-value')).toHaveText('1')
    await expect(page.locator('.metric').filter({ hasText: 'Stok menipis' }).locator('.metric-value')).toHaveText('—')
  })

  test('Owner menerima PKB aktif dan omzet tetap tanpa angka', async ({ page, context }) => {
    await stubSupabase(context, {
      pkb(rpc, args, account) {
        expect(rpc).toBe('djm_get_dashboard_pkb_kpis')
        expect(account.role).toBe('owner')
        expect(args).toEqual({})
        return { status: 200, json: { role: 'owner', active: 8 } }
      },
    })
    await login(page, accounts.owner)
    await expect(page.locator('.metric').filter({ hasText: 'Servis aktif' }).locator('.metric-value')).toHaveText('8')
    await expect(page.locator('.metric').filter({ hasText: 'Omzet hari ini' }).locator('.metric-value')).toHaveText('—')
    await expect(page.getByText('Menunggu invoice dan pembayaran')).toBeVisible()
    await expect(page.locator('.metric').filter({ hasText: 'Menunggu persetujuan' }).locator('.metric-value')).toHaveText('—')
    await expect(page.getByText('Mobil masuk', { exact: true })).toHaveCount(0)
  })

  test('Pekerjaan terbaru menangani status baca, refresh bersama KPI, dan membuka detail PKB', async ({ page, context }) => {
    test.skip(process.env.VITE_DJM_DASHBOARD_RECENT_PKB_API !== 'true', 'Aktifkan API PKB terbaru pada build pengujian.')
    const firstPkb = {
      id: '01900000-0000-4000-a000-000000000007', order_number: 'PKB-K7Z4P8D3',
      customer: 'Pelanggan QA', vehicle: 'Kia Rio', plate: 'B 1900 QA',
      status: 'awaiting_customer_approval', checked_in_at: '2026-11-22T18:30:00Z', handover_requested: false,
    }
    let items: typeof firstPkb[] = []
    let unavailable = true
    let checks = 0
    let release = () => {}
    const hold = new Promise<void>((resolve) => { release = resolve })
    await page.clock.install()
    await page.setViewportSize({ width: 320, height: 740 })
    await stubSupabase(context, {
      async pkb(rpc, args, account) {
        expect(account.role).toBe('admin')
        if (rpc === 'djm_get_dashboard_pkb_kpis') {
          checks++
          return { status: 200, json: { role: 'admin', checked_in_today: items.length, in_progress: 0, awaiting_customer_approval: items.length } }
        }
        if (rpc === 'djm_list_recent_pkb') {
          expect(args).toEqual({})
          if (unavailable) {
            await hold
            return { status: 503, json: { message: 'Backend unavailable' } }
          }
          return { status: 200, json: items }
        }
        expect(rpc).toBe('djm_get_service_order')
        expect(args).toEqual({ p_pkb_id: firstPkb.id })
        return { status: 200, json: { ...firstPkb, odometer_km: null, complaint: '', note: null,
          entrusted_items: [], mechanics: [], created_by_name: null } }
      },
    })
    await login(page, accounts.admin)
    try {
      await expect(page.getByText('Memuat PKB terbaru…')).toBeVisible()
    } finally {
      release()
    }
    await expect(page.getByRole('alert').filter({ hasText: 'PKB terbaru gagal dimuat' })).toBeVisible()
    const checkIn = page.locator('.metric').filter({ hasText: 'Mobil masuk' }).locator('.metric-value')
    await expect(checkIn).toHaveText('0')
    unavailable = false
    await page.getByRole('button', { name: 'Muat ulang' }).click()
    await expect(page.getByText('Belum ada PKB', { exact: true })).toBeVisible()

    items = [firstPkb, ...Array.from({ length: 4 }, (_, index) => ({
      ...firstPkb, id: `01900000-0000-4000-a000-00000000000${6 - index}`,
      order_number: `PKB-K7Z4P8D${4 + index}`, status: 'received',
    }))]
    const previousChecks = checks
    await page.clock.fastForward(60_000)
    const recent = page.getByRole('list', { name: 'PKB terbaru' })
    await expect(recent.getByRole('listitem')).toHaveCount(5)
    expect(checks).toBeGreaterThan(previousChecks)
    await expect(checkIn).toHaveText('5')
    const link = recent.getByRole('link').first()
    await expect(link).toHaveAttribute('href', `/servis/${firstPkb.id}`)
    await expect(link).toContainText('PKB-K7Z4P8D3')
    await expect(link).toContainText('Pelanggan QA')
    await expect(link).toContainText('Kia Rio · B 1900 QA')
    await expect(link).toContainText('23 Nov 2026, 01:30 WIB')
    await expect(link).toContainText('Menunggu persetujuan pelanggan')
    await link.click()
    await expect(page.getByRole('heading', { name: firstPkb.order_number })).toBeVisible()
    items = []
    await page.goBack()
    await expect(page.getByText('Belum ada PKB', { exact: true })).toBeVisible()
    await expect(checkIn).toHaveText('0')
  })
})
