import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase } from './supabase-mock'

const id = (number: number) => `08100000-0000-4000-a000-00000000000${number}`
const row = (number: number, status: string, nights: number) => ({ id: id(number), order_number: `PKB-81-${number}`, status, nights,
  checked_in_at: '2026-12-26T03:00:00Z', handover_requested: false, customer: `Pelanggan ${number}`, plate: `B ${number} DJM`, vehicle: 'Hyundai H-1' })

test('Daftar kendaraan menginap dengan tiga status, dibuka dari Servis', async ({ page, context }) => {
  await stubSupabase(context)
  await context.route('**/rpc/djm_list_overnight_vehicles', (route) => route.fulfill({ json: { last_close: '2026-12-28T10:00:00Z', total: 3,
    items: [row(1, 'ready_for_pickup', 3), row(2, 'waiting_parts', 2), row(3, 'awaiting_customer_approval', 1)] } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, accounts.admin, '/servis')
  await page.getByRole('link', { name: 'Menginap', exact: true }).click()
  await expect(page.getByRole('heading', { name: '3 kendaraan' })).toBeVisible()
  await expect(page.getByText(/Sejak tutup .*17[.:]00/)).toBeVisible()
  for (const [number, status, nights] of [[1, 'Siap diambil', 3], [2, 'Dalam pengerjaan', 2], [3, 'Belum dikerjakan', 1]] as const) {
    const card = page.getByRole('link', { name: new RegExp(`B ${number} DJM`) }).filter({ visible: true })
    await expect(card).toContainText(status)
    await expect(card).toContainText(`${nights} malam`)
    await expect(card).toHaveAttribute('href', `/servis/${id(number)}`)
  }
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px`).toBe(0)
    if (process.env.DJM_SHOT) await page.screenshot({ path: `${process.env.DJM_SHOT}/menginap-${width}.png` })
  }
})

test('Owner mengubah jam tutup; kegagalan tidak dianggap berhasil', async ({ page, context }) => {
  let time = '17:00'
  let fail = true
  const calls: unknown[] = []
  await stubSupabase(context)
  await context.route('**/rpc/djm_get_workshop_settings', (route) => route.fulfill({ json: { skip_owner_approval: false, closing_time: time } }))
  await context.route('**/rpc/djm_set_closing_time', (route) => {
    calls.push(route.request().postDataJSON())
    if (fail) return route.fulfill({ status: 500, json: { code: 'XX000', message: 'gagal' } })
    time = '18:30'
    return route.fulfill({ json: { skip_owner_approval: false, closing_time: time } })
  })
  await login(page, accounts.owner, '/lainnya/pengaturan')
  const field = page.getByRole('combobox', { name: 'Jam tutup (WIB)' })
  const choose = async () => { await field.click(); await page.getByRole('option', { name: '18.30' }).click() }
  await expect(field).toHaveText('17.00')
  await choose()
  await expect(page.getByText(/^Jam tutup belum terkonfirmasi/)).toBeVisible()
  await expect(field).toHaveText('17.00')
  fail = false
  await choose()
  await expect(page.getByText('Jam tutup tersimpan.')).toBeVisible()
  await expect(field).toHaveText('18.30')
  expect(calls).toEqual([{ p_time: '18:30' }, { p_time: '18:30' }])
  if (process.env.DJM_SHOT) { await field.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.DJM_SHOT}/jam-tutup.png` }) }
})

test('Admin tidak melihat setelan jam tutup', async ({ page, context }) => {
  await stubSupabase(context)
  await login(page, accounts.admin, '/lainnya/pengaturan')
  await expect(page.getByRole('heading', { name: 'Akun' })).toBeVisible()
  await expect(page.getByText('Jam tutup bengkel')).toHaveCount(0)
})
