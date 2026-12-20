import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { accounts, login, stubSupabase, openSection } from './supabase-mock'

const pkbId = '02500000-0000-4000-a000-000000000012'
const customerId = '02500000-0000-4000-a000-000000000010'
const date = '2026-11-24T02:30:00Z'
const actualAt = '2026-11-24T03:10:00Z'
const number = 'PKB-INAP2501'
const path = `/servis/${pkbId}`

test.skip(process.env.VITE_DJM_PKB_API !== 'true' || process.env.VITE_DJM_SERVICE_JOBS_API !== 'true' ||
  process.env.VITE_DJM_VEHICLE_OVERNIGHT_API !== 'true' || process.env.VITE_DJM_VEHICLE_CUSTODY_FLOW === 'true',
  'Memakai kontrak 025 dengan mock.')

test('Surat Inap memerlukan konfirmasi tersimpan dan titip aktual dengan waktu tercatat', async ({ page, context }, info) => {
  let status = 'undecided'
  let version = 0
  let actual: 'none' | 'time_missing' | 'left' | 'picked_up' = 'none'
  const detail = { id: pkbId, order_number: number, customer_id: customerId, status: 'received',
    checked_in_at: date, customer: 'Nadia Sanchez', plate: 'B 2501 QA', vehicle: 'Kia Rio',
    handover_requested: true, odometer_km: 43000, complaint: 'Periksa rem', note: 'Catatan <uji cetak>',
    entrusted_items: ['STNK dan dongkrak'] as const, created_by_name: 'Admin Uji', mechanics: [] }
  const custodyState = () => actual === 'none' ? null : {
    version: actual === 'picked_up' ? 3 : actual === 'left' ? 2 : 1,
    status: actual === 'picked_up' ? 'picked_up' : 'left',
    actual_at: actual === 'left' ? actualAt : actual === 'picked_up' ? '2026-11-24T10:10:00Z' : null,
    actor_name: 'Petugas Penerima Uji', expected_at: null, recorded_at: date, reason: null,
  }
  await stubSupabase(context, {
    customer(rpc, args) {
      expect(rpc).toBe('djm_get_customer_detail')
      expect(args).toEqual({ p_customer_id: customerId })
      return { status: 200, json: { id: customerId, name: detail.customer, phone: '+6281223000042',
        whatsapp_phone: '+6281223000043', address: 'Jalan Uji', is_active: true, note: null, row_version: 1 } }
    },
    pkb(rpc, args) {
      expect(args.p_pkb_id).toBe(pkbId)
      const custody = custodyState()
      const base = { pkb_id: pkbId }
      if (rpc === 'djm_get_service_order') return { status: 200, json: detail }
      if (rpc === 'djm_list_service_jobs') return { status: 200, json: { ...base, can_write: true, items: [], has_more: false } }
      if (rpc === 'djm_get_service_job') return { status: 200, json: { ...base, inspections: [], has_more: false } }
      if (rpc === 'djm_get_workshop_context') return { status: 200, json: { ...base, inspection: null, mechanics: [],
        custody, custody_history: custody ? [custody] : [], custody_has_more: false, legacy_handover: null } }
      if (rpc === 'djm_get_vehicle_overnight') return { status: 200, json: { ...base, status, version,
        custody_version: custody?.version ?? 0, reconfirm: actual === 'picked_up',
        letter: status === 'overnight' && actual === 'left'
          ? { actual_at: actualAt, staff: custody?.actor_name, condition_note: 'Goresan kiri' } : null } }
      expect(rpc).toBe('djm_save_vehicle_overnight')
      expect(args.p_expected_version).toBe(version)
      expect(args.p_expected_custody_version).toBe(custody?.version ?? 0)
      status = String(args.p_status)
      version += 1
      return { status: 200, json: { ...base, status, version } }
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
  await login(page, accounts.admin, path)
  const custody = page.getByRole('region', { name: 'Penitipan Kendaraan' })
  await openSection(custody)
  const download = custody.getByRole('button', { name: 'Unduh PDF Surat Inap' })
  const print = custody.getByRole('button', { name: 'Cetak Surat Inap' })
  await expect(custody.getByRole('radio', { name: 'Belum dipastikan' })).toBeChecked()
  await expect(download).toHaveCount(0)
  await custody.getByRole('radio', { name: 'Ya, menginap di bengkel' }).check()
  await custody.getByRole('button', { name: 'Simpan Rencana Menginap' }).click()
  await expect.poll(() => status).toBe('overnight')
  await expect(custody.getByRole('radio', { name: 'Ya, menginap di bengkel' })).toBeChecked()
  await expect(custody.getByText('Belum tercatat')).toBeVisible()
  await expect(download).toHaveCount(0)

  actual = 'time_missing'
  await page.reload()
  await openSection(custody)
  await expect(custody.getByText('Ditinggal di bengkel').first()).toBeVisible()
  await expect(custody.getByRole('radio', { name: 'Ya, menginap di bengkel' })).toBeChecked()
  await expect(download).toHaveCount(0)

  actual = 'left'
  await page.reload()
  await openSection(custody)
  await expect(download).toBeVisible()
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await custody.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  const downloaded = page.waitForEvent('download')
  await download.click()
  const file = await downloaded
  expect(file.suggestedFilename()).toBe(`surat-inap-${number}.pdf`)
  const pdfPath = info.outputPath('surat-inap-download.pdf')
  await file.saveAs(pdfPath)
  expect((await readFile(pdfPath)).subarray(0, 5).toString()).toBe('%PDF-')

  const opened = page.waitForEvent('popup')
  await print.click()
  const printPage = await opened
  await expect(printPage.locator('html')).toHaveAttribute('data-printed', 'true')
  await expect(printPage.getByRole('heading', { name: 'SURAT TANDA TERIMA PENITIPAN KENDARAAN' })).toBeVisible()
  for (const value of [number, detail.customer, '+6281223000043', detail.plate, 'Goresan kiri',
    detail.entrusted_items[0], 'Catatan <uji cetak>', 'Petugas Penerima Uji', 'Tanda tangan pelanggan', 'Tanda tangan petugas']) {
    await expect(printPage.getByText(value)).toBeVisible()
  }
  await expect(printPage.getByText('+6281223000042')).toHaveCount(0)
  await expect(printPage.getByText(/10:10 WIB/)).toBeVisible()
  await printPage.emulateMedia({ media: 'print' })
  await printPage.setViewportSize({ width: 794, height: 1123 })
  await printPage.screenshot({ path: info.outputPath('surat-inap-print.png'), fullPage: true })
  await printPage.close()

  // The document click must re-read eligibility even when another staff member picked up the vehicle.
  actual = 'picked_up'
  await download.click()
  await expect(download).toHaveCount(0)
  await expect(print).toHaveCount(0)
  await expect(custody.getByText('Konfirmasi ulang rencana untuk titipan berikutnya.')).toBeVisible()
})
