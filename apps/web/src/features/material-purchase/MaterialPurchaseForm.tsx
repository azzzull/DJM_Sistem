import { useCallback, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { PackagePlus, Trash2 } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { formatRupiahCents } from '../../shared/rupiah'
import { CatalogPicker, SearchableCombobox } from '../../shared/ui/Combobox'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { Button, Card, FormField, Input } from '../../shared/ui/primitives'
import { DatePicker } from '../../shared/ui/DatePicker'
import { useCurrentStaff } from '../auth/AuthProvider'
import { useInventory } from '../inventory-master/inventoryApi'
import { PartCodes } from '../inventory-master/InventoryUi'
import { PriceListPicker } from '../price-list/PriceListPicker'
import type { AddedPart } from '../price-list/priceListApi'
import { StockQuantityInput, stockMillis } from '../inventory-stock/StockQuantityInput'
import { quantityText } from '../pkb/PkbEstimationForms'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { jakartaDate, materialPurchaseError, materialPurchasePath, useMaterialPurchase } from './materialPurchaseApi'
import type { LinePayload, MaterialPart, MaterialPurchase, MaterialPurchaseApi } from './materialPurchaseApi'
import { averagedCostCents, centsText, decimalCents, lineCents, priceCents, qtyMillis, qtyPayload } from './materialPurchaseMath'

type Base = { key: string; qty: string; price: string }
type ExistingLine = Base & { kind: 'existing'; part: MaterialPart }
type NewLine = Base & {
  kind: 'new'; productId: string; productName: string; unit: string; category: string; brandId: string
  series: string; specification: string; partNumber: string; minimum: string; selling: string
}
type Line = ExistingLine | NewLine
const money = (value: string) => formatRupiahCents(decimalCents(value))
const newProduct = '__baru__'
const blankNew = (): NewLine => ({ key: crypto.randomUUID(), kind: 'new', productId: '', productName: '', unit: '', category: '', brandId: '',
  series: '', specification: '', partNumber: '', minimum: '0', selling: '', qty: '1', price: '' })

export default function MaterialPurchaseForm({ id }: { id?: string }) {
  const api = useMaterialPurchase()
  const partsRead = useCallback((signal: AbortSignal) => api.parts(signal), [api])
  const parts = useRead(partsRead)
  const detailRead = useCallback((signal: AbortSignal) => api.detail(id!, signal), [api, id])
  const detail = useRead(id ? detailRead : null)
  const back = id ? `${materialPurchasePath}/${id}` : materialPurchasePath
  const header = <>
    <PageHeader back={{ to: back, label: id ? 'Kembali ke nota' : 'Belanja Material' }} title={id ? 'Ubah Belanja' : 'Catat Belanja'}
      description="Daftar barang yang dibeli, jumlah, dan harga beli per satuan. Total mengikuti harga beli." />
  </>
  if (parts.result.status === 'idle' || parts.result.status === 'loading' || detail.result.status === 'loading')
    return <>{header}<LoadingState label="Memuat daftar barang…" /></>
  if (parts.result.status === 'error') return <>{header}<Card className="p-4"><ErrorState title="Daftar barang gagal dimuat" description={parts.result.description} onRetry={parts.retry} /></Card></>
  if (detail.result.status === 'error') return <>{header}<Card className="p-4"><ErrorState title="Belanja gagal dimuat" description={detail.result.description} onRetry={detail.retry} /></Card></>
  const purchase = detail.result.status === 'ready' ? detail.result.data : null
  if (id && (!purchase || purchase.status !== 'ordered')) return <>{header}<Card className="p-4"><ErrorState title="Belanja tidak dapat diubah"
    description={purchase ? 'Hanya belanja berstatus Dipesan yang dapat diubah.' : 'Belanja tidak ditemukan.'} /></Card></>
  return <>{header}<PurchaseEditor api={api} parts={parts.result.data} purchase={purchase} /></>
}

function initialLines(parts: MaterialPart[], purchase: MaterialPurchase | null, sku: string | null): Line[] {
  if (purchase) return purchase.lines.flatMap((line) => {
    const part = parts.find((item) => item.id === line.sparepart_id)
    return part ? [{ key: line.id, kind: 'existing', part, qty: qtyPayload(line.qty.replace(/\.?0+$/, '')), price: line.unit_cost.replace(/\.00$/, '') } as const] : []
  })
  const part = sku ? parts.find((item) => item.id === sku) : undefined
  return part ? [{ key: crypto.randomUUID(), kind: 'existing', part, qty: '1', price: (part.last_cost ?? part.unit_cost ?? '').replace(/\.00$/, '') }] : []
}

function PurchaseEditor({ api, parts, purchase }: { api: MaterialPurchaseApi; parts: MaterialPart[]; purchase: MaterialPurchase | null }) {
  const staff = useCurrentStaff()
  const isOwner = staff?.role === 'owner'
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const searchId = useId()
  const [lines, setLines] = useState<Line[]>(() => initialLines(parts, purchase, params.get('sku')))
  const [query, setQuery] = useState('')
  const [date, setDate] = useState(purchase?.purchase_date ?? jakartaDate())
  const [supplier, setSupplier] = useState(purchase?.supplier_name ?? '')
  const [note, setNote] = useState(purchase?.note ?? '')
  const [status, setStatus] = useState<'received' | 'ordered'>(purchase ? 'ordered' : 'received')
  const [error, setError] = useState('')
  const request = useRef<{ key: string; body: string } | null>(null)
  const command = useCommand()
  const missing = purchase ? purchase.lines.length - lines.length : 0
  const hasNew = lines.some((line) => line.kind === 'new')

  const update = (key: string, change: Partial<ExistingLine> | Partial<NewLine>) => {
    setError('')
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...change } as Line : line))
  }
  const remove = (key: string) => { setError(''); setLines((current) => current.filter((line) => line.key !== key)) }
  const addPart = (partId: string) => {
    const part = parts.find((item) => item.id === partId)
    setQuery('')
    if (!part) return
    setError('')
    if (lines.some((line) => line.kind === 'existing' && line.part.id === part.id)) { setError(`${part.name} sudah ada di daftar. Ubah jumlahnya.`); return }
    setLines((current) => [...current, { key: crypto.randomUUID(), kind: 'existing', part, qty: '1',
      price: (part.last_cost ?? part.unit_cost ?? '').replace(/\.00$/, '') }])
  }
  async function addCatalogPart({ id }: AddedPart, signal: AbortSignal) {
    const part = (await api.parts(signal)).find((entry) => entry.id === id)
    if (!part) throw new Error('Sparepart baru belum terbaca.')
    setLines((current) => [...current, { key: crypto.randomUUID(), kind: 'existing', part, qty: '1', price: part.unit_cost?.replace(/\.00$/, '') ?? '' }])
    setError('')
    setQuery('')
  }
  const term = query.trim().toLocaleLowerCase('id-ID')
  const matches = term.length < 2 ? [] : parts.filter((part) => [part.name, part.sku, part.part_number].some((field) =>
    field?.toLocaleLowerCase('id-ID').includes(term))).slice(0, 30)
  const total = lines.reduce((sum, line) => {
    const qty = qtyMillis(line.qty); const price = priceCents(line.price)
    return qty === null || price === null ? sum : sum + lineCents(qty, price)
  }, 0n)

  function payload(): LinePayload[] | string {
    if (!lines.length) return 'Tambahkan minimal satu barang.'
    if (lines.length > 100) return 'Maksimal 100 barang per belanja.'
    const result: LinePayload[] = []
    for (const [index, line] of lines.entries()) {
      const label = line.kind === 'existing' ? line.part.name : `Barang baru ${index + 1}`
      const qty = qtyMillis(line.qty)
      const price = priceCents(line.price)
      if (qty === null) return `Isi jumlah ${label} lebih dari 0.`
      if (price === null) return `Isi harga beli ${label}.`
      const whole = line.kind === 'existing' ? line.part.whole_quantity : /^oli kemasan$/i.test(line.category.trim().replace(/\s+/g, ' '))
      if (whole && qty % 1000n !== 0n) return `Jumlah ${label} harus bilangan bulat.`
      const base = { qty: qtyPayload(line.qty), unit_cost: centsText(price) }
      if (line.kind === 'existing') { result.push({ sparepart_id: line.part.id, ...base }); continue }
      if (!line.productId) return `Pilih barang untuk ${label}.`
      if (line.productId === newProduct && (!line.productName.trim() || !line.unit.trim())) return `Isi nama barang dan satuan untuk ${label}.`
      if (!/^\d{1,13}$/.test(line.minimum.trim() || '0')) return `Stok minimum ${label} harus bilangan bulat.`
      const selling = line.selling.trim() ? priceCents(line.selling) : null
      if (line.selling.trim() && selling === null) return `Harga jual ${label} tidak valid.`
      result.push({ ...base, new: {
        ...(line.productId === newProduct
          ? { product_name: line.productName.trim(), unit: line.unit.trim(), category: line.category.trim() || null }
          : { product_id: line.productId }),
        brand_id: line.brandId || null, series: line.series.trim() || null, specification: line.specification.trim() || null,
        part_number: line.partNumber.trim() || null, minimum_stock: line.minimum.trim() || '0',
        ...(isOwner && selling !== null && { selling_price: centsText(selling) }),
      } })
    }
    return result
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const items = payload()
    if (typeof items === 'string') { setError(items); return }
    if (!date || date > jakartaDate()) { setError('Tanggal belanja tidak boleh di masa depan.'); return }
    const args = { id: purchase?.id ?? null, version: purchase?.version ?? null, status, date, supplier_id: null,
      supplier_name: supplier.trim() || null, note: note.trim() || null, lines: items }
    // Kunci sama untuk mengulang isian identik (aman dari dobel simpan); kunci baru bila isian berubah.
    const body = JSON.stringify(args)
    if (request.current?.body !== body) request.current = { key: crypto.randomUUID(), body }
    const key = request.current.key
    setError('')
    void command.execute((signal) => api.save(key, args, signal),
      (saved) => navigate(`${materialPurchasePath}/${saved.id}`, { replace: true, state: { saved: true } }),
      (failure) => setError(materialPurchaseError(failure)))
  }

  return <form className="grid min-w-0 gap-4" noValidate onSubmit={submit} aria-label="Formulir belanja">
    <fieldset disabled={command.pending} className="grid min-w-0 gap-4 border-0 p-0">
      <legend className="sr-only">Isi belanja</legend>
      <Card className="grid min-w-0 gap-3 p-4 sm:p-5">
        <h2 className="belanja-title">Barang dibeli</h2>
        {missing > 0 && <p role="alert" className="field-error">{missing} barang di belanja ini sudah nonaktif dan tidak dapat dimuat.</p>}
        <div className="form-field">
          <label className="field-label" htmlFor={searchId}>Cari sparepart</label>
          <SearchableCombobox id={searchId} query={query} onQuery={setQuery} onSelect={addPart} placeholder="Nama, SKU, atau nomor part"
            options={matches.map((part) => ({ id: part.id, label: `${[part.part_number, part.name, part.sku].filter(Boolean).join(' · ')} · stok ${quantityText(part.stock, part.unit)}${
              part.master_status !== 'active' ? ' · menunggu persetujuan' : ''}` }))} />
          {term.length >= 2 && !matches.length && <p className="field-hint" role="status">
            Tidak ada di Master Sparepart. Pilih dari Daftar Harga di bawah, atau gunakan “Barang baru”.</p>}
        </div>
        <PriceListPicker query={query} onAdded={addCatalogPart} />
        {lines.length > 0 && <ul className="belanja-lines" aria-label="Barang di belanja">
          {lines.map((line, index) => line.kind === 'existing'
            ? <ExistingLineCard key={line.key} line={line} status={status} onChange={(change) => update(line.key, change)} onRemove={() => remove(line.key)} />
            : <NewLineCard key={line.key} line={line} index={index + 1} isOwner={isOwner}
              onChange={(change) => update(line.key, change)} onRemove={() => remove(line.key)} />)}
        </ul>}
        <Button variant="ghost" className="justify-self-start" onClick={() => { setError(''); setLines((current) => [...current, blankNew()]) }}>
          <PackagePlus size={16} aria-hidden="true" />Barang baru
        </Button>
        {hasNew && <p className="field-hint">{isOwner
          ? 'Barang baru dengan harga jual langsung Aktif. Tanpa harga jual, barang menunggu harga dari Owner di Master Sparepart.'
          : 'Barang baru menunggu harga jual dari Owner. Stok tetap tercatat dan harga modal diambil dari belanja ini.'}</p>}
      </Card>

      <Card className="grid min-w-0 gap-4 p-4 sm:p-5">
        <h2 className="belanja-title">Detail nota</h2>
        <div className="grid min-w-0 gap-4 min-[550px]:grid-cols-2">
          <FormField label="Tanggal belanja" required>{(props) => <DatePicker {...props} value={date} max={jakartaDate()}
            onChange={(next) => { setError(''); setDate(next) }} />}</FormField>
          <FormField label="Toko / supplier" hint="Opsional.">{(props) => <Input {...props} value={supplier} maxLength={160} autoComplete="off"
            onChange={(event) => { setError(''); setSupplier(event.target.value) }} />}</FormField>
        </div>
        <FormField label="Catatan" hint="Opsional, misalnya nomor nota toko.">{(props) => <Input {...props} value={note} maxLength={500}
          onChange={(event) => { setError(''); setNote(event.target.value) }} />}</FormField>
        {!purchase && <fieldset className="grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1 text-sm font-semibold">Status barang</legend>
          <div role="radiogroup" aria-label="Status barang" className="flex min-w-0 flex-wrap gap-2">
            <label className="qs-radio"><input type="radio" name="belanja-status" checked={status === 'received'}
              onChange={() => { setError(''); setStatus('received') }} />Sudah diterima</label>
            <label className="qs-radio"><input type="radio" name="belanja-status" checked={status === 'ordered'}
              onChange={() => { setError(''); setStatus('ordered') }} />Baru dipesan</label>
          </div>
          <p className="field-hint">{status === 'received' ? 'Stok langsung bertambah dan harga modal diperbarui saat disimpan.'
            : 'Stok belum bertambah. Tekan “Terima Barang” di nota saat barang datang.'}</p>
        </fieldset>}
      </Card>
    </fieldset>
    <div className="action-bar belanja-action-bar">
      <p className="belanja-total"><span>Total belanja</span><strong>{formatRupiahCents(total)}</strong></p>
      {error && <p role="alert" className="field-error wrap-anywhere basis-full">{error}</p>}
      <Button type="submit" disabled={command.pending}>{command.pending ? 'Menyimpan…'
        : purchase ? 'Simpan Perubahan' : status === 'received' ? 'Simpan & Masukkan Stok' : 'Simpan Pesanan'}</Button>
    </div>
  </form>
}

function LineMoney({ line }: { line: Line }) {
  const qty = qtyMillis(line.qty); const price = priceCents(line.price)
  return <span className="belanja-amount">{qty === null || price === null ? '—' : formatRupiahCents(lineCents(qty, price))}</span>
}

function QtyPrice({ line, unit, name, onChange }: { line: Line; unit: string; name: string; onChange: (change: Partial<Base>) => void }) {
  const qty = qtyMillis(line.qty)
  return <div className="belanja-line-controls">
    <FormField label={`Jumlah (${unit || 'satuan'})`}>{(props) => <StockQuantityInput {...props} label={`Jumlah ${name}`} value={line.qty} positive
      aria-label={`Jumlah ${name}`} aria-invalid={line.qty && qty === null ? true : undefined} onValueChange={(value) => onChange({ qty: value })} />}</FormField>
    <FormField label="Harga beli / satuan">{(props) => <RupiahInput {...props} aria-label={`Harga beli ${name}`} value={line.price}
      onValueChange={(price) => onChange({ price })} />}</FormField>
  </div>
}

function ExistingLineCard({ line, status, onChange, onRemove }: {
  line: ExistingLine; status: 'received' | 'ordered'; onChange: (change: Partial<ExistingLine>) => void; onRemove: () => void
}) {
  const { part } = line
  const qty = qtyMillis(line.qty); const price = priceCents(line.price)
  const cost = part.unit_cost === null ? null : decimalCents(part.unit_cost)
  const stock = stockMillis(part.stock)
  const preview = status === 'received' && part.master_status === 'active' && qty !== null && price !== null
    ? averagedCostCents(stock, cost, qty, price) : null
  return <li>
    <div className="belanja-line-head">
      <div className="min-w-0">
        <strong className="wrap-anywhere">{part.name}</strong>
        <p className="field-hint"><PartCodes item={part} />{' · '}{[`stok ${quantityText(part.stock, part.unit)}`, part.unit_cost && `modal ${money(part.unit_cost)}`,
          part.last_cost && `beli terakhir ${money(part.last_cost)}`, part.master_status !== 'active' && 'menunggu persetujuan Owner']
          .filter(Boolean).join(' · ')}</p>
      </div>
      <Button variant="ghost" className="icon-button" aria-label={`Hapus ${part.name}`} onClick={onRemove}><Trash2 size={16} aria-hidden="true" /></Button>
    </div>
    <QtyPrice line={line} unit={part.unit} name={part.name} onChange={onChange} />
    <p className="belanja-line-foot"><span className="field-hint">{preview !== null && cost !== preview
      ? `Modal menjadi ${formatRupiahCents(preview)} (rata-rata)` : ''}</span><LineMoney line={line} /></p>
  </li>
}

function NewLineCard({ line, index, isOwner, onChange, onRemove }: {
  line: NewLine; index: number; isOwner: boolean; onChange: (change: Partial<NewLine>) => void; onRemove: () => void
}) {
  const { api: inventory } = useInventory()
  const productsRead = useCallback((signal: AbortSignal) => inventory.listProducts(signal), [inventory])
  const brandsRead = useCallback((signal: AbortSignal) => inventory.listPartBrands(signal), [inventory])
  const products = useRead(productsRead)
  const brands = useRead(brandsRead)
  const productList = products.result.status === 'ready' ? products.result.data : []
  const brandList = brands.result.status === 'ready' ? brands.result.data : []
  const product = productList.find((item) => item.id === line.productId)
  const unit = product?.unit ?? line.unit
  const category = product?.category ?? line.category
  const oil = /^oli kemasan$/i.test((category ?? '').trim().replace(/\s+/g, ' '))
  const name = `barang baru ${index}`
  return <li className="belanja-line-new">
    <div className="belanja-line-head">
      <strong>Barang baru</strong>
      <Button variant="ghost" className="icon-button" aria-label={`Hapus ${name}`} onClick={onRemove}><Trash2 size={16} aria-hidden="true" /></Button>
    </div>
    {(products.result.status === 'error' || brands.result.status === 'error') && <ErrorState title="Data barang atau merek gagal dimuat"
      description={products.result.status === 'error' ? products.result.description : brands.result.status === 'error' ? brands.result.description : ''}
      onRetry={() => { products.retry(); brands.retry() }} />}
    <FormField label="Barang" required hint="Pilih barang yang sudah ada, atau buat barang baru.">{(props) => <CatalogPicker {...props}
      searchLabel={`Cari barang untuk ${name}`} value={line.productId} placeholder={products.result.status === 'ready' ? 'Pilih barang' : 'Memuat barang…'}
      onChange={(productId) => onChange({ productId })} options={[{ id: newProduct, label: '+ Barang baru (belum ada di daftar)' },
        ...productList.map((item) => ({ id: item.id, label: `${item.name} · ${item.unit}${item.category ? ` · ${item.category}` : ''}` }))]} />}</FormField>
    {line.productId === newProduct && <div className="grid min-w-0 gap-3 min-[550px]:grid-cols-3">
      <FormField label="Nama barang" required hint="Tanpa merek, misalnya Kampas Rem Depan.">{(props) => <Input {...props} value={line.productName}
        maxLength={200} autoComplete="off" onChange={(event) => onChange({ productName: event.target.value })} />}</FormField>
      <FormField label="Satuan" required hint={oil ? 'Isi botol atau kemasan.' : 'Contoh: pcs, set, botol.'}>{(props) => <Input {...props}
        value={line.unit} maxLength={24} onChange={(event) => onChange({ unit: event.target.value })} />}</FormField>
      <FormField label="Kategori" hint="Oli dalam botol: Oli Kemasan.">{(props) => <Input {...props} value={line.category} maxLength={80}
        onChange={(event) => onChange({ category: event.target.value })} />}</FormField>
    </div>}
    <div className="grid min-w-0 gap-3 min-[550px]:grid-cols-2">
      <FormField label="Merek" hint={oil ? 'Wajib untuk oli kemasan.' : 'Merek + nomor part mencegah varian ganda.'}>{(props) => <CatalogPicker {...props}
        searchLabel={`Cari merek untuk ${name}`} value={line.brandId} placeholder="Pilih merek"
        onChange={(brandId) => onChange({ brandId: brandId === 'none' ? '' : brandId })}
        options={[{ id: 'none', label: 'Tanpa merek' }, ...brandList.map((brand) => ({ id: brand.id, label: brand.name }))]} />}</FormField>
      <FormField label="Seri" hint="Opsional, misalnya Helix HX7.">{(props) => <Input {...props} value={line.series} maxLength={80}
        onChange={(event) => onChange({ series: event.target.value })} />}</FormField>
      <FormField label="Spesifikasi" hint={oil ? 'Akhiri dengan ukuran, misalnya 10W-30 1 L.' : 'Opsional.'}>{(props) => <Input {...props}
        value={line.specification} maxLength={200} onChange={(event) => onChange({ specification: event.target.value })} />}</FormField>
      <FormField label="Nomor part" hint="Opsional.">{(props) => <Input {...props} value={line.partNumber} maxLength={100} spellCheck={false}
        autoCapitalize="none" onChange={(event) => onChange({ partNumber: event.target.value })} />}</FormField>
      <FormField label="Stok minimum" hint="Notifikasi stok menipis saat stok mencapai angka ini.">{(props) => <Input {...props}
        inputMode="numeric" value={line.minimum} maxLength={13} onChange={(event) => onChange({ minimum: event.target.value })} />}</FormField>
      {isOwner && <FormField label="Harga jual" hint="Opsional. Kosongkan untuk diisi nanti di Master Sparepart.">{(props) =>
        <RupiahInput {...props} value={line.selling} onValueChange={(selling) => onChange({ selling })} />}</FormField>}
    </div>
    <QtyPrice line={line} unit={unit} name={name} onChange={onChange} />
    <p className="belanja-line-foot"><span className="field-hint">{isOwner && line.selling.trim() ? 'Langsung Aktif' : 'Menunggu harga jual Owner'}</span>
      <LineMoney line={line} /></p>
  </li>
}
