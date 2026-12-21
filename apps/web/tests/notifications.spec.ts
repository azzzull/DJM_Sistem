import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_NOTIFICATIONS !== 'true', 'Aktifkan flag notifikasi (053).')

const id = (n: number) => '05300000-0000-4000-a000-' + String(n).padStart(12, '0')
const at = '2026-12-21T03:00:00Z'
const pkbId = id(50)

function feed() {
  const items = [
    { id: id(1), kind: 'counter_sale', title: 'Nota penjualan menunggu ACC', body: 'Sari · Rp. 40.000', link: '/kasir?tab=nota&id=' + id(10),
      created_at: at, action_required: true, resolved: false, read: false },
    { id: id(2), kind: 'quote_review', title: 'Penawaran menunggu ACC', body: 'PKB-2026-00053 · Budi · B 53 NTF · Rp. 280.000',
      link: '/servis/' + pkbId, created_at: '2026-12-21T02:00:00Z', action_required: true, resolved: false, read: false },
    { id: id(3), kind: 'procurement', title: 'Pengadaan menunggu ACC', body: 'PR-7 · Stok kampas rem habis', link: '//evil.example/x',
      created_at: '2026-12-20T02:00:00Z', action_required: true, resolved: true, read: true },
  ]
  const calls: { rpc: string; args: Record<string, unknown> }[] = []
  const unread = () => items.filter((item) => !item.read).length
  const handler = (rpc: string, args: Record<string, unknown>) => {
    calls.push({ rpc, args })
    if (rpc === 'djm_notification_unread_count') return { status: 200, json: unread() }
    if (rpc === 'djm_list_notifications') return { status: 200, json: { unread: unread(), items } }
    if (rpc === 'djm_mark_notifications_read') {
      const ids = args.p_ids as string[] | null
      let count = 0
      for (const item of items) if (!item.read && (ids === null || ids.includes(item.id))) { item.read = true; count += 1 }
      return { status: 200, json: count }
    }
    if (rpc === 'djm_owner_inbox') return { status: 200, json: { price_requests: [], non_stock: [], procurements: [] } }
    if (rpc === 'djm_owner_inbox_links') return { status: 200, json: [
      { id: id(20), kind: 'quote_review', title: 'Penawaran menunggu ACC', subject: 'PKB-2026-00053 · Budi · B 53 NTF', amount: '280000.00',
        link: '/servis/' + pkbId, created_at: at },
      { id: id(10), kind: 'counter_sale', title: 'Nota penjualan menunggu ACC', subject: 'Sari', amount: '40000.00',
        link: '/kasir?tab=nota&id=' + id(10), created_at: at },
      { id: id(30), kind: 'sparepart', title: 'Sparepart baru menunggu persetujuan', subject: 'SKU-053 · Busi Uji', amount: null,
        link: '/lainnya/master-data/sparepart/' + id(30), created_at: at },
    ] }
    if (rpc === 'djm_push_public_key') return { status: 200, json: null }
    return { status: 404, json: { code: 'P0002', message: 'tidak ada' } }
  }
  return { calls, handler }
}

const notFound = () => ({ status: 404, json: { code: 'P0002', message: 'tidak ada' } })

async function noOverflow(page: Page) {
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `overflow ${width}px`).toBe(0)
  }
}

test('Lonceng menampilkan jumlah, membuka halaman terkait, dan menandai dibaca', async ({ page, context }) => {
  const { calls, handler } = feed()
  await stubSupabase(context, { notifications: handler, cashier: notFound, pkb: notFound })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.owner, '/')
  const bell = page.getByRole('button', { name: 'Notifikasi, 2 belum dibaca' })
  await expect(bell).toBeVisible()
  await bell.click()
  const dialog = page.getByRole('dialog', { name: 'Notifikasi' })
  await expect(dialog.getByText('Sari · Rp. 40.000')).toBeVisible()
  await expect(dialog.getByText('Perlu tindakan')).toHaveCount(2)
  await expect(dialog.getByText('Selesai', { exact: true })).toBeVisible()
  // Pengaturan push pindah ke halaman Pengaturan; panel hanya menautkannya. Panel menempel di bawah lonceng.
  await expect(dialog.getByRole('switch')).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Atur push notification' })).toBeVisible()
  const [bellBox, panelBox] = [await bell.boundingBox(), await dialog.boundingBox()]
  expect(panelBox!.y).toBeGreaterThanOrEqual(bellBox!.y + bellBox!.height)
  expect(panelBox!.y - (bellBox!.y + bellBox!.height)).toBeLessThan(24)
  await noOverflow(page)
  await page.setViewportSize({ width: 390, height: 844 })

  await dialog.getByRole('button', { name: /Nota penjualan menunggu ACC/ }).click()
  await expect(page).toHaveURL(/\/kasir\?tab=nota&id=05300000-0000-4000-a000-000000000010$/)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Notifikasi, 1 belum dibaca' })).toBeVisible()
  expect(calls.find((call) => call.rpc === 'djm_mark_notifications_read')?.args).toEqual({ p_ids: [id(1)] })

  await page.getByRole('button', { name: 'Notifikasi, 1 belum dibaca' }).click()
  await page.getByRole('dialog', { name: 'Notifikasi' }).getByRole('button', { name: 'Tandai semua dibaca' }).click()
  await expect(page.getByRole('button', { name: 'Notifikasi', exact: true })).toBeVisible()
  expect(calls.filter((call) => call.rpc === 'djm_mark_notifications_read').at(-1)?.args).toEqual({ p_ids: null })

  // Tautan di luar aplikasi dari server tidak pernah diikuti; diarahkan ke beranda.
  await page.getByRole('dialog', { name: 'Notifikasi' }).getByRole('button', { name: /Pengadaan menunggu ACC/ }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('Push yang belum disiapkan server menampilkan pesan yang jelas', async ({ page, context }) => {
  const { handler } = feed()
  await stubSupabase(context, { notifications: handler, pkb: notFound })
  await context.grantPermissions(['notifications'])
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/')
  await page.getByRole('button', { name: /^Notifikasi/ }).click()
  await page.getByRole('dialog', { name: 'Notifikasi' }).getByRole('link', { name: 'Atur push notification' }).click()
  await expect(page).toHaveURL(/\/lainnya\/pengaturan$/)
  await expect(page.getByRole('dialog', { name: 'Notifikasi' })).toHaveCount(0)
  const toggle = page.getByRole('switch', { name: 'Push notification di perangkat ini' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(page.getByRole('alert')).toHaveText(/Aplikasi belum terpasang lengkap|Server push belum siap/)
  await noOverflow(page)
})

test('Persetujuan Owner menampilkan penawaran, nota, dan sparepart yang menunggu dengan tautan ke halamannya', async ({ page, context }) => {
  const { handler } = feed()
  await stubSupabase(context, { notifications: handler })
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.owner, '/persetujuan')
  await expect(page.getByRole('heading', { name: 'Penawaran Servis (1)' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Nota Penjualan Langsung (1)' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Sparepart Baru (1)' })).toBeVisible()
  await expect(page.getByText('Rp. 280.000')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Tinjau Penawaran' })).toHaveAttribute('href', '/servis/' + pkbId)
  await expect(page.getByRole('link', { name: 'Tinjau Nota' })).toHaveAttribute('href', '/kasir?tab=nota&id=' + id(10))
  await noOverflow(page)
})
