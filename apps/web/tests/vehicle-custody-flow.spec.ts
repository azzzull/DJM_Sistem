import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase, openSection } from './supabase-mock'

const pkbId = '02600000-0000-4000-a000-000000000012'
const customerId = '02600000-0000-4000-a000-000000000010'
const intake = '2026-11-25T02:30:00Z'
const dropOff = '2026-11-25T03:10:00Z'
const pickup = '2026-11-25T03:20:00Z'
const number = 'PKB-INAP2601'

test.skip(process.env.VITE_DJM_PKB_API !== 'true' || process.env.VITE_DJM_SERVICE_JOBS_API !== 'true' ||
  process.env.VITE_DJM_VEHICLE_OVERNIGHT_API !== 'true' || process.env.VITE_DJM_VEHICLE_CUSTODY_FLOW !== 'true',
'Memakai kontrak 026 dengan mock.')

test('pilihan titip/pulang membuka form dan satu simpan memperbarui kejadian, checklist serta surat', async ({ page, context }, info) => {
  const requests: Record<string, unknown>[] = []
  const history: { status: 'left' | 'picked_up'; version: number; actual_at: string; expected_at: null;
    reason: string | null; actor_name: string; recorded_at: string }[] = []
  let status = 'undecided'
  let version = 0
  let details: { items: string[]; condition_note: string; other_items: string } | null = null
  const detail = { id: pkbId, order_number: number, customer_id: customerId, status: 'received',
    checked_in_at: intake, customer: 'Nadia Sanchez', plate: 'B 2601 QA', vehicle: 'Kia Rio',
    handover_requested: false, odometer_km: 43000, complaint: 'Periksa rem', note: 'Kunci diterima',
    entrusted_items: [], created_by_name: 'Petugas PKB', mechanics: [] }
  await stubSupabase(context, {
    customer(_rpc, args) {
      expect(args).toEqual({ p_customer_id: customerId })
      return { status: 200, json: { id: customerId, name: detail.customer, phone: '+6281223000042',
        whatsapp_phone: '+6281223000043', address: 'Jalan Pelanggan Uji', is_active: true, note: null, row_version: 1 } }
    },
    pkb(rpc, args) {
      expect(args.p_pkb_id).toBe(pkbId)
      const custody = history.at(0) ?? null
      const base = { pkb_id: pkbId }
      if (rpc === 'djm_get_service_order') return { status: 200, json: detail }
      if (rpc === 'djm_list_service_jobs') return { status: 200, json: { ...base, can_write: true, items: [], has_more: false } }
      if (rpc === 'djm_list_workshop_records') return { status: 200, json: { ...base, can_write: true, items: [], has_more: false,
        records: [], records_has_more: false, linked_job_ids: [] } }
      if (rpc === 'djm_get_service_job') return { status: 200, json: { ...base, inspections: [], has_more: false } }
      if (rpc === 'djm_get_workshop_context') return { status: 200, json: { ...base, inspection: null, mechanics: [],
        custody, custody_history: history, custody_has_more: false, legacy_handover: null } }
      if (rpc === 'djm_get_vehicle_overnight_custody') return { status: 200, json: { ...base, status, version, custody,
        custody_version: custody?.version ?? 0, reconfirm: false, details: custody?.status === 'left' ? details : null,
        letter: status === 'overnight' && custody?.status === 'left' ? { ...details, actual_at: custody.actual_at,
          staff: custody.actor_name, notes: custody.reason, expected_at: null, vin: 'VIN-026', engine_number: 'ENGINE-026' } : null } }
      expect(rpc).toBe('djm_save_vehicle_overnight_custody')
      expect(args.p_expected_version).toBe(version)
      expect(args.p_expected_custody_version).toBe(custody?.version ?? 0)
      requests.push(args)
      status = String(args.p_status)
      version += 1
      if (status === 'overnight') {
        details = { items: args.p_items as string[], condition_note: String(args.p_condition_note), other_items: String(args.p_other_items) }
      }
      if (typeof args.p_actual_at === 'string') {
        history.unshift({ status: status === 'overnight' ? 'left' : 'picked_up', version: history.length + 1,
          actual_at: args.p_actual_at, expected_at: null, reason: args.p_notes as string | null,
          actor_name: 'Admin Uji', recorded_at: args.p_actual_at })
      }
      return { status: 200, json: { ...base, status, version, custody_version: history.length } }
    },
  })
  await page.addInitScript(() => {
    const open = window.open.bind(window)
    window.open = (...args) => {
      const popup = open(...args)
      if (popup) popup.print = () => { popup.document.documentElement.dataset.printed = 'true' }
      return popup
    }
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.clock.setFixedTime(new Date(dropOff))
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const custody = page.getByRole('region', { name: 'Penitipan Kendaraan' })
  await openSection(custody)
  const stage = page.getByRole('region', { name: 'Langkah Berikutnya' })
  const yes = custody.getByRole('radio', { name: 'Ya, menginap di bengkel' })
  const no = custody.getByRole('radio', { name: 'Kendaraan dibawa pulang / diambil pelanggan' })
  await expect(yes).toHaveCSS('cursor', 'pointer')
  await expect(custody.locator('label').filter({ has: page.getByRole('radio', { name: 'Kendaraan dibawa pulang / diambil pelanggan' }) }))
    .toHaveCSS('cursor', 'pointer')
  const download = custody.getByRole('button', { name: 'Unduh PDF Surat Inap' })
  await expect(custody.getByRole('radio', { name: 'Belum dipastikan' })).toBeChecked()
  await expect(custody.getByText('Keberadaan aktual', { exact: true })).toHaveCount(0)
  await expect(custody.getByRole('button', { name: /Catat Titip atau Pengambilan|Perbarui Keberadaan/ })).toHaveCount(0)
  await expect(download).toHaveCount(0)
  await yes.click()
  const drop = page.getByRole('dialog', { name: 'Catat Titip Kendaraan' })
  await expect(drop.getByText('Admin Uji')).toBeVisible()
  await expect(drop.locator('input[name="actual_at"]')).toHaveValue('')
  await drop.getByRole('button', { name: 'Simpan Penitipan' }).click()
  await expect(drop.getByRole('alert')).toBeVisible()
  expect(requests).toHaveLength(0)
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await drop.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await drop.getByRole('button', { name: 'Waktu aktual ditinggal' }).click()
  await page.getByRole('dialog', { name: 'Pilih tanggal dan waktu' }).getByRole('button', { name: 'Terapkan' }).click()
  await drop.getByRole('checkbox', { name: 'STNK' }).check()
  await drop.getByRole('checkbox', { name: 'Dashcam' }).check()
  await drop.getByLabel('Lainnya').fill('Jas hujan')
  await drop.getByLabel('Catatan penitipan').fill('Parkir sisi kiri')
  await drop.getByLabel('Kondisi kendaraan').fill('Baret pintu kiri')
  await drop.getByRole('button', { name: 'Simpan Penitipan' }).click()
  await expect(download).toBeVisible()
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({
    p_status: 'overnight', p_actual_at: '2026-11-25T03:10:00.000Z', p_items: ['stnk', 'dashcam'],
    p_other_items: 'Jas hujan', p_notes: 'Parkir sisi kiri', p_condition_note: 'Baret pintu kiri',
  })
  await yes.click()
  await expect(drop.getByRole('checkbox', { name: 'STNK' })).toBeChecked()
  await expect(drop.getByRole('checkbox', { name: 'Dashcam' })).toBeChecked()
  await expect(drop.getByRole('checkbox', { name: 'Dongkrak' })).not.toBeChecked()
  await expect(drop.getByLabel('Lainnya')).toHaveValue('Jas hujan')
  await drop.getByRole('button', { name: 'Batal' }).click()
  await expect(yes).toBeFocused()

  await openSection(custody)
  const downloaded = page.waitForEvent('download')
  await download.click()
  const file = await downloaded
  expect(file.suggestedFilename()).toBe(`surat-inap-${number}.pdf`)
  const pdfPath = info.outputPath('surat-inap-download.pdf')
  await file.saveAs(pdfPath)
  expect((await readFile(pdfPath)).subarray(0, 5).toString()).toBe('%PDF-')
  const opened = page.waitForEvent('popup')
  await custody.getByRole('button', { name: 'Cetak Surat Inap' }).click()
  const printPage = await opened
  await expect(printPage.locator('html')).toHaveAttribute('data-printed', 'true')
  await expect(printPage.getByRole('img', { name: 'Logo Diant Jaya Motor' })).toBeVisible()
  await expect(printPage.getByRole('heading', { name: 'SURAT TANDA TERIMA PENITIPAN KENDARAAN' })).toBeVisible()
  for (const value of [number, 'Jalan Pelanggan Uji', 'VIN-026', 'ENGINE-026', 'Petugas PKB', 'Jas hujan',
    'Baret pintu kiri', 'Parkir sisi kiri', '10:10 WIB', 'BSD Autopart', 'menjadi rujukan bersama']) {
    await expect(printPage.getByText(value, { exact: false }).first()).toBeVisible()
  }
  await expect(printPage.getByRole('listitem').filter({ hasText: 'STNK' })).toContainText('☑')
  await expect(printPage.getByRole('listitem').filter({ hasText: 'Dongkrak' })).toContainText('☐')
  await printPage.emulateMedia({ media: 'print' })
  await printPage.setViewportSize({ width: 794, height: 1123 })
  await printPage.screenshot({ path: info.outputPath('surat-inap-print.png'), fullPage: true })
  await printPage.close()

  await page.clock.setFixedTime(new Date(pickup))
  await no.click()
  const pick = page.getByRole('dialog', { name: 'Konfirmasi Pengambilan Kendaraan' })
  await expect(pick.locator('input[name="actual_at"]')).toHaveValue('')
  await pick.getByRole('button', { name: 'Waktu aktual diambil' }).click()
  await page.getByRole('dialog', { name: 'Pilih tanggal dan waktu' }).getByRole('button', { name: 'Terapkan' }).click()
  await pick.getByRole('button', { name: 'Simpan Pengambilan' }).click()
  await expect(custody.getByText('Diambil pelanggan').first()).toBeVisible()
  await expect(custody.getByRole('button', { name: 'Perbarui Keberadaan' })).toHaveCount(0)
  await expect(download).toHaveCount(0)
  await expect(stage.getByText('Diterima', { exact: true })).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toMatchObject({ p_status: 'take_home', p_actual_at: '2026-11-25T03:20:00.000Z', p_items: [] })
  await custody.getByRole('button', { name: 'Lihat Riwayat Keberadaan' }).click()
  const timeline = page.getByRole('dialog', { name: 'Riwayat Keberadaan Kendaraan' })
  await expect(timeline.getByText('Parkir sisi kiri')).toBeVisible()
  await expect(timeline.getByText('Diambil pelanggan')).toBeVisible()
  await timeline.getByRole('button', { name: 'Tutup', exact: true }).last().click()
  await custody.getByRole('radio', { name: 'Belum dipastikan' }).click()
  await expect.poll(() => requests.length).toBe(3)
  expect(history).toHaveLength(2)
  await expect(custody.getByRole('radio', { name: 'Belum dipastikan' })).toBeChecked()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
