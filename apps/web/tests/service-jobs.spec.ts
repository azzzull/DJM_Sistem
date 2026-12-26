import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { accounts, login, stubSupabase, openSection } from './supabase-mock'

const pkbId = '02300000-0000-4000-a000-000000000030'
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
const handled = new Set(['djm_get_service_order', 'djm_list_workshop_records', 'djm_list_service_job_states', 'djm_get_workshop_context'])

function workshop(assigned = false, proposals: string[] = []) {
  // Fixtures representing historical jobs with a valid estimate-line link and approval.
  const jobs: Job[] = ['Ganti kampas rem', 'Ganti oli'].map((description, index) => ({
    id: `02300000-0000-4000-a000-00000000006${index + 1}`, description, version: 1,
    mechanics: assigned ? [mechanics[index]!] : [], approved: true,
  }))
  jobs.push(...proposals.map((description, index) => ({ id: `02300000-0000-4000-a000-00000000007${index + 1}`, description,
    version: 1, mechanics: [], approved: false })))
  const writes: Record<string, unknown>[] = []
  let failNextStart = false
  let staleNextAssignment = false
  const results = new Map<unknown, object>()
  return {
    writes,
    failStart() { failNextStart = true },
    staleAssignment() { staleNextAssignment = true },
    mechanics: () => ({ status: 200, json: { items: mechanicRows, total: mechanics.length } }),
    pkb(rpc: string, args: Record<string, unknown>) {
      if (/^djm_(list|get)_/.test(rpc) && !handled.has(rpc)) throw new Error(`Bacaan pendamping ${rpc}`)
      expect(args.p_pkb_id).toBe(pkbId)
      if (rpc === 'djm_get_service_order') return { status: 200, json: detail }
      if (rpc === 'djm_list_workshop_records') return { status: 200, json: { pkb_id: pkbId, can_write: true, has_more: false,
        records: [], records_has_more: false, linked_job_ids: jobs.map(({ id }) => id),
        items: jobs.map((job) => ({ ...job, status: job.status ?? 'planned', description_editable: !job.approved,
          start_block: job.approved ? job.mechanics.length ? null : 'mechanic_required' : 'approval_required',
          created_at: date, started_at: job.status && job.status !== 'planned' ? date : null,
          completed_at: job.status === 'completed' ? date : null, mechanics_ready: job.mechanics.length > 0 })),
      } }
      if (rpc === 'djm_list_service_job_states') return { status: 200, json: jobs.filter(({ status }) => status === 'in_progress')
        .map((job) => ({ job_id: job.id, version: job.version, work_state: job.workState ?? 'working', note: job.workNote ?? null,
          updated_at: job.workState ? date : null, updated_by: job.workState ? 'Admin Uji' : null })) }
      if (rpc === 'djm_get_workshop_context') {
        const participants = mechanics.flatMap((mechanic) => {
          const tasks = jobs.filter((job) => job.mechanics.includes(mechanic))
            .map((job) => ({ id: job.id, kind: 'job', label: job.description, state: 'assigned' }))
          return tasks.length ? [{ ...mechanic, tasks }] : []
        })
        return { status: 200, json: { pkb_id: pkbId, inspection: null, mechanics: participants,
          custody: null, custody_history: [], custody_has_more: false, legacy_handover: null } }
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
        if (failNextStart) {
          failNextStart = false
          return { status: 503, json: { message: 'Belum terkonfirmasi' } }
        }
        return { status: 200, json }
      }
      expect(rpc).toBe('djm_save_workshop_task')
      const chosen = mechanics.filter(({ id }) => Array.isArray(args.p_mechanic_ids) && args.p_mechanic_ids.includes(id))
      const job = jobs.find(({ id }) => id === args.p_task_id)
      if (!job) throw new Error('Job not found')
      expect(args.p_action).toBe('assign_job')
      expect(args.p_expected_version).toBe(job.version)
      job.version += 1
      if (staleNextAssignment) {
        staleNextAssignment = false
        return { status: 409, json: { code: '40001', details: 'workshop_version_stale' } }
      }
      job.mechanics = chosen
      return { status: 200, json: { pkb_id: pkbId, task_id: job.id, version: job.version, diagnosis_id: null } }
    },
  }
}

async function assignJob(page: Page, name: string, names: string[]) {
  const card = page.getByRole('list', { name: 'Daftar pekerjaan' }).locator(':scope > li').filter({ hasText: name })
  await card.waitFor()
  const own = card.getByRole('button', { name: 'Pilih Mekanik' })
  if (await own.count()) await own.click()
  else {
    await page.getByRole('region', { name: 'Langkah Berikutnya' }).getByText('Lainnya', { exact: true }).click()
    await page.getByRole('button', { name: `Atur Mekanik: ${name}` }).click()
  }
  const dialog = page.getByRole('dialog', { name: 'Atur Mekanik Pekerjaan' })
  for (const mechanic of names) await dialog.getByRole('checkbox', { name: mechanic }).check()
  await dialog.getByRole('button', { name: 'Simpan' }).click()
}

test('pekerjaan tanpa persetujuan tidak dapat dimulai dan ringkasan mekanik mengikuti penugasan', async ({ page, context }) => {
  const fixture = workshop(false, ['Ganti wiper'])
  await stubSupabase(context, fixture)
  await login(page, accounts.admin, `/servis/${pkbId}`)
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
  expect(fixture.writes.map(({ p_action }) => p_action)).toEqual(['assign_job', 'assign_job'])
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
  expect(fixture.writes.filter(({ p_action }) => p_action === 'start').map(({ p_job_id }) => p_job_id))
    .toEqual(['02300000-0000-4000-a000-000000000061', '02300000-0000-4000-a000-000000000062'])
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (process.env.DJM_SHOT) await page.screenshot({ path: `${process.env.DJM_SHOT}/jobs-${width}.png`, fullPage: true })
  }
})

test('retry memakai UUID yang sama dan penugasan kedaluwarsa meminta pembacaan ulang', async ({ page, context }) => {
  const fixture = workshop(true)
  fixture.failStart()
  await stubSupabase(context, fixture)
  await login(page, accounts.owner, `/servis/${pkbId}`)
  const card = page.getByRole('list', { name: 'Daftar pekerjaan' }).locator(':scope > li').filter({ hasText: 'Ganti kampas rem' })
  await card.getByRole('button', { name: 'Mulai Pengerjaan' }).click()
  const start = page.getByRole('dialog', { name: 'Mulai Pengerjaan' })
  await start.getByRole('button', { name: 'Mulai' }).click()
  await expect(start.getByRole('alert')).toContainText('belum terkonfirmasi')
  await start.getByRole('button', { name: 'Coba lagi' }).click()
  await expect(card.getByRole('button', { name: 'Selesaikan Pekerjaan' })).toBeVisible()
  expect(fixture.writes).toHaveLength(2)
  expect(fixture.writes[0]).toEqual(fixture.writes[1])
  fixture.staleAssignment()
  await assignJob(page, 'Ganti oli', ['Andi'])
  const edit = page.getByRole('dialog', { name: 'Atur Mekanik Pekerjaan' })
  await expect(edit.getByRole('alert')).toContainText('sudah berubah')
  await edit.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(edit).toBeHidden()
  await expect(page.getByRole('heading', { name: detail.order_number })).toBeVisible()
})

