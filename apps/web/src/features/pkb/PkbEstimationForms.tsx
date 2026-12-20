import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { formatRupiahCents } from '../../shared/rupiah'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, ButtonLink, FormField, Input } from '../../shared/ui/primitives'
import { CatalogPicker } from '../../shared/ui/Combobox'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { useCurrentStaff } from '../auth/AuthProvider'
import { ownerInboxEnabled } from '../approvals/approvalsConfig'
import { useInventory } from '../inventory-master/inventoryApi'
import { variantLabel } from '../inventory-master/sparepartVariant'
import { isPackagedOil, partFitment, workshopPartOptions, workshopPartsEnabled } from '../inventory-master/workshopParts'
import { phaseAEnabled, procurementForPart } from '../procurement/procurementPrefill'
import { StockQuantityInput, stockAmount, stockMillis } from '../inventory-stock/StockQuantityInput'
import { tariffLabels, useServicePricelist } from '../service-pricelist/servicePricelistApi'
import { configurationLabel, fitsConfiguration, useConfigurations } from '../vehicle-catalog/configurationApi'
import type { ConfigurationApi } from '../vehicle-catalog/configurationApi'
import { RegisteredConfigurationSummary } from '../vehicle-catalog/RegisteredConfigurationField'
import { registeredConfigurationEnabled } from '../vehicle-catalog/registeredConfiguration'
import { approvalChannels, estimationError, pkbCompletionEnabled } from './pkbEstimationApi'
import type { EstimateApi, EstimateContext, EstimateJob, Issue, NonStockAction, NonStockItem, Quote, QuoteLineInput, QuotedLine } from './pkbEstimationApi'
import type { PkbDetail } from './pkbApi'
import { useCommand } from './useCommand'
import { useRead } from './useRead'

const channelOptions = Object.entries(approvalChannels).map(([value, label]) => ({ value, label }))
const none = 'none'
const maxParts = 49

function estimateCents(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}

export function estimateMoney(value: string) { return formatRupiahCents(estimateCents(value)) }

export function quantityText(value: string, unit: string) {
  return stockAmount(stockMillis(value)) + ' ' + unit
}

type OperationProps = { onClose: () => void; onSaved: (message: string) => void }
function OperationForm({ title, submit, notice, save, children, ready = true, onClose, onSaved }: OperationProps & {
  title: string; submit: string; notice: string; ready?: boolean; children: ReactNode
  save: (values: FormData, key: string, signal: AbortSignal) => Promise<string>
}) {
  const form = useId()
  const [key] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const warning = useRef<HTMLParagraphElement>(null)
  const command = useCommand()
  useEffect(() => { if (error) warning.current?.focus() }, [error])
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
        onSaved(notice)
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

export function QuoteForm({ api, context, job, pkbNumber, onClose, onSaved }: OperationProps & {
  api: EstimateApi; context: EstimateContext; job: EstimateJob; pkbNumber: string
}) {
  const latest = job.quotes[0]
  const { api: inventory } = useInventory()
  const { api: serviceCatalog } = useServicePricelist()
  const { api: configApi } = useConfigurations()
  const [service, setService] = useState(latest?.lines.find((item) => item.kind === 'labor')?.reference_id ?? none)
  const [configuration, setConfiguration] = useState(latest?.configuration_id ?? none)
  const [configurationConfirmed, setConfigurationConfirmed] = useState(false)
  const [channel, setChannel] = useState('')
  const [showUnknown, setShowUnknown] = useState(false)
  const [nonStockIds, setNonStockIds] = useState(() => latest?.lines.filter((line) => line.kind === 'non_stock').map((line) => line.reference_id) ?? [])
  const [parts, setParts] = useState<PartRow[]>(() => latest?.lines.filter((item) => item.kind === 'part').map((item) => ({
    key: item.id, partId: item.reference_id, quantity: item.qty,
  })) ?? [])
  const fetchCatalog = useCallback((signal: AbortSignal) => Promise.all([
    serviceCatalog.list(signal), inventory.listParts(signal),
    !registeredConfigurationEnabled && context.model_id && configApi ? configApi.list(signal, context.model_id) : Promise.resolve([]),
  ]), [inventory, serviceCatalog, configApi, context.model_id])
  const catalog = useRead(fetchCatalog)
  const fetchPrice = useCallback((signal: AbortSignal) => context.model_id && service !== none
    ? serviceCatalog.resolve(service, context.model_id, signal, context.configuration?.id ?? null)
    : Promise.resolve({ tariff: null, source: 'UNAVAILABLE' as const }), [context.model_id, context.configuration, service, serviceCatalog])
  const price = useRead(service !== none ? fetchPrice : null)
  const [services, items, configurations] = catalog.result.status === 'ready' ? catalog.result.data : [[], [], []]
  const modelConfigurations = configurations.filter((item) => item.catalog_active && (context.year === null ||
    context.year >= (item.year_from ?? 1900) && context.year <= (item.year_to ?? 2200)))
  const validConfig = registeredConfigurationEnabled ? context.configuration?.id ?? none
    : modelConfigurations.some(({ id }) => id === configuration) ? configuration : none
  const fitmentConfig = (registeredConfigurationEnabled ? context.configuration?.catalog_active : configurationConfirmed) ? validConfig : none
  const scope = { configurationId: fitmentConfig === none ? null : fitmentConfig, modelId: context.model_id, year: context.year }
  const activeParts = items.filter((item) => item.master_status === 'active')
  const partPrices = new Map(activeParts.map((item) => [
    item.id, item.price_status === 'official' && item.selling_price !== null ? String(item.selling_price) : null,
  ]))
  const nonStock = phaseAEnabled ? (job.non_stock_items ?? []).filter((item) => item.selling_price !== null &&
    (item.state === 'authorized' || item.state === 'purchased' || item.state === 'installed')) : []
  const quotedNonStock = nonStock.filter((item) => nonStockIds.includes(item.id) || item.state === 'purchased' || item.state === 'installed')
  const officialTariff = price.result.status === 'ready' ? price.result.data.tariff : null
  const owner = useCurrentStaff()?.role === 'owner'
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
  const custom = ownerInboxEnabled && customOn && owner
  const approvedActive = ownerInboxEnabled && approvedRequest !== undefined && useApproved && !custom
  const customValid = moneyPattern.test(customPrice)
  const tariff = custom ? (customValid ? customPrice : null)
    : approvedActive ? approvedRequest!.price : officialTariff
  const lineTotals = parts.map(({ partId, quantity }) => {
    const unitPrice = partPrices.get(partId)
    return unitPrice === null || unitPrice === undefined || !quantity || stockMillis(quantity) <= 0n
      ? null : (estimateCents(unitPrice) * stockMillis(quantity) + 500n) / 1000n
  })
  const nonStockTotal = quotedNonStock.reduce((sum, item) => sum + (estimateCents(item.selling_price!) * stockMillis(item.qty) + 500n) / 1000n, 0n)
  const total = ((service === none && parts.length + quotedNonStock.length > 0) || tariff !== null) && lineTotals.every((value) => value !== null)
    ? lineTotals.reduce((sum, value) => sum + (value ?? 0n), (tariff === null ? 0n : estimateCents(tariff)) + nonStockTotal) : null
  const strictFitment = registeredConfigurationEnabled || Boolean(configApi)
  const fitments = new Map(activeParts.map((part) => [part.id, partFitment(part, scope)]))
  const matching = strictFitment ? activeParts.filter(({ id }) => {
    const status = fitments.get(id)?.status
    return status === 'verified' || (showUnknown && status === 'unknown')
  }) : activeParts

  function patchPart(key: string, patch: Partial<PartRow>) {
    setParts((current) => current.map((part) => part.key === key ? { ...part, ...patch } : part))
  }

  return <OperationForm title={latest ? 'Revisi Penawaran' : 'Buat Penawaran'} submit="Catat Penawaran Disampaikan"
    notice="Versi penawaran tersimpan. Catat keputusan pelanggan per item." ready={catalog.result.status === 'ready' && price.result.status !== 'loading'}
    onClose={onClose} onSaved={onSaved} save={(values, key, signal) => {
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
        if (strictFitment && fitment === 'incompatible') throw new Error('SKU tidak cocok untuk kendaraan ini.')
        if (strictFitment && fitment === 'fluid_unverified') throw new Error('Spesifikasi fluida harus terverifikasi untuk konfigurasi ini.')
        const needsFitment = strictFitment && fitment === 'unknown'
        if (needsFitment && !values.has(`fitment-${row.key}`)) throw new Error('Konfirmasi kecocokan untuk setiap SKU yang belum terverifikasi.')
        if (isPackagedOil(part?.category) && stockMillis(row.quantity) % 1000n) throw new Error('Isi jumlah oli dalam kemasan utuh.')
        lines.push({ kind: 'part', ref: row.partId, qty: row.quantity.replace(',', '.'), expected_price: price,
          ...(needsFitment ? { fitment_confirmed: true } : {}) })
      }
      for (const item of quotedNonStock) {
        lines.push({ kind: 'non_stock', ref: item.id, qty: item.qty, expected_price: item.selling_price! })
      }
      if (!lines.length || !channel || (!pkbCompletionEnabled && !values.has('sent'))) {
        throw new Error('Pilih item dan catat kanal saat penawaran sudah disampaikan.')
      }
      if (!registeredConfigurationEnabled && validConfig !== none && !values.has('verifiedConfiguration')) {
        throw new Error('Konfirmasi spesifikasi kendaraan yang dipilih.')
      }
      return api.issueEstimate(context.pkb_id, job, key, {
        channel, configurationId: validConfig === none ? null : validConfig, lines,
      }, signal)
    }}>
    <p className="font-semibold wrap-anywhere">{job.description}</p>
    {latest && <p className="field-hint">Setiap item pada versi revisi memerlukan keputusan pelanggan baru.</p>}
    {catalog.result.status === 'loading' && <LoadingState label="Memuat jasa dan sparepart…" />}
    {catalog.result.status === 'error' && <ErrorState title="Master Data gagal dimuat" description={catalog.result.description} onRetry={catalog.retry} />}
    {catalog.result.status === 'ready' && <>
      <FormField label="Jasa yang ditawarkan">{(props) => <CatalogPicker {...props} value={service} onChange={setService}
        searchLabel="Cari jasa" selectedLabel={services.find(({ id, active }) => id === service && !active)?.name}
        options={[{ id: none, label: 'Tanpa jasa' }, ...services.filter(({ active }) => active).map(({ id, name, code }) => ({
          id, label: name + ' · ' + code, search: [name, code],
        }))]} />}</FormField>
      {price.result.status === 'loading' && <LoadingState label="Memuat tarif jasa…" />}
      {price.result.status === 'error' && <ErrorState title="Tarif gagal dimuat" description={price.result.description} onRetry={price.retry} />}
      {price.result.status === 'ready' && <p className="field-hint" role="status">{price.result.data.tariff === null
        ? `${tariffLabels.UNAVAILABLE} · ` + (owner ? 'Tetapkan tarif di Master Data atau pakai harga custom.' : 'Minta Owner menetapkan tarif atau harga custom.')
        : `${estimateMoney(price.result.data.tariff)} · ${registeredConfigurationEnabled ? tariffLabels[price.result.data.source]
          : price.result.data.source === 'MODEL_SPECIFIC' ? 'Tarif model' : 'Tarif umum'}`}</p>}
      {ownerInboxEnabled && service !== none && price.result.status === 'ready' && <div className="grid min-w-0 gap-2">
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
                void asking.execute((signal) => api.requestPrice(context.pkb_id, job.id, service, askKey,
                  { suggested: askPrice || null, note: askNote.trim() || null }, signal),
                () => onSaved('Permintaan harga dikirim ke Owner.'), (failure) => setAskError(estimationError(failure)))
              }}>{asking.pending ? 'Mengirim…' : 'Kirim ke Owner'}</Button>
              <Button variant="ghost" disabled={asking.pending} onClick={() => setAskOpen(false)}>Batal</Button>
            </div>
          </div>}
        </>}
      </div>}
      {owner && ownerInboxEnabled && service !== none && price.result.status === 'ready' && <div className="grid min-w-0 gap-2">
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
      {registeredConfigurationEnabled ? <p className="field-hint"><RegisteredConfigurationSummary value={context.configuration ?? null} /></p>
        : modelConfigurations.length > 0 ? <>
        <FormField label="Konfigurasi kendaraan">{(props) => <SelectField {...props} value={validConfig} wrapLabels onValueChange={(value) => {
          setConfiguration(value)
          setConfigurationConfirmed(false)
          setShowUnknown(false)
        }} options={[{ value: none, label: 'Belum diketahui' }, ...modelConfigurations.map((item) => ({
          value: item.id, label: configurationLabel(item, false),
        }))]} />}</FormField>
        {validConfig !== none && <label key={validConfig} className="flex min-h-11 min-w-0 items-center gap-2">
          <input type="checkbox" name="verifiedConfiguration" required className="size-5 shrink-0 accent-action"
            checked={configurationConfirmed} onChange={(event) => {
              setConfigurationConfirmed(event.target.checked)
              if (!event.target.checked) setShowUnknown(false)
            }} />
          Saya sudah memeriksa konfigurasi kendaraan ini
        </label>}
      </> : <p className="field-hint">Konfigurasi kendaraan belum diketahui.</p>}
      {strictFitment && parts.length > 0 && <label className="flex min-h-11 min-w-0 items-center gap-2">
        <input type="checkbox" className="size-5 shrink-0 accent-action" checked={showUnknown} onChange={(event) => setShowUnknown(event.target.checked)} />
        Cari juga SKU yang kecocokannya belum terverifikasi
      </label>}
      {parts.map((row, index) => {
        const current = activeParts.find(({ id }) => id === row.partId)
        const available = matching.filter((item) => item.id === row.partId || !parts.some((entry) => entry.partId === item.id))
        const fitment = current && fitments.get(current.id)
        return <fieldset key={row.key} className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
          <legend className="px-1 font-semibold">{'Sparepart ' + (index + 1)}</legend>
          <FormField label={'SKU ' + (index + 1)} required>{(props) => <CatalogPicker {...props}
            searchLabel={`Cari SKU ${index + 1}`} value={row.partId} onChange={(partId) => patchPart(row.key, { partId })}
            selectedLabel={current ? `${current.sku} · ${current.name}` : undefined}
            emptyLabel={!showUnknown && strictFitment ? 'Tidak ada SKU terverifikasi untuk konfigurasi ini.' : undefined}
            options={workshopPartOptions(available, scope)} />}</FormField>
          {current && <p className="field-hint">{current.selling_price !== null && current.price_status === 'official'
            ? estimateMoney(String(current.selling_price)) + ' / ' + current.unit : 'Harga perlu ditetapkan Owner.'}</p>}
          {strictFitment && fitment?.status === 'incompatible' && <p className="field-error" role="alert">SKU tidak cocok. Ganti atau hapus dari penawaran.</p>}
          {strictFitment && fitment?.status === 'fluid_unverified' && <p className="field-error" role="alert">Spesifikasi fluida belum terverifikasi untuk konfigurasi ini.</p>}
          {strictFitment && fitment?.status === 'unknown' && <label key={`${row.partId}-${fitmentConfig}-${context.model_id}-${context.year}`}
            className="flex min-h-11 min-w-0 items-center gap-2">
            <input type="checkbox" name={`fitment-${row.key}`} className="size-5 shrink-0 accent-action" required />
            Saya sudah memeriksa kecocokan SKU ini untuk PKB ini
          </label>}
          <QuantityField label={'Jumlah ' + (index + 1)} value={row.quantity} whole={isPackagedOil(current?.category)}
            onChange={(quantity) => patchPart(row.key, { quantity })} />
          {workshopPartsEnabled && current?.catalog && current.catalog.available <= 0 && (fitment?.status === 'verified' || fitment?.status === 'unknown') && <ButtonLink variant="ghost" className="justify-self-start"
            to={procurementForPart(current.id, row.quantity, pkbNumber)} target="_blank" rel="noopener">Ajukan pembelian SKU ini</ButtonLink>}
          {current && configApi && fitmentConfig !== none && fitsConfiguration(current.catalog?.configurations, fitmentConfig) &&
            <QuoteAlternatives api={configApi} sku={current.id} configuration={fitmentConfig} />}
          <Button variant="text" className="justify-self-start" onClick={() =>
            setParts((current) => current.filter(({ key }) => key !== row.key))}>{'Hapus sparepart ' + (index + 1)}</Button>
        </fieldset>
      })}
      <Button variant="light" className="justify-self-start" disabled={parts.length >= maxParts} onClick={() =>
        setParts((current) => [...current, { key: crypto.randomUUID(), partId: '', quantity: '' }])}>Tambah Sparepart ke Penawaran</Button>
      {nonStock.length > 0 && <fieldset className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
        <legend className="px-1 font-semibold">Barang Non-Stok</legend>
        {nonStock.map((item) => <label key={item.id} className="flex min-h-11 min-w-0 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={quotedNonStock.includes(item)}
            disabled={item.state === 'purchased' || item.state === 'installed'} onChange={(event) => {
              const checked = event.target.checked
              setNonStockIds((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id))
            }} />
          <span className="wrap-anywhere">{item.label} · {quantityText(item.qty, item.unit)} × {estimateMoney(item.selling_price!)}</span>
        </label>)}
      </fieldset>}
      {total !== null && <p className="font-semibold wrap-anywhere">Total estimasi {formatRupiahCents(total)}</p>}
      <ChannelField value={channel} onChange={setChannel} label="Kanal penyampaian" />
      {!pkbCompletionEnabled && <label className="flex min-h-11 min-w-0 items-center gap-2">
        <input type="checkbox" name="sent" required className="size-5 shrink-0 accent-action" />
        Penawaran ini sudah disampaikan kepada pelanggan
      </label>}
    </>}
  </OperationForm>
}

export const nonStockActions = {
  add: 'Tambah Barang Non-Stok', authorize: 'ACC Harga dan Pembelian', adjust_budget: 'Ubah Batas Anggaran', adjust_price: 'Ubah Harga Jual', adjust_cost: 'Koreksi Harga Beli', buy: 'Catat Pembelian Non-Stok',
  install: 'Catat Pemasangan', cancel: 'Batalkan Barang Non-Stok', return: 'Catat Retur ke Penjual',
} satisfies Record<NonStockAction, string>

const moneyPattern = /^\d{1,16}(?:\.\d{1,2})?$/
const purchaseDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', dateStyle: 'short' })

export function NonStockForm({ api, pkbId, job, item, action, onClose, onSaved }: OperationProps & {
  api: EstimateApi; pkbId: string; job: EstimateJob; item?: NonStockItem; action: NonStockAction
}) {
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState(action === 'authorize' ? item?.proposed_price ?? '' : action === 'adjust_price' ? item?.selling_price ?? '' : '')
  const [proposed, setProposed] = useState('')
  const [budget, setBudget] = useState(item?.budget ?? '')
  const [cost, setCost] = useState(action === 'adjust_cost' ? item?.unit_cost ?? '' : '')
  const [refund, setRefund] = useState('')
  const title = nonStockActions[action]
  const today = purchaseDay.format(new Date())
  const reasonRequired = action === 'adjust_budget' || action === 'adjust_price' || action === 'adjust_cost' || action === 'cancel' || action === 'return' ||
    (action === 'authorize' && price !== '' && Number(price) === 0)
  return <OperationForm title={title} submit="Simpan" notice="Barang non-stok diperbarui." onClose={onClose} onSaved={onSaved}
    save={(values, key, signal) => {
      const note = field(values, 'note') || null
      function money(value: string) {
        if (!moneyPattern.test(value)) throw new Error('Periksa nominal dalam Rupiah.')
        return value
      }
      const data: Record<string, string | null> = { note }
      if (action === 'add') Object.assign(data, { label: field(values, 'label'), unit: field(values, 'unit'), qty: qty.replace(',', '.'),
        ...(ownerInboxEnabled && proposed ? { proposed_price: money(proposed) } : {}) })
      if (action === 'authorize') Object.assign(data, { selling_price: money(price), budget: money(budget) })
      if (action === 'adjust_budget') Object.assign(data, { budget: money(budget) })
      if (action === 'adjust_price') Object.assign(data, { selling_price: money(price) })
      if (action === 'adjust_cost') Object.assign(data, { unit_cost: money(cost) })
      if (action === 'buy') Object.assign(data, { unit_cost: money(cost), seller: field(values, 'seller'),
        date: field(values, 'date'), reference: field(values, 'reference') || null })
      if (action === 'return') Object.assign(data, { refund: money(refund) })
      return api.nonStock(pkbId, job.id, item, key, action, data, signal)
    }}>
    {item && <p className="font-semibold wrap-anywhere">{item.label} · {quantityText(item.qty, item.unit)}</p>}
    {action === 'add' && <>
      <FormField label="Nama barang" required>{(props) => <Input {...props} name="label" maxLength={160} required />}</FormField>
      <FormField label="Satuan" required>{(props) => <Input {...props} name="unit" maxLength={24} required />}</FormField>
      <QuantityField label="Jumlah" value={qty} onChange={setQty} />
      {ownerInboxEnabled && <FormField label="Usulan harga jual per satuan (opsional)" hint="Owner yang memutuskan harga akhirnya.">{(props) =>
        <RupiahInput {...props} value={proposed} onValueChange={setProposed} />}</FormField>}
    </>}
    {action === 'authorize' && <>
      <NonStockMoney label="Harga jual per satuan" value={price} change={setPrice} />
      <NonStockMoney label="Batas anggaran pembelian" value={budget} change={setBudget} />
    </>}
    {action === 'adjust_price' && <NonStockMoney label="Harga jual per satuan" value={price} change={setPrice} />}
    {action === 'adjust_cost' && <NonStockMoney label="Harga beli per satuan" value={cost} change={setCost} />}
    {action === 'adjust_budget' && <NonStockMoney label="Batas anggaran pembelian" value={budget} change={setBudget} />}
    {action === 'buy' && <>
      <FormField label="Nama penjual" required>{(props) => <Input {...props} name="seller" maxLength={160} required />}</FormField>
      <FormField label="Tanggal pembelian" required>{(props) => <Input {...props} name="date" type="date" defaultValue={today} max={today} required />}</FormField>
      <FormField label="Nomor nota">{(props) => <Input {...props} name="reference" maxLength={100} />}</FormField>
      <NonStockMoney label="Harga beli per satuan" value={cost} change={setCost} />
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
      <li key={item.id} className="text-sm wrap-anywhere">{item.sku} · {item.name} · {variantLabel(item)}</li>)}</ul>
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
export function DecisionForm({ api, pkbId, pending, onClose, onSaved }: OperationProps & {
  api: EstimateApi; pkbId: string; pending: PendingQuote[]
}) {
  const entries = pending.flatMap(({ job, quote }) => quote.lines.filter((line) => !line.decision)
    .map((line) => ({ job, quote, line })))
  const [approved, setApproved] = useState<Record<string, boolean>>(() => Object.fromEntries(entries.map(({ line }) => [line.id, true])))
  const [channel, setChannel] = useState('')
  const [now] = useState(() => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19))
  const [keys] = useState(() => new Map(entries.map(({ line }) => [line.id, crypto.randomUUID()])))
  const saved = useRef(new Set<string>())
  const accepted = entries.filter(({ line }) => approved[line.id])
  const total = accepted.reduce((sum, { line }) => sum + estimateCents(line.amount), 0n)
  const setAll = (value: boolean) => setApproved(Object.fromEntries(entries.map(({ line }) => [line.id, value])))
  return <OperationForm title="Catat Keputusan Pelanggan" submit={`Simpan ${entries.length} Keputusan`}
    notice="Keputusan pelanggan tercatat." ready={entries.length > 0} onClose={onClose} onSaved={onSaved}
    save={async (values, _key, signal) => {
      const at = field(values, 'confirmedAt')
      if (!channel || !at) throw new Error('Isi kanal dan waktu konfirmasi.')
      const confirmed = new Date(at + '+07:00')
      const sentLatest = Math.max(...pending.map(({ quote }) => Date.parse(quote.sent_at)))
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
    <p className="font-semibold" role="status">{accepted.length} disetujui · {entries.length - accepted.length} ditolak · Total disetujui {formatRupiahCents(total)}</p>
    <ChannelField value={channel} onChange={setChannel} label="Kanal konfirmasi" />
    <FormField label="Waktu konfirmasi (WIB)" required>{(props) =>
      <Input {...props} name="confirmedAt" type="datetime-local" step={1} defaultValue={now} required />}</FormField>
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
  const needsFitment = workshopPartsEnabled && selection.action === 'issue' && selection.line.requires_issue_fitment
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
