import { useCallback, useRef, useState } from 'react'
import { formatRupiah, parseRupiahInput } from '../../shared/rupiah'
import { Button, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { addToMasterError, usePriceList } from './priceListApi'
import type { AddedPart, PriceListItem } from './priceListApi'

/** Form kecil di dalam halaman atau form lain, jadi tidak memakai elemen form sendiri. */
export function AddToMaster({ item, onAdded, onClose }: { item: PriceListItem; onClose?: () => void; onAdded: (part: AddedPart, signal: AbortSignal) => Promise<void> | void }) {
  const { api, isOwner } = usePriceList()
  const command = useCommand()
  const request = useRef<{ key: string; body: string } | null>(null)
  // Dengan onClose, tombol pembukanya ada di tabel dan form langsung terbuka.
  const [open, setOpen] = useState(Boolean(onClose))
  const close = onClose ?? (() => setOpen(false))
  const [unit, setUnit] = useState('pcs')
  const [cost, setCost] = useState('')
  const [price, setPrice] = useState('')
  const [error, setError] = useState('')
  const save = () => {
    const costValue = cost.trim() ? parseRupiahInput(cost) : null
    const priceValue = price.trim() ? parseRupiahInput(price) : null
    if (!unit.trim()) return setError('Isi satuan barang.')
    if (isOwner && !(Number(priceValue) > 0)) return setError('Isi harga jual lebih dari Rp. 0.')
    if (cost.trim() && costValue === null) return setError('Periksa harga modal.')
    // Kunci sama untuk isian yang sama, jadi mengulang setelah koneksi putus tidak menggandakan barang.
    const body = JSON.stringify([unit.trim(), costValue, priceValue])
    if (request.current?.body !== body) request.current = { key: crypto.randomUUID(), body }
    const { key } = request.current
    setError('')
    void command.execute(async (signal) => {
      await onAdded(await api.addToMaster(key, item.id, unit.trim(), costValue, priceValue, signal), signal)
    }, close, (failure) => setError(addToMasterError(failure)))
  }
  if (!open) return <Button variant="light" className="justify-self-start" aria-label={`Masukkan ${item.partNumber} ke Master`} onClick={() => setOpen(true)}>Masukkan ke Master</Button>
  return <div role="group" aria-label={`Masukkan ${item.partNumber} ke Master`} className="grid min-w-0 gap-3 rounded-lg border border-line p-3"
    onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); save() } }}>
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      <FormField label="Satuan" required>{(props) => <Input {...props} value={unit} maxLength={24} disabled={command.pending} onChange={(event) => setUnit(event.target.value)} />}</FormField>
      {isOwner && <>
        <FormField label="Harga modal" hint="Opsional.">{(props) => <RupiahInput {...props} value={cost} disabled={command.pending} onValueChange={setCost} />}</FormField>
        <FormField label="Harga jual" required hint={`Harga acuan ${formatRupiah(item.price)}`}>{(props) => <RupiahInput {...props} value={price} disabled={command.pending} onValueChange={setPrice} />}</FormField>
      </>}
    </div>
    {item.models.length > 0 && <p className="field-hint wrap-anywhere">Langsung terhubung ke mobil: {item.models.join(', ')}</p>}
    {item.supplier && <p className="field-hint wrap-anywhere">Pemasok: {item.supplier}</p>}
    <p className="field-hint">{isOwner ? 'Barang langsung aktif dengan stok 0.' : 'Barang diajukan dengan stok 0. Owner menetapkan harga jualnya.'}</p>
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    <div className="flex min-w-0 flex-wrap gap-2">
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : isOwner ? 'Simpan ke Master' : 'Ajukan ke Owner'}</Button>
      <Button variant="ghost" disabled={command.pending} onClick={close}>Batal</Button>
    </div>
  </div>
}

/** Hasil Daftar Harga Pemasok di bawah pencarian master, untuk barang yang belum ada di master. */
export function PriceListPicker({ query, onAdded, onBypass }: { query: string; /** Pakai tanpa masuk Master. */ onBypass?: (item: PriceListItem) => void; onAdded: (part: AddedPart, signal: AbortSignal) => Promise<void> | void }) {
  const { api } = usePriceList()
  const term = query.trim()
  const enough = term.length >= 3
  const reader = useCallback((signal: AbortSignal) => api.search(term.slice(0, 100), 0, signal), [api, term])
  const { result, retry } = useRead(enough ? reader : null, 300)
  if (!enough) return null
  const items = result.status === 'ready' ? result.data.items.filter(({ master }) => !master) : []
  return <section aria-label="Daftar Harga Pemasok" className="grid min-w-0 gap-2 border-t border-line pt-3">
    <h3 className="text-sm font-semibold">Dari Daftar Harga Pemasok</h3>
    {result.status === 'loading' && <p role="status" className="field-hint">Mencari…</p>}
    {result.status === 'error' && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="field-error">{result.description}</p>
      <Button variant="ghost" onClick={retry}>Coba lagi</Button></div>}
    {result.status === 'ready' && items.length === 0 && <p className="field-hint">Tidak ada barang lain di Daftar Harga.</p>}
    {items.length > 0 && <ul className="grid min-w-0 gap-3" aria-label="Barang di Daftar Harga">{items.map((item) => <li key={item.id} className="grid min-w-0 gap-1 wrap-anywhere">
      <div className="flex min-w-0 flex-wrap items-center gap-2"><strong>{item.partNumber}</strong>{item.replaced && <StatusBadge>Nomor sudah diganti</StatusBadge>}</div>
      <p className="field-hint">{[item.name, item.brand, `acuan ${formatRupiah(item.price)}`].join(' · ')}</p>
      {onBypass && <Button className="justify-self-start" aria-label={`Pakai ${item.partNumber} sebagai stok bypass`} onClick={() => onBypass(item)}>Pakai (Stok Bypass)</Button>}
      <AddToMaster item={item} onAdded={async (part, signal) => { await onAdded(part, signal); retry() }} />
    </li>)}</ul>}
    {result.status === 'ready' && result.data.total > 20 && <p className="field-hint">Menampilkan 20 hasil pertama. Ketik part number lebih lengkap.</p>}
  </section>
}
