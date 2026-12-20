import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, useData, useSession } from '../data/store.ts'
import { dateTime, rupiah } from '../data/format.ts'
import { StockTabs } from './common.tsx'
import { Badge, Button, Card, CheckBox, Empty, NumberField, PageHead, Sheet, TextField, useToast } from '../ui.tsx'
import type { Part } from '../data/types.ts'

const kindLabel = { in_purchase: 'Masuk (pembelian)', out_service: 'Keluar (servis)', out_sale: 'Keluar (penjualan)', return_in: 'Retur masuk', return_out: 'Retur keluar', opname: 'Opname' } as const
const level = (p: Part) => (p.stock <= 0 ? { tone: 'badge-red', label: 'Habis' } : p.stock < p.min ? { tone: 'badge-warn', label: 'Menipis' } : { tone: 'badge-ok', label: 'Aman' })

function Detail({ part }: { part: Part }) {
  const moves = useData((s) => s.movements.filter((m) => m.partId === part.id)); const session = useSession(); const toast = useToast()
  const [open, setOpen] = useState(false); const [phys, setPhys] = useState<number | null>(part.stock); const [why, setWhy] = useState('')
  return (
    <Card title={part.name} action={<Badge tone={level(part).tone}>{level(part).label}</Badge>}>
      <dl className="kv"><div><dt>SKU</dt><dd>{part.sku}</dd></div><div><dt>Stok</dt><dd>{part.stock} {part.unit}</dd></div><div><dt>Minimum</dt><dd>{part.min}</dd></div><div><dt>Rak</dt><dd>{part.rack}</dd></div>
        <div><dt>Harga jual</dt><dd className="money">{rupiah(part.price)}</dd></div><div><dt>Pemasok</dt><dd>{part.supplier}</dd></div></dl>
      <CheckBox label="Berlaku untuk semua kendaraan" checked={part.universal} onChange={(v) => { api.setUniversal(part.id, v); toast(v ? 'Ditandai universal' : 'Tanda universal dicabut') }} />
      <p className="hint">{part.universal ? 'Cocok untuk semua kendaraan, muncul di semua pilihan mobil.' : part.fits.length ? `Cocok untuk: ${part.fits.join(', ')}` : 'Belum ada kendaraan yang cocok ditandai.'} {session?.role === 'owner' ? '' : 'Admin dan Owner dapat menandai.'}</p>
      <div className="row"><Button variant="soft" onClick={() => setOpen(true)}>Opname</Button><Link className="btn btn-ghost" to="/pengadaan">Ajukan pengadaan</Link></div>
      <h3 className="label">Mutasi</h3>
      {moves.length ? <ul className="list">{moves.map((m) => <li key={m.id} className="item"><span className="row-between"><span className="item-title">{kindLabel[m.kind]}</span><span className="money">{m.qty > 0 ? '+' : ''}{m.qty}</span></span><span className="hint">{m.before} → {m.after} · {m.ref} · {dateTime(m.at)}</span></li>)}</ul> : <p className="hint">Belum ada mutasi.</p>}
      <Sheet open={open} onClose={() => setOpen(false)} title="Opname stok">
        <NumberField label={`Stok fisik (${part.unit})`} value={phys} onChange={setPhys} hint={`Tercatat ${part.stock}`} /><TextField label="Alasan selisih" value={why} onChange={setWhy} />
        <Button disabled={phys === null || (phys !== part.stock && !why.trim())} onClick={() => { api.opname(part.id, phys!, why || 'Cocok'); setOpen(false); toast('Opname tersimpan') }}>Simpan</Button>
      </Sheet>
    </Card>
  )
}

export function Stock() {
  const parts = useData((s) => s.parts.filter((p) => p.active)); const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(''); const [low, setLow] = useState(false)
  const shown = parts.filter((p) => `${p.name} ${p.sku} ${p.brand}`.toLowerCase().includes(q.toLowerCase()) && (!low || p.stock < p.min))
  const selected = parts.find((p) => p.id === params.get('id')) ?? (window.matchMedia('(min-width:1024px)').matches ? shown[0] : undefined)
  return (
    <div className="stack">
      <PageHead eyebrow="Stok" title="Stok Barang"><StockTabs /></PageHead>
      <div className="split">
        <div className="split-list stack-sm">
          <input className="control" type="search" placeholder="Cari nama atau SKU" aria-label="Cari barang" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="tabs"><button type="button" className="tab" aria-pressed={!low} onClick={() => setLow(false)}>Semua</button><button type="button" className="tab" aria-pressed={low} onClick={() => setLow(true)}>Menipis / habis</button></div>
          {shown.length ? <ul className="list">{shown.map((p) => (
            <li key={p.id}><button type="button" className="item" aria-current={selected?.id === p.id ? 'true' : undefined} onClick={() => setParams({ id: p.id })}>
              <span className="row-between"><span className="item-title">{p.name}</span><Badge tone={level(p).tone}>{p.stock} {p.unit}</Badge></span><span className="hint">{p.sku} · Rak {p.rack}{p.universal ? ' · Universal' : ''}</span></button></li>))}</ul> : <Empty title="Tidak ada barang" />}
        </div>
        <div className="split-detail" data-empty={selected ? 'false' : 'true'}>{selected ? <Detail key={selected.id} part={selected} /> : <Empty title="Pilih barang" />}</div>
      </div>
    </div>
  )
}
