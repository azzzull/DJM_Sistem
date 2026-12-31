import { expect } from '@playwright/test'
import type { BrowserContext, Page, Request } from '@playwright/test'

export const mockUrl = 'https://djm-auth.test'
export const mockKey = 'sb_publishable_djm_playwright_fixture'
const mockPassword = 'playwright-fixture-only'

type Account = { id: string; email: string; fullName: string; role: 'owner' | 'admin'; active: boolean; registered: boolean }
export const accounts = {
  owner: { id: '465bdcb9-2885-44c0-aa44-b1aaea45a001', email: 'owner@example.test', fullName: 'Owner Uji', role: 'owner', active: true, registered: true },
  admin: { id: '465bdcb9-2885-44c0-aa44-b1aaea45a002', email: 'admin@example.test', fullName: 'Admin Uji', role: 'admin', active: true, registered: true },
  inactive: { id: '465bdcb9-2885-44c0-aa44-b1aaea45a003', email: 'nonaktif@example.test', fullName: 'Staf Nonaktif', role: 'owner', active: false, registered: true },
  unknown: { id: '465bdcb9-2885-44c0-aa44-b1aaea45a004', email: 'asing@example.test', fullName: 'Staf Asing', role: 'admin', active: true, registered: false },
} satisfies Record<string, Account>

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'apikey, authorization, content-type, content-profile, accept-profile, x-client-info, x-supabase-api-version, prefer',
}

type MockResponse = { status: number; json?: object | number | null }
type StubOptions = {
  apiOrigin?: string
  profile?: (account: Account, request: Request) => Promise<MockResponse | undefined> | MockResponse | undefined
  refresh?: () => MockResponse | undefined
  logout?: () => MockResponse | undefined
  vehicles?: (customerId: string) => Promise<MockResponse> | MockResponse
  vehicleRegistry?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  catalog?: () => Promise<MockResponse> | MockResponse
  catalogManagement?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  servicePricelist?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  pkbStockReviews?: object
  inventory?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  procurement?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  customer?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  mechanics?: (args: Record<string, unknown>) => MockResponse
  createMechanic?: (args: Record<string, unknown>) => MockResponse
  reactivateMechanic?: (args: Record<string, unknown>, account: Account) => MockResponse
  pkb?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  cashier?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  materialPurchase?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  priceList?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  oil?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
  notifications?: (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
}

/** Kolom yang selalu dikirim server; spec cukup menulis kolom yang diujinya. */
const vehicleColumns = { brand_id: null, model_id: null, year: null, configuration: null }

// Bacaan pendamping yang dipanggil hampir semua halaman. Spec yang tidak mengujinya menerima data kosong yang sah.
const emptyReads: Record<string, (args: Record<string, unknown>) => object> = {
  djm_get_vehicle_service_record: () => ({ owners: [], total: 0, visits: [] }),
  djm_find_vehicle_candidates: () => ({ classification: 'clear', items: [], total_matches: 0, has_more: false }),
  djm_list_sparepart_products: () => [], djm_list_universal_spareparts: () => [], djm_list_brand_wide_spareparts: () => [], djm_list_pkb_services: () => [], djm_list_inventory_spareparts: () => [],
  djm_list_vehicle_configurations: () => [], djm_list_recent_pkb: () => [], djm_list_service_job_states: () => [],
  djm_list_workshop_plans: () => [], djm_get_workshop_settings: () => ({ skip_owner_approval: false, closing_time: '17:00' }),
  djm_list_overnight_vehicles: () => ({ last_close: '2026-12-28T10:00:00Z', total: 0, items: [] }),
  djm_get_workshop_context: (args) => ({ pkb_id: args.p_pkb_id, mechanics: [], custody: null, custody_history: [],
    custody_has_more: false, legacy_handover: null, inspection: null }),
  djm_list_vehicle_deferred_recommendations: () => ({ items: [] }),
  djm_list_cashier_pkbs: () => ({ total: 0, items: [] }),
  djm_list_counter_sales: () => ({ total: 0, items: [], pending: 0, can_decide: false }),
  djm_get_pkb_quote_review: ({ p_pkb_id }) => ({ pkb_id: p_pkb_id, required: false, can_decide: false, reviews: [], unsubmitted: [] }),
  djm_get_pkb_final_bill: ({ p_pkb_id }) => ({ pkb_id: p_pkb_id, can_decide: false, ready: false, open_jobs: 0,
    preview: { lines: [], subtotal: '0.00', suggested_line_discount: '0.00', suggested_order_discount: '0.00' }, bills: [] }),
  djm_get_pkb_estimation: ({ p_pkb_id }) => ({ pkb_id: p_pkb_id, model_id: null, year: null, vehicle_id: p_pkb_id, brand_id: null,
    configuration: null, can_write: true, jobs: [] }),
  djm_list_workshop_records: ({ p_pkb_id }) => ({ pkb_id: p_pkb_id, can_write: true, has_more: false, items: [], records: [],
    records_has_more: false, linked_job_ids: [] }),
  djm_get_service_job: ({ p_pkb_id, p_job_id }) => ({ pkb_id: p_pkb_id, job_id: p_job_id, events: [], has_more: false }),
  djm_owner_inbox: () => ({ price_requests: [], non_stock: [], procurements: [] }),
  djm_get_vehicle_overnight_custody: ({ p_pkb_id }) => ({ pkb_id: p_pkb_id, status: 'undecided', version: 0, custody: null,
    custody_version: 0, reconfirm: false, details: null, letter: null }),
}

let tokenNumber = 0
export function tokenResponse(account: Account, now = Date.now()) {
  const expires = Math.floor(now / 1000) + 3600
  const jwtPart = (item: object) => Buffer.from(JSON.stringify(item)).toString('base64url')
  return {
    access_token: `${jwtPart({ alg: 'HS256', typ: 'JWT' })}.${jwtPart({ sub: account.id, exp: expires, aud: 'authenticated', jti: ++tokenNumber })}.fixture`,
    refresh_token: `playwright-${account.id}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expires,
    user: {
      id: account.id, aud: 'authenticated', email: account.email, created_at: '2026-01-01T00:00:00Z',
      // Editable user metadata carries no authorization; the Admin fixture deliberately claims Owner here.
      app_metadata: {}, user_metadata: account.role === 'admin' ? { role: 'owner' } : {},
    },
  }
}

function readAccount(request: Request) {
  const bearer = request.headers().authorization
  const payload = bearer?.split('.')[1]
  if (!payload) return
  const { sub } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: string }
  return Object.values(accounts).find(({ id }) => id === sub)
}

type Handler = (rpc: string, args: Record<string, unknown>, account: Account) => Promise<MockResponse> | MockResponse
/** Handler spec lebih dulu; bacaan pendamping yang tidak dikenalnya dijawab kosong, RPC lain tetap menggagalkan tes. */
async function answer(handler: Handler, url: URL, request: Request, account: Account): Promise<MockResponse> {
  const rpc = url.pathname.split('/').at(-1)!
  const args = request.postDataJSON() as Record<string, unknown>
  try { return await handler(rpc, args, account) } catch (error) {
    if (!emptyReads[rpc]) throw error
    return { status: 200, json: emptyReads[rpc](args) }
  }
}

export async function stubSupabase(context: BrowserContext, options: StubOptions = {}) {
  await context.route(`${options.apiOrigin ?? mockUrl}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const send = (response: MockResponse) => route.fulfill({ ...response, headers: cors })

    if (request.method() === 'OPTIONS') {
      await send({ status: 204 })
      return
    }

    if (options.apiOrigin) expect(Boolean(request.headers().apikey)).toBe(true)
    else expect(request.headers().apikey).toBe(mockKey)
    if (url.pathname === '/auth/v1/token') {
      const body = request.postDataJSON() as { email?: string; password?: string; refresh_token?: string }
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const account = Object.values(accounts).find(({ id }) => body.refresh_token === `playwright-${id}`)
        await send(options.refresh?.() ?? (account ? { status: 200, json: tokenResponse(account) }
          : { status: 400, json: { error_code: 'refresh_token_not_found', msg: 'Fixture refresh expired' } }))
      } else {
        const account = Object.values(accounts).find(({ email }) => body.email === email)
        await send(account && body.password === mockPassword
          ? { status: 200, json: tokenResponse(account) }
          : { status: 400, json: { error_code: 'invalid_credentials', msg: 'Invalid login credentials' } })
      }
      return
    }

    if (url.pathname === '/auth/v1/logout') {
      expect(url.searchParams.get('scope')).toBe('local')
      await send(options.logout?.() ?? { status: 204 })
      return
    }

    if (url.pathname === '/rest/v1/rpc/djm_my_profile') {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account) {
        await send({ status: 401, json: { code: 'PGRST301', message: 'JWT expired' } })
        return
      }
      const override = await options.profile?.(account, request)
      await send(override ?? (account.active && account.registered
        ? { status: 200, json: { user_id: account.id, full_name: account.fullName, role: account.role, is_active: true } }
        : { status: 403, json: { code: '42501', message: 'Akses tidak diizinkan.' } }))
      return
    }

    if (url.pathname === '/rest/v1/rpc/djm_list_customer_vehicles' && options.vehicles) {
      expect(request.headers()['content-profile']).toBe('public')
      expect(readAccount(request)?.active).toBe(true)
      const { p_customer_id } = request.postDataJSON() as { p_customer_id: string }
      const reply = await options.vehicles(p_customer_id)
      await send(Array.isArray(reply.json) ? { ...reply, json: reply.json.map((row: object) => ({ ...vehicleColumns, ...row })) } : reply)
      return
    }

    if (url.pathname === '/rest/v1/rpc/djm_list_mechanics') {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Mechanic RPC called without authorized staff')
      await send(options.mechanics?.(request.postDataJSON() as Record<string, unknown>)
        ?? { status: 200, json: { items: [], total: 0 } })
      return
    }

    if (url.pathname === '/rest/v1/rpc/djm_create_mechanic' && options.createMechanic) {
      expect(request.headers()['content-profile']).toBe('public')
      if (!readAccount(request)?.active) throw new Error('Mechanic RPC called without authorized staff')
      await send(options.createMechanic(request.postDataJSON() as Record<string, unknown>))
      return
    }

    if (url.pathname === '/rest/v1/rpc/djm_reactivate_mechanic' && options.reactivateMechanic) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Mechanic RPC called without authorized staff')
      await send(options.reactivateMechanic(request.postDataJSON() as Record<string, unknown>, account))
      return
    }

    if (url.pathname === '/rest/v1/rpc/djm_list_vehicle_catalog' && options.catalog) {
      expect(request.headers()['content-profile']).toBe('public')
      expect(readAccount(request)?.active).toBe(true)
      await send(await options.catalog())
      return
    }

    if (options.servicePricelist && /^\/rest\/v1\/rpc\/djm_((list|get|save)_service_catalog|resolve_service_tariff)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Service pricelist requires authorized staff')
      await send(await answer(options.servicePricelist, url, request, account))
      return
    }

    if (options.vehicleRegistry && /^\/rest\/v1\/rpc\/djm_(list_vehicles|get_vehicle_detail|find_vehicle_candidates|register_vehicle_checked|update_vehicle_details|update_vehicle_identity|deactivate_vehicle|transfer_vehicle_ownership)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Vehicle RPC called without authorized staff')
      const reply = await answer(options.vehicleRegistry, url, request, account)
      await send(url.pathname.endsWith('get_vehicle_detail') && reply.status === 200
        ? { ...reply, json: { ...vehicleColumns, ...reply.json as object } } : reply)
      return
    }

    if (options.catalogManagement && /^\/rest\/v1\/rpc\/djm_(list_vehicle_(brands|models|configurations)|save_vehicle_configuration|(create|update|deactivate)_vehicle_(brand|model)|(list|save)_sparepart_substitution[s]?|review_sparepart_legacy_fitment)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Catalog RPC called without authorized staff')
      await send(await answer(options.catalogManagement, url, request, account))
      return
    }

    if (options.procurement && /^\/rest\/v1\/rpc\/djm_(list_procurements|list_procurement_staff|get_procurement(_evidence|_pkb_vehicle)?|save_procurement_request|decide_procurement|record_procurement_purchase|receive_procurement_goods)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Procurement RPC called without authorized staff')
      await send(await answer(options.procurement, url, request, account))
      return
    }

    if (url.pathname.endsWith('/rpc/djm_list_pkb_stock_reviews')) {
      await send(readAccount(request)?.role === 'owner' ? { status: 200, json: options.pkbStockReviews ?? { uncounted: [], counted: [] } }
        : { status: 403, json: { code: '42501' } })
      return
    }
    if (options.inventory && /^\/rest\/v1\/rpc\/djm_(list_inventory_(spareparts|suppliers|racks|rack_master)|(get|save)_inventory_rack|(get|register|approve|reject)_inventory_sparepart|register_inventory_sparepart_with_brand|(register|save)_sparepart_variant|register_sparepart_(variants|configurations)|save_sparepart_configuration_edit|create_sparepart_(draft|reference)|list_sparepart_(brands|price_history)|list_universal_spareparts|(list|save)_sparepart_products?|register_product_variants|save_product_variant|set_sparepart_(prices|procurement_method)|(get|save)_sparepart_edit|save_inventory_supplier|get_inventory_stock|record_inventory_opname)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Inventory RPC called without authorized staff')
      await send(await answer(options.inventory, url, request, account))
      return
    }

    if (options.customer && /^\/rest\/v1\/rpc\/djm_(list_customers|search_customers|get_customer_detail|find_customer_candidates|create_customer|update_customer|deactivate_customer)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Customer RPC called without authorized staff')
      await send(await answer(options.customer, url, request, account))
      return
    }

    if (options.pkb && /^\/rest\/v1\/rpc\/djm_(create_service_order|get_service_order|list_pkb|list_pkb_scoped|get_dashboard_pkb_kpis|list_recent_pkb|list_service_jobs|get_service_job|save_service_job|list_service_job_states|set_service_job_state|get_workshop_context|save_workshop_task|record_vehicle_custody|get_vehicle_overnight|save_vehicle_overnight|get_vehicle_overnight_custody|save_vehicle_overnight_custody|list_workshop_records|save_workshop_record|save_workshop_record_plan|list_workshop_plans|get_workshop_photo|get_pkb_estimation|issue_pkb_estimate|issue_pkb_verbal_quote|record_pkb_estimate_decision|post_pkb_stock|complete_pkb_job|save_pkb_non_stock|save_pkb_service|get_pkb_quote_review|submit_pkb_quote_review|decide_pkb_quote_review|defer_pkb_estimate_line|list_vehicle_deferred_recommendations|close_deferred_recommendation|get_pkb_final_bill|submit_pkb_final_bill|decide_pkb_final_bill|cancel_pkb)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('PKB RPC called without authorized staff')
      await send(await answer(options.pkb, url, request, account))
      return
    }

    if (options.materialPurchase && /^\/rest\/v1\/rpc\/djm_(save_material_purchase|set_material_purchase_status|void_material_purchase|get_material_purchase|list_material_purchases|list_material_parts)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Material purchase RPC called without authorized staff')
      await send(await options.materialPurchase(url.pathname.split('/').at(-1)!, request.postDataJSON() as Record<string, unknown>, account))
      return
    }

    if (!options.priceList && url.pathname.endsWith('/rpc/djm_search_price_list')) {
      await send({ status: 200, json: { total: 0, items: [] } })
      return
    }
    if (options.priceList && /^\/rest\/v1\/rpc\/djm_(search_price_list|add_price_list_item_to_master|get_price_list_(history|import)|list_price_list_(profiles|imports)|save_price_list_profile|(start|apply|revert)_price_list_import|upload_price_list_rows)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Price list RPC called without authorized staff')
      await send(await options.priceList(url.pathname.split('/').at(-1)!, request.postDataJSON() as Record<string, unknown>, account))
      return
    }

    if (options.cashier && /^\/rest\/v1\/rpc\/djm_(search_sale_spareparts|(create|decide|pay|get|cancel)_counter_sale|list_counter_sales|get_pkb_cashier|list_cashier_pkbs|record_pkb_payment|issue_pkb_receipt|release_pkb_vehicle)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Cashier RPC called without authorized staff')
      await send(await options.cashier(url.pathname.split('/').at(-1)!, request.postDataJSON() as Record<string, unknown>, account))
      return
    }

    if (/^\/rest\/v1\/rpc\/djm_(list_notifications|notification_unread_count|mark_notifications_read|push_public_key|(save|delete)_push_subscription|owner_inbox_links)$/.test(url.pathname)) {
      expect(request.headers()['content-profile']).toBe('public')
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Notification RPC called without authorized staff')
      const rpc = url.pathname.split('/').at(-1)!
      // Lonceng (053) dipoll di shell aplikasi; spec yang tidak menguji notifikasi menerima nol/kosong.
      if (!options.notifications) await route.fulfill({ status: 200, json: rpc === 'djm_owner_inbox_links' ? [] : 0, headers: cors })
      else await send(await options.notifications(rpc, request.postDataJSON() as Record<string, unknown>, account))
      return
    }

    if (options.notifications && url.pathname === '/rest/v1/rpc/djm_owner_inbox') {
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('Kotak masuk dipanggil tanpa staf')
      await send(await options.notifications('djm_owner_inbox', {}, account))
      return
    }

    if (/^\/rest\/v1\/rpc\/djm_(list_oil_reminders|get_oil_history|record_oil_followup|record_external_oil_change|correct_oil_event|list_service_maintenance_types|set_service_maintenance_type|get_dashboard_summary|get_owner_report)$/.test(url.pathname)) {
      const account = readAccount(request)
      if (!account?.active || !account.registered) throw new Error('RPC 059 dipanggil tanpa staf')
      // Beranda (059) dibuka di hampir semua spec; tanpa stub dianggap belum terpasang.
      await send(options.oil ? await options.oil(url.pathname.split('/').at(-1)!, request.postDataJSON() as Record<string, unknown>, account)
        : { status: 404, json: { code: 'PGRST202', message: 'missing' } })
      return
    }

    // Beranda dan daftar Servis dibuka di hampir semua spec; tanpa stub dianggap belum terpasang.
    if (/^\/rest\/v1\/rpc\/djm_(get_dashboard_pkb_kpis|list_recent_pkb|list_pkb_scoped)$/.test(url.pathname)) {
      await send({ status: 404, json: { code: 'PGRST202', message: 'missing' } })
      return
    }

    // Lencana kotak masuk Owner (045) dipoll di shell aplikasi; spec yang tidak menguji kotak masuk menerima nol.
    if (url.pathname === '/rest/v1/rpc/djm_owner_inbox_count') {
      const account = readAccount(request)
      if (!account?.active || !account.registered || account.role !== 'owner') throw new Error('Kotak masuk Owner dipanggil tanpa Owner')
      await route.fulfill({ status: 200, json: 0, headers: cors })
      return
    }

    const empty = emptyReads[url.pathname.split('/').at(-1)!]
    if (empty) {
      if (!readAccount(request)?.active) throw new Error('Bacaan pendamping dipanggil tanpa staf aktif')
      await send({ status: 200, json: empty(request.postDataJSON() as Record<string, unknown>) })
      return
    }

    throw new Error(`Permintaan API di luar kontrak tes ${url.pathname}`)
  })
}

export async function submitLogin(page: Page, account: Account, password = mockPassword) {
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel(/^Kata sandi(?: \*)?$/).fill(password)
  await page.getByRole('button', { name: 'Masuk', exact: true }).click()
}

export async function login(page: Page, account: Account, path = '/') {
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Masuk', exact: true })).toBeVisible()
  await submitLogin(page, account)
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Akun', exact: true }).click()
  await page.getByRole('dialog', { name: 'Akun' }).getByRole('button', { name: 'Keluar' }).click()
}

/** Membuka bagian lipat (accordion) pada Detail PKB bila masih tertutup. */
export async function openSection(region: import('@playwright/test').Locator) {
  const details = region.locator('details').first()
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open))) await region.locator('summary').first().click()
}
