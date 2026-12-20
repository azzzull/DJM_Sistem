import { useState } from 'react'
import { Link } from 'react-router'
import { api, useData, useSession } from '../data/store.ts'
import { dateTime, rupiah } from '../data/format.ts'
import { Badge, Button, Card, Empty, MoneyField, PageHead, TextField, useToast } from '../ui.tsx'

export function Inbox() {
  const session = useSession(); const toast = useToast()
  const pkbs = useData((s) => s.pkbs); const services = useData((s) => s.services); const parts = useData((s) => s.parts); const procs = useData((s) => s.procurements); const vehicles = useData((s) => s.vehicles)
  const [price, setPrice] = useState<Record<string, number | null>>({}); const [reason, setReason] = useState<Record<string, string>>({})
  const owner = session?.role === 'owner'
  const prices = pkbs.flatMap((p) => p.jobs.flatMap((j) => j.priceRequests.filter((r) => r.state === 'pending').map((r) => ({ p, j, r }))))
  const nons = pkbs.flatMap((p) => p.jobs.flatMap((j) => j.nonStock.filter((n) => n.state === 'proposed').map((n) => ({ p, j, n }))))
  const pend = procs.filter((x) => x.status === 'pending')
  const total = prices.length + nons.length + pend.length
  if (!owner) return <Empty title="Khusus Owner">Halaman persetujuan hanya untuk Owner.</Empty>
  return (
    <div className="stack">
      <PageHead eyebrow="Owner" title="Persetujuan"><p className="hint">{total ? `${total} permintaan menunggu keputusan.` : 'Tidak ada yang menunggu.'}</p></PageHead>
      <div className="split split-wide">
        <div className="stack">
          <Card title={`Harga jasa (${prices.length})`}>
            {prices.length ? <ul className="list">{prices.map(({ p, j, r }) => {
              const veh = vehicles.find((v) => v.id === p.vehicleId); const svc = services.find((s) => s.id === r.serviceId)
              return (
                <li key={r.id} className="item"><span className="item-title">{svc?.name}</span><span className="hint">{p.number} · {veh?.plate} · {j.desc} · oleh {r.by} · {dateTime(r.at)}</span>
                  {r.note ? <span className="hint">“{r.note}”</span> : null}
                  <MoneyField label="Harga jasa" value={price[r.id] ?? null} onChange={(v) => setPrice({ ...price, [r.id]: v })} />
                  <TextField label="Alasan / catatan" value={reason[r.id] ?? ''} onChange={(v) => setReason({ ...reason, [r.id]: v })} />
                  <Button disabled={!price[r.id]} onClick={() => { api.decidePrice(p.id, j.id, r.id, price[r.id]!, reason[r.id] ?? ''); toast('Harga ditetapkan') }}>Tetapkan harga</Button></li>)
            })}</ul> : <p className="hint">Tidak ada permintaan.</p>}
          </Card>
          <Card title={`Barang non-stok (${nons.length})`}>
            {nons.length ? <ul className="list">{nons.map(({ p, j, n }) => (
              <li key={n.id} className="item"><span className="item-title">{n.label} × {n.qty} {n.unit}</span><span className="hint">{p.number} · {j.desc} · usulan {n.proposed ? rupiah(n.proposed) : 'tidak ada'}</span>
                <MoneyField label="Harga jual per satuan" value={price[n.id] ?? n.proposed} onChange={(v) => setPrice({ ...price, [n.id]: v })} />
                <div className="row"><Button disabled={!(price[n.id] ?? n.proposed)} onClick={() => { api.decideNonStock(p.id, j.id, n.id, { price: (price[n.id] ?? n.proposed)! }); toast('Barang disetujui') }}>Setujui</Button>
                  <Button variant="ghost" onClick={() => { api.decideNonStock(p.id, j.id, n.id, 'cancel'); toast('Barang dibatalkan') }}>Tolak</Button></div></li>))}</ul> : <p className="hint">Tidak ada permintaan.</p>}
          </Card>
        </div>
        <Card title={`Pengadaan (${pend.length})`} action={<Link className="btn btn-text btn-sm" to="/pengadaan">Semua</Link>}>
          {pend.length ? <ul className="list">{pend.map((x) => (
            <li key={x.id} className="item"><span className="row-between"><span className="item-title">{x.number}</span><Badge tone="badge-warn">Menunggu</Badge></span>
              <span className="hint">{x.reason} · {x.lines.map((l) => `${parts.find((q) => q.id === l.partId)?.name} ×${l.qty}`).join(', ')}</span><span className="money">Estimasi {rupiah(x.estimate)}</span>
              <div className="row"><Button size="sm" onClick={() => { api.decideProcurement(x.id, 'approved', '', x.estimate); toast('Pengadaan disetujui') }}>Setujui</Button><Button size="sm" variant="ghost" onClick={() => { api.decideProcurement(x.id, 'rejected', '', null); toast('Pengadaan ditolak') }}>Tolak</Button></div></li>))}</ul> : <p className="hint">Tidak ada permintaan.</p>}
        </Card>
      </div>
    </div>
  )
}
