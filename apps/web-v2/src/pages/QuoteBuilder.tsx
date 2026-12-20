import { Minus, Plus, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, partFit, servicePrice, stageLabels, useData } from '../data/store.ts'
import { dateTime, rupiah } from '../data/format.ts'
import type { Job, QuoteLine } from '../data/types.ts'
import { Badge, Button, CheckBox, Empty, MoneyField, NumberField, PageHead, SelectField, TextField, useToast } from '../ui.tsx'
import { BackLink } from './common.tsx'

const fluid = ['Oli', 'Cairan']
const eligible = (j: Job) => ['need_quote', 'rejected', 'awaiting_customer'].includes(j.stage)
type Tab = 'service' | 'part' | 'nonstock'

export function QuoteBuilder() {
  const { id = '' } = useParams(); const go = useNavigate(); const toast = useToast()
  const pkb = useData((s) => s.pkbs.find((p) => p.id === id))
  const vehicle = useData((s) => s.vehicles.find((v) => v.id === pkb?.vehicleId)); const customer = useData((s) => s.customers.find((c) => c.id === pkb?.customerId))
  const services = useData((s) => s.services.filter((x) => x.active)); const parts = useData((s) => s.parts.filter((p) => p.active))
  const jobs = useMemo(() => (pkb?.jobs ?? []).filter(eligible), [pkb])
  const [byJob, setByJob] = useState<Record<string, QuoteLine[]>>(() => Object.fromEntries((pkb?.jobs ?? []).map((j) => [j.id, j.lines])))
  const [target, setTarget] = useState(jobs[0]?.id ?? ''); const [tab, setTab] = useState<Tab>('service'); const [q, setQ] = useState('')
  const [channel, setChannel] = useState('WhatsApp'); const [sure, setSure] = useState(false)
  const [ns, setNs] = useState({ label: '', qty: 1 as number | null, unit: 'pcs', proposed: null as number | null })
  if (!pkb) return <Empty title="PKB tidak ditemukan"><Link to="/servis">Kembali</Link></Empty>
  if (!jobs.length) return <Empty title="Belum ada pekerjaan untuk ditawarkan"><Link to={`/servis/${pkb.id}`}>Kembali ke PKB</Link></Empty>
  const job = jobs.find((j) => j.id === target) ?? jobs[0]!
  const lines = byJob[job.id] ?? []
  const setLines = (next: QuoteLine[]) => setByJob({ ...byJob, [job.id]: next })
  const newId = () => `l${Math.random().toString(36).slice(2, 8)}`
  const add = (l: Omit<QuoteLine, 'id'>) => {
    const ex = lines.find((x) => x.refId === l.refId && x.kind === l.kind && x.price === l.price)
    setLines(ex ? lines.map((x) => (x === ex ? { ...x, qty: x.qty + 1 } : x)) : [...lines, { ...l, id: newId() }])
  }
  const change = (jobId: string, lineId: string, d: number) => setByJob({ ...byJob, [jobId]: (byJob[jobId] ?? []).map((l) => (l.id === lineId ? { ...l, qty: Math.max(1, l.qty + d) } : l)) })
  const remove = (jobId: string, lineId: string) => setByJob({ ...byJob, [jobId]: (byJob[jobId] ?? []).filter((l) => l.id !== lineId) })
  const all = jobs.flatMap((j) => byJob[j.id] ?? [])
  const total = all.reduce((s, l) => s + l.qty * l.price, 0)
  const unverified = all.some((l) => l.fit === 'confirmed')
  const needle = q.toLowerCase()
  const shownServices = services.filter((x) => `${x.name} ${x.category}`.toLowerCase().includes(needle))
  const shownParts = parts.filter((x) => `${x.name} ${x.brand} ${x.sku}`.toLowerCase().includes(needle))
  const nonStocks = jobs.flatMap((j) => j.nonStock.map((n) => ({ j, n })))
  const send = () => {
    api.issueQuote(pkb.id, byJob, channel); toast(`Penawaran dikirim via ${channel}`); go(`/servis/${pkb.id}`)
  }

  return (
    <div className="stack">
      <PageHead back={<BackLink to={`/servis/${pkb.id}`}>{pkb.number}</BackLink>} eyebrow="Penawaran / estimasi biaya" title={`${customer?.name ?? ''} · ${vehicle?.plate ?? ''}`}>
        <p className="hint">Satu penawaran untuk seluruh pekerjaan di PKB ini. Pilih pekerjaan, lalu tambahkan jasa dan sparepart sebanyak yang perlu.</p>
      </PageHead>
      <div className="split split-wide">
        <div className="stack">
          <section className="card card-pad stack">
            <div className="stack-sm"><span className="label">Tambah ke pekerjaan</span>
              <div className="tabs" role="group" aria-label="Pekerjaan">{jobs.map((j) => <button key={j.id} type="button" className="tab" aria-pressed={j.id === job.id} onClick={() => setTarget(j.id)}>{j.desc}</button>)}</div></div>
            <div className="seg-tabs" role="tablist" aria-label="Jenis item">
              {([['service', 'Jasa'], ['part', 'Sparepart'], ['nonstock', 'Non-stok']] as const).map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
            </div>
            {tab !== 'nonstock' ? <div className="search"><Search aria-hidden size={18} /><input type="search" className="control" placeholder={tab === 'service' ? 'Cari jasa…' : 'Cari nama, merek, SKU…'} aria-label="Cari" value={q} onChange={(e) => setQ(e.target.value)} /></div> : null}
            {tab === 'service' ? (
              <ul className="catalog">{shownServices.map((x) => {
                const p = servicePrice(x, vehicle); const req = job.priceRequests.find((r) => r.serviceId === x.id)
                const price = p.price ?? (req?.state === 'decided' ? req.price : null)
                return (
                  <li key={x.id} className="cat-row"><div><strong>{x.name}</strong><p className="hint">{x.category}{p.source === 'model' ? ` · tarif khusus ${vehicle?.model}` : ''}</p></div>
                    <div className="cat-end">{price !== null ? <><span className="money">{rupiah(price)}</span><Button size="sm" aria-label={`Tambah ${x.name}`} onClick={() => add({ kind: 'service', label: x.name, qty: 1, unit: 'paket', price, refId: x.id, fit: null, source: p.source ?? 'owner' })}><Plus aria-hidden />Tambah</Button></>
                      : req ? <Badge tone="badge-warn">Menunggu Owner</Badge> : <Button size="sm" variant="soft" onClick={() => { api.requestPrice(pkb.id, job.id, x.id, ''); toast('Permintaan harga dikirim ke Owner') }}>Minta harga</Button>}</div></li>)
              })}</ul>
            ) : null}
            {tab === 'part' ? (
              <ul className="catalog">{shownParts.map((x) => {
                const f = partFit(x, vehicle); const blocked = f === 'unknown' && fluid.includes(x.category)
                return (
                  <li key={x.id} className="cat-row"><div><strong>{x.name}</strong>
                    <p className="hint">{x.brand} · stok {x.stock} {x.unit}</p>
                    <span className="row">{f === 'universal' ? <Badge tone="badge-ok">Semua kendaraan</Badge> : f === 'ok' ? <Badge tone="badge-ok">Cocok {vehicle?.model}</Badge> : blocked ? <Badge tone="badge-red">Belum terverifikasi</Badge> : <Badge tone="badge-warn">Cek kecocokan</Badge>}{x.stock <= 0 ? <Badge tone="badge-red">Stok habis</Badge> : null}</span></div>
                    <div className="cat-end"><span className="money">{rupiah(x.price)}</span>
                      <Button size="sm" disabled={blocked} aria-label={`Tambah ${x.name}`} onClick={() => add({ kind: 'part', label: x.name, qty: 1, unit: x.unit, price: x.price, refId: x.id, fit: f === 'universal' ? 'universal' : f === 'ok' ? 'ok' : 'confirmed', source: 'resmi' })}><Plus aria-hidden />Tambah</Button></div></li>)
              })}{shownParts.some((x) => fluid.includes(x.category) && partFit(x, vehicle) === 'unknown') ? <li className="hint">Oli dan cairan harus terverifikasi atau ditandai universal di Master Sparepart sebelum bisa ditawarkan.</li> : null}</ul>
            ) : null}
            {tab === 'nonstock' ? (
              <div className="stack">
                <p className="hint">Barang di luar stok. Harga akhir diputuskan Owner; usulan harga membantu keputusan.</p>
                <TextField label="Nama barang" value={ns.label} onChange={(v) => setNs({ ...ns, label: v })} />
                <div className="grid-2"><NumberField label="Jumlah" value={ns.qty} onChange={(v) => setNs({ ...ns, qty: v })} min={1} /><TextField label="Satuan" value={ns.unit} onChange={(v) => setNs({ ...ns, unit: v })} /></div>
                <MoneyField label="Harga usulan (opsional)" value={ns.proposed} onChange={(v) => setNs({ ...ns, proposed: v })} />
                <Button variant="soft" disabled={!ns.label.trim() || !ns.qty} onClick={() => { api.addNonStock(pkb.id, job.id, { label: ns.label.trim(), qty: ns.qty!, unit: ns.unit, proposed: ns.proposed }); setNs({ label: '', qty: 1, unit: 'pcs', proposed: null }); toast('Diajukan ke Owner') }}>Ajukan ke Owner</Button>
                {nonStocks.length ? <ul className="catalog">{nonStocks.map(({ j, n }) => (
                  <li key={n.id} className="cat-row"><div><strong>{n.label} × {n.qty} {n.unit}</strong><p className="hint">{j.desc}</p></div>
                    <div className="cat-end">{n.state === 'authorized' ? <><span className="money">{rupiah(n.price)}</span>{(byJob[j.id] ?? []).some((l) => l.refId === n.id) ? <Badge tone="badge-ok">Di penawaran</Badge> :
                      <Button size="sm" onClick={() => setByJob({ ...byJob, [j.id]: [...(byJob[j.id] ?? []), { id: newId(), kind: 'nonstock', label: n.label, qty: n.qty, unit: n.unit, price: n.price!, refId: n.id, fit: null, source: 'owner_nonstock' }] })}><Plus aria-hidden />Tambah</Button>}</>
                      : <Badge tone={n.state === 'cancelled' ? 'badge-red' : 'badge-warn'}>{n.state === 'cancelled' ? 'Dibatalkan' : 'Menunggu Owner'}</Badge>}</div></li>))}</ul> : null}
              </div>
            ) : null}
          </section>
        </div>
        <aside className="stack">
          <section className="card card-pad stack">
            <h2 className="card-title">Penawaran untuk pelanggan</h2>
            <article className="quote-paper" aria-label="Pratinjau penawaran">
              <header><div><strong>Diant Jaya Motor</strong><br /><span className="hint">Estimasi biaya servis</span></div><div style={{ textAlign: 'end' }}><strong>{pkb.number}</strong><br /><span className="hint">{dateTime(new Date().toISOString())}</span></div></header>
              <div className="hint">{customer?.name} · {vehicle?.plate} · {vehicle?.brand} {vehicle?.model}</div>
              {jobs.map((j) => { const ls = byJob[j.id] ?? []; return (
                <div key={j.id} className="stack-sm">
                  <div className="row-between"><strong>{j.desc}</strong>{j.stage !== 'need_quote' ? <Badge>{stageLabels[j.stage]}</Badge> : null}</div>
                  {ls.length ? ls.map((l) => (
                    <div key={l.id} className="quote-row"><span>{l.label}<br /><span className="hint">{rupiah(l.price)} / {l.unit}</span>{l.fit === 'confirmed' ? <><br /><Badge tone="badge-warn">Kecocokan belum terverifikasi</Badge></> : null}</span>
                      <span className="stepper-qty"><button type="button" aria-label={`Kurangi ${l.label}`} onClick={() => change(j.id, l.id, -1)}><Minus size={14} /></button><b>{l.qty}</b><button type="button" aria-label={`Tambah jumlah ${l.label}`} onClick={() => change(j.id, l.id, 1)}><Plus size={14} /></button>
                        <span className="money" style={{ minInlineSize: '6.5rem', textAlign: 'end' }}>{rupiah(l.qty * l.price)}</span><button type="button" aria-label={`Hapus ${l.label}`} onClick={() => remove(j.id, l.id)}><Trash2 size={14} /></button></span></div>))
                    : <p className="hint">Belum ada item. {j.id === job.id ? 'Tambahkan dari daftar.' : 'Pilih pekerjaan ini lalu tambahkan.'}</p>}
                </div>) })}
              <div className="row-between" style={{ borderBlockStart: '2px solid var(--color-ink)', paddingBlockStart: '0.5rem' }}><strong>Total estimasi</strong><span className="money" style={{ fontSize: '1.25rem' }}>{rupiah(total)}</span></div>
            </article>
            {unverified ? <CheckBox label="Saya sudah memastikan sparepart bertanda kuning cocok dengan kendaraan" checked={sure} onChange={setSure} /> : null}
            <SelectField label="Kirim lewat" value={channel} onChange={setChannel} options={['WhatsApp', 'Cetak PDF', 'Langsung ke pelanggan'].map((x) => ({ value: x, label: x }))} />
            <div className="action-bar"><Button disabled={!all.length || (unverified && !sure)} onClick={send}>Kirim Penawaran · {rupiah(total)}</Button></div>
          </section>
        </aside>
      </div>
    </div>
  )
}
