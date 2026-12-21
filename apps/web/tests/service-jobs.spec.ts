import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase, openSection } from './supabase-mock'

const pkbId = '02300000-0000-4000-a000-000000000030'
const inspectionId = '02300000-0000-4000-a000-000000000040'
const date = '2026-11-24T02:30:00Z'
const mechanics = ['Andi', 'Budi', 'Rizky'].map((name, i) => ({
  id: `02300000-0000-4000-a000-00000000005${i + 1}`, name, phone: null, specialization: null, active: true,
}))
const mechanicRows = mechanics.map(({ id, name, phone, specialization }) => ({
  mechanic_id: id, name, phone, specialization, is_active: true, row_version: 1,
}))
const detail = { id: pkbId, order_number: 'PKB-ABCD2345', status: 'received', checked_in_at: date, customer: 'Pelanggan Uji',
  plate: 'B 2300 QA', vehicle: 'Kia Rio', handover_requested: false, odometer_km: 42000,
  complaint: 'Bunyi roda', note: null, entrusted_items: [], created_by_name: 'Admin Uji', mechanics: [] }

type Job = { id: string; description: string; version: number; mechanics: typeof mechanics; approved: boolean
  status?: 'planned' | 'in_progress' | 'completed'; workState?: string; workNote?: string | null }
type InspectionEvent = { id: number; kind: 'begin_inspection' | 'edit_inspectors'; actor_name: string;
  occurred_at: string; before: typeof mechanics; after: typeof mechanics }
type Custody = { version: number; status: string; reason: unknown; actual_at: unknown; expected_at: unknown;
  actor_name: string; recorded_at: string }

function workshop(assigned = false) {
  let status = 'received'
  let inspection: { id: string; version: number; mechanics: typeof mechanics; events: InspectionEvent[] } | null = null
  const findings: object[] = []
  // Fixtures representing historical jobs with a valid estimate-line link and approval.
  const jobs: Job[] = ['Ganti kampas rem', 'Ganti oli'].map((description, index) => ({
    id: `02300000-0000-4000-a000-00000000006${index + 1}`, description, version: 1,
    mechanics: assigned ? [mechanics[index]!] : [], approved: true,
  }))
  const custody: Custody[] = []
  const writes: Record<string, unknown>[] = []
  let failNextCreate = false
  let failNextFindings = false
  let staleNextAssignment = false
  const results = new Map<unknown, object>()
  return {
    writes,
    failCreate() { failNextCreate = true },
    failFindings() { failNextFindings = true },
    staleAssignment() { staleNextAssignment = true },
    mechanics: () => ({ status: 200, json: { items: mechanicRows, total: mechanics.length } }),
    pkb(rpc: string, args: Record<string, unknown>) {
      expect(args.p_pkb_id).toBe(pkbId)
      if (rpc === 'djm_get_service_order') return { status: 200, json: { ...detail, status } }
      if (rpc === 'djm_list_service_jobs') return { status: 200, json: { pkb_id: pkbId, can_write: true, has_more: false,
        items: jobs.map((job) => ({ ...job, status: job.status ?? 'planned', description_editable: !job.approved,
          start_block: job.approved ? job.mechanics.length ? null : 'mechanic_required' : 'approval_required',
          created_at: date, started_at: job.status && job.status !== 'planned' ? date : null,
          completed_at: job.status === 'completed' ? date : null, mechanics_ready: job.mechanics.length > 0 })),
      } }
      if (rpc === 'djm_list_service_job_states') return { status: 200, json: jobs.filter(({ status }) => status === 'in_progress')
        .map((job) => ({ job_id: job.id, version: job.version, work_state: job.workState ?? 'working', note: job.workNote ?? null,
          updated_at: job.workState ? date : null, updated_by: job.workState ? 'Admin Uji' : null })) }
      if (rpc === 'djm_get_service_job') {
        expect(args.p_job_id).toBeNull()
        return { status: 200, json: { pkb_id: pkbId, has_more: false, inspections: findings } }
      }
      if (rpc === 'djm_get_workshop_context') {
        const participants = mechanics.flatMap((mechanic) => {
          const tasks = jobs.filter((job) => job.mechanics.includes(mechanic))
            .map((job) => ({ id: job.id, kind: 'job', label: job.description, state: 'assigned' }))
          if (inspection?.mechanics.includes(mechanic)) tasks.push({
            id: inspection.id, kind: 'inspection', label: 'Pemeriksaan', state: findings.length ? 'recorded' : 'assigned',
          })
          return tasks.length ? [{ ...mechanic, tasks }] : []
        })
        return { status: 200, json: { pkb_id: pkbId, inspection, mechanics: participants,
          custody: custody[0] ?? null, custody_history: custody, custody_has_more: false, legacy_handover: null } }
      }

      writes.push(args)
      const previous = results.get(args.p_request_key)
      if (previous) return { status: 200, json: previous }
      if (rpc === 'djm_set_service_job_state') {
        const job = jobs.find(({ id }) => id === args.p_job_id)
        if (!job) throw new Error('Job not found')
        expect(args.p_expected_version).toBe(job.version)
        job.version += 1
        job.workState = String(args.p_state)
        job.workNote = args.p_note === null ? null : String(args.p_note)
        const json = { pkb_id: pkbId, job_id: job.id, version: job.version, work_state: job.workState }
        results.set(args.p_request_key, json)
        return { status: 200, json }
      }
      if (rpc === 'djm_save_service_job' && (args.p_action === 'start' || args.p_action === 'complete')) {
        const job = jobs.find(({ id }) => id === args.p_job_id)
        if (!job) throw new Error('Job not found')
        expect(args.p_expected_version).toBe(job.version)
        job.version += 1
        job.status = args.p_action === 'start' ? 'in_progress' : 'completed'
        const json = { pkb_id: pkbId, job_id: job.id, version: job.version, status: job.status }
        results.set(args.p_request_key, json)
        return { status: 200, json }
      }
      if (rpc === 'djm_save_service_job') {
        expect(args).toMatchObject({ p_action: 'create', p_assignment_id: null, p_job_id: null })
        const job = { id: `02300000-0000-4000-a000-00000000006${jobs.length + 1}`, description: String(args.p_description),
          version: 1, mechanics: [], approved: false }
        jobs.push(job)
        const json = { pkb_id: pkbId, job_id: job.id, version: 1, status: 'planned' }
        results.set(args.p_request_key, json)
        if (failNextCreate) {
          failNextCreate = false
          return { status: 503, json: { message: 'Belum terkonfirmasi' } }
        }
        return { status: 200, json }
      }
      if (rpc === 'djm_record_vehicle_custody') {
        expect(args.p_expected_version).toBe(custody[0]?.version ?? 0)
        const event = { version: custody.length + 1, status: String(args.p_status), reason: args.p_reason,
          actual_at: args.p_actual_at, expected_at: args.p_expected_at, actor_name: 'Admin Uji', recorded_at: date }
        custody.unshift(event)
        return { status: 200, json: { pkb_id: pkbId, status: event.status, version: event.version } }
      }
      expect(rpc).toBe('djm_save_workshop_task')
      const chosen = mechanics.filter(({ id }) => Array.isArray(args.p_mechanic_ids) && args.p_mechanic_ids.includes(id))
      if (args.p_action === 'assign_job' || args.p_action === 'edit_job') {
        const job = jobs.find(({ id }) => id === args.p_task_id)
        if (!job) throw new Error('Job not found')
        expect(args.p_expected_version).toBe(job.version)
        job.version += 1
        if (staleNextAssignment) {
          staleNextAssignment = false
          return { status: 409, json: { code: '40001', details: 'workshop_version_stale' } }
        }
        if (args.p_action === 'assign_job') job.mechanics = chosen
        else job.description = String(args.p_text)
        return { status: 200, json: { pkb_id: pkbId, task_id: job.id, version: job.version, diagnosis_id: null } }
      }
      if (args.p_action === 'begin_inspection') {
        expect(args.p_task_id).toBeNull()
        status = 'diagnosing'
        inspection = { id: inspectionId, version: 1, mechanics: chosen, events: [{
          id: 1, kind: 'begin_inspection', actor_name: 'Admin Uji', occurred_at: date, before: [], after: chosen,
        }] }
      } else {
        if (!inspection) throw new Error('Inspection not found')
        expect(args.p_task_id).toBe(inspection.id)
        expect(args.p_expected_version).toBe(inspection.version)
        inspection.version += 1
        if (args.p_action === 'edit_inspectors') {
          inspection.events.unshift({ id: inspection.version, kind: 'edit_inspectors', actor_name: 'Admin Uji',
            occurred_at: date, before: inspection.mechanics, after: chosen })
          inspection.mechanics = chosen
        } else {
          expect(args.p_action).toBe('record_inspection')
          expect(args.p_mechanic_ids).toBeNull()
          findings.push({ id: '02300000-0000-4000-a000-000000000070', findings: args.p_text, occurred_at: date,
            actor_name: 'Admin Uji', mechanic_name: null, mechanics: inspection.mechanics })
        }
      }
      const json = { pkb_id: pkbId, task_id: inspection.id, version: inspection.version,
        diagnosis_id: args.p_action === 'record_inspection' ? '02300000-0000-4000-a000-000000000070' : null }
      results.set(args.p_request_key, json)
      if (args.p_action === 'record_inspection' && failNextFindings) {
        failNextFindings = false
        return { status: 503, json: { message: 'Belum terkonfirmasi' } }
      }
      return { status: 200, json }
    },
  }
}

test.skip(process.env.VITE_DJM_PKB_API !== 'true' || process.env.VITE_DJM_SERVICE_JOBS_API !== 'true' ||
  process.env.VITE_DJM_MECHANIC_API !== 'true', 'Aktifkan flag PKB, pekerjaan, dan mekanik.')

async function createProposal(page: Page, description: string) {
  const next = page.getByRole('region', { name: 'Langkah Berikutnya' })
  const direct = next.getByRole('button', { name: 'Tambah Rekomendasi' })
  if (!(await direct.isVisible())) await next.getByText('Lainnya', { exact: true }).click()
  await direct.click()
  const dialog = page.getByRole('dialog', { name: 'Tambah Rekomendasi' })
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await dialog.getByLabel('Deskripsi rekomendasi').fill(description)
  await dialog.getByRole('button', { name: 'Simpan' }).click()
}

async function assignJob(page: Page, name: string, names: string[]) {
  const card = page.getByRole('list', { name: 'Daftar pekerjaan' }).locator(':scope > li').filter({ hasText: name })
  const pick = page.getByRole('region', { name: 'Langkah Berikutnya' }).getByRole('button', { name: 'Pilih Mekanik' })
  const own = card.getByRole('button', { name: 'Pilih Mekanik' })
  await card.getByText('Lainnya', { exact: true }).waitFor()
  if (await own.count()) await own.click()
  else if (await pick.count() && await page.getByRole('region', { name: 'Langkah Berikutnya' }).getByText(name).count()) await pick.click()
  else {
    await card.getByText('Lainnya', { exact: true }).click()
    await card.getByRole('button', { name: 'Atur Mekanik' }).click()
  }
  const dialog = page.getByRole('dialog', { name: 'Atur Mekanik Pekerjaan' })
  for (const mechanic of names) await dialog.getByRole('checkbox', { name: mechanic }).check()
  await dialog.getByRole('button', { name: 'Simpan' }).click()
}

test('rekomendasi langsung terpisah dari pekerjaan yang disetujui dan ringkasan mekanik', async ({ page, context }) => {
  const fixture = workshop()
  await stubSupabase(context, fixture)
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await expect(page.getByRole('region', { name: 'Langkah Berikutnya' }).getByText('Diterima')).toBeVisible()
  await createProposal(page, 'Ganti rem')
  await createProposal(page, 'Ganti wiper')
  const proposed = page.getByRole('list', { name: 'Daftar pekerjaan' }).locator(':scope > li').filter({ hasText: 'Ganti wiper' })
  await expect(proposed.getByText('Ganti wiper')).toBeVisible()
  await expect(proposed.getByText('Menunggu pelanggan')).toBeVisible()
  await expect(proposed.getByRole('button', { name: /Atur Mekanik|Pilih Mekanik/ })).toHaveCount(0)
  await expect(proposed.getByRole('button', { name: 'Mulai Pengerjaan' })).toHaveCount(0)
  await assignJob(page, 'Ganti kampas rem', ['Andi', 'Rizky'])
  await expect(page.getByText('Mekanik pekerjaan disimpan.')).toBeVisible()
  await assignJob(page, 'Ganti oli', ['Budi', 'Andi'])
  const summary = page.getByRole('region', { name: 'Riwayat' })
  await openSection(summary)
  await summary.getByText('Mekanik Terlibat', { exact: true }).click()
  await expect(summary.getByText('Andi', { exact: true })).toHaveCount(1)
  await expect(summary.getByRole('list', { name: 'Mekanik terlibat' }).locator(':scope > li')).toHaveCount(3)
  await expect(summary.getByText('Ganti kampas rem · Ditugaskan', { exact: true })).toHaveCount(2)
  await expect(summary.getByText('Ganti oli · Ditugaskan', { exact: true })).toHaveCount(2)
  await expect(summary.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mulai Pengerjaan' })).toHaveCount(2)
  await expect(page.getByText('Hasil Pengecekan', { exact: true })).toHaveCount(0)
  expect(fixture.writes.map(({ p_action }) => p_action)).toEqual(['create', 'create', 'assign_job', 'assign_job'])
})

test('pemeriksaan mencatat beberapa mekanik serta koreksi, dan kendaraan dapat ditinggal atau diambil secara mandiri', async ({ page, context }) => {
  const fixture = workshop()
  await stubSupabase(context, fixture)
  await page.setViewportSize({ width: 320, height: 800 })
  await page.clock.setFixedTime(new Date(date))
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const stage = page.getByRole('region', { name: 'Langkah Berikutnya' })
  const custody = page.getByRole('region', { name: 'Penitipan Kendaraan' })
  await openSection(custody)
  await expect(page.getByRole('region', { name: 'Informasi kendaraan masuk' })
    .getByRole('region', { name: 'Keberadaan aktual' })).toHaveCount(0)
  const headings = await page.locator('h2').allTextContents()
  expect(headings.indexOf('Langkah Berikutnya')).toBeLessThan(headings.indexOf('Penitipan Kendaraan'))
  if (process.env.VITE_DJM_VEHICLE_OVERNIGHT_API !== 'true') {
    await expect(custody.getByRole('group', { name: 'Apakah kendaraan akan menginap di bengkel?' })).toBeVisible()
    await expect(custody.getByRole('radio', { name: 'Belum dipastikan' })).toBeChecked()
    await expect(custody.getByRole('radio', { name: 'Ya, menginap di bengkel' })).toBeDisabled()
  }
  await expect(custody.getByText('Belum tercatat')).toBeVisible()
  await custody.getByRole('button', { name: 'Catat Titip atau Pengambilan' }).click()
  const custodyForm = page.getByRole('dialog', { name: 'Catat Keberadaan Aktual' })
  await custodyForm.getByRole('combobox', { name: 'Keberadaan aktual' }).click()
  await page.getByRole('option', { name: 'Ditinggal di bengkel' }).click()
  await expect(custodyForm.locator('input[name="actual_at"]')).toHaveValue('')
  await expect(custodyForm.locator('input[name="expected_at"]')).toHaveValue('')
  await custodyForm.getByLabel('Alasan ditinggal').fill('Menunggu pemeriksaan')
  await custodyForm.getByRole('button', { name: 'Perkiraan selesai' }).click()
  await page.getByRole('dialog', { name: 'Pilih tanggal dan waktu' }).getByRole('button', { name: 'Terapkan' }).click()
  expect(await custodyForm.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  await custodyForm.getByRole('button', { name: 'Simpan' }).click()
  await expect(custody.getByText('Ditinggal di bengkel').first()).toBeVisible()
  await expect(custody.getByRole('button', { name: /Surat Inap/ })).toHaveCount(0)
  await expect(stage.getByText('Diterima', { exact: true })).toBeVisible()
  expect(fixture.writes[0]).toMatchObject({ p_status: 'left', p_actual_at: null, p_expected_at: '2026-11-24T02:30:00.000Z' })

  await stage.getByRole('button', { name: 'Catat Pengecekan' }).click()
  const findings = page.getByRole('dialog', { name: 'Catat Pengecekan' })
  await expect(findings.getByLabel('Temuan pengecekan')).toBeFocused()
  await findings.getByLabel('Temuan pengecekan').fill('Dudukan suspensi aus')
  await findings.getByLabel('Dugaan komponen').fill('Dudukan sokbreker')
  await findings.getByLabel('Rekomendasi perbaikan').fill('Ganti dudukan')
  await findings.getByLabel('Rujukan bukti').fill('Foto inspeksi 001')
  await findings.getByRole('checkbox', { name: 'Budi' }).check()
  await findings.getByRole('checkbox', { name: 'Rizky' }).check()
  expect(await findings.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  await findings.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  const inspection = page.getByRole('region', { name: 'Riwayat' })
  await openSection(inspection)
  await expect(inspection.getByText(/Rekomendasi perbaikan: Ganti dudukan/)).toBeVisible()
  await expect(inspection.getByText(/Rujukan bukti: Foto inspeksi 001/)).toBeVisible()
  await expect(inspection.getByText('Mekanik pemeriksa Budi, Rizky')).toBeVisible()
  const nextRegion = page.getByRole('region', { name: 'Langkah Berikutnya' })
  await nextRegion.getByText('Lainnya', { exact: true }).click()
  await nextRegion.getByRole('button', { name: 'Perbarui Pengecekan' }).click()
  await expect(findings.getByRole('checkbox', { name: 'Rizky' })).toBeChecked()
  await findings.getByRole('checkbox', { name: 'Rizky' }).uncheck()
  await findings.getByRole('checkbox', { name: 'Andi' }).check()
  await findings.getByRole('button', { name: 'Simpan Koreksi Pemeriksa' }).click()
  await openSection(inspection)
  await inspection.getByText('Riwayat Mekanik Pemeriksa').click()
  const correction = inspection.getByRole('list', { name: 'Riwayat mekanik pemeriksa' }).locator(':scope > li')
    .filter({ hasText: 'Koreksi pemeriksa' })
  await expect(correction.getByRole('list', { name: 'Mekanik pemeriksa', exact: true }).getByText('Andi', { exact: true })).toBeVisible()
  await expect(correction.getByRole('list', { name: 'Mekanik sebelumnya' }).getByText('Rizky', { exact: true })).toBeVisible()
  await expect(inspection.getByText('Mekanik pemeriksa Budi, Rizky')).toBeVisible()

  await openSection(custody)
  await custody.getByRole('button', { name: 'Perbarui Keberadaan' }).click()
  await custodyForm.getByRole('combobox', { name: 'Keberadaan aktual' }).click()
  await page.getByRole('option', { name: 'Diambil pelanggan' }).click()
  await expect(custodyForm.getByLabel('Alasan ditinggal')).toHaveCount(0)
  await custodyForm.getByRole('button', { name: 'Simpan' }).click()
  await expect(custody.locator('.status-badge', { hasText: 'Diambil pelanggan' }).first()).toBeVisible()
  await expect(stage.getByText('Pengecekan', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await custody.getByRole('button', { name: 'Lihat Riwayat Keberadaan' }).click()
  const history = page.getByRole('dialog', { name: 'Riwayat Keberadaan Kendaraan' })
  await expect(history.getByText('Menunggu pemeriksaan')).toBeVisible()
  await expect(history.getByText(/Dicatat oleh Admin Uji/)).toHaveCount(2)
})

test('pekerjaan dimulai bertahap dari kartu masing-masing tanpa menunggu pekerjaan lain selesai', async ({ page, context }) => {
  const fixture = workshop(true)
  await stubSupabase(context, fixture)
  await login(page, accounts.admin, `/servis/${pkbId}`)
  const list = page.getByRole('list', { name: 'Daftar pekerjaan' })
  const card = (name: string) => list.locator(':scope > li').filter({ hasText: name })
  const next = page.getByRole('region', { name: 'Langkah Berikutnya' })
  await expect(next.getByRole('button', { name: 'Mulai Pengerjaan' })).toHaveCount(0)
  await expect(next.getByText('0 dari 2 pekerjaan selesai')).toBeVisible()

  await card('Ganti kampas rem').getByRole('button', { name: 'Mulai Pengerjaan' }).click()
  await page.getByRole('dialog', { name: 'Mulai Pengerjaan' }).getByRole('button', { name: 'Mulai' }).click()
  await expect(card('Ganti kampas rem').getByRole('button', { name: 'Selesaikan Pekerjaan' })).toBeVisible()
  await expect(next.getByText(/Sedang dikerjakan: Ganti kampas rem\./)).toBeVisible()
  // Pekerjaan kedua tetap bisa dimulai walau pekerjaan pertama belum selesai.
  await card('Ganti oli').getByRole('button', { name: 'Mulai Pengerjaan' }).click()
  await page.getByRole('dialog', { name: 'Mulai Pengerjaan' }).getByRole('button', { name: 'Mulai' }).click()
  await expect(card('Ganti oli').getByRole('button', { name: 'Selesaikan Pekerjaan' })).toBeVisible()
  await expect(next.getByText(/Sedang dikerjakan: Ganti kampas rem, Ganti oli\./)).toBeVisible()
  if (process.env.DJM_E2E_JOB_WORK_STATE === 'true') {
    await card('Ganti oli').getByRole('button', { name: 'Ubah Status' }).click()
    const form = page.getByRole('dialog', { name: 'Ubah Status Pengerjaan' })
    await form.getByRole('radio', { name: 'Ditunda' }).check()
    const save = form.getByRole('button', { name: 'Simpan Status' })
    await expect(save).toBeDisabled()
    await form.getByLabel('Catatan').fill('Menunggu lift kosong')
    await save.click()
    await expect(card('Ganti oli').getByText('Ditunda', { exact: true })).toBeVisible()
    await expect(card('Ganti oli').getByText(/Menunggu lift kosong · Admin Uji/)).toBeVisible()
    await expect(next.getByText('Ditunda: Ganti oli.')).toBeVisible()
    await expect(next.getByText('Sedang dikerjakan: Ganti kampas rem.')).toBeVisible()
    if (process.env.DJM_SHOT) for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await page.screenshot({ path: `${process.env.DJM_SHOT}/state-${width}.png`, fullPage: true })
    }
    await card('Ganti oli').getByRole('button', { name: 'Ubah Status' }).click()
    await form.getByRole('radio', { name: 'Sedang dikerjakan' }).check()
    await form.getByRole('button', { name: 'Simpan Status' }).click()
    await expect(card('Ganti oli').getByText('Sedang dikerjakan', { exact: true })).toBeVisible()
    expect(fixture.writes.filter(({ p_state }) => p_state).map(({ p_state, p_note }) => [p_state, p_note]))
      .toEqual([['on_hold', 'Menunggu lift kosong'], ['working', null]])
  }
  expect(fixture.writes.filter(({ p_action }) => p_action === 'start').map(({ p_job_id }) => p_job_id))
    .toEqual(['02300000-0000-4000-a000-000000000061', '02300000-0000-4000-a000-000000000062'])
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (process.env.DJM_SHOT) await page.screenshot({ path: `${process.env.DJM_SHOT}/jobs-${width}.png`, fullPage: true })
  }
})

test('retry memakai UUID yang sama dan penugasan kedaluwarsa meminta pembacaan ulang', async ({ page, context }) => {
  const fixture = workshop()
  fixture.failCreate()
  await stubSupabase(context, fixture)
  await login(page, accounts.owner, `/servis/${pkbId}`)
  await createProposal(page, 'Periksa rem')
  const create = page.getByRole('dialog', { name: 'Tambah Rekomendasi' })
  await expect(create.getByRole('alert')).toContainText('belum terkonfirmasi')
  await create.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(page.getByText('Rekomendasi disimpan.')).toBeVisible()
  expect(fixture.writes[0]).toEqual(fixture.writes[1])
  fixture.staleAssignment()
  await assignJob(page, 'Ganti oli', ['Andi'])
  const edit = page.getByRole('dialog', { name: 'Atur Mekanik Pekerjaan' })
  await expect(edit.getByRole('alert')).toContainText('sudah berubah')
  await edit.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.getByText('Pilih mekanik', { exact: true })).toHaveCount(2)
})

test('simpan ulang temuan setelah respons terputus tidak mengulang penetapan pemeriksa', async ({ page, context }) => {
  const fixture = workshop()
  fixture.failFindings()
  await stubSupabase(context, fixture)
  await login(page, accounts.admin, `/servis/${pkbId}`)
  await page.getByRole('button', { name: 'Catat Pengecekan' }).click()
  const form = page.getByRole('dialog', { name: 'Catat Pengecekan' })
  await form.getByLabel('Temuan pengecekan').fill('Karet stabilizer retak')
  await form.getByRole('checkbox', { name: 'Budi' }).check()
  await form.getByRole('button', { name: 'Simpan Hasil Pengecekan' }).click()
  await expect(form.getByRole('alert')).toContainText('Pemeriksa sudah tersimpan. Hasil pengecekan belum terkonfirmasi.')
  await expect(form.getByRole('checkbox', { name: 'Budi' })).toBeDisabled()
  await form.getByRole('button', { name: 'Coba Lagi' }).click()
  await expect(page.getByRole('region', { name: 'Riwayat' }).getByText('Karet stabilizer retak')).toHaveCount(1)
  expect(fixture.writes.map(({ p_action }) => p_action)).toEqual(['begin_inspection', 'record_inspection', 'record_inspection'])
  expect(fixture.writes[1]).toEqual(fixture.writes[2])
})
