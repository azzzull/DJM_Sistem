import { useCallback, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { procurementPath, sparepartMasterPath } from '../../app/navigation'
import { formatRupiahCents } from '../../shared/rupiah'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, ButtonLink, Card, FormField, Input } from '../../shared/ui/primitives'
import { DatePicker } from '../../shared/ui/DatePicker'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { SelectField } from '../../shared/ui/SelectField'
import { CatalogPicker } from '../../shared/ui/Combobox'
import type { SelectOption } from '../../shared/ui/SelectField'
import { isPackagedOil, workshopPartsEnabled } from '../inventory-master/workshopParts'
import { phaseAEnabled } from './procurementPrefill'
import { procurementSimpleEnabled } from './simpleConfig'
import type { readProcurementPrefill } from './procurementPrefill'
import { useInventory } from '../inventory-master/inventoryApi'
import { sparepartVariantEnabled } from '../inventory-master/sparepartVariant'
import type { VehicleFilter } from '../inventory-master/sparepartVariant'
import { StockQuantityInput, stockAmount, stockMillis } from '../inventory-stock/StockQuantityInput'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { configurationLabel, useConfigurations, vehicleConfigurationEnabled } from '../vehicle-catalog/configurationApi'
import { evidenceExtensions, procurementError } from './procurementApi'
import type { Procurement, ProcurementApi, Reference, RequestedItem } from './procurementApi'
import { ProcurementPartPicker, ProcurementVehicleFilter, procurementVariantText } from './ProcurementPartPicker'

const none = 'none'
const dateParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
})
const optional = (value: string) => value.trim() || null
const decimal = (value: string) => value.replace(',', '.')
const options = (values: Reference[]): SelectOption[] => values.map(({ id, name }) => ({ value: id, label: name }))
const optionalSupplier = [{ value: none, label: 'Belum ditentukan' }]
const decimalMoney = /^\d{1,16}(?:\.\d{1,2})?$/
const decimalQty = /^\d{1,13}(?:[.,]\d{1,3})?$/

export function showQty(value: string | null, unit: string) {
  return value === null ? '—' : stockAmount(stockMillis(value)) + ' ' + unit
}

function cents(value: string) {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

export function showMoney(value: string) {
  return formatRupiahCents(cents(value))
}

function onFormSubmit(event: FormEvent<HTMLFormElement>, action: () => void) {
  event.preventDefault()
  action()
}

function useProcurementCommand<Args>(write: (key: string, args: Args, signal: AbortSignal) => Promise<string>, onSuccess: (id: string) => void) {
  const { pending: saving, execute } = useCommand()
  const [error, setError] = useState('')
  const previous = useRef<{ fingerprint: string; key: string } | null>(null)

  function submit(prepare: () => Args | Promise<Args>) {
    void execute(async (signal) => {
      setError('')
      let args: Args
      try {
        args = await prepare()
      } catch (failure) {
        if (!signal.aborted) setError(failure instanceof Error ? failure.message : 'Periksa kembali isian formulir.')
        return null
      }
      signal.throwIfAborted()
      const fingerprint = JSON.stringify(args)
      if (previous.current?.fingerprint !== fingerprint) previous.current = { fingerprint, key: crypto.randomUUID() }
      return write(previous.current.key, args, signal)
    }, (id) => { if (id) onSuccess(id) }, (failure) => setError(procurementError(failure, true)))
  }

  return { saving, error, submit }
}

function Note({ label, value, onChange, required = false, maxLength = 1000, hint }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; maxLength?: number; hint?: string
}) {
  return <FormField label={label} required={required} hint={hint}>{(field) =>
    <textarea {...field} className="field-control" value={value} onChange={(event) => onChange(event.target.value)}
      required={required} maxLength={maxLength} rows={2} />}</FormField>
}

function MoneyField({ label, value, change, required }: {
  label: string; value: string; change: (value: string) => void; required?: boolean
}) {
  return <FormField label={label} required={required}>{(field) =>
    <RupiahInput {...field} value={value} onValueChange={change} required={required} />}</FormField>
}

function Choice({ label, value, change, choices, required, wrapLabels }: {
  label: string; value: string; change: (value: string) => void; choices: SelectOption[]; required?: boolean; wrapLabels?: boolean
}) {
  return <FormField label={label} required={required}>{(field) =>
    <SelectField {...field} value={value} onValueChange={change} options={choices} required={required} wrapLabels={wrapLabels} />}</FormField>
}

function SupplierChoice({ label, value, change, choices, required }: {
  label: string; value: string; change: (id: string) => void; choices: SelectOption[]; required?: boolean
}) {
  return <FormField label={label} required={required}>{(field) => <CatalogPicker {...field} value={value} onChange={change}
    searchLabel="Cari supplier" options={choices.map(({ value, label }) => ({ id: value, label }))} />}</FormField>
}

function FormActions({ saving, error, label, back, extra, disabled }: {
  saving: boolean; error: string; label: string; back?: string; extra?: ReactNode; disabled?: boolean
}) {
  return <>
    {error && <p className="field-error wrap-anywhere" role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={saving || disabled}>{saving ? 'Menyimpan…' : label}</Button>
      {back && !saving && <ButtonLink variant="ghost" to={back}>Batal</ButtonLink>}
      {extra}
    </div>
  </>
}

function Assignment({ buyer, receiver, setBuyer, setReceiver, staff }: {
  buyer: string; receiver: string; setBuyer: (value: string) => void; setReceiver: (value: string) => void; staff: Reference[]
}) {
  const choices = options(staff)
  return <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    <Choice label="Petugas pembelian" value={buyer} change={setBuyer} choices={choices} required />
    <Choice label="Petugas penerimaan" value={receiver} change={setReceiver} choices={choices} required />
  </div>
}

type FormProps = { api: ProcurementApi; item: Procurement; onSaved: (message: string) => void }

function CatalogState({ error, retry }: { error: string; retry: () => void }) {
  return <ErrorState title="Pilihan pengadaan gagal dimuat" description={error} onRetry={retry} />
}

export function RequestForm({ api, item, ownerId, prefill }: {
  api: ProcurementApi; item?: Procurement; ownerId: string | null; prefill?: ReturnType<typeof readProcurementPrefill>
}) {
  const navigate = useNavigate()
  const direct = Boolean(prefill?.direct && prefill.pkb)
  const [accNow, setAccNow] = useState(Boolean(ownerId && (procurementSimpleEnabled || direct || !phaseAEnabled || item)))
  const { api: inventory } = useInventory()
  const catalogReader = useCallback((signal: AbortSignal) =>
    Promise.all([inventory.listParts(signal), inventory.listSuppliers(signal),
      sparepartVariantEnabled ? inventory.listVehicles(signal) : Promise.resolve([])]), [inventory])
  const catalog = useRead(catalogReader)
  const staff = useRead(ownerId && !procurementSimpleEnabled ? api.staff : null)
  const [supplier, setSupplier] = useState(item?.supplier_id ?? none)
  const [pkb, setPkb] = useState(item?.pkb?.number ?? prefill?.pkb ?? '')
  const [vehicleMode, setVehicleMode] = useState('pkb')
  const [configurationId, setConfigurationId] = useState('')
  const { api: configurationApi } = useConfigurations()
  const configurations = useRead(configurationApi?.list ?? null)
  const [vehicleDetails, setVehicleDetails] = useState<Pick<VehicleFilter, 'year' | 'engine' | 'variant'>>({ year: null, engine: '', variant: '' })
  const pkbNumber = pkb.trim()
  const pkbReader = useCallback((signal: AbortSignal) => api.pkbVehicle(pkbNumber, signal), [api, pkbNumber])
  const pkbRead = useRead(sparepartVariantEnabled && pkbNumber ? pkbReader : null, 350)
  const [reason, setReason] = useState(item?.reason ?? (direct ? 'Pembelian langsung untuk PKB' : ''))
  const [note, setNote] = useState(item?.note ?? '')
  const [estimate, setEstimate] = useState(item?.estimated ?? '')
  const [budget, setBudget] = useState(item?.budget ?? '')
  const [buyer, setBuyer] = useState(item?.buyer_id ?? ownerId ?? '')
  const [receiver, setReceiver] = useState(item?.receiver_id ?? ownerId ?? '')
  const [rows, setRows] = useState(() => item?.items.map((row) => ({
    key: row.id, id: row.sparepart_id, qty: row.requested,
  })) ?? [{ key: crypto.randomUUID(), id: prefill?.id ?? '', qty: prefill?.qty ?? '' }])
  const command = useProcurementCommand(api.save, (id) => void navigate(procurementPath + '/' + id + (direct && accNow && (procurementSimpleEnabled || buyer === ownerId) ? '/pembelian' : ''), {
    state: { message: accNow ? 'Permintaan dan ACC Owner tersimpan.' : 'Permintaan dikirim untuk ACC Owner.' },
  }))

  if (catalog.result.status === 'error') return <CatalogState error={catalog.result.description} retry={catalog.retry} />
  const needStaff = Boolean(ownerId && !procurementSimpleEnabled)
  if (needStaff && staff.result.status === 'error') return <CatalogState error={staff.result.description} retry={staff.retry} />
  if (catalog.result.status !== 'ready' || (needStaff && staff.result.status !== 'ready')) return <LoadingState label="Memuat pilihan pengadaan…" />
  const [parts, suppliers, brands] = catalog.result.data
  const pkbVehicle = pkbRead.result.status === 'ready' ? pkbRead.result.data : null
  const model = vehicleMode === 'pkb' ? pkbVehicle?.model_id : vehicleMode === 'all' ? null : vehicleMode
  const vehicle = model ? { ...vehicleDetails, model_id: model,
    year: vehicleMode === 'pkb' ? pkbVehicle?.year ?? vehicleDetails.year : vehicleDetails.year } : null
  const knownYear = vehicleMode === 'pkb' ? pkbVehicle?.year : null
  const configurationOptions = configurations.result.status !== 'ready' ? [] : configurations.result.data.filter((entry) =>
    entry.catalog_active && entry.model_id === model && (knownYear == null ||
      knownYear >= (entry.year_from ?? 1900) && knownYear <= (entry.year_to ?? 2200)))
  const wantedConfiguration = configurationId || (workshopPartsEnabled && vehicleMode === 'pkb' ? pkbVehicle?.configuration_id : '')
  const configuration = configurationOptions.some(({ id }) => id === wantedConfiguration) ? wantedConfiguration ?? '' : ''
  const active = parts.filter((part) => part.master_status === 'active')
  const staffList = staff.result.status === 'ready' ? staff.result.data : []
  const supplierOptions = [...optionalSupplier, ...options(suppliers.filter((entry) => entry.active || entry.id === supplier))]
  const back = item ? procurementPath + '/' + item.id : procurementPath

  function update(index: number, patch: { id?: string; qty?: string }) {
    setRows((previous) => previous.map((row, offset) => offset === index ? { ...row, ...patch } : row))
  }

  return <Card className="p-4 sm:p-5">
    {!active.length ? <p>{workshopPartsEnabled ? <Link to={sparepartMasterPath}>Tambah atau ajukan sparepart di Master Sparepart</Link>
      : 'Tambahkan sparepart aktif di Master Data untuk membuat pengajuan.'}</p>
      : <form className="grid min-w-0 gap-4" onSubmit={(event) => onFormSubmit(event, () => void command.submit(() => {
        if (!reason.trim()) throw new Error('Isi alasan pengadaan.')
        if (sparepartVariantEnabled && pkbNumber && !pkbVehicle) throw new Error('Periksa nomor PKB dan tunggu data kendaraan dimuat.')
        if (estimate && !decimalMoney.test(estimate)) throw new Error('Periksa nominal perkiraan.')
        if (accNow && !procurementSimpleEnabled && (!decimalMoney.test(budget) || !buyer || !receiver)) throw new Error('Isi batas anggaran dan petugas ACC.')
        if (accNow && procurementSimpleEnabled && budget && !decimalMoney.test(budget)) throw new Error('Periksa batas anggaran.')
        const items = rows.map((row) => {
          const selected = active.find((part) => part.id === row.id)
          if (!selected || !decimalQty.test(row.qty) || stockMillis(row.qty) <= 0n) throw new Error('Pilih sparepart aktif dan isi jumlah setiap baris.')
          if (isPackagedOil(selected.category) && stockMillis(row.qty) % 1000n) throw new Error('Isi jumlah oli dalam botol atau kemasan utuh.')
          return { sparepart_id: selected.id, qty: decimal(row.qty), unit: selected.unit }
        })
        return { p_id: item?.id ?? null, p_expected_version: item?.version ?? null,
          p_supplier: supplier === none ? null : supplier, p_pkb_number: optional(pkb), p_reason: reason.trim(),
          p_note: optional(note), p_estimate: optional(estimate), p_items: items,
          p_authorization: !accNow ? null : procurementSimpleEnabled ? { budget: optional(budget), buyer_id: null, receiver_id: null }
            : { budget, buyer_id: buyer, receiver_id: receiver } }
      }))}>
        <fieldset disabled={command.saving} className="grid min-w-0 gap-3">
          <legend className="mb-3 font-semibold">Kebutuhan pembelian</legend>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <SupplierChoice label="Supplier" value={supplier} change={setSupplier} choices={supplierOptions} />
            <FormField label="Nomor PKB terkait" hint="Opsional. Masukkan nomor PKB yang sudah tersimpan.">{(field) =>
              <Input {...field} value={pkb} maxLength={100} onChange={(event) => {
                setPkb(event.target.value)
                setVehicleMode('pkb')
                setConfigurationId('')
                setVehicleDetails({ year: null, engine: '', variant: '' })
              }} />}</FormField>
            {(!phaseAEnabled || item?.estimated != null) && <MoneyField label="Perkiraan total pembelian" value={estimate} change={setEstimate} />}
          </div>
          {sparepartVariantEnabled && <>
            {pkbRead.result.status === 'loading' && <p role="status" className="field-hint">Mencari kendaraan PKB…</p>}
            {pkbRead.result.status === 'error' && <div className="field-error">
              <p role="alert">{pkbRead.result.description}</p>
              <Button variant="ghost" onClick={pkbRead.retry}>Muat ulang kendaraan PKB</Button>
            </div>}
            {pkbRead.result.status === 'ready' && <p role="status" className="field-hint wrap-anywhere">{pkbVehicle
              ? `Kendaraan PKB · ${pkbVehicle.vehicle_name}${pkbVehicle.year ? ' · ' + pkbVehicle.year : ''}${pkbVehicle.model_id ? '' : ' · Model katalog belum tercatat'}`
              : 'Nomor PKB tidak ditemukan.'}</p>}
            <ProcurementVehicleFilter models={brands.flatMap((brand) => brand.models.map((model) => ({
              id: model.id, name: brand.name + ' ' + model.name,
            })))} pkbVehicle={pkbVehicle} mode={vehicleMode} setMode={(next) => {
              setVehicleMode(next)
              setConfigurationId('')
              setVehicleDetails({ year: null, engine: '', variant: '' })
            }} vehicle={vehicle} setDetails={setVehicleDetails} configurationField={vehicleConfigurationEnabled && model ? <>
              <Choice label="Konfigurasi kendaraan" value={configuration || none} change={setConfigurationId} wrapLabels choices={[
                { value: none, label: 'Belum diketahui' },
                ...configurationOptions.map((entry) => ({ value: entry.id, label: configurationLabel(entry, false) })),
              ]} />
              {configurations.result.status === 'loading' && <p className="field-hint" role="status">Memuat konfigurasi kendaraan…</p>}
              {configurations.result.status === 'error' && <div className="field-error">
                <p role="alert">{configurations.result.description}</p>
                <Button variant="light" onClick={configurations.retry}>Muat ulang konfigurasi</Button>
              </div>}
              {!configuration && <p className="field-hint">Pilih konfigurasi untuk melihat kecocokan terverifikasi.</p>}
            </> : null} />
          </>}
          <Note label="Alasan pengadaan" value={reason} onChange={setReason} required maxLength={500} />
          <Note label="Catatan pengajuan" value={note} onChange={setNote} />
          {rows.map((row, index) => {
            const part = parts.find((entry) => entry.id === row.id)
            const original = item?.items.find((entry) => entry.sparepart_id === row.id)
            const eligible = active.filter((entry) => entry.id === row.id || !rows.some((selected) => selected.id === entry.id))
            const choices = eligible.map((entry) => ({ value: entry.id, label: entry.sku + ' · ' + entry.name }))
            if (row.id && !choices.some(({ value }) => value === row.id)) {
              choices.push({ value: row.id, label: (original?.name ?? 'Sparepart') + ' (nonaktif)' })
            }
            const title = 'Jumlah ' + (part?.unit ? '(' + part.unit + ')' : 'pengajuan')
            return <fieldset key={row.key} className="grid min-w-0 gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
              <legend className="px-1 font-semibold">{'Sparepart ' + (index + 1)}</legend>
              {sparepartVariantEnabled
                ? <ProcurementPartPicker index={index + 1} parts={eligible} selected={part?.master_status === 'active' ? part : undefined}
                  original={original} vehicle={vehicle} configurationId={configuration} onChange={(id) => update(index, { id, qty: '' })} />
                : <Choice label={'Pilih sparepart ' + (index + 1)} value={row.id} change={(id) => update(index, { id, qty: '' })} choices={choices} required />}
              <FormField label={title} required>{(field) => <StockQuantityInput {...field} label={title}
                value={isPackagedOil(part?.category) ? row.qty.replace(/([.,])0+$/, '') : row.qty}
                whole={isPackagedOil(part?.category)} onValueChange={(qty) => update(index, { qty })} positive required />}</FormField>
              {rows.length > 1 && <Button variant="ghost" className="justify-self-start" onClick={() =>
                setRows((previous) => previous.filter((entry) => entry.key !== row.key))}>{'Hapus sparepart ' + (index + 1)}</Button>}
            </fieldset>
          })}
          <Button variant="ghost" className="justify-self-start" disabled={rows.length >= Math.min(50, active.length)}
            onClick={() => setRows((previous) => [...previous, { key: crypto.randomUUID(), id: '', qty: '' }])}>Tambah sparepart</Button>
          {workshopPartsEnabled && <Link className="field-action justify-self-start" to={sparepartMasterPath} target="_blank" rel="noopener">
            Cari atau ajukan SKU di Master Sparepart
          </Link>}
        </fieldset>
        {phaseAEnabled && ownerId && !direct && !item && !procurementSimpleEnabled && <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0 accent-action" checked={accNow} onChange={(event) => setAccNow(event.target.checked)} />
          Catat ACC Owner sekarang
        </label>}
        {accNow && <fieldset disabled={command.saving} className="grid min-w-0 gap-3">
          <legend className="mb-3 font-semibold">ACC Owner</legend>
          {procurementSimpleEnabled ? <>
            <p className="field-hint">Anda Owner: pengajuan langsung disetujui. Owner atau Admin mana pun dapat mencatat pembelian dan penerimaan.</p>
            <MoneyField label="Batas anggaran (opsional)" value={budget} change={setBudget} />
          </> : <>
            <MoneyField label="Batas anggaran disetujui" value={budget} change={setBudget} required />
            <Assignment buyer={buyer} receiver={receiver} setBuyer={setBuyer} setReceiver={setReceiver} staff={staffList} />
          </>}
        </fieldset>}
        <FormActions {...command} disabled={Boolean(sparepartVariantEnabled && pkbNumber && !pkbVehicle)}
          label={accNow ? direct && (procurementSimpleEnabled || buyer === ownerId) ? 'ACC dan Lanjut Catat Pembelian' : 'Simpan dan ACC' : 'Ajukan untuk ACC'} back={back} />
      </form>}
  </Card>
}

export function DecisionForm({ api, item, onSaved }: FormProps) {
  const staff = useRead(procurementSimpleEnabled ? null : api.staff)
  const [decision, setDecision] = useState('approve')
  const [budget, setBudget] = useState(item.estimated ?? '')
  const [buyer, setBuyer] = useState('')
  const [receiver, setReceiver] = useState('')
  const [note, setNote] = useState('')
  const command = useProcurementCommand(api.decide, () => onSaved(decision === 'approve' ? 'ACC Owner tersimpan.' : 'Penolakan tersimpan.'))

  if (!procurementSimpleEnabled && staff.result.status === 'error') return <CatalogState error={staff.result.description} retry={staff.retry} />
  if (!procurementSimpleEnabled && staff.result.status !== 'ready') return <LoadingState label="Memuat petugas pengadaan…" />
  const staffList = staff.result.status === 'ready' ? staff.result.data : []
  const approve = decision === 'approve'
  return <form className="grid min-w-0 gap-4" onSubmit={(event) => onFormSubmit(event, () => void command.submit(() => {
    if (approve && !procurementSimpleEnabled && (!decimalMoney.test(budget) || !buyer || !receiver)) throw new Error('Isi batas anggaran dan pilih kedua petugas.')
    if (approve && procurementSimpleEnabled && budget && !decimalMoney.test(budget)) throw new Error('Periksa batas anggaran.')
    if (!approve && !note.trim()) throw new Error('Isi alasan penolakan.')
    return { p_id: item.id, p_version: item.version, p_approve: approve, p_budget: approve ? optional(budget) : null,
      p_buyer: approve && !procurementSimpleEnabled ? buyer : null, p_receiver: approve && !procurementSimpleEnabled ? receiver : null, p_note: optional(note) }
  }))}>
    <fieldset disabled={command.saving} className="grid min-w-0 gap-3">
      <Choice label="Keputusan" value={decision} change={setDecision} choices={[
        { value: 'approve', label: 'Setujui' }, { value: 'reject', label: 'Tolak' },
      ]} required />
      {approve && (procurementSimpleEnabled
        ? <MoneyField label="Batas anggaran (opsional)" value={budget} change={setBudget} />
        : <>
          <MoneyField label="Batas anggaran disetujui" value={budget} change={setBudget} required />
          <Assignment buyer={buyer} receiver={receiver} setBuyer={setBuyer} setReceiver={setReceiver} staff={staffList} />
        </>)}
      <Note label={approve ? 'Catatan keputusan' : 'Alasan penolakan'} value={note} onChange={setNote} required={!approve} />
    </fieldset>
    <FormActions {...command} label={approve ? 'Setujui pengajuan' : 'Tolak pengajuan'} />
  </form>
}

function Quantity({ title, value, change, required, whole }: {
  title: string; value: string; change: (value: string) => void; required?: boolean; whole?: boolean
}) {
  return <FormField label={title} required={required}>{(field) => <StockQuantityInput {...field} label={title}
    value={whole ? value.replace(/([.,])0+$/, '') : value} onValueChange={change} required={required} whole={whole} />}</FormField>
}

async function attachment(file: File | null) {
  if (!file) return { p_evidence_type: null, p_evidence_base64: null }
  if (!Object.hasOwn(evidenceExtensions, file.type) || file.size > 2_097_152 || file.size === 0) {
    throw new Error('Pilih file PDF, JPEG, atau PNG dengan ukuran maksimal 2 MB.')
  }
  const buffer = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < buffer.length; offset += 8192) {
    binary += String.fromCharCode(...buffer.subarray(offset, offset + 8192))
  }
  return { p_evidence_type: file.type, p_evidence_base64: btoa(binary) }
}

type PurchaseValues = { qty: string; price: string }
const defaultPurchase = (line: RequestedItem): PurchaseValues => ({ qty: line.requested, price: '' })

export function PurchaseForm({ api, item, onSaved }: FormProps) {
  const { api: inventory } = useInventory()
  const suppliers = useRead(inventory.listSuppliers)
  const [supplier, setSupplier] = useState(item.supplier_id ?? '')
  const [seller, setSeller] = useState('')
  const occasional = workshopPartsEnabled && !item.supplier_id && supplier === 'occasional'
  const [date, setDate] = useState(dateParts.format(new Date()))
  const [reference, setReference] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [note, setNote] = useState('')
  const [deviation, setDeviation] = useState('')
  const [amounts, setAmounts] = useState<Record<string, PurchaseValues>>({})
  const command = useProcurementCommand(api.buy, () => onSaved('Realisasi pembelian tersimpan.'))
  const values = (line: RequestedItem) => amounts[line.id] ?? defaultPurchase(line)
  const total = item.items.reduce((sum, line) => {
    const { qty, price } = values(line)
    return decimalQty.test(qty) && decimalMoney.test(price)
      ? sum + (stockMillis(qty) * cents(price) + 500n) / 1000n : sum
  }, 0n)
  const needsNote = item.items.some((line) => stockMillis(values(line).qty || '0') !== stockMillis(line.requested))
    || (item.estimated !== null && total !== cents(item.estimated))

  if (suppliers.result.status === 'error') return <CatalogState error={suppliers.result.description} retry={suppliers.retry} />
  if (suppliers.result.status !== 'ready') return <LoadingState label="Memuat supplier…" />
  const choices = options(suppliers.result.data.filter((entry) => entry.active || entry.id === supplier))
  if (workshopPartsEnabled) choices.push({ value: 'occasional', label: 'Bengkel sekitar / penjual insidental' })

  function change(line: RequestedItem, patch: Partial<PurchaseValues>) {
    setAmounts((current) => ({ ...current, [line.id]: { ...(current[line.id] ?? defaultPurchase(line)), ...patch } }))
  }

  return <Card className="p-4 sm:p-5"><form className="grid min-w-0 gap-4" onSubmit={(event) => onFormSubmit(event, () => void command.submit(async () => {
    if (!supplier || (occasional && !seller.trim()) || !date || (!reference.trim() && !file)) {
      throw new Error('Isi penjual, tanggal, dan nomor atau lampiran bukti.')
    }
    const items = item.items.flatMap((line) => {
      const { qty, price } = values(line)
      if (!qty || stockMillis(qty) === 0n) return []
      if (!decimalQty.test(qty) || !decimalMoney.test(price)) throw new Error('Periksa jumlah dan harga pada setiap barang yang dibeli.')
      if (stockMillis(qty) > stockMillis(line.requested)) throw new Error('Jumlah melampaui ACC. Simpan revisi pengajuan terlebih dahulu.')
      return [{ item_id: line.id, qty: decimal(qty), unit_price: price }]
    })
    if (!items.length) throw new Error('Isi jumlah aktual minimal satu sparepart.')
    if (item.budget !== null && total > cents(item.budget)) throw new Error('Total melampaui ACC. Simpan revisi pengajuan terlebih dahulu.')
    if (needsNote && !deviation.trim()) throw new Error('Isi alasan selisih jumlah atau nilai pembelian.')
    return { p_id: item.id, p_version: item.version, p_supplier: occasional ? null : supplier, p_date: date, p_reference: optional(reference),
      ...(occasional ? { p_occasional_supplier: seller.trim() } : {}),
      ...await attachment(file), p_note: optional(note), p_deviation: optional(deviation), p_items: items }
  }))}>
    <fieldset disabled={command.saving} className="grid min-w-0 gap-4">
      <legend className="mb-3 font-semibold">Pembelian aktual</legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {item.supplier_id ? <div><strong>Supplier sesuai ACC</strong><p className="wrap-anywhere">{item.supplier}</p></div>
          : <SupplierChoice label="Supplier aktual" value={supplier} change={setSupplier} choices={choices} required />}
        {occasional && <FormField label="Nama penjual aktual" required>{(field) => <Input {...field} required value={seller}
          maxLength={160} onChange={(event) => setSeller(event.target.value)} />}</FormField>}
        <FormField label="Tanggal pembelian" required>{(field) =>
          <DatePicker {...field} value={date}
            min={item.decided_at ? dateParts.format(new Date(item.decided_at)) : undefined}
            max={dateParts.format(new Date())} onChange={setDate} />}</FormField>
        <FormField label="Nomor nota atau invoice">{(field) =>
          <Input {...field} value={reference} maxLength={200} onChange={(event) => setReference(event.target.value)} />}</FormField>
        <FormField label="Lampiran bukti" hint="PDF, JPEG, atau PNG maksimal 2 MB. Isi nomor bukti jika tanpa lampiran.">{(field) =>
          <Input {...field} type="file" className="block min-w-0 max-w-full" accept={Object.keys(evidenceExtensions).join(',')}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)} />}</FormField>
      </div>
      {item.items.map((line) => <fieldset key={line.id} className="grid min-w-0 gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
        <legend className="max-w-full px-1 font-semibold wrap-anywhere">{line.name}</legend>
        <p className="subheading wrap-anywhere sm:col-span-2">{sparepartVariantEnabled ? procurementVariantText(line) : line.sku} · ACC {showQty(line.requested, line.unit)}</p>
        <Quantity title={'Jumlah dibeli · ' + line.unit} value={values(line).qty} change={(qty) => change(line, { qty })} whole={line.whole_quantity} />
        <MoneyField label="Harga beli per satuan" value={values(line).price} change={(price) => change(line, { price })}
          required={stockMillis(values(line).qty || '0')>0n} />
      </fieldset>)}
      <p><strong>Total pembelian</strong> {formatRupiahCents(total)}</p>
      <Note label="Alasan selisih dari pengajuan" value={deviation} onChange={setDeviation} required={needsNote} />
      <Note label="Catatan pembelian" value={note} onChange={setNote} />
    </fieldset>
    <FormActions {...command} label="Simpan pembelian" back={procurementPath + '/' + item.id} extra={item.can_revise && !command.saving &&
      <ButtonLink variant="ghost" to={procurementPath + '/' + item.id + '/revisi'}>Revisi pengajuan</ButtonLink>} />
  </form></Card>
}

function availableToReceive(line: RequestedItem) {
  return line.purchase_line_id !== null && stockMillis(line.outstanding ?? '0') > 0n
}

export function ReceivingForm({ api, item, onSaved }: FormProps) {
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const command = useProcurementCommand(api.receive, () => onSaved('Penerimaan tersimpan dan stok sudah diperbarui.'))
  const purchase = item.purchase
  if (!purchase) return null

  return <Card className="p-4 sm:p-5"><form className="grid min-w-0 gap-4" onSubmit={(event) => onFormSubmit(event, () => void command.submit(() => {
    const items = item.items.filter(availableToReceive).flatMap((line) => {
      const qty = quantities[line.id] ?? ''
      if (!qty || stockMillis(qty) === 0n) return []
      if (!decimalQty.test(qty) || stockMillis(qty) > stockMillis(line.outstanding ?? '0')) {
        throw new Error('Jumlah aktual harus valid dan paling banyak sebesar sisa pembelian untuk ' + line.name + ' · ' + line.sku + '.')
      }
      return line.purchase_line_id ? [{ purchase_line_id: line.purchase_line_id, qty: decimal(qty) }] : []
    })
    if (!items.length) throw new Error('Isi jumlah aktual untuk setidaknya satu barang yang diterima.')
    return { p_id: item.id, p_purchase: purchase.id, p_revision: purchase.receiving_revision, p_note: optional(note), p_items: items }
  }))}>
    <fieldset disabled={command.saving} className="grid min-w-0 gap-4">
      <legend className="mb-3 font-semibold">Terima barang dari {purchase.number}</legend>
      <p className="wrap-anywhere"><strong>Supplier</strong> {purchase.supplier}</p>
      {item.items.filter((line) => line.purchase_line_id).map((line) =>
        <fieldset key={line.id} className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
          <legend className="max-w-full px-1 font-semibold wrap-anywhere">{line.name}</legend>
          <p className="subheading wrap-anywhere">{sparepartVariantEnabled ? procurementVariantText(line) : line.sku} · Rak utama {line.rack ?? 'Belum ditetapkan'}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>Dibeli {showQty(line.purchased, line.unit)}</span>
            <span>Sudah diterima {showQty(line.received, line.unit)}</span>
            <strong>Sisa {showQty(line.outstanding, line.unit)}</strong>
          </div>
          {availableToReceive(line) && <div className="min-w-0 max-w-xs">
            <Quantity title={'Jumlah diterima · ' + line.unit} value={quantities[line.id] ?? ''}
              whole={line.whole_quantity} change={(qty) => setQuantities((current) => ({ ...current, [line.id]: qty }))} />
          </div>}
        </fieldset>)}
      <Note label="Catatan penerimaan" value={note} onChange={setNote} hint="Opsional. Isi kondisi barang atau selisih fisik." />
    </fieldset>
    <FormActions {...command} label="Simpan penerimaan" back={procurementPath + '/' + item.id}
      extra={command.error && !command.saving && <Link className="self-center font-bold text-action underline-offset-4 hover:underline"
        to={procurementPath + '/' + item.id}>
        Periksa riwayat penerimaan</Link>} />
  </form></Card>
}
