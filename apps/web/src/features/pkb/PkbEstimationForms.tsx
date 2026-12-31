import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Minus, Plus, Search, Trash2 } from 'lucide-react'
import { formatRupiahCents, minimumSellingCents } from '../../shared/rupiah'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { PageBackButton } from '../../shared/ui/PageBackLink'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, ButtonLink, FormField, Input } from '../../shared/ui/primitives'
import { DatePicker } from '../../shared/ui/DatePicker'
import { DateTimePicker } from '../../shared/ui/DateTimePicker'
import { workshopTimeZone } from '../../shared/ui/dateTime'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { useCurrentStaff } from '../auth/AuthProvider'
import { QuickPartForm } from '../inventory-master/QuickPartForm'
import { useInventory } from '../inventory-master/inventoryApi'
import type { Sparepart } from '../inventory-master/inventoryApi'
import { PartCodes } from '../inventory-master/InventoryUi'
import { PriceListPicker } from '../price-list/PriceListPicker'
import type { AddedPart } from '../price-list/priceListApi'
import { useBrandWideParts, useUniversalParts } from '../inventory-master/universalApi'
import { isPackagedOil, partFitment } from '../inventory-master/workshopParts'
import { BillTotals, DiscountFields, useDiscountDraft } from './DiscountEditor'
import type { EditorLine } from './DiscountEditor'
import { procurementForPart } from '../procurement/procurementPrefill'
import { StockQuantityInput, stockAmount, stockMillis } from '../inventory-stock/StockQuantityInput'
import { ManualServiceForm } from '../service-pricelist/ManualServiceForm'
import { tariffLabels, useServicePricelist } from '../service-pricelist/servicePricelistApi'
import type { ServiceSummary } from '../service-pricelist/servicePricelistApi'
import { fitsConfiguration, useConfigurations } from '../vehicle-catalog/configurationApi'
import type { ConfigurationApi } from '../vehicle-catalog/configurationApi'
import { useWorkshopPlanApi } from './workshopPlanApi'
import type { WorkshopPlan } from './workshopPlanApi'
import { RegisteredConfigurationSummary } from '../vehicle-catalog/RegisteredConfigurationField'
import { approvalChannels, estimationError } from './pkbEstimationApi'
import type { EstimateApi, EstimateContext, EstimateJob, Issue, NonStockAction, NonStockItem, Quote, QuoteLineInput, QuotedLine, QuoteReview } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import { quoteDiscount } from './quoteSheet'
import { useCommand } from './useCommand'
import { useRead } from './useRead'
import { sparepartTitle } from '../inventory-master/sparepartProducts'

const channelOptions = Object.entries(approvalChannels).map(([value, label]) => ({ value, label }))
const none = 'none'
const maxParts = 49

function estimateCents(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}

export function estimateMoney(value: string) { return formatRupiahCents(estimateCents(value)) }
export function estimateSum(values: readonly string[]) {
  return formatRupiahCents(values.reduce((total, value) => total + estimateCents(value), 0n))
}

export function quantityText(value: string, unit: string) {
  return stockAmount(stockMillis(value)) + ' ' + unit
}

type OperationProps = { onClose: () => void; onSaved: (message: string) => void }
function OperationForm({ title, submit, notice, save, children, ready = true, page, onClose, onSaved }: OperationProps & {
  title: string; submit: string; notice: string | (() => string); ready?: boolean; children: ReactNode
  page?: { heading: ReactNode; aside: ReactNode }
  save: (values: FormData, key: string, signal: AbortSignal) => Promise<string>
}) {
  const form = useId()
  const [key] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const warning = useRef<HTMLParagraphElement>(null)
  const command = useCommand()
  useEffect(() => { if (error) warning.current?.focus() }, [error])
  useEffect(() => { if (page) window.scrollTo(0, 0) }, [page !== undefined]) // eslint-disable-line react-hooks/exhaustive-deps
  const submitForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (command.pending || !ready) return
    const data = new FormData(event.currentTarget)
    const dialog = event.currentTarget.closest('dialog')
    setError('')
    void command.execute((signal) => save(data, key, signal), () => {
      dialog?.close()
      onSaved(typeof notice === 'function' ? notice() : notice)
    }, (failure) => setError(estimationError(failure)))
  }
  if (page) return <form id={form} method="post" aria-label={title} className="quote-page" onSubmit={submitForm}>
    <div className="quote-page-head">
      <div className="page-title"><PageBackButton label="Kembali ke PKB" disabled={command.pending} onClick={onClose} />
        <h1 className="quote-page-title">{title}</h1></div>
      {page.heading}
    </div>
    <fieldset disabled={command.pending} className="quote-page-main grid min-w-0 content-start gap-3">
      <legend className="sr-only">{title}</legend>
      {children}
    </fieldset>
    <aside className="quote-page-aside card grid min-w-0 content-start gap-3 p-4" aria-label="Ringkasan penawaran">
      <fieldset disabled={command.pending} className="grid min-w-0 gap-3">{page.aside}</fieldset>
      {error && <p ref={warning} tabIndex={-1} role="alert" className="field-error wrap-anywhere">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 grow" disabled={!ready || command.pending}>{command.pending ? 'Menyimpan…' : submit}</Button>
        <Button variant="ghost" type="button" disabled={command.pending} onClick={onClose}>Batal</Button>
      </div>
    </aside>
  </form>
  return <DialogShell open layout="popup" title={title} onDismiss={onClose} allowClose={() => !command.pending}
    footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
      <Button type="submit" form={form} disabled={!ready || command.pending}>{command.pending ? 'Menyimpan…' : submit}</Button>
    </>}>
    <form id={form} method="post" aria-label={title} className="grid min-w-0 gap-3" onSubmit={(event) => {
      event.preventDefault()
      if (command.pending || !ready) return
      const data = new FormData(event.currentTarget)
      const dialog = event.currentTarget.closest('dialog')
      setError('')
      void command.execute((signal) => save(data, key, signal), () => {
        dialog?.close()
        onSaved(typeof notice === 'function' ? notice() : notice)
      }, (failure) => setError(estimationError(failure)))
    }}>
      <fieldset disabled={command.pending} className="grid min-w-0 gap-3">
        <legend className="sr-only">{title}</legend>
        {children}
      </fieldset>
      {error && <p ref={warning} tabIndex={-1} role="alert" className="field-error wrap-anywhere">{error}</p>}
    </form>
  </DialogShell>
}

function field(data: FormData, name: string) { return String(data.get(name) ?? '').trim() }

function ChannelField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <FormField label={label} required>{(props) =>
    <SelectField {...props} value={value} onValueChange={onChange} options={channelOptions} required />
  }</FormField>
}

type PartRow = { key: string; partId: string; quantity: string }

type QuoteDraft = { configurationId: string | null; lines: QuoteLineInput[] }
type QuoteCatalog = [Awaited<ReturnType<ReturnType<typeof useServicePricelist>['api']['list']>>, Awaited<ReturnType<ReturnType<typeof useInventory>['api']['listParts']>>, WorkshopPlan[]]

/** Jumlah dari rencana ("2.000") menjadi isian stepper ("2"). */
function planQty(value: string) { return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value }
type QuoteCollector = (values: FormData) => QuoteDraft

/** Bagian penawaran untuk satu pekerjaan. Dipakai di dalam form penawaran PKB yang memuat beberapa pekerjaan sekaligus. */
function QuoteJobSection({ api, context, job, pkbNumber, catalog, register, reload, onLines, active, tab, query, slot, included, showSubtotal, onCatalogPart, onManualService, onGo }: {
  api: EstimateApi; context: EstimateContext; job: EstimateJob; pkbNumber: string; catalog: QuoteCatalog
  register: (jobId: string, collector: QuoteCollector | null) => void; reload: (signal: AbortSignal) => Promise<void>
  onLines: (jobId: string, lines: EditorLine[]) => void
  active: boolean; tab: 'service' | 'part' | 'nonstock'; query: string; slot: HTMLElement | null; included: boolean; showSubtotal: boolean
  onCatalogPart: (part: Sparepart) => void
  onManualService: (service: ServiceSummary) => void
  /** Pindah ke tab ini di pekerjaan ini dengan pencarian kosong. */
  onGo: (tab: 'part' | 'nonstock') => void
}) {
  const term = query.trim().toLocaleLowerCase('id-ID')
  const latest = job.quotes[0]
  const { api: serviceCatalog } = useServicePricelist()
  const { api: configApi } = useConfigurations()
  // Belum ada penawaran: isi awal dari rekomendasi Catat Pengecekan (jenis pekerjaan Master Jasa + SKU komponen).
  const plan = latest ? undefined : catalog[2].find(({ jobId }) => jobId === job.id)
  const [service, setService] = useState(latest?.lines.find((item) => item.kind === 'labor')?.reference_id ??
    (plan && catalog[0].some(({ id, active }) => id === plan.service.id && active) ? plan.service.id : none))
  const [showUnknown, setShowUnknown] = useState(false)
  // Barang non-stok yang harganya sudah di-ACC Owner otomatis masuk penawaran; petugas hanya mencatat yang dikeluarkan.
  const [excludedNonStock, setExcludedNonStock] = useState<string[]>([])
  const toggleNonStock = (id: string, on: boolean) =>
    setExcludedNonStock((current) => on ? current.filter((entry) => entry !== id) : [...current, id])
  const [parts, setParts] = useState<PartRow[]>(() => latest?.lines.filter((item) => item.kind === 'part').map((item) => ({
    key: item.id, partId: item.reference_id, quantity: item.qty,
  })) ?? plan?.parts.flatMap((part) => part.sparepartId && catalog[1].some(({ id, master_status: status }) =>
    id === part.sparepartId && status === 'active') ? [{ key: crypto.randomUUID(), partId: part.sparepartId, quantity: planQty(part.qty) }] : []) ?? [])
  const planReminders = plan?.parts.filter((part) => (!part.sparepartId || !catalog[1].some(({ id, master_status: status }) =>
    id === part.sparepartId && status === 'active')) && !(job.non_stock_items ?? []).some(({ label }) =>
    label.toLocaleLowerCase('id-ID').includes(part.name.trim().toLocaleLowerCase('id-ID')))) ?? []
  // Baris sparepart yang sedang diganti, misalnya ke merek yang lebih murah.
  const [swapKey, setSwapKey] = useState<string | null>(null)
  const swapRow = parts.find(({ key }) => key === swapKey)
  const fetchPrice = useCallback((signal: AbortSignal) => context.model_id && service !== none
    ? serviceCatalog.resolve(service, context.model_id, signal, context.configuration?.id ?? null)
    : Promise.resolve({ tariff: null, source: 'UNAVAILABLE' as const }), [context.model_id, context.configuration, service, serviceCatalog])
  const price = useRead(service !== none ? fetchPrice : null)
  // null = tertutup, 'baru' = jasa baru, selain itu jasa manual yang harganya diubah.
  const [manual, setManual] = useState<ServiceSummary | 'baru' | null>(null)
  const [services, items] = catalog
  const validConfig = context.configuration?.id ?? none
  const fitmentConfig = context.configuration?.catalog_active ? validConfig : none
  const universal = useUniversalParts()
  const brandWide = useBrandWideParts()
  const scope = { configurationId: fitmentConfig === none ? null : fitmentConfig, modelId: context.model_id, year: context.year,
    universal: universal.ids, brandId: context.brand_id, brandWide }
  const activeParts = items.filter((item) => item.master_status === 'active')
  const partPrices = new Map(activeParts.map((item) => [
    item.id, item.price_status === 'official' && item.selling_price !== null ? String(item.selling_price) : null,
  ]))
  const nonStock = (job.non_stock_items ?? []).filter((item) => item.selling_price !== null &&
    (item.state === 'authorized' || item.state === 'purchased' || item.state === 'installed'))
  const [nsOpen, setNsOpen] = useState(false)
  const [nsLabel, setNsLabel] = useState('')
  const [nsUnit, setNsUnit] = useState('pcs')
  const [nsQty, setNsQty] = useState('1')
  const [nsPrice, setNsPrice] = useState('')
  const [nsError, setNsError] = useState('')
  const [nsNotice, setNsNotice] = useState('')
  const [nsSourcing, setNsSourcing] = useState<'direct' | 'order'>('direct')
  const [nsCost, setNsCost] = useState('')
  const [nsNote, setNsNote] = useState('')
  const [nsEta, setNsEta] = useState('')
  const [nsReplaces, setNsReplaces] = useState<string | null>(null)
  const openManual = (label: string, unit: string, qty: string, replaces: string | null) => {
    setNsLabel(label); setNsUnit(unit); setNsQty(qty); setNsPrice(''); setNsCost(''); setNsEta(''); setNsNote('')
    setNsReplaces(replaces); setNsError(''); setNsNotice(''); setNsOpen(true); onGo('nonstock')
  }
  const nsKey = useMemo(() => crypto.randomUUID(), [nsLabel, nsUnit, nsQty, nsPrice, nsSourcing, nsCost, nsEta, nsNote]) // eslint-disable-line react-hooks/exhaustive-deps
  const nsCommand = useCommand()
  const waitingNonStock = (job.non_stock_items ?? []).filter((item) => item.state === 'proposed')
  const quotedNonStock = nonStock.filter((item) => !excludedNonStock.includes(item.id) || item.state === 'purchased' || item.state === 'installed')
  const officialTariff = price.result.status === 'ready' ? price.result.data.tariff : null
  const owner = useCurrentStaff()?.role === 'owner'
  // Modal dan harga jual yang memenuhi batas langsung berlaku tanpa ACC Owner (aturan yang sama ditegakkan server).
  const nsMinimum = moneyPattern.test(nsCost) ? minimumSellingCents(nsCost) : null
  const nsBelow = nsMinimum !== null && belowMinimum(nsPrice, nsCost)
  const nsDirect = owner || (nsMinimum !== null && moneyPattern.test(nsPrice) && Number(nsPrice) > 0)
  const nsNeedsNote = owner && (nsBelow || (moneyPattern.test(nsPrice) && Number(nsPrice) === 0))
  const [customOn, setCustomOn] = useState(false)
  const [customPrice, setCustomPrice] = useState('')
  const [customReason, setCustomReason] = useState('')
  const requests = (job.price_requests ?? []).filter((request) => request.service_id === service)
  const pendingRequest = requests.find(({ status }) => status === 'pending')
  const approvedRequest = requests.find(({ status }) => status === 'approved')
  const rejectedRequest = pendingRequest || approvedRequest ? undefined : requests.find(({ status }) => status === 'rejected')
  const [useApproved, setUseApproved] = useState(true)
  const [askOpen, setAskOpen] = useState(false)
  const [askPrice, setAskPrice] = useState('')
  const [askNote, setAskNote] = useState('')
  const [askError, setAskError] = useState('')
  const askKey = useMemo(() => crypto.randomUUID(), [service, askPrice, askNote]) // eslint-disable-line react-hooks/exhaustive-deps
  const asking = useCommand()
  const custom = customOn && owner
  const approvedActive = (approvedRequest !== undefined) && useApproved && !custom
  const customValid = moneyPattern.test(customPrice)
  const tariff = custom ? (customValid ? customPrice : null)
    : approvedActive ? approvedRequest!.price : officialTariff
  const lineTotals = parts.map(({ partId, quantity }) => {
    const unitPrice = partPrices.get(partId)
    return unitPrice === null || unitPrice === undefined || !quantity || stockMillis(quantity) <= 0n
      ? null : (estimateCents(unitPrice) * stockMillis(quantity) + 500n) / 1000n
  })
  // Baris berharga untuk total estimasi dan diskon Owner; kunci `jobId|jenis|ref` dipetakan ke id baris setelah penawaran terbit.
  const serviceLabel = catalog[0].find(({ id }) => id === service)?.name ?? 'Jasa'
  const editorLines: EditorLine[] = [
    ...(service !== none && tariff !== null ? [{ id: `${job.id}|labor|${service}`, label: serviceLabel, detail: job.description, amount: estimateCents(tariff), labor: true }] : []),
    ...parts.flatMap(({ partId }, index) => {
      const amount = lineTotals[index]
      const part = activeParts.find(({ id }) => id === partId)
      return amount === null || amount === undefined || !part ? [] : [{ id: `${job.id}|part|${partId}`, label: sparepartTitle(part), detail: job.description, amount }]
    }),
    ...quotedNonStock.map((item) => ({ id: `${job.id}|non_stock|${item.id}`, label: item.label, detail: job.description,
      amount: (estimateCents(item.selling_price!) * stockMillis(item.qty) + 500n) / 1000n })),
  ]
  const linesKey = editorLines.map(({ id, amount }) => `${id}=${amount}`).join(',')
  const linesRef = useRef(editorLines)
  linesRef.current = editorLines
  useEffect(() => { onLines(job.id, linesRef.current) }, [onLines, job.id, linesKey])
  // Item tanpa harga tidak boleh menghilangkan item lain dari total; cukup diberi tahu.
  const subtotal = editorLines.reduce((sum, { amount }) => sum + amount, 0n)
  const unpriced = (service !== none && tariff === null && price.result.status !== 'loading') || lineTotals.some((value) => value === null)
  const fitments = new Map(activeParts.map((part) => [part.id, partFitment(part, scope)]))
  const matching = activeParts.filter(({ id }) => {
    const fitment = fitments.get(id)
    return fitment?.status === 'verified' || (fitment?.status === 'unknown' && (showUnknown || fitment.listed))
  })

  function patchPart(key: string, patch: Partial<PartRow>) {
    setParts((current) => current.map((part) => part.key === key ? { ...part, ...patch } : part))
  }

  const swapPart = swapRow && activeParts.find(({ id }) => id === swapRow.partId)
  const swapPrice = swapPart ? partPrices.get(swapPart.id) : null
  const swapHeading = useRef<HTMLHeadingElement>(null)
  // Di HP katalog berada jauh di atas pratinjau, jadi fokus dipindah ke daftar pengganti.
  useEffect(() => { if (swapKey) swapHeading.current?.focus() }, [swapKey])
  const choosePart = (partId: string) => {
    if (swapRow) { patchPart(swapRow.key, { partId }); setSwapKey(null) }
    else setParts((entries) => [...entries, { key: crypto.randomUUID(), partId, quantity: '1' }])
  }

  const { api: inventory } = useInventory()
  const [catalogNotice, setCatalogNotice] = useState('')
  const [newPart, setNewPart] = useState(false)
  async function addCatalogPart({ id, sku, active: usable }: AddedPart, signal: AbortSignal) {
    if (!usable) { setCatalogNotice(`${sku} diajukan ke Owner. Bisa ditawarkan setelah Owner menetapkan harga jual.`); return }
    const part = await inventory.getPart(id, signal)
    if (!part) throw new Error('Sparepart baru belum terbaca.')
    onCatalogPart(part)
    if (swapRow || parts.length < maxParts) choosePart(id)
    setCatalogNotice(`${sku} masuk ke penawaran. Centang kecocokannya di pratinjau.`)
  }

  const collect: QuoteCollector = (values) => {
    if (price.result.status === 'loading') throw new Error('Tarif jasa masih dimuat. Coba lagi sebentar.')

      const lines: QuoteLineInput[] = []
      if (service !== none) {
        if (custom) {
          if (!customValid) throw new Error('Isi harga custom dalam Rupiah.')
          if (customReason.trim().length < 3) throw new Error('Isi alasan harga custom (minimal 3 karakter).')
          lines.push({ kind: 'labor', ref: service, qty: '1', expected_price: customPrice, custom_price: customPrice,
            custom_reason: customReason.trim() })
        } else if (approvedActive) {
          lines.push({ kind: 'labor', ref: service, qty: '1', expected_price: approvedRequest!.price!, price_request_id: approvedRequest!.id })
        } else {
          if (tariff === null) throw new Error('Tarif jasa belum ada. Minta harga ke Owner dulu.')
          lines.push({ kind: 'labor', ref: service, qty: '1', expected_price: tariff })
        }
      }
      for (const row of parts) {
        const price = partPrices.get(row.partId)
        if (price === null || price === undefined) throw new Error('Pilih SKU aktif dengan harga jual resmi Owner.')
        if (!row.quantity || stockMillis(row.quantity) <= 0n) throw new Error('Isi jumlah setiap SKU.')
        const part = activeParts.find(({ id }) => id === row.partId)
        const fitment = fitments.get(row.partId)?.status
        if (fitment === 'incompatible') throw new Error('SKU tidak cocok untuk kendaraan ini.')
        if (fitment === 'fluid_unverified') throw new Error('Spesifikasi fluida harus terverifikasi untuk konfigurasi ini.')
        const needsFitment = fitment === 'unknown'
        if (needsFitment && !values.has(`fitment-${row.key}`)) throw new Error('Konfirmasi kecocokan untuk setiap SKU yang belum terverifikasi.')
        if (isPackagedOil(part?.category) && stockMillis(row.quantity) % 1000n) throw new Error('Isi jumlah oli dalam kemasan utuh.')
        lines.push({ kind: 'part', ref: row.partId, qty: row.quantity.replace(',', '.'), expected_price: price,
          ...(needsFitment ? { fitment_confirmed: true } : {}) })
      }
      for (const item of quotedNonStock) {
        lines.push({ kind: 'non_stock', ref: item.id, qty: item.qty, expected_price: item.selling_price! })
      }
      if (!lines.length) throw new Error('Pilih jasa atau sparepart untuk pekerjaan ini.')
    return { configurationId: validConfig === none ? null : validConfig, lines }
  }
  const collectRef = useRef(collect)
  collectRef.current = collect
  useEffect(() => {
    register(job.id, (values) => collectRef.current(values))
    return () => register(job.id, null)
  }, [job.id, register])

  const shownServices = services.filter((item) => item.active && (!term || `${item.name} ${item.code} ${item.category ?? ''}`.toLocaleLowerCase('id-ID').includes(term)))
  const shownParts = (swapRow ? activeParts.filter(({ id, product_id: product }) =>
    !['incompatible', 'fluid_unverified'].includes(fitments.get(id)?.status ?? '') && (term || (product && product === swapPart?.product_id)))
    .sort((a, b) => Number(partPrices.get(a.id) ?? Infinity) - Number(partPrices.get(b.id) ?? Infinity) || 0)
    : matching).filter((item) => !parts.some((row) => row.partId === item.id) &&
    (!term || [item.sku, item.name, item.brand, item.series, item.specification, item.part_number].join(' ').toLocaleLowerCase('id-ID').includes(term)))
  const serviceName = services.find(({ id }) => id === service)?.name
  const tariffText = price.result.status === 'ready' && price.result.data.tariff !== null ? estimateMoney(price.result.data.tariff) : null

  const preview = <div className={`grid min-w-0 gap-1 ${included ? '' : 'opacity-50'}`} aria-label={'Isi penawaran ' + job.description} role="group">
    <fieldset disabled={!included} className="grid min-w-0 gap-1">
      <legend className="sr-only">{'Isi penawaran ' + job.description}</legend>
      {service !== none && <div className="qb-quote-row">
        <span className="min-w-0 wrap-anywhere">{serviceName ?? 'Jasa'}<br /><span className="qb-hint">Jasa{tariffText === null ? ' · tarif belum ada' : ''}</span></span>
        <span className="qb-money">{tariff === null ? '—' : estimateMoney(tariff)}</span>
        <button type="button" className="qb-icon-remove" aria-label={'Hapus jasa ' + (serviceName ?? '')} onClick={() => setService(none)}><Trash2 size={14} aria-hidden="true" /></button>
      </div>}
      {parts.map((row, index) => {
        const current = activeParts.find(({ id }) => id === row.partId)
        const fitment = current && fitments.get(current.id)
        const unit = partPrices.get(row.partId)
        return <div key={row.key} className="grid min-w-0 gap-1 border-b border-dashed border-line pb-2">
          <div className="qb-quote-row">
            <span className="min-w-0 wrap-anywhere">{current ? sparepartTitle(current) : 'Pilih sparepart'}<br />
              <span className="qb-hint">{current && <><PartCodes item={current} />{' · '}</>}{unit ? estimateMoney(unit) + ' / ' + (current?.unit ?? '') : 'Harga perlu ditetapkan Owner.'}</span></span>
            <button type="button" className="qb-icon-remove" aria-label={'Hapus sparepart ' + (index + 1)}
              onClick={() => setParts((entries) => entries.filter(({ key }) => key !== row.key))}><Trash2 size={14} aria-hidden="true" /></button>
          </div>
          <QuoteStepper label={'Jumlah ' + (index + 1)} value={row.quantity} whole={isPackagedOil(current?.category)}
            amount={unit && row.quantity && stockMillis(row.quantity) > 0n ? formatRupiahCents((estimateCents(unit) * stockMillis(row.quantity) + 500n) / 1000n) : '—'}
            onChange={(quantity) => patchPart(row.key, { quantity })} />
          <Button variant="text" className="justify-self-start" aria-label={'Ganti sparepart ' + (index + 1)}
            onClick={() => { setCatalogNotice(''); setSwapKey(row.key); onGo('part') }}>Ganti Barang</Button>
          {(fitment?.status === 'incompatible') && <p className="field-error" role="alert">SKU tidak cocok. Ganti atau hapus dari penawaran.</p>}
          {(fitment?.status === 'fluid_unverified') && <p className="field-error" role="alert">Spesifikasi fluida belum terverifikasi untuk konfigurasi ini.</p>}
          {(fitment?.status === 'unknown') && <label key={`${row.partId}-${fitmentConfig}-${context.model_id}-${context.year}`}
            className="flex min-h-11 min-w-0 items-center gap-2 text-sm">
            <input type="checkbox" name={`fitment-${row.key}`} className="size-5 shrink-0 accent-action" />
            Saya sudah memeriksa kecocokan SKU ini untuk PKB ini
          </label>}
          {current?.catalog && current.catalog.available <= 0 && (fitment?.status === 'verified' || fitment?.status === 'unknown') && <ButtonLink variant="ghost" className="justify-self-start"
            to={procurementForPart(current.id, row.quantity, pkbNumber)} target="_blank" rel="noopener">Ajukan pembelian SKU ini</ButtonLink>}
          {current && configApi && fitmentConfig !== none && fitsConfiguration(current.catalog?.configurations, fitmentConfig) &&
            <QuoteAlternatives api={configApi} sku={current.id} configuration={fitmentConfig} />}
        </div>
      })}
      {quotedNonStock.map((item) => <div key={item.id} className="qb-quote-row">
        <span className="min-w-0 wrap-anywhere">{item.label}<br /><span className="qb-hint">Non-stok · {quantityText(item.qty, item.unit)} × {estimateMoney(item.selling_price!)}</span></span>
        <span className="qb-money">{formatRupiahCents((estimateCents(item.selling_price!) * stockMillis(item.qty) + 500n) / 1000n)}</span>
        {item.state === 'authorized' && <button type="button" className="qb-icon-remove" aria-label={'Keluarkan ' + item.label}
          onClick={() => toggleNonStock(item.id, false)}><Trash2 size={14} aria-hidden="true" /></button>}
      </div>)}
      {waitingNonStock.map((item) => <p key={item.id} className="qb-hint wrap-anywhere">
        {item.label} · {quantityText(item.qty, item.unit)} · menunggu ACC harga Owner, belum dihitung</p>)}
      {service === none && parts.length === 0 && quotedNonStock.length === 0 && <p className="qb-hint">Belum ada item. Pilih dari daftar di sebelah kiri.</p>}
      {showSubtotal && editorLines.length > 0 && <p className="flex justify-between gap-3 text-sm font-semibold"><span>Subtotal pekerjaan</span><span>{formatRupiahCents(subtotal)}</span></p>}
      {unpriced && <p className="qb-hint">Ada item tanpa harga atau jumlah, belum dihitung.</p>}
    </fieldset>
  </div>

  return <>
    {slot && createPortal(preview, slot)}
    <div hidden={!active} className="grid min-w-0 gap-3">
      {latest && <p className="field-hint">Setiap item pada versi revisi memerlukan keputusan pelanggan baru.</p>}
      {plan && <div className="qb-plan-note" role="note">
        <p className="font-semibold">Terisi dari hasil pengecekan: {plan.service.name}</p>
        {plan.finding && <p className="wrap-anywhere">{plan.finding}</p>}
        {planReminders.length > 0 && <>
          <p>Komponen di luar Master Sparepart, tinggal isi harganya:</p>
          <ul className="plan-summary-parts">{planReminders.map((part, index) => <li key={index} className="wrap-anywhere">
            {part.name} × {planQty(part.qty)}{part.unit ? ` ${part.unit}` : ''}{' '}
            <Button variant="text" aria-label={'Isi harga ' + part.name} onClick={() => openManual(part.name.trim(), part.unit || 'pcs', planQty(part.qty), null)}>Isi Harga</Button></li>)}</ul>
        </>}
      </div>}
      <p className="field-hint"><RegisteredConfigurationSummary value={context.configuration ?? null} /></p>
      {tab === 'service' && <>
        <ul className="qb-catalog" aria-label="Katalog jasa">
          {shownServices.length === 0 && <li className="qb-cat-row"><p className="qb-hint">Tidak ada jasa yang cocok. Ketik manual di bawah.</p></li>}
          {shownServices.map((item) => <li key={item.id} className="qb-cat-row">
            <div><strong>{item.name}</strong><p className="qb-hint">{item.masterStatus === 'active' ? [item.category, item.code].filter(Boolean).join(' · ') : 'Diketik di PKB ini'}</p></div>
            <div className="qb-cat-end">
              <span className="qb-money">{item.generalTariff ? estimateMoney(item.generalTariff) : 'Tarif sesuai kendaraan'}</span>
              {item.masterStatus !== 'active' && <Button variant="text" aria-label={'Ubah harga ' + item.name} onClick={() => setManual(item)}>Ubah Harga</Button>}
              {service === item.id ? <Button variant="light" aria-label={'Lepas ' + item.name} onClick={() => setService(none)}><Check size={16} aria-hidden="true" />Dipilih</Button>
                : <Button aria-label={'Pilih ' + item.name} onClick={() => setService(item.id)}>Pilih</Button>}
            </div>
          </li>)}
        </ul>
        {manual ? <ManualServiceForm key={manual === 'baru' ? manual : manual.id} api={serviceCatalog} pkbId={context.pkb_id}
          current={manual === 'baru' ? undefined : manual} name={query.trim()} onClose={() => setManual(null)}
          onSaved={(saved) => {
            onManualService(saved)
            if (saved.id === service) price.retry()
            else setService(saved.id)
            setManual(null)
          }} /> : <Button variant="light" className="justify-self-start" onClick={() => setManual('baru')}>Ketik Jasa Manual</Button>}
        <p className="field-hint">Satu jasa untuk setiap pekerjaan. Jasa lain ditawarkan lewat pekerjaan lain di PKB ini.</p>
      {price.result.status === 'loading' && <LoadingState label="Memuat tarif jasa…" />}
      {price.result.status === 'error' && <ErrorState title="Tarif gagal dimuat" description={price.result.description} onRetry={price.retry} />}
      {price.result.status === 'ready' && <p className="field-hint" role="status">{price.result.data.tariff === null
        ? `${tariffLabels.UNAVAILABLE} · ` + (owner ? 'Tetapkan tarif di Master Data atau pakai harga custom.' : 'Minta Owner menetapkan tarif atau harga custom.')
        : `${estimateMoney(price.result.data.tariff)} · ${tariffLabels[price.result.data.source]}`}</p>}
      {(service !== none) && price.result.status === 'ready' && <div className="grid min-w-0 gap-2">
        {pendingRequest && <p className="field-hint" role="status">Menunggu keputusan Owner atas permintaan harga ({pendingRequest.requester}).</p>}
        {rejectedRequest && <p className="field-hint" role="status">Permintaan harga ditolak Owner{rejectedRequest.reason ? ': ' + rejectedRequest.reason : '.'}</p>}
        {approvedRequest && <label className="flex min-h-11 min-w-0 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={useApproved}
            onChange={(event) => setUseApproved(event.target.checked)} />
          <span className="min-w-0 wrap-anywhere">Pakai harga dari Owner {estimateMoney(approvedRequest.price!)}
            {approvedRequest.reason && <span className="block text-sm text-muted">{approvedRequest.reason}</span>}</span>
        </label>}
        {!owner && !pendingRequest && !approvedActive && (price.result.data.tariff === null || askOpen) && <>
          {!askOpen && <Button variant="light" className="justify-self-start" onClick={() => setAskOpen(true)}>Minta Harga ke Owner</Button>}
          {askOpen && <div className="grid min-w-0 gap-2 rounded-lg border border-line p-2">
            <FormField label="Usulan harga (opsional)">{(props) =>
              <RupiahInput {...props} value={askPrice} onValueChange={setAskPrice} />}</FormField>
            <FormField label="Catatan untuk Owner">{(props) =>
              <Input {...props} value={askNote} onChange={(event) => setAskNote(event.target.value)} maxLength={500} />}</FormField>
            {askError && <p role="alert" className="field-error">{askError}</p>}
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button disabled={asking.pending} onClick={() => {
                setAskError('')
                if (askPrice && !moneyPattern.test(askPrice)) { setAskError('Periksa usulan harga dalam Rupiah.'); return }
                // Draf penawaran tetap terbuka; hanya data pekerjaan yang dimuat ulang.
                void asking.execute(async (signal) => {
                  await api.requestPrice(context.pkb_id, job.id, service, askKey, { suggested: askPrice || null, note: askNote.trim() || null }, signal)
                  await reload(signal)
                }, () => { setAskOpen(false); setAskPrice(''); setAskNote('') }, (failure) => setAskError(estimationError(failure)))
              }}>{asking.pending ? 'Mengirim…' : 'Kirim ke Owner'}</Button>
              <Button variant="ghost" disabled={asking.pending} onClick={() => setAskOpen(false)}>Batal</Button>
            </div>
          </div>}
        </>}
      </div>}
      {owner && service !== none && price.result.status === 'ready' && <div className="grid min-w-0 gap-2">
        <label className="flex min-h-11 min-w-0 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={customOn}
            onChange={(event) => setCustomOn(event.target.checked)} />
          <span>Pakai harga custom (khusus Owner)</span>
        </label>
        {customOn && <>
          <FormField label="Harga jasa custom" required>{(props) =>
            <RupiahInput {...props} value={customPrice} onValueChange={setCustomPrice} required />}</FormField>
          <FormField label="Alasan harga custom" hint="Tercatat di riwayat audit penawaran." required>{(props) =>
            <Input {...props} value={customReason} onChange={(event) => setCustomReason(event.target.value)} maxLength={500} required />}</FormField>
        </>}
      </div>}
      </>}
      {tab === 'part' && <>
        {swapRow ? <div className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
          <h3 ref={swapHeading} tabIndex={-1} className="font-semibold wrap-anywhere">Ganti {swapPart ? sparepartTitle(swapPart) : 'sparepart'}</h3>
          <p className="field-hint">Barang sejenis dari yang termurah. Barang lain bisa dicari di atas.</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button variant="light" onClick={() => openManual(swapPart?.name ?? '', swapPart?.unit ?? 'pcs', swapRow.quantity, swapRow.key)}>Ketik Manual</Button>
            <Button variant="ghost" onClick={() => setSwapKey(null)}>Batal Ganti</Button>
          </div>
        </div> : <label className="flex min-h-11 min-w-0 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={showUnknown} onChange={(event) => setShowUnknown(event.target.checked)} />
          Tampilkan juga SKU yang kecocokannya belum terverifikasi
        </label>}
        <ul className="qb-catalog" aria-label="Katalog sparepart">
          {shownParts.length === 0 && <li className="qb-cat-row"><p className="qb-hint">{swapRow && !term ? 'Belum ada barang sejenis di master. Cari barang lain atau ketik manual.' : !swapRow && !showUnknown ? 'Tidak ada SKU yang tercatat cocok untuk kendaraan ini.' : 'Tidak ada sparepart yang cocok.'}</p></li>}
          {shownParts.slice(0, 50).map((item) => {
            const f = fitments.get(item.id)
            const unit = partPrices.get(item.id)
            return <li key={item.id} className="qb-cat-row">
              <div><strong>{sparepartTitle(item)}</strong><p className="qb-hint"><PartCodes item={item} />{item.catalog && ` · stok ${item.catalog.available} ${item.unit}`}</p>
                {f?.label && <p className="qb-hint">{f.label}</p>}</div>
              <div className="qb-cat-end">
                <span className="qb-money">{unit ? estimateMoney(unit) : 'Belum ada harga'}
                  {swapRow && unit && swapPrice && <span className="qb-hint block">{priceGap(unit, swapPrice)}</span>}</span>
                <Button disabled={!unit || (!swapRow && parts.length >= maxParts)} aria-label={(swapRow ? 'Pakai ' : 'Tambah ') + sparepartTitle(item)}
                  onClick={() => choosePart(item.id)}>{swapRow ? 'Pakai' : 'Tambah'}</Button>
              </div>
            </li>
          })}
        </ul>
        {catalogNotice && <p role="status" className="field-hint">{catalogNotice}</p>}
        {newPart ? <QuickPartForm name={query.trim()} onAdded={addCatalogPart} onClose={() => setNewPart(false)} />
          : <Button variant="light" className="justify-self-start" onClick={() => { setCatalogNotice(''); setNewPart(true) }}>+ Tambah Sparepart Baru</Button>}
        {active && <PriceListPicker query={query || (swapPart?.part_number ?? '').replace(/HMI$/i, '')} onAdded={addCatalogPart} />}
      </>}
      {tab === 'nonstock' && <>
      <div className="grid min-w-0 gap-2">
        {nsNotice && !nsOpen && <p role="status" className="field-hint">{nsNotice}</p>}
        {!nsOpen && <Button variant="light" className="justify-self-start" onClick={() => openManual('', 'pcs', '1', null)}>Tambah Barang Non-Stok</Button>}
        {nsOpen && <div className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
          <fieldset className="grid min-w-0 gap-2">
            <legend className="text-sm font-semibold">Cara pengadaan</legend>
            <div role="radiogroup" aria-label="Cara pengadaan" className="flex flex-wrap gap-2">
              {([['direct', 'Beli langsung'], ['order', 'Pesan / inden']] as const).map(([value, label]) =>
                <label key={value} className="qs-radio"><input type="radio" name="ns-sourcing" checked={nsSourcing === value}
                  onChange={() => setNsSourcing(value)} />{label}</label>)}
            </div>
            <p className="field-hint">{nsSourcing === 'direct' ? 'Dibeli langsung, misalnya dari toko atau bengkel sebelah.'
              : 'Barang harus dipesan dan ditunggu. PKB berstatus Menunggu sparepart sampai barang datang.'}</p>
          </fieldset>
          {nsReplaces && <p className="field-hint wrap-anywhere">Menggantikan {sparepartTitle(activeParts.find(({ id }) => id === parts.find(({ key }) => key === nsReplaces)?.partId) ?? { name: 'sparepart' })}.</p>}
          <FormField label="Nama barang" required hint="Tulis merek dan kelasnya, misalnya OEM atau KW. Tampil di penawaran.">{(props) =>
            <Input {...props} value={nsLabel} onChange={(event) => setNsLabel(event.target.value)} maxLength={160} />}</FormField>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <FormField label="Satuan" required>{(props) =>
              <Input {...props} value={nsUnit} onChange={(event) => setNsUnit(event.target.value)} maxLength={24} />}</FormField>
            <FormField label="Jumlah" required>{(props) =>
              <StockQuantityInput {...props} label="Jumlah" value={nsQty} positive onValueChange={setNsQty} />}</FormField>
          </div>
          <FormField label="Harga beli per satuan" hint="Modal dari penjual.">{(props) =>
            <RupiahInput {...props} value={nsCost} onValueChange={setNsCost} />}</FormField>
          <FormField label="Harga jual per satuan" required={owner}
            hint={nsMinimum !== null ? `Minimal ${formatRupiahCents(nsMinimum)} (modal × 1,2).`
              : owner ? 'Anda Owner: barang langsung disetujui dengan harga ini.' : 'Tanpa harga beli dan harga jual, barang menunggu harga dari Owner.'}>{(props) =>
            <RupiahInput {...props} value={nsPrice} onValueChange={setNsPrice} />}</FormField>
          {nsNeedsNote && <FormField label="Alasan" required hint="Wajib bila gratis atau di bawah batas.">{(props) =>
            <Input {...props} value={nsNote} onChange={(event) => setNsNote(event.target.value)} maxLength={500} />}</FormField>}
          {moneyPattern.test(nsCost) && moneyPattern.test(nsPrice) && <p className="field-hint" role="status">
            Selisih per satuan {formatRupiahCents(estimateCents(nsPrice) - estimateCents(nsCost))}</p>}
          {(nsSourcing === 'order') && <FormField label="Perkiraan datang">{(props) =>
            <DatePicker {...props} min={purchaseDay.format(new Date())} value={nsEta} onChange={setNsEta} optional />}</FormField>}
          {nsError && <p role="alert" className="field-error wrap-anywhere">{nsError}</p>}
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button disabled={nsCommand.pending} onClick={() => {
              setNsError('')
              const qty = nsQty.replace(',', '.')
              if (!nsLabel.trim() || !nsUnit.trim() || !/^\d{1,10}(?:\.\d{1,3})?$/.test(qty) || Number(qty) <= 0) { setNsError('Isi nama, satuan, dan jumlah barang.'); return }
              if (nsPrice && !moneyPattern.test(nsPrice)) { setNsError('Periksa usulan harga dalam Rupiah.'); return }
              if (nsCost && !moneyPattern.test(nsCost)) { setNsError('Periksa harga beli dalam Rupiah.'); return }
              if (owner && !nsPrice) { setNsError('Isi harga jual per satuan.'); return }
              if (nsBelow && !owner) { setNsError(`Harga jual minimal ${formatRupiahCents(nsMinimum)} (modal × 1,2).`); return }
              if (nsNeedsNote && !nsNote.trim()) { setNsError('Isi alasan harga gratis atau di bawah batas.'); return }
              const data: Record<string, string | null> = { label: nsLabel.trim(), unit: nsUnit.trim(), qty, note: nsNeedsNote ? nsNote.trim() : null }
              if (nsPrice) data.proposed_price = nsPrice
              data.sourcing = nsSourcing
                if (nsCost) data.proposed_cost = nsCost
                if (nsSourcing === 'order' && nsEta) data.eta = nsEta
              void nsCommand.execute(async (signal) => {
                await api.nonStock(context.pkb_id, job.id, undefined, nsKey, 'add', data, signal)
                await reload(signal)
              }, () => {
                setNsOpen(false)
                // Barang yang masih menunggu harga Owner belum bisa menggantikan baris lama.
                if (nsReplaces && nsDirect) { setParts((entries) => entries.filter(({ key }) => key !== nsReplaces)); setSwapKey(null) }
                setNsReplaces(null)
                setNsLabel(''); setNsUnit('pcs'); setNsQty('1'); setNsPrice(''); setNsCost(''); setNsEta(''); setNsNote('')
                setNsNotice(nsDirect ? 'Barang non-stok ditambahkan dan masuk ke penawaran ini.'
                  : 'Barang non-stok diajukan ke Owner. Bisa masuk penawaran setelah harga jual di-ACC.')
              },
                (failure) => setNsError(estimationError(failure)))
            }}>{nsCommand.pending ? 'Menyimpan…' : nsDirect ? 'Simpan Barang' : 'Usulkan ke Owner'}</Button>
            <Button variant="ghost" disabled={nsCommand.pending} onClick={() => { setNsOpen(false); setNsReplaces(null) }}>Batal</Button>
          </div>
        </div>}
      </div>
      {waitingNonStock.length > 0 && <fieldset className="grid min-w-0 gap-1 rounded-lg border border-line p-3">
        <legend className="px-1 font-semibold">Barang Non-Stok Menunggu Harga Owner</legend>
        {waitingNonStock.map((item) => <p key={item.id} className="wrap-anywhere">
          {item.label} · {quantityText(item.qty, item.unit)}
          {item.proposed_price != null && ` · usulan ${estimateMoney(item.proposed_price)}`}
          <span className="block text-sm text-muted">Belum bisa masuk penawaran sampai Owner menetapkan harga jual{owner ? ' (buka Persetujuan atau kartu barang di PKB)' : ''}.</span>
        </p>)}
      </fieldset>}
      {nonStock.length > 0 && <fieldset className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
        <legend className="px-1 font-semibold">Barang Non-Stok</legend>
        {nonStock.map((item) => <label key={item.id} className="flex min-h-11 min-w-0 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={quotedNonStock.includes(item)}
            disabled={item.state === 'purchased' || item.state === 'installed'} onChange={(event) => toggleNonStock(item.id, event.target.checked)} />
          <span className="wrap-anywhere">{item.label} · {quantityText(item.qty, item.unit)} × {estimateMoney(item.selling_price!)}</span>
        </label>)}
      </fieldset>}
      </>}
    </div>
  </>
}

/** Ada barang non-stok yang sudah di-ACC Owner tetapi belum tercantum di versi penawaran terbaru. */
function priceGap(unit: string, current: string) {
  const gap = estimateCents(unit) - estimateCents(current)
  return gap === 0n ? 'Harga sama' : gap < 0n ? `Lebih murah ${formatRupiahCents(-gap)}` : `Lebih mahal ${formatRupiahCents(gap)}`
}

function hasUnquotedNonStock(job: EstimateJob) {
  return (job.non_stock_items ?? []).some((item) => item.state === 'authorized' && item.selling_price !== null &&
    !job.quotes[0]?.lines.some((line) => line.kind === 'non_stock' && line.reference_id === item.id))
}

export function QuoteForm({ api, context: opened, job: openedJob, canDecide, pkbNumber, vehicleLabel, onClose, onSaved, onChanged }: OperationProps & {
  api: EstimateApi; context: EstimateContext; job: EstimateJob; canDecide: boolean; pkbNumber: string; vehicleLabel?: string; onChanged: () => void
}) {
  const [context, setContext] = useState(opened)
  const job = context.jobs.find(({ id }) => id === openedJob.id) ?? openedJob
  const changed = useRef<(() => void) | null>(null)
  const reload = async (signal: AbortSignal) => {
    changed.current = onChanged
    setContext(await api.load(context.pkb_id, signal))
  }
  // Halaman PKB baru dimuat ulang setelah form ditutup lewat cara apa pun, karena memuatnya sekarang akan menutup draf.
  useEffect(() => () => changed.current?.(), [])
  const { api: inventory } = useInventory()
  const { api: serviceCatalog } = useServicePricelist()
  const planApi = useWorkshopPlanApi()
  const fetchCatalog = useCallback((signal: AbortSignal) => Promise.all([
    Promise.all([serviceCatalog.list(signal), serviceCatalog.listPkb(context.pkb_id, signal)]).then((lists) => lists.flat()),
    inventory.listParts(signal),
    // Isian awal hanya pelengkap: bila rencana gagal dimuat, penawaran tetap bisa disusun manual.
    planApi ? planApi.list(context.pkb_id, signal).catch(() => [] as WorkshopPlan[]) : Promise.resolve([] as WorkshopPlan[]),
  ] as const), [inventory, serviceCatalog, context.pkb_id, planApi])
  const catalog = useRead(fetchCatalog)
  const eligible = context.jobs.filter((entry) => entry.status !== 'completed' && !entry.legacy_quote)
  const list = eligible.some(({ id }) => id === job.id) ? eligible : [job, ...eligible]
  const [included, setIncluded] = useState(() => new Set(list.filter((entry) => entry.id === job.id || entry.quotes.length === 0).map(({ id }) => id)))
  const [channel, setChannel] = useState('')
  const [verbalOn, setVerbalOn] = useState(false)
  const [approver, setApprover] = useState('')
  const [activeId, setActiveId] = useState(job.id)
  const [tab, setTab] = useState<'service' | 'part' | 'nonstock'>('service')
  const [query, setQuery] = useState('')
  const [slots, setSlots] = useState<Record<string, HTMLElement | null>>({})
  const slotRefs = useRef(new Map<string, (element: HTMLElement | null) => void>())
  const slotRef = (id: string) => {
    let ref = slotRefs.current.get(id)
    if (!ref) {
      ref = (element) => setSlots((current) => current[id] === element ? current : { ...current, [id]: element })
      slotRefs.current.set(id, ref)
    }
    return ref
  }
  const toggle = (id: string, on: boolean) => setIncluded((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next })
  const [jobLines, setJobLines] = useState<Record<string, EditorLine[]>>({})
  const onLines = useCallback((jobId: string, lines: EditorLine[]) => {
    setJobLines((current) => ({ ...current, [jobId]: lines }))
  }, [])
  const collectors = useRef(new Map<string, QuoteCollector>())
  const keys = useRef(new Map<string, string>())
  const saved = useRef(new Set<string>())
  // Owner (atau Admin saat ACC Owner dilewati) menyusun penawaran sendiri: diskon diisi di sini dan penawaran langsung disetujui tanpa tahap ACC Owner.
  const ownerDirect = canDecide
  // Tambahan lisan hanya untuk pekerjaan baru di PKB yang sudah punya pekerjaan disetujui (aturan yang sama ditegakkan server).
  const verbalAllowed = context.jobs.some((entry) => entry.quotes[0]?.lines.some(({ decision }) => decision?.outcome === 'approved')) &&
    list.every((entry) => !included.has(entry.id) || entry.quotes.length === 0)
  const verbal = verbalAllowed && verbalOn
  const discountLines = list.flatMap((entry) => included.has(entry.id) && !saved.current.has(entry.id) ? jobLines[entry.id] ?? [] : [])
  const estimateTotal = discountLines.reduce((sum, line) => sum + line.amount, 0n)
  const discount = useDiscountDraft(estimateTotal, discountLines)
  const issued = useRef(new Map<string, string>())
  const reviewKey = useRef(crypto.randomUUID())
  const message = useRef('')
  const register = useCallback((id: string, collector: QuoteCollector | null) => {
    if (collector) collectors.current.set(id, collector)
    else collectors.current.delete(id)
  }, [])
  // Barang yang baru dimasukkan dari Daftar Harga ditambahkan tanpa memuat ulang katalog, supaya draf tidak hilang.
  const [newParts, setNewParts] = useState<Sparepart[]>([])
  const [newServices, setNewServices] = useState<ServiceSummary[]>([])
  const loaded = catalog.result.status === 'ready' ? catalog.result.data : null
  const catalogData = useMemo<QuoteCatalog | null>(() => loaded && [
    [...loaded[0].filter(({ id }) => !newServices.some((item) => item.id === id)), ...newServices],
    [...loaded[1], ...newParts], loaded[2]], [loaded, newParts, newServices])
  const multiple = list.length > 1
  const decideKey = useRef(crypto.randomUUID())
  /** Petakan kunci baris form ke id baris penawaran yang baru terbit, lalu setujui pengajuan Owner sendiri. */
  const approveOwn = async (reviewId: string, signal: AbortSignal) => {
    const fresh = await api.load(context.pkb_id, signal)
    const estimateIds = new Set(issued.current.values())
    const ids = new Map<string, string>(fresh.jobs.flatMap((entry) => entry.quotes.filter(({ id }) => estimateIds.has(id))
      .flatMap((quote) => quote.lines.map((line) => [`${entry.id}|${line.kind}|${line.reference_id}`, line.id] as const))))
    const payload = discount.payload()
    const lineDiscounts = payload.lineDiscounts.flatMap(({ line_id, amount }) => {
      const id = ids.get(line_id)
      if (!id) throw new Error('Baris penawaran berubah sebelum diskon diterapkan.')
      return [{ line_id: id, amount }]
    })
    await api.decideReview(context.pkb_id, reviewId, decideKey.current, { outcome: 'approved', lineDiscounts,
      discountType: payload.discountType, discountValue: payload.discountValue, laborFlat: payload.laborFlat, note: null, estimateIds: [...estimateIds] }, signal)
  }
  const revising = job.quotes.length > 0

  return <OperationForm title={revising ? 'Revisi Penawaran' : 'Buat Penawaran'} submit={verbal ? 'Simpan Tambahan' : 'Catat Penawaran Disampaikan'}
    notice={() => message.current || 'Versi penawaran tersimpan. Catat keputusan pelanggan per item.'}
    ready={catalog.result.status === 'ready'} onClose={onClose} onSaved={onSaved} page={{
      heading: <>
        <p className="subheading wrap-anywhere">{[pkbNumber, vehicleLabel].filter(Boolean).join(' · ')}</p>
        <p className="field-hint">Satu penawaran untuk seluruh pekerjaan di PKB ini. Pilih pekerjaan, lalu tambahkan jasa dan sparepart yang perlu.</p>
      </>,
      aside: <>
        {catalogData && ownerDirect && !verbal && discountLines.length > 0 && <section className="qs-owner" aria-label="Diskon penawaran">
          <h3>Diskon</h3>
          <p className="field-hint -mt-4">Penawaran langsung disetujui dan siap dikirim ke pelanggan.</p>
          <DiscountFields draft={discount} lines={discountLines} name="quote-discount-kind" lineDiscounts />
        </section>}
        <h3 className="font-semibold">Penawaran untuk pelanggan</h3>
        <article className="qb-quote-paper" aria-label="Pratinjau penawaran">
          <header>
            <div><strong>Diant Jaya Motor</strong><br /><span className="qb-hint">Estimasi biaya servis</span></div>
            <div className="text-end"><strong>{pkbNumber}</strong><br /><span className="qb-hint">{formatWorkshopTimestamp(new Date().toISOString())}</span></div>
          </header>
          {vehicleLabel && <p className="hint wrap-anywhere">{vehicleLabel}</p>}
          {list.map((entry) => {
            const on = included.has(entry.id) && !saved.current.has(entry.id)
            return <div key={entry.id} className="grid min-w-0 gap-1">
              <label className="flex min-h-9 min-w-0 items-center gap-2">
                <input type="checkbox" className="size-5 shrink-0 accent-action" checked={on} aria-label={'Ikutkan ' + entry.description}
                  onChange={(event) => toggle(entry.id, event.target.checked)} />
                <strong className="min-w-0 wrap-anywhere">{entry.description}</strong>
                {entry.quotes.length > 0 && <span className="qb-hint">· sudah ada v{entry.quotes[0]!.version}, dicentang = revisi{hasUnquotedNonStock(entry) && ' · ada barang non-stok baru yang belum masuk'}</span>}
              </label>
              <div ref={slotRef(entry.id)} />
            </div>
          })}
          {ownerDirect && !verbal && discountLines.length > 0
            ? <BillTotals subtotal={estimateTotal} total="Total estimasi" draft={discount} />
            : <p className="qb-quote-total" role="status">
              <strong>Total estimasi</strong>
              <span className="qb-money">{formatRupiahCents(estimateTotal)}</span>
            </p>}
        </article>
        {catalogData && <>
          {verbalAllowed && <label className="flex min-h-11 min-w-0 items-center gap-3">
            <input type="checkbox" className="size-5 shrink-0 accent-action" checked={verbalOn} onChange={(event) => setVerbalOn(event.target.checked)} />
            <span className="min-w-0 wrap-anywhere">Pelanggan sudah setuju lisan
              <span className="block text-sm text-muted">Langsung bisa dikerjakan. Jam dan nama Anda ikut tercatat.</span></span>
          </label>}
          {verbal && <FormField label="Nama yang menyetujui" required>{(props) =>
            <Input {...props} value={approver} onChange={(event) => setApprover(event.target.value)} maxLength={120} autoComplete="off" />}</FormField>}
          <ChannelField value={channel} onChange={setChannel} label={verbal ? 'Disetujui lewat' : 'Kanal penyampaian'} />
        </>}
      </>,
    }} save={async (values, _key, signal) => {
      const picked = list.filter(({ id }) => included.has(id) && !saved.current.has(id))
      if (!picked.length) throw new Error('Pilih minimal satu pekerjaan untuk ditawarkan.')
      if (!channel) {
        throw new Error(verbal ? 'Pilih lewat apa pelanggan menyetujui.' : 'Pilih kanal dan catat saat penawaran sudah disampaikan.')
      }
      if (verbal && approver.trim().length < 2) throw new Error('Isi nama yang menyetujui.')
      const drafts = picked.map((entry) => {
        const collect = collectors.current.get(entry.id)
        if (!collect) throw new Error('Form pekerjaan belum siap. Coba lagi.')
        try { return { entry, draft: collect(values) } } catch (failure) {
          throw multiple && failure instanceof Error ? new Error(`${entry.description}: ${failure.message}`) : failure
        }
      })
      if (ownerDirect && !verbal && discount.result.error) throw new Error(discount.result.error)
      const done: string[] = []
      let failed = ''
      for (const { entry, draft } of drafts) {
        if (!keys.current.has(entry.id)) keys.current.set(entry.id, crypto.randomUUID())
        try {
          issued.current.set(entry.id, await (verbal
            ? api.issueVerbal(context.pkb_id, entry, keys.current.get(entry.id)!, { channel, approver: approver.trim(), ...draft }, signal)
            : api.issueEstimate(context.pkb_id, entry, keys.current.get(entry.id)!, { channel, ...draft }, signal)))
          saved.current.add(entry.id)
          done.push(entry.description)
        } catch (failure) {
          if (!done.length && !issued.current.size) throw failure
          failed = `Gagal untuk ${entry.description}: ${estimationError(failure)} Buka Buat Penawaran lagi untuk sisanya.`
          break
        }
      }
      if (verbal) {
        message.current = `Tambahan disetujui lisan oleh ${approver.trim()} dan bisa langsung dikerjakan.${failed ? ' ' + failed : ''}`
        return ''
      }
      if (issued.current.size) {
        try {
          const reviewId = await api.submitReview(context.pkb_id, reviewKey.current, [...issued.current.values()], signal)
          message.current = 'Penawaran diajukan ke Owner untuk disetujui.'
          if (ownerDirect) {
            try {
              await approveOwn(reviewId, signal)
              message.current = 'Penawaran disetujui dan siap dikirim ke pelanggan.'
            } catch (failure) {
              message.current = `Penawaran tersimpan, tetapi persetujuan otomatis gagal: ${estimationError(failure)} Setujui dari bagian Penawaran.`
            }
          }
        } catch (failure) {
          message.current = `Penawaran tersimpan tetapi belum diajukan ke Owner: ${estimationError(failure)} Gunakan tombol Ajukan ke Owner.`
        }
        if (failed) message.current += ` ${failed}`
        return ''
      }
      message.current = failed ? `Penawaran tersimpan untuk: ${done.join(', ')}. ${failed}`
        : multiple && done.length > 1 ? `Penawaran untuk ${done.length} pekerjaan tersimpan. Catat keputusan pelanggan per item.` : ''
      return ''
    }}>
    {catalog.result.status === 'loading' && <LoadingState label="Memuat jasa dan sparepart…" />}
    {catalog.result.status === 'error' && <ErrorState title="Master Data gagal dimuat" description={catalog.result.description} onRetry={catalog.retry} />}
    {catalogData && <section className="card grid min-w-0 gap-3 p-4" aria-label="Pilih item penawaran">
      <div className="grid min-w-0 gap-2">
        <span className="qb-label">Tambah ke pekerjaan</span>
        <div className="qb-tabs" role="group" aria-label="Pekerjaan">
          {list.map((entry) => <button key={entry.id} type="button" className="qb-tab" aria-pressed={entry.id === activeId}
            onClick={() => setActiveId(entry.id)}>{entry.description}</button>)}
        </div>
      </div>
      <div className="qb-seg-tabs" role="tablist" aria-label="Jenis item">
        {([['service', 'Jasa'], ['part', 'Sparepart'], ['nonstock', 'Non-stok']] as const).map(([key, text]) =>
          <button key={key} role="tab" type="button" aria-selected={tab === key} onClick={() => setTab(key)}>{text}</button>)}
      </div>
      {tab !== 'nonstock' && <div className="qb-search"><Search aria-hidden="true" size={18} />
        <input type="search" className="field-control qb-search-input" aria-label="Cari" placeholder={tab === 'service' ? 'Cari jasa…' : 'Cari part number, nama, merek…'}
          value={query} onChange={(event) => setQuery(event.target.value)} /></div>}
      {list.map((entry) => <QuoteJobSection key={entry.id} api={api} context={context} job={entry} pkbNumber={pkbNumber}
        onGo={(next) => { setActiveId(entry.id); setTab(next); setQuery('') }} onCatalogPart={(part) => setNewParts((current) => [...current, part])}
        onManualService={(saved) => setNewServices((current) => [...current.filter(({ id }) => id !== saved.id), saved])} catalog={catalogData}
        register={register} reload={reload} onLines={onLines} active={entry.id === activeId} tab={tab} query={query}
        slot={slots[entry.id] ?? null} included={included.has(entry.id) && !saved.current.has(entry.id)} showSubtotal={included.size > 1} />)}
    </section>}
  </OperationForm>
}

export const nonStockActions = {
  add: 'Tambah Barang Non-Stok', authorize: 'ACC Harga Jual', order: 'Catat Sudah Dipesan', adjust_budget: 'Ubah Batas Anggaran', adjust_price: 'Ubah Harga Jual', adjust_cost: 'Koreksi Harga Beli', buy: 'Catat Pembelian Non-Stok',
  install: 'Catat Pemasangan', cancel: 'Batalkan Barang Non-Stok', return: 'Catat Retur ke Penjual',
} satisfies Record<NonStockAction, string>

const moneyPattern = /^\d{1,16}(?:\.\d{1,2})?$/
function belowMinimum(price: string, cost: string | null | undefined) {
  const minimum = minimumSellingCents(cost)
  return minimum !== null && moneyPattern.test(price) && estimateCents(price) < minimum
}
const purchaseDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', dateStyle: 'short' })

export function NonStockForm({ api, pkbId, job, item, action, onClose, onSaved }: OperationProps & {
  api: EstimateApi; pkbId: string; job: EstimateJob; item?: NonStockItem; action: NonStockAction
}) {
  const owner = useCurrentStaff()?.role === 'owner'
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState(action === 'authorize' ? item?.proposed_price ?? '' : action === 'adjust_price' ? item?.selling_price ?? '' : '')
  const [proposed, setProposed] = useState('')
  const [proposedCost, setProposedCost] = useState('')
  const [sourcing, setSourcing] = useState<'direct' | 'order'>('direct')
  const [budget, setBudget] = useState(item?.budget ?? '')
  const [cost, setCost] = useState(action === 'adjust_cost' ? item?.unit_cost ?? '' : action === 'buy' ? item?.proposed_cost ?? '' : '')
  const [refund, setRefund] = useState('')
  const [install, setInstall] = useState(job.status === 'in_progress')
  const title = nonStockActions[action]
  const today = purchaseDay.format(new Date())
  const reasonRequired = action === 'adjust_budget' || action === 'adjust_price' || action === 'adjust_cost' || action === 'cancel' || action === 'return' ||
    ((action === 'authorize' || (owner && action === 'add')) && price !== '' && Number(action === 'add' ? proposed : price) === 0) ||
    (action === 'authorize' && belowMinimum(price, item?.proposed_cost))
  const margin = (sell: string, buy: string | null | undefined) => {
    if (!buy || !moneyPattern.test(sell) || !moneyPattern.test(buy)) return null
    return estimateCents(sell) - estimateCents(buy)
  }
  const addMargin = margin(proposed, proposedCost)
  const authorizeMargin = action === 'authorize' ? margin(price, item?.proposed_cost) : null
  return <OperationForm title={title} submit="Simpan" notice={(action === 'add') && owner ? 'Barang non-stok ditambahkan dan langsung disetujui.'
    : action === 'add' ? 'Barang non-stok diajukan ke Owner.' : 'Barang non-stok diperbarui.'} onClose={onClose} onSaved={onSaved}
    save={(values, key, signal) => {
      const note = field(values, 'note') || null
      function money(value: string) {
        if (!moneyPattern.test(value)) throw new Error('Periksa nominal dalam Rupiah.')
        return value
      }
      const data: Record<string, string | boolean | null> = { note }
      if (action === 'add') Object.assign(data, { label: field(values, 'label'), unit: field(values, 'unit'), qty: qty.replace(',', '.'),
        ...(proposed ? { proposed_price: money(proposed) } : {}),
        ...({ sourcing, ...(proposedCost ? { proposed_cost: money(proposedCost) } : {}),
          ...(sourcing === 'order' && field(values, 'eta') ? { eta: field(values, 'eta') } : {}) }) })
      if ((action === 'add') && owner && !proposed) throw new Error('Isi harga jual per satuan.')
      if (action === 'authorize') Object.assign(data, { selling_price: money(price) })
      if (action === 'adjust_budget') Object.assign(data, { budget: money(budget) })
      if (action === 'adjust_price') Object.assign(data, { selling_price: money(price) })
      if (action === 'adjust_cost') Object.assign(data, { unit_cost: money(cost) })
      if (action === 'order') Object.assign(data, { seller: field(values, 'seller') || null, eta: field(values, 'eta') || null })
      if (action === 'buy') Object.assign(data, { unit_cost: money(cost), seller: field(values, 'seller'),
        date: field(values, 'date'), reference: field(values, 'reference') || null, ...(install ? { install: true } : {}) })
      if (action === 'return') Object.assign(data, { refund: money(refund) })
      return api.nonStock(pkbId, job.id, item, key, action, data, signal)
    }}>
    {item && <p className="font-semibold wrap-anywhere">{item.label} · {quantityText(item.qty, item.unit)}</p>}
    {action === 'add' && <>
      <fieldset className="grid min-w-0 gap-2">
        <legend className="text-sm font-semibold">Cara pengadaan</legend>
        <div role="radiogroup" aria-label="Cara pengadaan" className="flex flex-wrap gap-2">
          {([['direct', 'Beli langsung'], ['order', 'Pesan / inden']] as const).map(([value, label]) =>
            <label key={value} className="qs-radio"><input type="radio" name="sourcing" checked={sourcing === value}
              onChange={() => setSourcing(value)} />{label}</label>)}
        </div>
        <p className="field-hint">{sourcing === 'direct' ? 'Dibeli hari ini, misalnya dari toko atau bengkel sebelah.'
          : 'Barang harus dipesan dan ditunggu. PKB berstatus Menunggu sparepart sampai barang datang.'}</p>
      </fieldset>
      <FormField label="Nama barang" required>{(props) => <Input {...props} name="label" maxLength={160} required />}</FormField>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <QuantityField label="Jumlah" value={qty} onChange={setQty} />
        <FormField label="Satuan" required>{(props) => <Input {...props} name="unit" maxLength={24} required defaultValue="pcs" />}</FormField>
      </div>
      <FormField label="Harga beli per satuan" hint="Perkiraan modal dari penjual.">{(props) =>
        <RupiahInput {...props} value={proposedCost} onValueChange={setProposedCost} />}</FormField>
      <FormField label={(owner ? 'Harga jual per satuan' : 'Usulan harga jual per satuan')}
        required={owner} hint={owner ? 'Anda Owner: barang langsung disetujui dengan harga ini.' : 'Owner yang memutuskan harga akhirnya.'}>{(props) =>
        <RupiahInput {...props} value={proposed} onValueChange={setProposed} required={owner} />}</FormField>
      {addMargin !== null && <p className="field-hint" role="status">Selisih per satuan {formatRupiahCents(addMargin)}</p>}
      {(sourcing === 'order') && <FormField label="Perkiraan datang">{(props) =>
        <DatePicker {...props} name="eta" min={today} optional />}</FormField>}
    </>}
    {action === 'authorize' && <>
      {(item?.proposed_cost != null || item?.sourcing) && <p className="field-hint wrap-anywhere">
        {[item?.sourcing === 'order' ? 'Pesan / inden' : 'Beli langsung', item?.proposed_cost != null ? `Harga beli ${estimateMoney(item.proposed_cost)} / ${item.unit}` : null,
          item?.eta ? `Perkiraan datang ${item.eta.split('-').reverse().join('/')}` : null].filter(Boolean).join(' · ')}</p>}
      <NonStockMoney label="Harga jual per satuan" value={price} change={setPrice} />
      {authorizeMargin !== null && <p className="field-hint" role="status">Selisih per satuan {formatRupiahCents(authorizeMargin)}{belowMinimum(price, item?.proposed_cost) && ' · di bawah modal × 1,2, isi alasan'}</p>}
    </>}
    {action === 'adjust_price' && <NonStockMoney label="Harga jual per satuan" value={price} change={setPrice} />}
    {action === 'adjust_cost' && <NonStockMoney label="Harga beli per satuan" value={cost} change={setCost} />}
    {action === 'adjust_budget' && <NonStockMoney label="Batas anggaran pembelian" value={budget} change={setBudget} />}
    {action === 'order' && <>
      <FormField label="Dipesan ke" hint="Nama toko atau penjual (opsional).">{(props) => <Input {...props} name="seller" maxLength={160} />}</FormField>
      <FormField label="Perkiraan datang">{(props) => <DatePicker {...props} name="eta" min={today} defaultValue={item?.eta ?? undefined} optional />}</FormField>
      <p className="field-hint">Setelah disimpan, PKB berstatus Menunggu sparepart sampai barang dicatat datang.</p>
    </>}
    {action === 'buy' && <>
      <FormField label="Nama penjual" required>{(props) => <Input {...props} name="seller" maxLength={160} required defaultValue={item?.seller ?? undefined} />}</FormField>
      <FormField label="Tanggal pembelian" required>{(props) => <DatePicker {...props} name="date" defaultValue={today} max={today} />}</FormField>
      <FormField label="Nomor nota">{(props) => <Input {...props} name="reference" maxLength={100} />}</FormField>
      <NonStockMoney label="Harga beli per satuan" value={cost} change={setCost} />
      {(job.status === 'in_progress') && <label className="flex min-h-11 min-w-0 items-center gap-2">
        <input type="checkbox" className="size-5 shrink-0 accent-action" checked={install} onChange={(event) => setInstall(event.target.checked)} />
        Barang sudah dipasang</label>}
    </>}
    {action === 'return' && <NonStockMoney label="Dana dikembalikan penjual" value={refund} change={setRefund} />}
    {action === 'install' && <p className="field-hint">Simpan setelah seluruh jumlah di atas terpasang.</p>}
    {action === 'return' && <p className="field-hint">Simpan setelah seluruh jumlah di atas diterima kembali oleh penjual.</p>}
    <FormField label={reasonRequired ? 'Alasan' : 'Catatan'} required={reasonRequired}>{(props) =>
      <textarea {...props} name="note" className="field-control" maxLength={500} rows={2} required={reasonRequired} />}</FormField>
  </OperationForm>
}

function NonStockMoney({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <FormField label={label} required>{(props) => <RupiahInput {...props} value={value} onValueChange={change} required />}</FormField>
}

function QuoteAlternatives({ api, sku, configuration }: { api: ConfigurationApi; sku: string; configuration: string }) {
  const reader = useCallback((signal: AbortSignal) => api.alternatives(sku, configuration, signal), [api, sku, configuration])
  const read = useRead(reader)
  if (read.result.status === 'error') return <Button variant="text" onClick={read.retry}>Muat ulang alternatif</Button>
  if (read.result.status !== 'ready' || !read.result.data.length) return null
  return <div className="grid min-w-0 gap-1">
    <p className="field-hint">Alternatif terverifikasi</p>
    <ul className="grid min-w-0 gap-1">{read.result.data.map((item) =>
      <li key={item.id} className="text-sm wrap-anywhere">{item.sku} · {sparepartTitle(item)}</li>)}</ul>
  </div>
}

/** Penghitung jumlah ringkas: tombol kurang, isian angka, tombol tambah, dan jumlah harga baris. */
function QuoteStepper({ label, value, onChange, whole, amount }: {
  label: string; value: string; onChange: (value: string) => void; whole?: boolean; amount: string
}) {
  const millis = value ? stockMillis(value) : 0n
  const step = (up: boolean) => {
    const next = up ? millis + 1000n : millis > 1000n ? millis - 1000n : millis
    onChange(stockAmount(next > 0n ? next : 1000n, false))
  }
  const draft = whole ? /^\d{0,13}$/ : /^\d{0,13}([.,]\d{0,3})?$/
  return <div className="qb-stepper-row">
    <span className="qb-stepper">
      <button type="button" aria-label={'Kurangi ' + label.toLowerCase()} disabled={millis <= 1000n} onClick={() => step(false)}><Minus size={14} aria-hidden="true" /></button>
      <input aria-label={label} inputMode={whole ? 'numeric' : 'decimal'} value={whole ? value.replace(/([.,])0+$/, '') : value}
        onChange={(event) => { const next = event.currentTarget.value; if (draft.test(next)) onChange(next) }} />
      <button type="button" aria-label={'Tambah ' + label.toLowerCase()} onClick={() => step(true)}><Plus size={14} aria-hidden="true" /></button>
    </span>
    <span className="qb-money">{amount}</span>
  </div>
}

function QuantityField({ label, value, onChange, whole }: { label: string; value: string; onChange: (value: string) => void; whole?: boolean }) {
  return <FormField label={label} required>{(props) =>
    <StockQuantityInput {...props} name="quantity" label={label} whole={whole} value={whole ? value.replace(/([.,])0+$/, '') : value}
      onValueChange={onChange} positive required />
  }</FormField>
}

export type PendingQuote = { job: EstimateJob; quote: Quote }

/** Satu popup untuk semua item penawaran yang belum diputuskan: centang = Disetujui, tanpa centang = Ditolak. */
export function DecisionForm({ api, pkbId, pending, reviews, onClose, onSaved }: OperationProps & {
  api: EstimateApi; pkbId: string; pending: PendingQuote[]; reviews: readonly QuoteReview[]
}) {
  const entries = pending.flatMap(({ job, quote }) => quote.lines.filter((line) => !line.decision)
    .map((line) => ({ job, quote, line })))
  const [approved, setApproved] = useState<Record<string, boolean>>(() => Object.fromEntries(entries.map(({ line }) => [line.id, true])))
  const [channel, setChannel] = useState('')
  const [keys] = useState(() => new Map(entries.map(({ line }) => [line.id, crypto.randomUUID()])))
  const saved = useRef(new Set<string>())
  const accepted = entries.filter(({ line }) => approved[line.id])
  const kept = pending.flatMap(({ quote }) => quote.lines
    .filter((line) => line.decision ? line.decision.outcome === 'approved' : approved[line.id])
    .map((line) => ({ id: line.id, quoteId: quote.id, amount: estimateCents(line.amount) })))
  const discount = quoteDiscount(kept, reviews)
  const discountTotal = discount.item + discount.order
  const total = kept.reduce((sum, { amount }) => sum + amount, 0n) - discountTotal
  const setAll = (value: boolean) => setApproved(Object.fromEntries(entries.map(({ line }) => [line.id, value])))
  return <OperationForm title="Catat Keputusan Pelanggan" submit={`Simpan ${entries.length} Keputusan`}
    notice={() => accepted.length === entries.length ? 'Keputusan pelanggan tercatat. Pekerjaan dapat dikerjakan.' : 'Keputusan pelanggan tercatat. Item yang ditolak tidak dikerjakan dan tidak ditagihkan.'} ready={entries.length > 0} onClose={onClose} onSaved={onSaved}
    save={async (values, _key, signal) => {
      const at = field(values, 'confirmedAt')
      if (!channel || !at) throw new Error('Isi kanal dan waktu konfirmasi.')
      const sentLatest = Math.max(...pending.map(({ quote }) => Date.parse(quote.sent_at)))
      let confirmed = new Date(at + '+07:00')
      // Pemilih waktu berpresisi menit: menit yang sama dengan pengiriman penawaran dianggap tepat setelahnya.
      if (confirmed.getTime() < sentLatest && sentLatest - confirmed.getTime() < 60_000) confirmed = new Date(sentLatest)
      if (!Number.isFinite(confirmed.getTime()) || confirmed.getTime() < sentLatest || confirmed.getTime() > Date.now()) {
        throw new Error('Waktu konfirmasi harus setelah penawaran disampaikan dan tidak melebihi waktu sekarang.')
      }
      const evidence = field(values, 'evidence') || null
      for (const { line } of entries) {
        if (saved.current.has(line.id)) continue
        try {
          await api.decide(pkbId, line.id, keys.get(line.id)!, { outcome: approved[line.id] ? 'approved' : 'rejected',
            channel, at: confirmed.toISOString(), evidence }, signal)
          saved.current.add(line.id)
        } catch (failure) {
          if (saved.current.size === 0) throw failure
          throw new Error(`${saved.current.size} dari ${entries.length} item sudah tersimpan. ${estimationError(failure)}`)
        }
      }
      return 'ok'
    }}>
    <p className="field-hint">Centang item yang disetujui pelanggan. Item tanpa centang dicatat ditolak.</p>
    <div className="flex min-w-0 flex-wrap gap-2">
      <Button variant="light" onClick={() => setAll(true)}>Setujui Semua</Button>
      <Button variant="light" onClick={() => setAll(false)}>Tolak Semua</Button>
    </div>
    <ul className="grid min-w-0 gap-2" aria-label="Item menunggu keputusan">
      {pending.map(({ job, quote }) => <li key={quote.id} className="grid min-w-0 gap-1">
        <p className="font-semibold wrap-anywhere">{job.description}</p>
        <ul className="grid min-w-0 gap-1">
          {quote.lines.filter((line) => !line.decision).map((line) => <li key={line.id}>
            <label className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg border border-line px-2">
              <input type="checkbox" className="size-5 shrink-0 accent-action" checked={approved[line.id] ?? false}
                onChange={(event) => setApproved((current) => ({ ...current, [line.id]: event.target.checked }))} />
              <span className="min-w-0 grow wrap-anywhere">{line.label}
                <span className="block text-sm text-muted">{quantityText(line.qty, line.unit)} · {estimateMoney(line.amount)}</span></span>
              <span className={approved[line.id] ? 'text-sm font-semibold text-green-700' : 'text-sm font-semibold text-red-700'}>
                {approved[line.id] ? 'Disetujui' : 'Ditolak'}</span>
            </label>
          </li>)}
        </ul>
      </li>)}
    </ul>
    <p className="font-semibold" role="status">{accepted.length} disetujui · {entries.length - accepted.length} ditolak · Total disetujui {formatRupiahCents(total)}{discountTotal > 0n && ` (setelah diskon ${formatRupiahCents(discountTotal)})`}</p>
    <p className="field-hint">{entries.length > 0 && accepted.length === entries.length
      ? 'Semua disetujui: pekerjaan langsung dapat dikerjakan.'
      : 'Item yang ditolak tidak dikerjakan dan tidak ditagihkan. Revisi penawaran hanya bila harga atau isi item berubah.'}</p>
    <ChannelField value={channel} onChange={setChannel} label="Kanal konfirmasi" />
    <FormField label="Waktu konfirmasi (WIB)" required>{(props) =>
      <DateTimePicker {...props} name="confirmedAt" timeZone={workshopTimeZone} />}</FormField>
    <FormField label="Rujukan bukti" hint="Opsional. Misalnya rujukan pesan WhatsApp atau catatan telepon.">{(props) =>
      <Input {...props} name="evidence" maxLength={1000} />}</FormField>
  </OperationForm>
}

export type StockSelection = { action: 'issue'; line: QuotedLine; job: EstimateJob } | { action: 'return'; issue: Issue; job: EstimateJob }

export function PkbStockForm({ api, pkb, selection, onClose, onSaved }: OperationProps & {
  api: EstimateApi; pkb: PkbDetail; selection: StockSelection
}) {
  const [quantity, setQuantity] = useState('')
  const returning = selection.action === 'return'
  const original = returning ? selection.issue : null
  const part = returning ? selection.issue : selection.line
  const stock = selection.action === 'issue' ? selection.line.stock : null
  const needsFitment = (selection.action === 'issue') && selection.line.requires_issue_fitment
  const limit = original?.returnable ?? stock?.remaining ?? '0'
  const label = returning ? 'Jumlah dikembalikan' : 'Jumlah dikeluarkan'
  const revision = original?.stock_revision ?? stock?.revision
  return <OperationForm title={returning ? 'Retur Sparepart PKB' : 'Keluarkan Sparepart'} submit={returning ? 'Catat Retur Aktual' : 'Konfirmasi Barang Keluar'}
    notice={returning ? 'Retur aktual dan mutasi masuk tercatat.' : 'Barang keluar dan mutasi stok tercatat.'}
    ready={revision !== undefined} onClose={onClose} onSaved={onSaved} save={(values, key, signal) => {
      if (!revision || !quantity || stockMillis(quantity) <= 0n || stockMillis(quantity) > stockMillis(limit)) {
        throw new Error('Jumlah aktual harus positif dan tidak melebihi sisa.')
      }
      if (stock && stockMillis(quantity) > stockMillis(stock.available)) throw new Error('Stok tersedia tidak mencukupi.')
      if (needsFitment && !values.has('issueFitment')) throw new Error('Konfirmasi kecocokan SKU sebelum barang keluar.')
      const note = field(values, 'note') || null
      if (returning && (!note || !values.has('accepted'))) throw new Error('Konfirmasi sparepart sudah diterima dan catat kondisi barang.')
      return api.post(pkb.id, returning ? selection.issue.line_id : selection.line.id, key, {
        quantity: quantity.replace(',', '.'), revision, note, originalId: original?.id ?? null, fitmentConfirmed: Boolean(needsFitment),
      }, signal)
    }}>
    <dl className="management-details">
      <div><dt>PKB dan kendaraan</dt><dd>{[pkb.number, pkb.vehicle, pkb.plate].filter(Boolean).join(' · ')}</dd></div>
      <div><dt>Pekerjaan</dt><dd>{selection.job.description}</dd></div>
      <div><dt>SKU</dt><dd>{[part.sku, part.label,
        ...(!returning ? [selection.line.brand, selection.line.part_number] : [])].filter(Boolean).join(' · ')}</dd></div>
      {!returning && <div><dt>Mekanik</dt><dd>{selection.job.mechanics.map(({ name }) => name).join(', ') || 'Belum ditugaskan'}</dd></div>}
      {stock && <>
        <div><dt>Rak utama</dt><dd>{stock.rack || 'Belum ditetapkan'}</dd></div>
        <div><dt>Stok fisik</dt><dd>{quantityText(stock.physical, part.unit)}</dd></div>
        <div><dt>Stok tersedia</dt><dd>{quantityText(stock.available, part.unit)}</dd></div>
        <div><dt>Jumlah disetujui</dt><dd>{quantityText(part.qty, part.unit)}</dd></div>
      </>}
      {original && <div><dt>Pengeluaran asal</dt><dd>{formatWorkshopTimestamp(original.at)} · {quantityText(original.qty, original.unit)}</dd></div>}
      <div><dt>{returning ? 'Sisa yang boleh dikembalikan' : 'Sisa yang boleh dikeluarkan'}</dt><dd>{quantityText(limit, part.unit)}</dd></div>
    </dl>
    <QuantityField label={label} value={quantity} onChange={setQuantity} whole={part.whole_quantity} />
    {needsFitment && <label className="flex min-h-11 min-w-0 items-center gap-2">
      <input type="checkbox" name="issueFitment" className="size-5 shrink-0 accent-action" required />
      Saya sudah memeriksa kecocokan SKU ini untuk PKB ini
    </label>}
    <FormField label={returning ? 'Kondisi barang yang diterima' : 'Catatan pengeluaran'} required={returning}>
      {(props) => <Input {...props} name="note" maxLength={500} required={returning} />}
    </FormField>
    {returning && <label className="flex min-h-11 min-w-0 items-center gap-2">
      <input type="checkbox" name="accepted" className="size-5 shrink-0 accent-action" required /> Sparepart belum dipakai dan sudah diterima kembali
    </label>}
  </OperationForm>
}
