import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Procurement, RequestedItem } from '../src/features/procurement/procurementApi'
import { accounts, login, stubSupabase } from './supabase-mock'

test.skip(process.env.DJM_E2E_PROCUREMENT !== 'true', 'Aktifkan kontrak Pengadaan untuk uji ini.')
const workshopParts = process.env.DJM_E2E_WORKSHOP_PARTS === 'true'
const phaseA = process.env.DJM_E2E_PHASE_A === 'true'
// 054: tanpa penugasan petugas; batas anggaran opsional.
const simple = process.env.VITE_DJM_PROCUREMENT_SIMPLE_API === 'true'
const budgetLabel = simple ? 'Batas anggaran (opsional)' : 'Batas anggaran disetujui'

const uuid = (suffix: string) => '03600000-0000-4000-a000-0000000000' + suffix
const partId = uuid('11')
const otherPart = uuid('12')
const requestId = uuid('21')
const orderId = uuid('31')
const orderLine = uuid('41')
const receiptId = uuid('51')
const supplierId = uuid('61')
const name = 'Filter Oli ' + 'KOMPATIBILITAS-SANGAT-PANJANG'.repeat(4)
const supplierName = 'Supplier ' + 'GUDANG-CABANG-TIMUR'.repeat(4)
const rack = 'RAK-36 · ' + 'Lokasi penyimpanan utama '.repeat(4)
const timestamp = '2026-12-01T03:00:00Z'
const path = '/pengadaan/' + requestId
const widths = [320, 360, 375, 390, 430, 768, 1024, 1440]
const primary = { id: partId, name, sku: 'SP-036', unit: 'pcs', category: 'Mesin', rack_code: 'RAK-36',
  rack_name: rack, available_stock: 0, vehicle_models: [], part_number: null, brand: null, master_status: 'active',
  procurement_method: 'stock', selling_price: 200000, price_status: 'official' }
const secondary = { ...primary, id: otherPart, name: 'Oli Transmisi', sku: 'SP-037', unit: 'liter' }
const supplier = { id: supplierId, name: supplierName, active: true, phone: null, address: null, row_version: 1 }
const requestLine: RequestedItem = { id: uuid('71'), name, sku: primary.sku, unit: 'pcs', sparepart_id: partId, requested: '10.000',
  rack, purchase_line_id: null, purchased: null, received: null, outstanding: null, unit_price: null, amount: null }
const staff = [accounts.owner, accounts.admin].map(({ id, fullName: name }) => ({ id, name }))
const pending: Procurement = { id: requestId, number: 'PR-36', created_at: timestamp, decision: 'pending', status: 'pending',
  version: 1, requester: 'Admin Uji', supplier_id: supplierId, supplier: supplierName, reason: 'Permintaan gudang',
  pkb: null, note: null, estimated: '100000.00', budget: null, buyer: null, receiver: null, buyer_id: null, receiver_id: null,
  decided_by: null, decided_at: null, decision_note: null, can_decide: false, can_buy: false, can_receive: false,
  can_revise: true, purchase: null, receipts: [], versions: [], items: [requestLine] }
const approved: Procurement = { ...pending, status: 'approved', decision: 'approved', decided_by: 'Owner Uji',
  decided_at: timestamp, buyer_id: accounts.admin.id, receiver_id: accounts.admin.id, buyer: 'Admin Uji', receiver: 'Admin Uji',
  budget: '100000.00', can_buy: true }
const ok = (json: object | null) => ({ status: 200, json })
const pkbVehicle = { model_id: null, vehicle_name: 'Kendaraan Uji', configuration_id: null, year: null }
const vehicleCatalog = { catalog: () => ok([]), catalogManagement: () => ok([]) }

async function select(page: Page, field: string, option: string | RegExp) {
  await page.getByRole(field.startsWith('Supplier') || field.startsWith('Pilih sparepart') ? 'button' : 'combobox',
    { name: field, exact: true }).click()
  await page.getByRole('option', { name: option }).click()
}

async function fit(page: Page, allWidths = widths, shortHeight = 520) {
  for (const width of allWidths) {
    await page.setViewportSize({ width, height: width === 320 ? shortHeight : 800 })
    expect(await page.evaluate(() => Math.max(
      document.documentElement.scrollWidth,
      document.querySelector('main')?.scrollWidth ?? 0,
      document.querySelector('.shell')?.scrollWidth ?? 0,
    ))).toBeLessThanOrEqual(width)
  }
}

test('Admin mengajukan dua sparepart lewat Master dengan PKB yang sudah ada dan tanpa aksi ACC', async ({ page, context }) => {
  let saved = false
  await stubSupabase(context, {
    ...vehicleCatalog,
    inventory(rpc) { return ok(rpc === 'djm_list_inventory_suppliers' ? [supplier] : [primary, secondary]) },
    procurement(rpc, args, account) {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_get_procurement_pkb_vehicle') return ok(pkbVehicle)
      if (rpc === 'djm_list_procurements') return ok({ rows: [], has_more: false })
      if (rpc === 'djm_save_procurement_request') {
        expect(args).toMatchObject({
          p_id: null, p_expected_version: null, p_supplier: supplierId, p_pkb_number: 'PKB-036',
          p_reason: 'Permintaan gudang', p_estimate: phaseA ? null : '100000', p_authorization: null,
          p_items: [{ sparepart_id: partId, qty: '10', unit: 'pcs' }, { sparepart_id: otherPart, qty: '1.125', unit: 'liter' }],
        })
        saved = true
        return ok({ id: requestId })
      }
      expect(rpc).toBe('djm_get_procurement')
      return ok(saved ? pending : null)
    },
  })
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page, accounts.admin, '/lainnya')
  await page.getByRole('link', { name: /Pengadaan/ }).click()
  await expect(page.getByText('Belum ada pengajuan pengadaan')).toBeVisible()
  await page.getByRole('link', { name: 'Buat Permintaan Pembelian' }).click()
  await page.getByLabel('Nomor PKB terkait').fill('PKB-036')
  await page.getByLabel('Alasan pengadaan').fill('Permintaan gudang')
  if (phaseA) await expect(page.getByLabel('Perkiraan total pembelian')).toHaveCount(0)
  else await page.getByLabel('Perkiraan total pembelian').pressSequentially('100000')
  await select(page, 'Supplier', supplierName)
  await fit(page, [320])
  const partPicker = page.getByRole('button', { name: 'Pilih sparepart 1' })
  await partPicker.focus()
  await partPicker.press('Enter')
  const menu = page.getByRole('listbox')
  await expect(menu).toBeVisible()
  const box = await menu.boundingBox()
  expect(box && box.x >= 0 && box.x + box.width <= 320).toBeTruthy()
  await page.keyboard.press('Escape')
  await expect(partPicker).toBeFocused()
  await select(page, 'Pilih sparepart 1', /SP-036/)
  await page.getByRole('textbox', { name: 'Jumlah (pcs)', exact: true }).fill('10')
  await page.getByRole('button', { name: 'Tambah sparepart' }).click()
  await select(page, 'Pilih sparepart 2', /SP-037/)
  await page.getByRole('textbox', { name: 'Jumlah (liter)', exact: true }).fill('1,125')
  await fit(page)
  await page.getByRole('button', { name: 'Ajukan untuk ACC' }).click()
  await expect(page).toHaveURL(new RegExp(path + '$'))
  await expect(page.getByText('Permintaan dikirim untuk ACC Owner.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Setujui pengajuan' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Catat pembelian' })).toHaveCount(0)
  await fit(page)
})

test.describe('Picker Pengadaan di perangkat sentuh', () => {
  test.use({ hasTouch: true })

  test('Pengajuan cepat mempertahankan UUID, PKB dan jumlah kemasan serta mencari di dalam picker', async ({ page, context }) => {
    test.skip(!workshopParts, 'Aktifkan fixture 042.')
    const oil = { ...secondary, name: 'Oli Formula Sangat Panjang ' + 'KEMASAN-UNTUK-PENGUJIAN'.repeat(4),
      sku: 'SP-042-4L', unit: 'botol', category: 'Oli Kemasan', specification: '5W-30 API SP 4 L' }
    const oneLitre = { ...oil, id: partId, sku: 'SP-042-1L', specification: '5W-30 API SP 1 L' }
    let saves = 0
    await stubSupabase(context, {
      ...vehicleCatalog,
      inventory(rpc) { return ok(rpc === 'djm_list_inventory_suppliers' ? [supplier] : [oneLitre, oil]) },
      procurement(rpc, args) {
        if (rpc === 'djm_get_procurement_pkb_vehicle') return ok(pkbVehicle)
        if (rpc === 'djm_get_procurement') return ok(pending)
        expect(rpc).toBe('djm_save_procurement_request')
        expect(args).toMatchObject({ p_items: [{ sparepart_id: otherPart, qty: '2', unit: 'botol' }],
          p_pkb_number: 'PKB-036', p_supplier: supplierId, p_authorization: null })
        saves++
        return ok({ id: requestId })
      },
    })
    await page.setViewportSize({ width: 320, height: 650 })
    await login(page, accounts.admin, `/pengadaan/baru?sku=${otherPart}&qty=2&pkb=PKB-036`)
    await expect(page.getByLabel('Nomor PKB terkait')).toHaveValue('PKB-036')
    await expect(page.getByRole('textbox', { name: 'Jumlah (botol)', exact: true })).toHaveValue('2')
    const picker = page.getByRole('button', { name: 'Pilih sparepart 1' })
    await expect(picker).toContainText(oil.sku)
    const search = page.getByRole('combobox', { name: 'Cari sparepart 1' })
    await expect(search).toHaveCount(0)
    await picker.tap()
    await search.fill('API SP 1 L')
    await expect(page.getByRole('option')).toHaveText(/SP-042-1L/)
    await search.fill('SP-042-4L')
    await expect(page.getByRole('option')).toHaveText(/SP-042-4L/)
    await fit(page)
    await search.press('Escape')
    await expect(picker).toBeFocused()
    await picker.press('Enter')
    await expect(search).toHaveValue('')
    await search.fill('SP-042-4L')
    await page.getByRole('option', { name: /SP-042-4L/ }).tap()
    await expect(page.getByRole('textbox', { name: 'Jumlah (botol)', exact: true })).toHaveValue('2')
    await select(page, 'Supplier', supplierName)
    await page.getByLabel('Alasan pengadaan').fill('Oli 4 L kosong')
    await page.getByRole('button', { name: 'Ajukan untuk ACC' }).click()
    await expect(page).toHaveURL(new RegExp(path + '$'))
    expect(saves).toBe(1)
  })
})

test('Owner menetapkan ACC dan penugasan Admin, lalu mengesahkan pengajuan sendiri dalam satu simpan', async ({ page, context }) => {
  let stage = pending
  let decisionCount = 0
  await stubSupabase(context, {
    ...vehicleCatalog,
    inventory(rpc) { return ok(rpc === 'djm_list_inventory_suppliers' ? [supplier] : [primary]) },
    procurement(rpc, args, account) {
      expect(account.role).toBe('owner')
      if (rpc === 'djm_list_procurement_staff') return ok(staff)
      if (rpc === 'djm_list_procurements') return ok({ rows: [stage], has_more: false })
      if (rpc === 'djm_get_procurement') return ok({ ...stage, can_decide: stage.status === 'pending' })
      if (rpc === 'djm_decide_procurement') {
        decisionCount++
        expect(args).toMatchObject({ p_id: requestId, p_version: 1, p_approve: true, p_budget: '100000.00',
          p_buyer: simple ? null : accounts.admin.id, p_receiver: simple ? null : accounts.owner.id })
        stage = approved
        return ok({ id: requestId })
      }
      expect(rpc).toBe('djm_save_procurement_request')
      expect(args).toMatchObject({ p_estimate: null, p_authorization: { budget: '120000',
        buyer_id: simple ? null : accounts.owner.id, receiver_id: simple ? null : accounts.owner.id },
      })
      stage = { ...approved, requester: 'Owner Uji', budget: '120000.00' }
      return ok({ id: requestId })
    },
  })
  await page.setViewportSize({ width: 1440, height: 800 })
  await login(page, accounts.owner, '/pengadaan')
  await expect(page.getByRole('table', { name: 'Daftar pengadaan' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Status' })).toHaveAttribute('scope', 'col')
  await fit(page)
  await page.getByRole('link', { name: 'PR-36', exact: true }).click()
  if (simple) {
    await expect(page.getByText('Petugas pembelian')).toHaveCount(0)
  } else {
    await select(page, 'Petugas pembelian', 'Admin Uji')
    await select(page, 'Petugas penerimaan', 'Owner Uji')
  }
  await page.getByRole('button', { name: 'Setujui pengajuan' }).click()
  await expect(page.getByText('ACC Owner tersimpan.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Catat pembelian' })).toBeVisible()
  await page.getByRole('link', { name: 'Kembali ke Pengadaan' }).click()
  await page.getByRole('link', { name: 'Buat Permintaan Pembelian' }).click()
  await page.getByLabel('Alasan pengadaan').fill('Pengisian gudang')
  await select(page, 'Pilih sparepart 1', /SP-036/)
  await page.getByRole('textbox', { name: 'Jumlah (pcs)', exact: true }).fill('2')
  // 054: pengajuan Owner selalu langsung disetujui, tanpa centang.
  if (phaseA && !simple) await page.getByRole('checkbox', { name: 'Catat ACC Owner sekarang' }).check()
  await page.getByLabel(budgetLabel).pressSequentially('120000')
  await page.getByRole('button', { name: 'Simpan dan ACC' }).click()
  await expect(page.getByText('Permintaan dan ACC Owner tersimpan.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Keputusan Owner' })).toHaveCount(0)
  expect(decisionCount).toBe(1)
})

test('Owner melanjutkan pembelian langsung dari SKU dan jumlah PKB tanpa isi ulang', async ({ page, context }) => {
  test.skip(!phaseA, 'Aktifkan fixture Phase A.')
  const purchase = { ...approved, buyer_id: accounts.owner.id, receiver_id: accounts.owner.id, estimated: null,
    items: [{ ...requestLine, requested: '2.000' }] }
  await stubSupabase(context, {
    ...vehicleCatalog,
    inventory(rpc) { return ok(rpc === 'djm_list_inventory_suppliers' ? [supplier] : [primary]) },
    procurement(rpc, args) {
      if (rpc === 'djm_get_procurement_pkb_vehicle') return ok(pkbVehicle)
      if (rpc === 'djm_list_procurement_staff') return ok(staff)
      if (rpc === 'djm_get_procurement') return ok(purchase)
      expect(rpc).toBe('djm_save_procurement_request')
      expect(args).toMatchObject({ p_estimate: null, p_pkb_number: 'PKB-036', p_reason: 'Pembelian langsung untuk PKB',
        p_items: [{ sparepart_id: partId, qty: '2', unit: 'pcs' }],
        p_authorization: { budget: '45000', buyer_id: simple ? null : accounts.owner.id, receiver_id: simple ? null : accounts.owner.id } })
      return ok({ id: requestId })
    },
  })
  await login(page, accounts.owner, `/pengadaan/baru?sku=${partId}&qty=2&pkb=PKB-036&langsung=1`)
  await expect(page.getByRole('heading', { name: 'Pembelian Langsung' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pilih sparepart 1' })).toContainText(primary.sku)
  await expect(page.getByRole('textbox', { name: 'Jumlah (pcs)', exact: true })).toHaveValue('2')
  await page.getByLabel(budgetLabel).pressSequentially('45000')
  await page.getByRole('button', { name: 'ACC dan Lanjut Catat Pembelian' }).click()
  await expect(page).toHaveURL(new RegExp(path + '/pembelian$'))
  await expect(page.getByRole('textbox', { name: 'Jumlah dibeli · pcs' })).toHaveValue('2.000')
  await expect(page.getByLabel('Harga beli per satuan')).toHaveValue('')
})

test('Admin membeli dari ACC, menerima 8 lalu 2, dan retry tanpa memposting dua kali', async ({ page, context }, testInfo) => {
  let purchased = false
  let received = 0
  const sent = new Map<unknown, object>()
  const seller = workshopParts ? 'Bengkel Tetangga' : supplierName
  const terms = workshopParts ? { ...approved, supplier_id: null, supplier: null } : approved

  function current(): Procurement {
    if (!purchased) return terms
    return { ...terms, status: received === 10 ? 'received' : received ? 'partial' : 'purchased',
      can_buy: false, can_revise: false, can_receive: received < 10,
      items: [{ ...requestLine, purchase_line_id: orderLine, purchased: '10.000', received: received.toFixed(3),
        outstanding: (10 - received).toFixed(3), unit_price: '10000.00', amount: '100000.00' }],
      purchase: { id: orderId, number: 'PB-36', supplier: seller, date: '2026-12-02', buyer: 'Admin Uji',
        total: '100000.00', receiving_revision: received === 10 ? 2 : received ? 1 : 0,
        has_evidence: true, reference: 'F-036', note: null, deviation: null },
      receipts: [8, 2].slice(0, received === 10 ? 2 : received ? 1 : 0).map((qty, index) => ({
        id: uuid(String(51 + index)), number: 'GR-' + (index + 1), at: timestamp, receiver: 'Admin Uji', note: null,
        items: [{ id: uuid(String(81 + index)), name, qty: qty.toFixed(3), sparepart_id: partId, unit: 'pcs', rack }],
      })),
    }
  }
  await stubSupabase(context, {
    inventory(rpc) { expect(rpc).toBe('djm_list_inventory_suppliers'); return ok([supplier]) },
    procurement(rpc, args, account) {
      expect(account.role).toBe('admin')
      if (rpc === 'djm_get_procurement') return ok(current())
      if (rpc === 'djm_get_procurement_evidence') {
        expect(args.p_purchase).toBe(orderId)
        return ok({ type: 'application/pdf', data: 'JVBERi0=' })
      }
      if (rpc === 'djm_record_procurement_purchase') {
        expect(args).toMatchObject({ p_id: requestId, p_supplier: terms.supplier_id, p_reference: 'F-036',
          ...(workshopParts ? { p_occasional_supplier: seller } : {}),
          p_evidence_type: 'application/pdf', p_evidence_base64: 'JVBERi0=',
          p_items: [{ item_id: requestLine.id, qty: '10.000', unit_price: '10000' }],
        })
        purchased = true
        return ok({ id: orderId })
      }
      expect(rpc).toBe('djm_receive_procurement_goods')
      const firstPayload = sent.get(args.p_key)
      if (firstPayload) {
        expect(args).toEqual(firstPayload)
        return ok({ id: receiptId })
      }
      expect(args).toMatchObject({ p_id: requestId, p_purchase: orderId, p_revision: received ? 1 : 0,
        p_items: [{ purchase_line_id: orderLine, qty: received ? '2' : '8' }] })
      sent.set(args.p_key, args)
      received += received ? 2 : 8
      return received === 8 ? { status: 503, json: { message: 'Respons terputus' } } : ok({ id: uuid('52') })
    },
  })
  await login(page, accounts.admin, path)
  await page.getByRole('link', { name: 'Catat pembelian' }).click()
  if (workshopParts) {
    await select(page, 'Supplier aktual', 'Bengkel sekitar / penjual insidental')
    await page.getByLabel('Nama penjual aktual').fill(seller)
  }
  await expect(page.getByLabel('Jumlah dibeli · pcs', { exact: true })).toHaveValue('10.000')
  await page.getByLabel('Harga beli per satuan').pressSequentially('10000')
  await page.getByLabel('Nomor nota atau invoice').fill('F-036')
  await page.getByLabel('Lampiran bukti').setInputFiles({ name: 'bukti.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-') })
  await fit(page)
  await page.getByRole('button', { name: 'Simpan pembelian' }).click()
  await expect(page.getByText('Realisasi pembelian tersimpan.')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh bukti pembelian' }).click()
  expect((await download).suggestedFilename()).toBe('PB-36.pdf')
  await expect(page.getByText('Belum ada penerimaan barang')).toBeVisible()
  await page.getByRole('link', { name: 'Terima barang' }).click()
  await expect(page.getByText('Sisa 10 pcs')).toBeVisible()
  await expect(page.getByText(seller)).toBeVisible()
  await expect(page.getByText(/Rak utama RAK-36/)).toBeVisible()
  await fit(page)
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await page.locator('.shell').evaluate((shell) => shell.scrollTo(0, 0))
    await page.screenshot({ path: testInfo.outputPath('penerimaan-' + width + '.png') })
  }
  const input = page.getByLabel('Jumlah diterima · pcs', { exact: true })
  await input.focus()
  await fit(page, [320], 300)
  await expect(input).toBeFocused()
  await input.fill('11')
  await page.getByRole('button', { name: 'Simpan penerimaan' }).click()
  await expect(page.getByRole('alert')).toContainText('paling banyak sebesar sisa')
  expect(sent.size).toBe(0)
  await input.fill('8')
  await page.getByRole('button', { name: 'Simpan penerimaan' }).click()
  await expect(page.getByRole('alert')).toContainText('Penyimpanan belum terkonfirmasi')
  await expect(input).toHaveValue('8')
  await page.getByRole('button', { name: 'Simpan penerimaan' }).click()
  await expect(page.getByRole('heading', { name: 'GR-1' })).toBeVisible()
  await page.getByRole('link', { name: 'Terima barang' }).click()
  await expect(page.getByText('Sudah diterima 8 pcs')).toBeVisible()
  await expect(page.getByText('Sisa 2 pcs')).toBeVisible()
  await input.fill('2')
  await page.getByRole('button', { name: 'Simpan penerimaan' }).click()
  await expect(page.getByRole('heading', { name: 'GR-2' })).toBeVisible()
  await expect(page.getByText('Diterima lengkap')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Terima barang' })).toHaveCount(0)
  expect(sent.size).toBe(2)
  await fit(page)
})

test('Tautan langsung penerimaan mengikuti izin dan kegagalan baca dapat dicoba ulang', async ({ page, context }) => {
  let attempts = 0
  await stubSupabase(context, {
    procurement(rpc) {
      expect(rpc).toBe('djm_get_procurement')
      if (++attempts === 1) return { status: 503, json: { message: 'Gangguan' } }
      return ok({ ...pending, estimated: null })
    },
  })
  await login(page, accounts.admin, path + '/penerimaan')
  await expect(page.getByRole('alert')).toContainText('Pengadaan gagal dimuat')
  await page.getByRole('button', { name: 'Muat ulang' }).click()
  await expect(page.getByText('Aksi ini tidak tersedia')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Simpan penerimaan' })).toHaveCount(0)
})

