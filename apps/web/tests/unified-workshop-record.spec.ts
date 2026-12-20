import { expect, test } from '@playwright/test'
import { accounts, login, openSection, stubSupabase } from './supabase-mock'

const id = (n: number) => `02700000-0000-4000-a000-${String(n).padStart(12, '0')}`
const pkbId = id(12)
const timestamp = '2026-11-25T03:00:00Z'
const mechanics = ['Andi', 'Budi'].map((name, index) => ({
  id: id(51 + index), name, active: true,
  phone: index === 0 ? '081200000001' : null, specialization: index === 0 ? 'Suspensi' : null,
}))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY/jPwPAfAAUAAf+mXJtdAAAAAElFTkSuQmCC', 'base64')

test.skip(process.env.VITE_DJM_PKB_API !== 'true' || process.env.VITE_DJM_SERVICE_JOBS_API !== 'true' ||
  process.env.VITE_DJM_MECHANIC_API !== 'true' || process.env.VITE_DJM_WORKSHOP_RECORD_API !== 'true',
'Memakai form gabungan dengan kontrak 027.')

test('satu form menyimpan temuan, mekanik, rekomendasi berurutan dan foto serta memuat ulang tanpa duplikasi', async ({ page, context }) => {
  type Entry = { id: string; source: unknown; occurred_at: string; findings: unknown; suspected_components: unknown;
    actor_name: string; mechanics: typeof mechanics; mechanic_name: string | null;
    items: { id: string; description: string; needs_estimate: true }[]; photos: string[] }
  let status = 'received'
  const records: Entry[] = [{
    id: id(59), source: 'legacy', occurred_at: '2026-11-24T03:00:00Z', findings: 'Hasil pengecekan lama',
    suspected_components: null, actor_name: 'Petugas Terdahulu', mechanics: [], mechanic_name: 'Mekanik Terdahulu',
    items: [], photos: [],
  }]
  const photos = new Map<string, string>()
  const saved = new Map<unknown, { pkb_id: string; record_id: string; job_ids: string[] }>()
  const writes: Record<string, unknown>[] = []
  const photoReads: string[] = []
  await stubSupabase(context, {
    mechanics: () => ({ status: 200, json: { total: mechanics.length, items: mechanics.map(({ id, name, phone, specialization }) => ({
      mechanic_id: id, name, phone, specialization, is_active: true, row_version: 1,
    })) } }),
    pkb(rpc, args) {
      expect(args.p_pkb_id).toBe(pkbId)
      const base = { pkb_id: pkbId }
      if (rpc === 'djm_get_service_order') return { status: 200, json: {
        id: pkbId, order_number: 'PKB-REC2701', status, checked_in_at: timestamp, customer: 'Pelanggan Uji',
        vehicle: 'Kia Rio', plate: 'B 2701 QA', complaint: 'Bunyi roda kanan', note: null,
        handover_requested: false, odometer_km: 42000, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [],
      } }
      if (rpc === 'djm_get_workshop_context') return { status: 200, json: { ...base, mechanics: [], custody: null,
        custody_history: [], custody_has_more: false, legacy_handover: null,
        inspection: status === 'diagnosing' ? { id: id(40), version: 2, mechanics, events: [] } : null } }
      if (rpc === 'djm_get_vehicle_overnight_custody') return { status: 200, json: { ...base, status: 'undecided',
        version: 0, custody: null, custody_version: 0, reconfirm: false, details: null, letter: null } }
      if (rpc === 'djm_list_workshop_records') {
        const items = records.flatMap((entry) => entry.items).map((item) => ({
          id: item.id, description: item.description, status: 'planned', version: 1, description_editable: true,
          start_block: 'approval_required', created_at: timestamp, started_at: null, completed_at: null,
          mechanics: [], mechanics_ready: false,
        }))
        return { status: 200, json: { ...base, can_write: true, has_more: false, items, records,
          linked_job_ids: items.map((item) => item.id), records_has_more: false } }
      }
      if (rpc === 'djm_get_workshop_photo') {
        const photoId = String(args.p_photo_id)
        photoReads.push(photoId)
        return { status: 200, json: { ...base, photo_id: photoId, jpeg: photos.get(photoId) } }
      }
      expect(rpc).toBe('djm_save_workshop_record')
      writes.push(args)
      const prior = saved.get(args.p_request_key)
      if (prior) return { status: 200, json: prior }
      const actual = args.p_source === 'inspection'
      const entryId = id(60 + records.length)
      const items = (args.p_items as string[]).map((description, index) => ({
        id: id(80 + records.length * 10 + index), description, needs_estimate: true as const,
      }))
      const evidence = (args.p_photos as string[]).map((jpeg, index) => {
        const photoId = id(70 + index)
        expect(Buffer.from(jpeg, 'base64').subarray(0, 3).toString('hex')).toBe('ffd8ff')
        photos.set(photoId, jpeg)
        return photoId
      })
      records.unshift({ id: entryId, source: args.p_source, occurred_at: timestamp, findings: args.p_findings,
        suspected_components: args.p_suspected_components, actor_name: 'Admin Uji', mechanics: actual ? mechanics : [],
        mechanic_name: null, items, photos: evidence })
      const ack = { ...base, record_id: entryId, job_ids: items.map((item) => item.id) }
      saved.set(args.p_request_key, ack)
      if (actual) {
        status = 'diagnosing'
        return { status: 503, json: { message: 'Respons hilang setelah simpan' } }
      }
      return { status: 200, json: ack }
    },
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const action = page.getByRole('button', { name: 'Catat Pengecekan', exact: true })
  const jobs = page.getByRole('list', { name: 'Daftar pekerjaan' })
  const notes = page.getByRole('region', { name: 'Riwayat' })
  const next = page.getByRole('region', { name: 'Langkah Berikutnya' })
  const history = notes.locator('details').filter({ hasText: 'Riwayat Mekanik Pemeriksa' }).last()
  const historySummary = history.locator('summary').first()
  const preview = notes.getByRole('list', { name: 'Mekanik pemeriksa terakhir', exact: true })
  await expect(notes).toBeVisible()
  await expect(notes.locator('details').first()).not.toHaveJSProperty('open', true)
  await openSection(notes)
  await expect(preview.locator('.card').locator('.avatar')).toHaveText('MT')
  await expect(preview.locator('.card').getByText('Mekanik Terdahulu', { exact: true })).toBeVisible()
  await expect(preview).not.toContainText('Tel.')
  expect(await preview.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  await historySummary.click()
  await expect(preview).toBeHidden()
  await expect(history.locator('.card').getByText('Mekanik Terdahulu', { exact: true })).toBeVisible()
  await expect(action).toHaveCount(1)
  await expect(page.getByRole('button', { name: /Lakukan Pengecekan|Tambah Rekomendasi/ })).toHaveCount(0)
  await action.click()
  const form = page.getByRole('dialog', { name: 'Catat Pengecekan' })
  const findings = form.getByLabel('Temuan pengecekan')
  const photoInput = form.getByLabel('Bukti foto')
  await expect(form.getByRole('radio', { name: 'Hasil pengecekan' })).toHaveCSS('cursor', 'pointer')
  await expect(form.locator('label').filter({ has: page.getByRole('radio', { name: 'Permintaan langsung pelanggan' }) }))
    .toHaveCSS('cursor', 'pointer')
  await findings.fill('Roda depan kanan longgar ketika digoyang.')
  await form.getByLabel('Dugaan komponen bermasalah').fill('Long tie rod berpotensi aus karena ada kelonggaran.')
  await form.getByRole('textbox', { name: /^Item 1\b/ }).fill('Ganti long tie rod kanan')
  await form.getByRole('button', { name: 'Tambah Item' }).click()
  await form.getByRole('textbox', { name: /^Item 2\b/ }).fill('Ganti bushing')
  await form.getByRole('textbox', { name: /^Item 2\b/ }).fill('Ganti bushing stabilizer kiri')
  await form.getByRole('button', { name: 'Tambah Item' }).click()
  await form.getByRole('button', { name: 'Hapus item 3' }).click()
  await form.getByRole('checkbox', { name: 'Andi' }).check()
  await form.getByRole('checkbox', { name: 'Budi' }).check()
  await photoInput.setInputFiles({
    name: 'rusak.png', mimeType: 'image/png', buffer: Buffer.from('bukan gambar'),
  })
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(form.getByRole('alert')).toContainText('tidak dapat dibuka')
  expect(writes).toHaveLength(0)
  await form.getByRole('button', { name: 'Hapus foto 1' }).click()
  const files = ['roda.png', 'bushing.png'].map((name) => ({ name, mimeType: 'image/png', buffer: png }))
  await photoInput.setInputFiles(files)
  await photoInput.dispatchEvent('cancel', { bubbles: true, cancelable: false })
  await expect(form).toBeVisible()
  await expect(findings).toHaveValue('Roda depan kanan longgar ketika digoyang.')
  await expect(form.getByRole('textbox', { name: /^Item 2\b/ })).toHaveValue('Ganti bushing stabilizer kiri')
  await expect(form.getByRole('checkbox', { name: 'Andi' })).toBeChecked()
  await expect(form.getByRole('list', { name: 'Foto terpilih' }).getByRole('listitem')).toHaveCount(2)
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(form.getByRole('alert')).toContainText('belum terkonfirmasi')
  await form.getByRole('button', { name: 'Coba Lagi' }).click()
  await expect(form).toHaveCount(0)
  expect(writes).toHaveLength(2)
  expect(writes[0]).toEqual(writes[1])
  expect(writes[0]).toMatchObject({ p_source: 'inspection',
    p_mechanic_ids: mechanics.map((mechanic) => mechanic.id),
    p_items: ['Ganti long tie rod kanan', 'Ganti bushing stabilizer kiri'] })
  expect(records).toHaveLength(2)
  await openSection(notes)
  await expect(notes.getByText('Mekanik pemeriksa Andi, Budi')).toBeVisible()
  await expect(notes.getByText(/Admin Uji/).first()).toBeVisible()
  await expect(jobs.getByText('Menunggu pelanggan')).toHaveCount(2)
  await expect(jobs.getByText('Menunggu persetujuan pelanggan.')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Mulai Pengerjaan' })).toHaveCount(0)
  await page.reload()
  await openSection(notes)
  await expect(notes.getByText('Roda depan kanan longgar ketika digoyang.')).toBeVisible()
  await expect(notes.getByText('Ganti bushing stabilizer kiri', { exact: true })).toHaveCount(1)
  await expect(preview.getByRole('listitem')).toHaveCount(2)
  const andi = preview.locator('.card').filter({ hasText: 'Andi' })
  await expect(andi.locator('.avatar')).toHaveText('A')
  await expect(andi).toContainText('Suspensi')
  await expect(andi).toContainText('Tel. 081200000001')
  await historySummary.click()
  await expect(preview).toBeHidden()
  const inspectionHistory = history.getByRole('list', { name: 'Riwayat mekanik pemeriksa' }).locator(':scope > li')
  await expect(inspectionHistory).toHaveCount(2)
  await expect(inspectionHistory.nth(0).locator('.card').getByText('Andi', { exact: true })).toBeVisible()
  await expect(inspectionHistory.nth(0).locator('.card').getByText('Budi', { exact: true })).toBeVisible()
  await expect(inspectionHistory.nth(1).locator('.card').getByText('Mekanik Terdahulu', { exact: true })).toBeVisible()
  await historySummary.click()
  expect(photoReads).toEqual([])
  await notes.getByRole('button', { name: 'Lihat Foto 2' }).click()
  const photo = page.getByRole('dialog', { name: 'Foto pengecekan 2' })
  await expect(photo.getByRole('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  await expect.poll(() => photo.getByRole('img').evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1)
  expect(photoReads).toEqual([id(71)])
  await photo.getByRole('button', { name: 'Tutup', exact: true }).last().click()
  await next.getByText('Lainnya', { exact: true }).click()
  await next.getByRole('button', { name: 'Catat Pengecekan atau Permintaan' }).click()
  await form.getByRole('radio', { name: 'Permintaan langsung pelanggan' }).check()
  await expect(form.getByLabel('Temuan pengecekan')).toHaveCount(0)
  await expect(form.getByLabel('Bukti foto')).toHaveCount(0)
  await expect(form.getByRole('checkbox')).toHaveCount(0)
  await form.getByRole('textbox', { name: /^Item 1\b/ }).fill('Ganti shock absorber belakang')
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(async () => {
    await openSection(notes)
    await expect(notes.getByText('Ganti shock absorber belakang', { exact: true })).toBeVisible({ timeout: 1000 })
  }).toPass()
  expect(writes[2]).toMatchObject({ p_source: 'direct_request', p_inspection_id: null, p_inspection_version: null,
    p_findings: null, p_suspected_components: null, p_mechanic_ids: [], p_items: ['Ganti shock absorber belakang'], p_photos: [] })
  await expect(notes.getByRole('heading', { name: 'Permintaan langsung pelanggan' })).toBeVisible()
  await expect(preview.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('button', { name: /Lakukan Pengecekan|Tambah Rekomendasi/ })).toHaveCount(0)
  await next.getByText('Lainnya', { exact: true }).click()
  await next.getByRole('button', { name: 'Catat Pengecekan atau Permintaan' }).click()
  await expect(form).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
})
