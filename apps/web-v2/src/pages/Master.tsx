import { Boxes, Car, Contact, FolderTree, HardHat, LayoutList, Plus, Search, Truck, Users, Warehouse, Wrench, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, useParams } from 'react-router'
import { api, resetData, useData, useSession } from '../data/store.ts'
import { rupiah } from '../data/format.ts'
import { Badge, Button, CheckBox, Empty, MoneyField, NumberField, PageHead, SelectField, Sheet, TextField, useToast } from '../ui.tsx'
import type { State } from '../data/types.ts'

type Kind = 'customers' | 'vehicles' | 'mechanics' | 'services' | 'parts' | 'racks' | 'suppliers'
type Row = { id: string; active: boolean } & Record<string, unknown>
type FieldSpec = { key: string; label: string; type?: 'text' | 'number' | 'money' | 'bool' | 'select'; options?: (s: State) => { value: string; label: string }[]; required?: boolean }
type Col = { h: string; r: (r: Row, s: State) => ReactNode; num?: boolean }
type Spec = { label: string; icon: LucideIcon; group: string; cols: Col[]; fields: FieldSpec[]; blank: () => Record<string, unknown>; title: (r: Row) => string }

const two = (a: ReactNode, b: ReactNode) => <><div className="cell-main">{a}</div><div className="cell-sub">{b}</div></>
const num = (v: unknown) => rupiah(v as number | null)
const specs: Record<Kind, Spec> = {
  customers: { label: 'Pelanggan', icon: Users, group: 'Pelanggan & kendaraan', title: (r) => String(r.name), blank: () => ({ name: '', phone: '', wa: '', address: '', note: '' }),
    cols: [{ h: 'Nama', r: (r) => two(String(r.name), String(r.address || '—')) }, { h: 'Telepon', r: (r) => String(r.phone) }, { h: 'WhatsApp', r: (r) => String(r.wa || 'Sama dengan telepon') }, { h: 'Kendaraan', r: (r, s) => s.vehicles.filter((v) => v.customerId === r.id).length, num: true }],
    fields: [{ key: 'name', label: 'Nama', required: true }, { key: 'phone', label: 'Telepon', required: true }, { key: 'wa', label: 'WhatsApp' }, { key: 'address', label: 'Alamat' }, { key: 'note', label: 'Catatan' }] },
  vehicles: { label: 'Kendaraan', icon: Car, group: 'Pelanggan & kendaraan', title: (r) => String(r.plate), blank: () => ({ customerId: '', plate: '', brand: '', model: '', config: '', year: null, color: '', vin: '', engine: '', verified: false, lastKm: null }),
    cols: [{ h: 'Plat', r: (r) => <span className="cell-main">{String(r.plate)}</span> }, { h: 'Kendaraan', r: (r) => two(`${r.brand} ${r.model}`, `${r.config} · ${r.year ?? '—'}`) }, { h: 'Pemilik', r: (r, s) => s.customers.find((c) => c.id === r.customerId)?.name ?? '—' },
      { h: 'KM terakhir', r: (r) => (r.lastKm as number | null)?.toLocaleString('id-ID') ?? '—', num: true }, { h: 'Data', r: (r) => <Badge tone={r.verified ? 'badge-ok' : 'badge-warn'}>{r.verified ? 'Terverifikasi' : 'Belum lengkap'}</Badge> }],
    fields: [{ key: 'customerId', label: 'Pemilik', type: 'select', required: true, options: (s) => s.customers.map((c) => ({ value: c.id, label: c.name })) }, { key: 'plate', label: 'Plat nomor', required: true },
      { key: 'brand', label: 'Merek', type: 'select', required: true, options: (s) => s.catalog.map((b) => ({ value: b.name, label: b.name })) }, { key: 'model', label: 'Model', required: true }, { key: 'config', label: 'Konfigurasi' },
      { key: 'year', label: 'Tahun', type: 'number' }, { key: 'color', label: 'Warna' }, { key: 'vin', label: 'Nomor rangka' }, { key: 'engine', label: 'Nomor mesin' }, { key: 'verified', label: 'Data terverifikasi', type: 'bool' }] },
  mechanics: { label: 'Mekanik', icon: HardHat, group: 'Bengkel', title: (r) => String(r.name), blank: () => ({ name: '', phone: '', specialization: '' }),
    cols: [{ h: 'Nama', r: (r) => <span className="cell-main">{String(r.name)}</span> }, { h: 'Keahlian', r: (r) => String(r.specialization || '—') }, { h: 'Telepon', r: (r) => String(r.phone || '—') }],
    fields: [{ key: 'name', label: 'Nama', required: true }, { key: 'phone', label: 'Telepon' }, { key: 'specialization', label: 'Keahlian' }] },
  services: { label: 'Jasa servis', icon: Wrench, group: 'Bengkel', title: (r) => String(r.name), blank: () => ({ code: '', name: '', category: '', desc: '', generalTariff: null, modelTariffs: [] }),
    cols: [{ h: 'Kode', r: (r) => String(r.code) }, { h: 'Jasa', r: (r) => two(String(r.name), String(r.category || '—')) }, { h: 'Tarif umum', r: (r) => (r.generalTariff === null ? <Badge tone="badge-warn">Belum ada</Badge> : num(r.generalTariff)), num: true },
      { h: 'Tarif model', r: (r) => `${(r.modelTariffs as unknown[]).length} model`, num: true }],
    fields: [{ key: 'code', label: 'Kode', required: true }, { key: 'name', label: 'Nama jasa', required: true }, { key: 'category', label: 'Kategori' }, { key: 'generalTariff', label: 'Tarif umum', type: 'money' }, { key: 'desc', label: 'Deskripsi' }] },
  parts: { label: 'Sparepart', icon: Boxes, group: 'Gudang', title: (r) => String(r.name), blank: () => ({ sku: '', name: '', brand: '', partNo: '', category: '', unit: 'pcs', rack: '', supplier: '', price: null, cost: null, stock: 0, min: 0, universal: false, fits: [], status: 'active' }),
    cols: [{ h: 'SKU', r: (r) => String(r.sku) }, { h: 'Sparepart', r: (r) => two(String(r.name), `${r.brand} · ${r.category}`) }, { h: 'Kecocokan', r: (r) => (r.universal ? <Badge tone="badge-ok">Semua kendaraan</Badge> : (r.fits as string[]).join(', ') || <Badge>Belum diisi</Badge>) },
      { h: 'Stok', r: (r) => <Badge tone={(r.stock as number) <= 0 ? 'badge-red' : (r.stock as number) < (r.min as number) ? 'badge-warn' : 'badge-ok'}>{String(r.stock)} {String(r.unit)}</Badge>, num: true }, { h: 'Harga jual', r: (r) => num(r.price), num: true }],
    fields: [{ key: 'sku', label: 'SKU', required: true }, { key: 'name', label: 'Nama', required: true }, { key: 'brand', label: 'Merek' }, { key: 'partNo', label: 'Nomor part' },
      { key: 'category', label: 'Kategori', type: 'select', options: () => ['Oli', 'Cairan', 'Filter', 'Rem', 'Kelistrikan', 'Mesin', 'Aksesori'].map((x) => ({ value: x, label: x })) }, { key: 'unit', label: 'Satuan' },
      { key: 'rack', label: 'Rak', type: 'select', options: (s) => s.racks.map((r) => ({ value: r.code, label: `${r.code} · ${r.name}` })) }, { key: 'supplier', label: 'Pemasok', type: 'select', options: (s) => s.suppliers.map((x) => ({ value: x.name, label: x.name })) },
      { key: 'price', label: 'Harga jual', type: 'money', required: true }, { key: 'cost', label: 'Harga beli', type: 'money' }, { key: 'min', label: 'Stok minimum', type: 'number' }, { key: 'universal', label: 'Berlaku untuk semua kendaraan', type: 'bool' }] },
  racks: { label: 'Rak', icon: Warehouse, group: 'Gudang', title: (r) => String(r.code), blank: () => ({ code: '', name: '', area: '', fits: [] }),
    cols: [{ h: 'Kode', r: (r) => <span className="cell-main">{String(r.code)}</span> }, { h: 'Nama', r: (r) => String(r.name) }, { h: 'Area', r: (r) => String(r.area || '—') }, { h: 'Isi', r: (r, s) => s.parts.filter((p) => p.rack === r.code).length, num: true }],
    fields: [{ key: 'code', label: 'Kode', required: true }, { key: 'name', label: 'Nama', required: true }, { key: 'area', label: 'Area' }] },
  suppliers: { label: 'Pemasok', icon: Truck, group: 'Gudang', title: (r) => String(r.name), blank: () => ({ name: '', phone: '', address: '' }),
    cols: [{ h: 'Pemasok', r: (r) => two(String(r.name), String(r.address || '—')) }, { h: 'Telepon', r: (r) => String(r.phone || '—') }, { h: 'Barang', r: (r, s) => s.parts.filter((p) => p.supplier === r.name).length, num: true }],
    fields: [{ key: 'name', label: 'Nama', required: true }, { key: 'phone', label: 'Telepon' }, { key: 'address', label: 'Alamat' }] },
}
const order = Object.keys(specs) as Kind[]
const groups = ['Pelanggan & kendaraan', 'Bengkel', 'Gudang']

export function Master() {
  const { kind = 'customers' } = useParams(); const toast = useToast(); const owner = useSession()?.role === 'owner'
  const state = useData((s) => s)
  const [edit, setEdit] = useState<Row | null>(null); const [isNew, setIsNew] = useState(false); const [q, setQ] = useState(''); const [show, setShow] = useState<'all' | 'active' | 'off'>('all'); const [showErr, setShowErr] = useState(false)
  const [cat, setCat] = useState({ brand: '', model: '', config: '' }); const [catOpen, setCatOpen] = useState(false)
  if (kind !== 'catalog' && !(kind in specs)) return <Navigate to="/master/customers" replace />
  const label = kind === 'catalog' ? 'Merek & model' : specs[kind as Kind].label
  const rail = (
    <nav className="rail" aria-label="Jenis data">
      {groups.map((g) => <div key={g} className="rail-group"><p className="rail-title">{g}</p>{order.filter((k) => specs[k].group === g).map((k) => { const I = specs[k].icon; return <NavLink key={k} to={`/master/${k}`} className="rail-link"><I aria-hidden />{specs[k].label}<span className="rail-count">{state[k].length}</span></NavLink> })}</div>)}
      <div className="rail-group"><p className="rail-title">Katalog</p><NavLink to="/master/catalog" className="rail-link"><FolderTree aria-hidden />Merek & model<span className="rail-count">{state.catalog.length}</span></NavLink></div>
      <div className="rail-group"><p className="rail-title">Lainnya</p><Link to="/usulan" className="rail-link"><LayoutList aria-hidden />Usulan fitur</Link>
        <button type="button" className="rail-link" style={{ background: 'none', border: 0, textAlign: 'start' }} onClick={() => { resetData(); toast('Data contoh dikembalikan') }}><Contact aria-hidden />Reset data contoh</button></div>
    </nav>)
  const mobileTabs = (
    <div className="only-mobile"><div className="tabs" role="group" aria-label="Jenis data">{[...order, 'catalog' as const].map((k) => <NavLink key={k} to={`/master/${k}`} className="tab" aria-pressed={kind === k} style={{ textDecoration: 'none', display: 'grid', placeItems: 'center' }}>{k === 'catalog' ? 'Merek & model' : specs[k].label}</NavLink>)}</div></div>)

  if (kind === 'catalog') {
    const flat = state.catalog.flatMap((b) => b.models.flatMap((m) => (m.configs.length ? m.configs : ['']).map((c) => ({ b: b.name, m: m.name, c }))))
    const rows = flat.filter((x) => `${x.b} ${x.m} ${x.c}`.toLowerCase().includes(q.toLowerCase()))
    return (
      <div className="stack"><PageHead eyebrow="Master data" title="Data master" />{mobileTabs}
        <div className="master">{rail}
          <section className="panel"><div className="toolbar"><h2 className="card-title">{label}</h2><div className="search"><Search aria-hidden size={18} /><input className="control" type="search" placeholder="Cari…" aria-label="Cari" value={q} onChange={(e) => setQ(e.target.value)} /></div><Button onClick={() => setCatOpen(true)}><Plus aria-hidden />Tambah</Button></div>
            <div className="table-wrap"><table className="dtable"><thead><tr><th>Merek</th><th>Model</th><th>Konfigurasi</th></tr></thead><tbody>{rows.map((x, i) => <tr key={i}><td className="cell-main">{x.b}</td><td>{x.m}</td><td>{x.c || '—'}</td></tr>)}</tbody></table></div>
            <p className="tbl-foot">{rows.length} baris</p></section></div>
        <Sheet drawer open={catOpen} onClose={() => setCatOpen(false)} title="Tambah merek / model"><TextField label="Merek" value={cat.brand} onChange={(v) => setCat({ ...cat, brand: v })} /><TextField label="Model" value={cat.model} onChange={(v) => setCat({ ...cat, model: v })} /><TextField label="Konfigurasi" value={cat.config} onChange={(v) => setCat({ ...cat, config: v })} hint="Dipakai untuk mencocokkan sparepart." />
          <Button disabled={!cat.brand.trim() || !cat.model.trim()} onClick={() => { api.addCatalog(cat.brand.trim(), cat.model.trim(), cat.config.trim()); setCat({ brand: '', model: '', config: '' }); setCatOpen(false); toast('Katalog diperbarui') }}>Simpan</Button></Sheet>
      </div>)
  }
  const k = kind as Kind; const spec = specs[k]
  const rows = (state[k] as unknown as Row[]).filter((r) => (show === 'all' || (show === 'active') === r.active) && spec.cols.map((c) => { const v = c.r(r, state); return typeof v === 'string' || typeof v === 'number' ? String(v) : '' }).join(' ').toLowerCase().concat(` ${spec.title(r)}`.toLowerCase()).includes(q.toLowerCase()))
  const missing = edit ? spec.fields.filter((f) => f.required && (edit[f.key] === '' || edit[f.key] === null || edit[f.key] === undefined)) : []
  const openRow = (r: Row | null) => { setShowErr(false); setIsNew(!r); setEdit(r ? { ...r } : { id: '', active: true, ...spec.blank() }) }
  const save = () => { if (!edit) return; if (missing.length) { setShowErr(true); return } const row = { ...edit } as Row; if (isNew) row.id = api.newId(k.slice(0, 2)); api.upsert(k, row as never); setEdit(null); toast('Tersimpan') }
  void owner
  return (
    <div className="stack"><PageHead eyebrow="Master data" title="Data master" />{mobileTabs}
      <div className="master">{rail}
        <section className="panel">
          <div className="toolbar"><h2 className="card-title">{label}</h2>
            <div className="search"><Search aria-hidden size={18} /><input className="control" type="search" placeholder={`Cari ${label.toLowerCase()}…`} aria-label="Cari" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div className="tabs" role="group" aria-label="Status">{([['all', 'Semua'], ['active', 'Aktif'], ['off', 'Nonaktif']] as const).map(([v, l]) => <button key={v} type="button" className="tab" aria-pressed={show === v} onClick={() => setShow(v)}>{l}</button>)}</div>
            <Button onClick={() => openRow(null)}><Plus aria-hidden />Tambah</Button></div>
          {rows.length ? (
            <>
              <div className="table-only table-wrap"><table className="dtable"><thead><tr>{spec.cols.map((c) => <th key={c.h} className={c.num ? 'num' : ''}>{c.h}</th>)}<th>Status</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.id} tabIndex={0} onClick={() => openRow(r)} onKeyDown={(e) => { if (e.key === 'Enter') openRow(r) }}>{spec.cols.map((c) => <td key={c.h} className={c.num ? 'num' : ''}>{c.r(r, state)}</td>)}<td><Badge tone={r.active ? 'badge-ok' : ''}>{r.active ? 'Aktif' : 'Nonaktif'}</Badge></td></tr>)}</tbody></table></div>
              <ul className="list cards-only" style={{ padding: '0.75rem' }}>{rows.map((r) => (
                <li key={r.id}><button type="button" className="item" onClick={() => openRow(r)}>{spec.cols.slice(0, 3).map((c, i) => <span key={c.h} className={i === 0 ? 'item-title' : 'hint'}>{c.r(r, state)}</span>)}{!r.active ? <span><Badge>Nonaktif</Badge></span> : null}</button></li>))}</ul>
            </>
          ) : <Empty title="Tidak ada data">Ubah pencarian atau filter, atau tambah data baru.</Empty>}
          <p className="tbl-foot"><span>{rows.length} dari {state[k].length} data</span></p>
        </section>
      </div>
      <Sheet drawer open={!!edit} onClose={() => setEdit(null)} title={isNew ? `Tambah ${spec.label.toLowerCase()}` : `Ubah ${spec.label.toLowerCase()}`}>
        {edit ? <>
          {spec.fields.map((f) => {
            const err = showErr && missing.includes(f) ? 'Wajib diisi.' : undefined; const val = edit[f.key]; const set = (v: unknown) => setEdit({ ...edit, [f.key]: v })
            if (f.type === 'bool') return <CheckBox key={f.key} label={f.label} checked={!!val} onChange={set} />
            if (f.type === 'number') return <NumberField key={f.key} label={f.label} value={(val as number | null) ?? null} onChange={set} error={err} />
            if (f.type === 'money') return <MoneyField key={f.key} label={f.label} value={(val as number | null) ?? null} onChange={set} error={err} />
            if (f.type === 'select') return <SelectField key={f.key} label={f.label} value={String(val ?? '')} onChange={set} options={f.options!(state)} error={err} />
            return <TextField key={f.key} label={f.label} value={String(val ?? '')} onChange={set} error={err} />
          })}
          {!isNew ? <CheckBox label="Aktif" checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} /> : null}
          <div className="action-bar"><Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button><Button onClick={save}>Simpan</Button></div></> : null}
      </Sheet>
    </div>
  )
}
