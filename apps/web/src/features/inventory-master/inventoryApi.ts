import { useMemo } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../auth/supabase'
import { listVehicleCatalog } from '../vehicle-catalog/catalogApi'
import { parseLinkedConfiguration, vehicleConfigurationEnabled } from '../vehicle-catalog/configurationApi'
import type { ConfigurationFitment, LinkedConfiguration } from '../vehicle-catalog/configurationApi'
import { sparepartProductsEnabled } from './sparepartProducts'
import type { ProductFields, SparepartProduct } from './sparepartProducts'
import { sparepartVariantEnabled } from './sparepartVariant'
import type { Fitment, ModelFitment, Variant } from './sparepartVariant'

export const partStatuses = {
  active: 'Aktif', inactive: 'Nonaktif', draft: 'Draft', pending: 'Menunggu Persetujuan', rejected: 'Ditolak',
} as const
export const procurementMethods = { stock: 'Stok', by_order: 'By-Order' } as const
type PartStatus = keyof typeof partStatuses
export type ProcurementMethod = keyof typeof procurementMethods
type PriceStatus = 'official' | 'missing' | 'zero_review' | 'legacy_unverified'
declare const __DJM_SPAREPART_WORKFLOW_API_ENABLED__: boolean
declare const __DJM_SPAREPART_EDIT_API_ENABLED__: boolean
declare const __DJM_SPAREPART_REFERENCE_API_ENABLED__: boolean
declare const __DJM_SPAREPART_REJECT_API_ENABLED__: boolean
declare const __DJM_RACK_MASTER_API_ENABLED__: boolean
declare const __DJM_SPAREPART_VARIANT_BATCH_API_ENABLED__: boolean
export const sparepartWorkflowEnabled = __DJM_SPAREPART_WORKFLOW_API_ENABLED__
export const sparepartEditEnabled = __DJM_SPAREPART_EDIT_API_ENABLED__
export const sparepartReferencesEnabled = __DJM_SPAREPART_REFERENCE_API_ENABLED__
export const sparepartRejectEnabled = __DJM_SPAREPART_REJECT_API_ENABLED__
export const rackMasterEnabled = __DJM_RACK_MASTER_API_ENABLED__
export const sparepartVariantBatchEnabled = __DJM_SPAREPART_VARIANT_BATCH_API_ENABLED__
export const sparepartBatchLimit = 50
export type SparepartReferenceKind = 'brand' | 'rack'

type Identity = { id: string; name: string }
type SupplierReference = Identity & { active: boolean }
type VehicleModel = ModelFitment
type PartFields = {
  name: string; unit: string; method: string; partNumber: string; category: string; suppliers: string[]; models: string[]
  specification?: string; fitments?: Fitment[]; configurationFitments?: ConfigurationFitment[]
}
export type PriceFields = { cost: string | null; price: string; free: boolean }
export type PartRegistration = Omit<PartFields, 'name' | 'category'> & {
  brand: string | null; rack: string | null; pricing: PriceFields | null; opening: string | null; verified: boolean
  series?: string
}
export type RegisteredVariant = { id: string; sku: string; partNumber: string; specification?: string; displayName?: string }
export type Supplier = SupplierReference & { phone: string | null; address: string | null; row_version: number }
export type Rack = { id: string; code: string; name: string | null; notes: string | null; active: boolean; partCount: number; editToken: string | null }
export type RackPart = Identity & Variant & { sku: string; unit: string; available: number; models: VehicleModel[] | null }
type RackDetail = Rack & { spareparts: RackPart[] }
export type Sparepart = Identity & Variant & {
  sku: string; unit: string; category: string | null; minimumStock: number | null
  /** Migration 055: Barang induk, seri varian, dan nama lengkap untuk dokumen. */
  product_id?: string; series?: string | null; display_name?: string
  master_status: PartStatus; procurement_method: ProcurementMethod | null; selling_price: number | null; price_status: PriceStatus
  catalog: { available: number; rack: string | null; rackName: string | null; models: VehicleModel[]; configurations?: LinkedConfiguration[] } | null
}
export type SparepartDetail = Sparepart & {
  suppliers: SupplierReference[]; vehicleModels: VehicleModel[]; reviewToken: string | null
  ownerPricing: { cost: number | null; margin: number | null; version: number } | null
}
export type SparepartEdit = SparepartDetail & {
  token: string; rackId: string | null; brandId: string | null; brands: Identity[]; minimum: string
  price: string | null; legacyPrice: string | null; cost: string | null; physical: string; stockRevision: string
  unitLockReason: 'stock' | 'transaction' | null; openingEligible: boolean
}
export type StockCursor = { createdAt: string; id: string }
export type StockMovement = StockCursor & {
  type: string; delta: string; before: string; after: string; actor: string | null; reason: string | null
  source: string; sourceId: string; sourceNumber: string | null
}
export type StockDetail = Identity & Variant & {
  sku: string; unit: string; category: string | null; catalog: NonNullable<Sparepart['catalog']>
  physical: string; revision: string | null; movements: StockMovement[]; next: StockCursor | null
}
type SparepartEditFields = Omit<PartFields, 'method'> & {
  method: string | null; rackId: string | null; brandId: string | null; minimum: string
  pricing: PriceFields; reason: string; reactivateRejected: boolean; series?: string
  stock: ({ counted: string; revision: string } & ({ opening: true } | { opening: false; reason: string })) | null
}

type Args = Record<string, unknown>
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

function invalid(): never { throw new Error('Respons Master Data tidak valid.') }

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function list<T>(value: unknown, parse: (item: unknown) => T) {
  if (!Array.isArray(value)) invalid()
  return value.map(parse)
}

function uuid(value: unknown) { return typeof value === 'string' && uuidPattern.test(value) ? value : invalid() }
function text(value: unknown) { return typeof value === 'string' ? value : invalid() }
function boolean(value: unknown) { return typeof value === 'boolean' ? value : invalid() }
function amount(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : invalid() }
function version(value: unknown) { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : invalid() }
function optional<T>(value: unknown, parse: (value: unknown) => T) { return value === null ? null : parse(value) }

function identity(value: unknown): Identity {
  const row = record(value)
  return { id: uuid(row.id), name: text(row.name) }
}

function reference(row: Record<string, unknown>): SupplierReference {
  return { id: uuid(row.id), name: text(row.name), active: boolean(row.active) }
}

function supplier(value: unknown): Supplier {
  const row = record(value)
  return { ...reference(row), phone: optional(row.phone, text), address: optional(row.address, text), row_version: version(row.row_version) }
}

function rack(value: unknown): Rack {
  const row = record(value)
  const partCount = amount(row.part_count)
  if (!Number.isSafeInteger(partCount) || partCount < 0) invalid()
  return { id: uuid(row.id), code: text(row.code), name: optional(row.name, text), notes: optional(row.notes, text),
    active: boolean(row.active), partCount, editToken: optional(row.edit_token, text) }
}

export function rackLabel(code: string, name: string | null) {
  return name ? `${code} · ${name}` : code
}

function vehicleModel(value: unknown): VehicleModel {
  const model = record(value)
  const ref = reference(model)
  const year = (value: unknown) => value == null ? null : version(value)
  return { ...ref, brand: text(model.brand), model_id: ref.id, verified: model.verified === true,
    year_from: year(model.year_from), year_to: year(model.year_to),
    engine_type: optional(model.engine_type ?? null, text), vehicle_variant: optional(model.vehicle_variant ?? null, text),
    legacyReview: model.legacy_review === undefined ? undefined : boolean(model.legacy_review) }
}

function catalogFields(row: Record<string, unknown>) {
  return { available: amount(row.available_stock), rack: optional(row.rack_code, text),
    rackName: optional(row.rack_name ?? null, text), models: list(row.vehicle_models, vehicleModel),
    configurations: row.vehicle_configurations === undefined ? undefined : list(row.vehicle_configurations, parseLinkedConfiguration) }
}

function stockAmount(value: unknown, signed = false) {
  const result = text(value)
  return /^-?\d{1,13}(?:\.\d{1,3})?$/.test(result) && (signed || !result.startsWith('-')) ? result : invalid()
}

function stockMovement(value: unknown): StockMovement {
  const row = record(value)
  const createdAt = text(row.created_at)
  if (!Number.isFinite(Date.parse(createdAt))) invalid()
  return { id: uuid(row.id), createdAt, type: text(row.type), delta: stockAmount(row.delta, true),
    before: stockAmount(row.balance_before), after: stockAmount(row.balance_after), source: text(row.source_table),
    sourceId: uuid(row.source_id), sourceNumber: optional(row.source_number, text),
    actor: optional(row.actor, text), reason: optional(row.reason, text) }
}

function variant(row: Record<string, unknown>): Variant {
  return { brand: optional(row.brand ?? null, text), part_number: optional(row.part_number ?? null, text),
    specification: optional(row.specification ?? null, text) }
}

function part(value: unknown): Sparepart {
  const row = record(value)
  const status = text(row.master_status) as PartStatus
  const method = optional(row.procurement_method, text) as ProcurementMethod | null
  const priceStatus = text(row.price_status) as PriceStatus
  if (!Object.hasOwn(partStatuses, status) || (method !== null && !Object.hasOwn(procurementMethods, method))
    || !['official', 'missing', 'zero_review', 'legacy_unverified'].includes(priceStatus)) invalid()
  return {
    id: uuid(row.id), name: text(row.name), sku: text(row.sku), ...variant(row),
    unit: text(row.unit), category: optional(row.category, text), minimumStock: optional(row.minimum_stock ?? null, amount),
    master_status: status, procurement_method: method, price_status: priceStatus, selling_price: optional(row.selling_price, amount),
    catalog: sparepartWorkflowEnabled ? catalogFields(row) : null,
    ...(row.product_id !== undefined && { product_id: uuid(row.product_id), series: optional(row.series ?? null, text),
      display_name: text(row.display_name) }),
  }
}

function product(value: unknown): SparepartProduct {
  const row = record(value)
  const count = amount(row.variant_count)
  if (!Number.isSafeInteger(count) || count < 0) invalid()
  return { id: uuid(row.id), name: text(row.name), unit: text(row.unit), category: optional(row.category, text),
    version: version(row.version), variantCount: count, unitLocked: boolean(row.unit_locked) }
}

function variantRow(entry: PartRegistration) {
  return {
    brand_id: entry.brand, part_number: entry.partNumber, specification: entry.specification || null,
    unit: entry.unit, procurement_method: entry.method, rack_id: entry.rack,
    supplier_ids: entry.suppliers, model_ids: entry.models, fitments: entry.fitments ?? [],
    ...(vehicleConfigurationEnabled && { configuration_fitments: entry.configurationFitments ?? [] }),
    ...(entry.pricing && { unit_cost: entry.pricing.cost, selling_price: entry.pricing.price,
      confirm_free: entry.pricing.free, opening_stock: entry.opening, opening_verified: entry.verified }),
  }
}

function partArgs(fields: Omit<PartFields, 'method'> & { method: string | null }) {
  return { p_name: fields.name, p_unit: fields.unit, p_procurement_method: fields.method,
    p_part_number: fields.partNumber || null, p_category: fields.category || null,
    p_supplier_ids: fields.suppliers, p_vehicle_model_ids: fields.models }
}

function variantArgs(fields: Pick<PartFields, 'specification' | 'fitments'>) {
  return { p_specification: fields.specification || null, p_fitments: fields.fitments ?? [] }
}

function priceArgs(pricing: PriceFields) {
  return { p_unit_cost: pricing.cost, p_selling_price: pricing.price, p_confirm_free: pricing.free }
}

function receipt(value: unknown, status: PartStatus) {
  const result = record(value)
  if (result.master_status !== status || !text(result.sku)) invalid()
  return uuid(result.id)
}

function createInventoryApi(token: string, isOwner: boolean) {
  async function rpc(name: string, args: Args, signal: AbortSignal): Promise<unknown> {
    if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
    const { data, error, status } = await supabase.schema('public').rpc(name, args)
      .setHeader('Authorization', `Bearer ${token}`).abortSignal(signal)
    if (error) {
      const duplicateVariant = error.code === '23505'
        && (error.message.includes('spareparts_variant_key_unique') || error.message.includes('Varian sparepart'))
      const index = /^variant_index=([1-9]\d?)$/.exec(error.details ?? '')?.[1]
      throw Object.assign(new Error('Permintaan Master Data gagal.'), {
        code: duplicateVariant ? 'duplicate_variant' : error.code, status, variantIndex: index,
      })
    }
    return data
  }

  // Migration 024 exposes ordered batches without a query, total, or supplier detail endpoint.
  async function scan<T extends Identity>(name: string, parse: (value: unknown) => T, signal: AbortSignal, findId?: string) {
    const limit = 100
    const rows = new Map<string, T>()
    for (let offset = 0; ; offset += limit) {
      signal.throwIfAborted()
      const page = list(await rpc(name, { p_limit: limit, p_offset: offset }, signal), parse)
      if (page.length > limit) invalid()
      for (const entry of page) {
        if (rows.has(entry.id)) throw new Error('Daftar berubah saat dimuat.')
        rows.set(entry.id, entry)
        if (entry.id === findId) return [entry]
      }
      if (page.length < limit) return findId ? [] : [...rows.values()]
    }
  }

  function registeredVariants(result: Record<string, unknown>, variants: PartRegistration[]) {
    const items = list(result.items, record)
    if (items.length !== variants.length) invalid()
    const registered: RegisteredVariant[] = items.map((item, index) => {
      const entry = variants[index]
      if (!entry || item.brand_id !== entry.brand) invalid()
      return { id: receipt(item, isOwner ? 'active' : 'pending'), sku: text(item.sku), partNumber: entry.partNumber,
        specification: entry.specification, ...(item.display_name !== undefined && { displayName: text(item.display_name) }) }
    })
    if (new Set(registered.map(({ id }) => id)).size !== items.length
      || new Set(registered.map(({ sku }) => sku)).size !== items.length) invalid()
    return registered
  }
  const supplierList = 'djm_list_inventory_suppliers'
  function detail(row: Record<string, unknown>, id: string): SparepartDetail {
    const item = part(row)
    if (item.id !== id) invalid()
    return {
      ...item,
      suppliers: list(row.suppliers, (entry) => reference(record(entry))),
      vehicleModels: item.catalog?.models ?? list(row.vehicle_models, vehicleModel),
      reviewToken: sparepartWorkflowEnabled && isOwner && (item.master_status === 'pending' || item.master_status === 'draft')
        ? text(row.review_token) : null,
      ownerPricing: isOwner ? {
        cost: optional(row.unit_cost, amount), margin: optional(row.margin_amount, amount), version: version(row.price_version),
      } : null,
    }
  }
  return {
    async listRackMaster(signal: AbortSignal) {
      return list(await rpc('djm_list_inventory_rack_master', {}, signal), rack)
    },
    async getRack(id: string, signal: AbortSignal): Promise<RackDetail | null> {
      const result = await rpc('djm_get_inventory_rack', { p_rack_id: id }, signal)
      if (result === null) return null
      const item = rack(result)
      if (item.id !== id) invalid()
      const spareparts = list(record(result).spareparts, (entry) => {
        const row = record(entry)
        return { ...identity(row), ...variant(row), sku: text(row.sku), unit: text(row.unit), available: amount(row.available_stock),
          models: row.vehicle_models === undefined ? null : list(row.vehicle_models, vehicleModel) }
      })
      if (spareparts.length !== item.partCount) invalid()
      return { ...item, spareparts }
    },
    async saveRack(key: string, item: Rack | undefined, fields: { code: string; name: string; notes: string; active: boolean }, signal: AbortSignal) {
      const saved = rack(await rpc('djm_save_inventory_rack', {
        p_request_key: key, p_rack_id: item?.id ?? null, p_edit_token: item?.editToken ?? null,
        p_code: fields.code, p_name: fields.name, p_notes: fields.notes || null, p_active: fields.active,
      }, signal))
      if ((item && saved.id !== item.id) || (isOwner ? !saved.editToken : saved.editToken !== null)
        || saved.active !== fields.active) invalid()
      return saved
    },
    listParts: (signal: AbortSignal) => scan('djm_list_inventory_spareparts', part, signal),
    listSuppliers: (signal: AbortSignal) => scan(supplierList, supplier, signal),
    async getSupplier(id: string, signal: AbortSignal) {
      const [item] = await scan(supplierList, supplier, signal, id)
      return item ?? null
    },
    async getPart(id: string, signal: AbortSignal) {
      return detail(record(await rpc('djm_get_inventory_sparepart', { p_sparepart_id: id }, signal)), id)
    },
    async getStockDetail(id: string, signal: AbortSignal, cursor?: StockCursor): Promise<StockDetail | null> {
      const result = await rpc('djm_get_inventory_stock', { p_sparepart_id: id,
        ...(cursor && { p_before_at: cursor.createdAt, p_before_id: cursor.id }) }, signal)
      if (result === null) return null
      const row = record(result)
      const item = identity(row)
      const revision = optional(row.opname_revision, text)
      const movements = list(row.movements, stockMovement)
      const last = movements.at(-1)
      const more = boolean(row.has_more)
      if (item.id !== id || (revision !== null && (!isOwner || !/^\d+$/.test(revision))) || (more && !last)) invalid()
      return { ...item, ...variant(row), sku: text(row.sku), unit: text(row.unit), category: optional(row.category, text),
        catalog: catalogFields(row), physical: stockAmount(row.physical_stock), revision, movements,
        next: more && last ? { id: last.id, createdAt: last.createdAt } : null }
    },
    async recordOpname(key: string, item: StockDetail, counted: string, reason: string, signal: AbortSignal) {
      const result = record(await rpc('djm_record_inventory_opname', {
        p_request_key: key, p_sparepart_id: item.id, p_stock_revision: item.revision, p_expected_unit: item.unit,
        p_counted_stock: counted, p_reason: reason,
      }, signal))
      if (result.id !== item.id) invalid()
      uuid(result.opname_id)
      return optional(result.movement_id, uuid)
    },
    async getPartEdit(id: string, signal: AbortSignal): Promise<SparepartEdit> {
      const row = record(await rpc('djm_get_sparepart_edit', { p_sparepart_id: id }, signal))
      const unitLockReason = row.unit_lock_reason
      if (unitLockReason !== null && unitLockReason !== 'stock' && unitLockReason !== 'transaction') invalid()
      return {
        ...detail(row, id), token: text(row.edit_token), rackId: optional(row.rack_id, uuid),
        brandId: optional(row.brand_id, uuid), brands: list(row.part_brands, identity),
        minimum: text(row.minimum_stock_input), price: optional(row.selling_price_input, text),
        legacyPrice: optional(row.legacy_price_input, text),
        cost: optional(row.unit_cost_input, text), physical: text(row.physical_stock),
        stockRevision: text(row.stock_revision), unitLockReason, openingEligible: boolean(row.opening_stock_eligible),
      }
    },
    async savePartEdit(key: string, item: SparepartEdit, fields: SparepartEditFields, signal: AbortSignal) {
      const identity = { p_request_key: key, p_sparepart_id: item.id, p_edit_token: item.token }
      const values = { ...partArgs(fields),
        ...(sparepartVariantEnabled && variantArgs(fields)),
        ...priceArgs(fields.pricing), p_selling_price: fields.pricing.price || null,
        p_rack_id: fields.rackId, p_brand_id: fields.brandId, p_minimum_stock: fields.minimum,
        p_change_reason: fields.reason || null, p_counted_stock: fields.stock?.counted ?? null,
        p_stock_revision: fields.stock?.revision ?? null, p_stock_reason: fields.stock?.opening === false ? fields.stock.reason : null,
        p_opening_verified: fields.stock?.opening === true,
        p_reactivate_rejected: fields.reactivateRejected,
      }
      const result = record(await (sparepartProductsEnabled
        ? rpc('djm_save_product_variant', { ...identity, p_values: values, p_fitments: fields.configurationFitments ?? [],
          p_series: fields.series?.trim() || null }, signal)
        : vehicleConfigurationEnabled
        ? rpc('djm_save_sparepart_configuration_edit', { ...identity, p_values: values, p_fitments: fields.configurationFitments ?? [] }, signal)
        : rpc(sparepartVariantEnabled ? 'djm_save_sparepart_variant' : 'djm_save_sparepart_edit', { ...identity, ...values }, signal)))
      if (result.id !== item.id || result.sku !== item.sku) invalid()
      const opname = optional(result.opname_id, uuid)
      const movement = optional(result.movement_id, uuid)
      if (!fields.stock && (opname || movement)) invalid()
      if (fields.stock?.opening === true && (opname || !movement)) invalid()
      if (fields.stock?.opening === false && !opname) invalid()
    },
    listVehicles: (signal: AbortSignal) => listVehicleCatalog(token, signal),
    async listPartBrands(signal: AbortSignal) {
      return list(await rpc('djm_list_sparepart_brands', {}, signal), identity)
    },
    async createPartReference(kind: SparepartReferenceKind, value: string, signal: AbortSignal) {
      return identity(await rpc('djm_create_sparepart_reference', { p_kind: kind, p_value: value }, signal))
    },
    async listRacks(signal: AbortSignal) {
      return list(await rpc('djm_list_inventory_racks', {}, signal), (entry) => {
        const row = record(entry)
        return { id: uuid(row.id), code: text(row.code), name: optional(row.name ?? null, text) }
      })
    },
    async createDraft(key: string, fields: PartFields, signal: AbortSignal) {
      return receipt(await rpc('djm_create_sparepart_draft', { p_request_key: key, ...partArgs(fields) }, signal), 'draft')
    },
    async registerPart(key: string, fields: PartFields, rack: string | null, brand: string | null, pricing: PriceFields | null,
      opening: string | null, verified: boolean, signal: AbortSignal) {
      const withBrand = sparepartVariantEnabled || (sparepartReferencesEnabled && isOwner)
      const name = sparepartVariantEnabled ? 'djm_register_sparepart_variant'
        : withBrand ? 'djm_register_inventory_sparepart_with_brand' : 'djm_register_inventory_sparepart'
      const result = await rpc(name, {
        p_request_key: key, ...partArgs(fields), p_rack_id: rack,
        ...(withBrand && { p_brand_id: brand }),
        ...(sparepartVariantEnabled && variantArgs(fields)),
        ...(pricing && { ...priceArgs(pricing), p_opening_stock: opening, p_opening_verified: verified }),
      }, signal)
      if (withBrand && optional(record(result).brand_id, uuid) !== brand) invalid()
      return receipt(result, isOwner ? 'active' : 'pending')
    },
    async registerVariants(key: string, name: string, category: string, variants: PartRegistration[], signal: AbortSignal) {
      const result = record(await rpc(vehicleConfigurationEnabled ? 'djm_register_sparepart_configurations' : 'djm_register_sparepart_variants', {
        p_request_key: key, p_name: name, p_category: category || null,
        p_variants: variants.map(variantRow),
      }, signal))
      return registeredVariants(result, variants)
    },
    async listProducts(signal: AbortSignal) {
      return list(await rpc('djm_list_sparepart_products', {}, signal), product)
    },
    async saveProduct(key: string, current: SparepartProduct | null, fields: ProductFields, signal: AbortSignal) {
      const saved = product(await rpc('djm_save_sparepart_product', { p_request_key: key, p_product_id: current?.id ?? null,
        p_version: current?.version ?? null, p_name: fields.name, p_unit: fields.unit, p_category: fields.category || null }, signal)
        .catch((failure: unknown) => {
          if (failure && typeof failure === 'object' && 'code' in failure && failure.code === '23505') {
            throw Object.assign(new Error('duplicate_product'), { code: 'duplicate_product' })
          }
          throw failure
        }))
      if (current && saved.id !== current.id) invalid()
      return saved
    },
    async registerProductVariants(key: string, productId: string, variants: PartRegistration[], signal: AbortSignal) {
      const result = record(await rpc('djm_register_product_variants', { p_request_key: key, p_product_id: productId,
        p_variants: variants.map((entry) => ({ ...variantRow(entry), series: entry.series?.trim() || null })) }, signal))
      if (result.product_id !== productId) invalid()
      return registeredVariants(result, variants)
    },
    async approvePart(key: string, id: string, token: string, pricing: PriceFields, signal: AbortSignal) {
      if (receipt(await rpc('djm_approve_inventory_sparepart', {
        p_request_key: key, p_sparepart_id: id, p_review_token: token, ...priceArgs(pricing),
      }, signal), 'active') !== id) invalid()
    },
    async rejectPart(key: string, item: SparepartDetail, token: string, reason: string, signal: AbortSignal) {
      const result = record(await rpc('djm_reject_inventory_sparepart', {
        p_request_key: key, p_sparepart_id: item.id, p_review_token: token, p_reason: reason,
      }, signal))
      if (receipt(result, 'rejected') !== item.id || result.sku !== item.sku) invalid()
    },
    async saveSupplier(id: string, expected: number, fields: {
      name: string; phone: string; address: string; active: boolean
    }, signal: AbortSignal) {
      const result = supplier(await rpc('djm_save_inventory_supplier', {
        p_supplier_id: id, p_expected_version: expected, p_name: fields.name, p_phone: fields.phone || null,
        p_address: fields.address || null, p_active: fields.active,
      }, signal))
      if (result.id !== id || result.active !== fields.active || result.name !== fields.name
        || result.phone !== (fields.phone || null) || result.address !== (fields.address || null)) invalid()
      return result
    },
    async setPrices(id: string, expected: number, pricing: PriceFields, reason: string, signal: AbortSignal) {
      const result = record(await rpc('djm_set_sparepart_prices', {
        p_sparepart_id: id, p_expected_version: expected, ...priceArgs(pricing), p_reason: reason,
      }, signal))
      if (result.id !== id || result.price_status !== 'official' || result.selling_price !== Number(pricing.price)
        || result.unit_cost !== (pricing.cost === null ? null : Number(pricing.cost))) invalid()
    },
    async setMethod(id: string, previous: ProcurementMethod | null, method: string, reason: string, signal: AbortSignal) {
      const result = record(await rpc('djm_set_sparepart_procurement_method', {
        p_sparepart_id: id, p_expected_method: previous, p_method: method, p_reason: reason,
      }, signal))
      if (result.id !== id || result.procurement_method !== method) invalid()
    },
  }
}

export type InventoryApi = ReturnType<typeof createInventoryApi>

export function useInventory() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  const isOwner = state.status === 'authenticated' && state.staff.role === 'owner'
  const api = useMemo(() => createInventoryApi(token, isOwner), [token, isOwner])
  return { api, isOwner }
}

export function inventoryWriteError(error: unknown) {
  const index = error && typeof error === 'object' && 'variantIndex' in error ? error.variantIndex : null
  const message = inventoryWriteMessage(error)
  return typeof index === 'string' ? `Varian ${index} · ${message}` : message
}

function inventoryWriteMessage(error: unknown) {
  if (!navigator.onLine) return 'Anda sedang offline. Sambungkan internet lalu coba lagi.'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') return 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.'
  if (status === 403 || code === '42501') return 'Akses ditolak. Periksa izin staf.'
  switch (code) {
    case 'DJ029': return 'Satuan terkunci karena ada saldo, mutasi, atau hasil opname. Perubahan memerlukan konversi stok yang diaudit.'
    case 'DJ030': return 'Satuan terkunci karena sudah dipakai pada penawaran, servis, pembelian, atau tagihan.'
    case 'DJ031': return 'Stok berubah sejak formulir dibuka. Buka kembali Edit dan hitung ulang stok fisik.'
    case 'DJ032': return 'Isi metode pengadaan untuk mengaktifkan sparepart dengan harga resmi.'
    case 'DJ033': return 'Isi satuan sebelum mencatat stok awal.'
    case 'DJ034': return 'Centang Aktifkan kembali untuk menyimpan harga resmi, atau kosongkan isian harga untuk menyimpan data saja.'
    case 'DJ035': return 'Isi harga jual resmi untuk mengaktifkan kembali sparepart.'
    case 'DJ037': return 'Kode rak itu sudah dipakai oleh rak nonaktif. Masukkan kode rak lain.'
    case 'DJ038': return 'Isi alasan penolakan dalam 1 sampai 250 karakter.'
    case 'DJ039': return 'Kode rak sudah digunakan. Masukkan kode lain.'
    case 'DJ040': return 'Pindahkan sparepart ke rak aktif lain sebelum menonaktifkan rak ini.'
    case 'DJ041': return 'Stok atau satuan berubah. Tutup dialog, buka kembali, lalu hitung ulang stok.'
    case 'DJ042': return 'Catat stok awal terverifikasi melalui Edit Sparepart.'
    case 'DJ060': return 'Isi merek dan nomor part yang tercantum pada produk.'
    case 'DJ080': return 'Jumlah oli kemasan harus utuh. Periksa juga histori pecahan saat mengubah kategori.'
    case 'DJ081': return 'Isi merek, nama seri, spesifikasi diakhiri ukuran, serta satuan botol atau kemasan.'
    case 'DJ082': return 'Gunakan SKU baru untuk identitas oli kemasan yang berbeda setelah SKU dipakai.'
    case 'PGRST202': return 'API Master Data belum tersedia pada server ini.'
    case '23514': return 'Status barang atau referensi berubah. Periksa kembali data yang dipilih.'
    case 'DJ090': return 'Satuan barang terkunci karena salah satu varian sudah punya stok atau transaksi.'
    case 'duplicate_product': return 'Barang dengan nama ini sudah ada. Buka barang tersebut lalu tambahkan varian.'
    case 'duplicate_variant': return 'Varian dengan merek, nomor part dan spesifikasi ini sudah terdaftar. Cari SKU yang sudah ada.'
    case '23505': return 'Kode sudah digunakan. Periksa kembali data yang tersimpan.'
    case '40001':
    case 'P0002': return 'Data sudah berubah. Tutup dialog dan muat ulang halaman sebelum mencoba lagi.'
    case '22023': return 'Server menolak isian atau kunci simpan. Periksa isian dan data yang sudah tersimpan.'
    default: return 'Penyimpanan belum terkonfirmasi. Coba lagi dengan isian yang sama.'
  }
}
