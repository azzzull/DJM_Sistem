import { useState } from 'react'
import { api, useData, useSession } from '../data/store.ts'
import { dateTime, rupiah } from '../data/format.ts'
import type { ProcStatus, Procurement as P } from '../data/types.ts'
import { StockTabs } from './common.tsx'
import { Badge, Button, Empty, MoneyField, NumberField, PageHead, SelectField, Sheet, TextField, useToast } from '../ui.tsx'

const statusLabel: Record<ProcStatus, [string, string]> = { pending: ['Menunggu Owner', 'badge-warn'], approved: ['Disetujui', 'badge-ok'], rejected: ['Ditolak', 'badge-red'], purchased: ['Sudah dibeli', 'badge-info'], received: ['Diterima', 'badge-ok'] }

export function Procurement() {
  const procs = useData((s) => s.procurements); const parts = useData((s) => s.parts); const suppliers = useData((s) => s.suppliers); const racks = useData((s) => s.racks)
  const session = useSession(); const toast = useToast()
  const [open, setOpen] = useState(false); const [buy, setBuy] = useState<P | null>(null); const [recv, setRecv] = useState<P | null>(null)
  const [f, setF] = useState({ partId: '', qty: 1 as number | null, supplier: '', estimate: null as number | null, reason: '' })
  const [b, setB] = useState({ invoice: '', unitCost: null as number | null, diff: '' }); const [rack, setRack] = useState('')
  const owner = session?.role === 'owner'
  const name = (id: string) => parts.find((p) => p.id === id)?.name ?? '—'
  return (
    <div className="stack">
      <PageHead eyebrow="Stok" title="Pengadaan"><StockTabs /><div><Button onClick={() => setOpen(true)}>+ Ajukan pengadaan</Button></div></PageHead>
      {procs.length ? <ul className="list">{procs.map((p) => (
        <li key={p.id} className="card card-pad stack-sm">
          <div className="row-between"><strong>{p.number}</strong><Badge tone={statusLabel[p.status][1]}>{statusLabel[p.status][0]}</Badge></div>
          <p>{p.reason}</p><p className="hint">{p.lines.map((l) => `${name(l.partId)} × ${l.qty}`).join(', ')} · {p.supplier} · {dateTime(p.at)}</p>
          <p className="money">Estimasi {rupiah(p.estimate)}{p.limit ? ` · batas ${rupiah(p.limit)}` : ''}</p>
          {p.purchase ? <p className="hint">Dibeli {p.purchase.supplier} · nota {p.purchase.invoice} · {rupiah(p.purchase.unitCost)}/satuan</p> : null}
          <div className="row">
            {p.status === 'pending' && owner ? <><Button size="sm" onClick={() => { api.decideProcurement(p.id, 'approved', '', p.estimate); toast('Disetujui') }}>Setujui</Button><Button size="sm" variant="ghost" onClick={() => { api.decideProcurement(p.id, 'rejected', '', null); toast('Ditolak') }}>Tolak</Button></> : null}
            {p.status === 'approved' && !owner ? <Button size="sm" onClick={() => { setBuy(p); setB({ invoice: '', unitCost: null, diff: '' }) }}>Catat pembelian</Button> : null}
            {p.status === 'purchased' && !owner ? <Button size="sm" onClick={() => setRecv(p)}>Terima barang</Button> : null}
          </div></li>))}</ul> : <Empty title="Belum ada pengadaan" />}
      <Sheet open={open} onClose={() => setOpen(false)} title="Ajukan pengadaan">
        <SelectField label="Sparepart" value={f.partId} onChange={(v) => setF({ ...f, partId: v })} options={parts.map((p) => ({ value: p.id, label: p.name, hint: `stok ${p.stock}` }))} />
        <NumberField label="Jumlah" value={f.qty} onChange={(v) => setF({ ...f, qty: v })} min={1} />
        <SelectField label="Pemasok" value={f.supplier} onChange={(v) => setF({ ...f, supplier: v })} options={suppliers.map((s) => ({ value: s.name, label: s.name }))} />
        <MoneyField label="Perkiraan biaya" value={f.estimate} onChange={(v) => setF({ ...f, estimate: v })} /><TextField label="Alasan" value={f.reason} onChange={(v) => setF({ ...f, reason: v })} />
        <Button disabled={!f.partId || !f.qty || !f.supplier || !f.estimate} onClick={() => { api.createProcurement({ type: 'request', pkbId: null, reason: f.reason || 'Restok', lines: [{ id: api.newId('pl'), partId: f.partId, qty: f.qty! }], estimate: f.estimate!, supplier: f.supplier, limit: null }); setOpen(false); toast('Diajukan ke Owner') }}>Kirim ke Owner</Button>
      </Sheet>
      <Sheet open={!!buy} onClose={() => setBuy(null)} title="Catat pembelian">
        {buy ? <><p className="hint">{buy.number} · {buy.supplier}</p><TextField label="Nomor nota" value={b.invoice} onChange={(v) => setB({ ...b, invoice: v })} /><MoneyField label="Harga beli per satuan" value={b.unitCost} onChange={(v) => setB({ ...b, unitCost: v })} />
          <TextField label="Alasan bila beda dari estimasi" value={b.diff} onChange={(v) => setB({ ...b, diff: v })} />
          <Button disabled={!b.invoice || !b.unitCost} onClick={() => { api.recordPurchase(buy.id, { supplier: buy.supplier, date: new Date().toISOString(), invoice: b.invoice, unitCost: b.unitCost!, diffReason: b.diff }); setBuy(null); toast('Pembelian dicatat') }}>Simpan</Button></> : null}
      </Sheet>
      <Sheet open={!!recv} onClose={() => setRecv(null)} title="Terima barang">
        {recv ? <><p className="hint">{recv.lines.map((l) => `${name(l.partId)} × ${l.qty}`).join(', ')}</p><SelectField label="Simpan di rak" value={rack} onChange={setRack} options={racks.map((r) => ({ value: r.code, label: `${r.code} · ${r.name}` }))} />
          <Button disabled={!rack} onClick={() => { api.receiveGoods(recv.id, { rack, officer: session?.name ?? '', at: new Date().toISOString(), qty: {} }); setRecv(null); toast('Stok bertambah') }}>Terima & tambah stok</Button></> : null}
      </Sheet>
    </div>
  )
}
