import { useCallback, useRef, useState } from 'react'
import { parseRupiahInput } from '../../shared/rupiah'
import { CatalogPicker } from '../../shared/ui/Combobox'
import { ErrorState } from '../../shared/ui/feedback'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import type { AddedPart } from '../price-list/priceListApi'
import { inventoryWriteError, useInventory } from './inventoryApi'

/** Sparepart baru ke Master dari dalam form lain, jadi tidak memakai elemen form sendiri. */
export function QuickPartForm({ name: initialName, onAdded, onClose }: {
  name: string; onAdded: (part: AddedPart & { name: string }, signal: AbortSignal) => Promise<void> | void; onClose: () => void
}) {
  const { api, isOwner } = useInventory()
  const readBrands = useCallback((signal: AbortSignal) => api.listPartBrands(signal), [api])
  const brands = useRead(readBrands)
  const [newBrands, setNewBrands] = useState<{ id: string; name: string }[]>([])
  const [name, setName] = useState(initialName)
  const [brand, setBrand] = useState('')
  const [partNumber, setPartNumber] = useState('')
  const [unit, setUnit] = useState('pcs')
  const [cost, setCost] = useState('')
  const [price, setPrice] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  const request = useRef<{ key: string; body: string } | null>(null)
  const known = brands.result.status === 'ready' ? brands.result.data : []
  const options = [...known, ...newBrands.filter(({ id }) => !known.some((item) => item.id === id))]

  function addBrand(label: string) {
    setError('')
    void command.execute((signal) => api.createPartReference('brand', label.slice(0, 100), signal), (saved) => {
      setNewBrands((current) => [...current, saved])
      setBrand(saved.id)
    }, (failure) => setError(inventoryWriteError(failure)))
  }

  function save() {
    const costValue = cost.trim() ? parseRupiahInput(cost) : null
    const priceValue = price.trim() ? parseRupiahInput(price) : null
    if (!name.trim() || !brand || !partNumber.trim() || !unit.trim()) return setError('Isi nama, merek, nomor part, dan satuan.')
    if (isOwner && !(Number(priceValue) > 0)) return setError('Isi harga jual lebih dari Rp. 0.')
    if (cost.trim() && costValue === null) return setError('Periksa harga modal.')
    // Kunci sama untuk isian yang sama, jadi mengulang setelah koneksi putus tidak menggandakan barang.
    const body = JSON.stringify([name.trim(), brand, partNumber.trim(), unit.trim(), costValue, priceValue])
    if (request.current?.body !== body) request.current = { key: crypto.randomUUID(), body }
    const { key } = request.current
    setError('')
    void command.execute(async (signal) => {
      const [saved] = await api.registerVariants(key, name.trim(), '', [{ brand, partNumber: partNumber.trim(), specification: '', unit: unit.trim(),
        method: 'stock', rack: null, suppliers: [], models: [], opening: null, verified: false,
        pricing: isOwner ? { cost: costValue, price: priceValue!, free: false } : null }], signal)
      await onAdded({ id: saved!.id, sku: saved!.sku, active: isOwner, name: name.trim() }, signal)
    }, onClose, (failure) => setError(inventoryWriteError(failure)))
  }

  return <div role="group" aria-label="Sparepart baru" className="grid min-w-0 gap-3 rounded-lg border border-line p-3"
    onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); if (event.target.role !== 'combobox') save() } }}>
    <FormField label="Nama barang" required hint="Tanpa merek, misalnya Kampas Rem Depan.">{(props) => <Input {...props} value={name} maxLength={200}
      autoComplete="off" disabled={command.pending} onChange={(event) => setName(event.target.value)} />}</FormField>
    {brands.result.status === 'error' && <ErrorState title="Merek gagal dimuat" description={brands.result.description} onRetry={brands.retry} />}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <FormField label="Merek" required hint={isOwner ? 'Belum ada? Ketik lalu pilih + Tambah.' : 'Merek baru hanya bisa ditambah Owner.'}>{(props) => <CatalogPicker {...props}
        searchLabel="Cari merek sparepart" value={brand} placeholder={brands.result.status === 'loading' ? 'Memuat merek…' : 'Pilih merek'} onChange={setBrand}
        options={options.map((item) => ({ id: item.id, label: item.name }))} onCreate={isOwner && !command.pending ? addBrand : undefined} />}</FormField>
      <FormField label="Nomor part" required>{(props) => <Input {...props} value={partNumber} maxLength={100} autoCapitalize="none" spellCheck={false}
        disabled={command.pending} onChange={(event) => setPartNumber(event.target.value)} />}</FormField>
      <FormField label="Satuan" required>{(props) => <Input {...props} value={unit} maxLength={24} disabled={command.pending}
        onChange={(event) => setUnit(event.target.value)} />}</FormField>
      {isOwner && <>
        <FormField label="Harga modal" hint="Opsional.">{(props) => <RupiahInput {...props} value={cost} disabled={command.pending} onValueChange={setCost} />}</FormField>
        <FormField label="Harga jual" required>{(props) => <RupiahInput {...props} value={price} disabled={command.pending} onValueChange={setPrice} />}</FormField>
      </>}
    </div>
    <p className="field-hint">{isOwner ? 'Barang langsung aktif dengan stok 0.' : 'Barang diajukan dengan stok 0. Owner menetapkan harga jualnya.'}</p>
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    <div className="flex min-w-0 flex-wrap gap-2">
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : isOwner ? 'Simpan ke Master' : 'Ajukan ke Owner'}</Button>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
    </div>
  </div>
}
