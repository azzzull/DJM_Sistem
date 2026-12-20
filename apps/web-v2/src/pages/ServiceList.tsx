import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { pkbStatus, stageLabels, statusLabels, useData } from '../data/store.ts'
import { dateTime, rupiah } from '../data/format.ts'
import { jobTotal } from '../data/store.ts'
import { Badge, Card, Empty, PageHead } from '../ui.tsx'
import { PkbRow, StatusBadge, usePkbInfo } from './common.tsx'
import type { Pkb, PkbStatus } from '../data/types.ts'

const filters: { key: 'all' | PkbStatus; label: string }[] = [
  { key: 'all', label: 'Semua' }, { key: 'received', label: 'Diterima' }, { key: 'diagnosing', label: 'Pengecekan' }, { key: 'awaiting', label: 'Menunggu' },
  { key: 'approved', label: 'Disetujui' }, { key: 'in_progress', label: 'Dikerjakan' }, { key: 'completed', label: 'Selesai' },
]

function Preview({ pkb }: { pkb: Pkb }) {
  const { customer, vehicle } = usePkbInfo(pkb)
  return (
    <Card title={<>{vehicle?.plate} · {vehicle?.brand} {vehicle?.model}</>} action={<StatusBadge pkb={pkb} />}>
      <dl className="kv">
        <div><dt>Pelanggan</dt><dd>{customer?.name}</dd></div><div><dt>PKB</dt><dd>{pkb.number}</dd></div>
        <div><dt>Masuk</dt><dd>{dateTime(pkb.checkedInAt)}</dd></div><div><dt>Kilometer</dt><dd>{pkb.km?.toLocaleString('id-ID') ?? '—'}</dd></div>
        <div><dt>Keluhan</dt><dd>{pkb.complaint || '—'}</dd></div><div><dt>Status</dt><dd>{statusLabels[pkbStatus(pkb)]}</dd></div>
      </dl>
      <hr className="divider" />
      <h3 className="label">Pekerjaan</h3>
      {pkb.jobs.length ? <ul className="list">{pkb.jobs.map((j) => (
        <li key={j.id} className="item"><span className="row-between"><span className="item-title">{j.desc}</span><Badge>{stageLabels[j.stage]}</Badge></span>{j.lines.length ? <span className="money">{rupiah(jobTotal(j))}</span> : null}</li>
      ))}</ul> : <p className="hint">Belum ada pekerjaan.</p>}
      <Link className="btn btn-primary" to={`/servis/${pkb.id}`}>Buka PKB</Link>
    </Card>
  )
}

export function ServiceList() {
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = useState<'all' | PkbStatus>('all')
  const [q, setQ] = useState('')
  const pkbs = useData((s) => s.pkbs.filter((p) => !p.cancelled))
  const vehicles = useData((s) => s.vehicles); const customers = useData((s) => s.customers)
  const shown = pkbs.filter((p) => {
    if (filter !== 'all' && pkbStatus(p) !== filter) return false
    const v = vehicles.find((x) => x.id === p.vehicleId); const c = customers.find((x) => x.id === p.customerId)
    return `${p.number} ${v?.plate} ${v?.model} ${c?.name}`.toLowerCase().includes(q.toLowerCase())
  })
  const selectedId = params.get('id'); const selected = shown.find((p) => p.id === selectedId) ?? (window.matchMedia('(min-width:1024px)').matches ? shown[0] : undefined)
  return (
    <div className="stack">
      <PageHead eyebrow="Servis" title="Daftar PKB"><div className="row"><Link to="/servis/baru" className="btn btn-primary"><Plus aria-hidden />Terima Kendaraan</Link></div></PageHead>
      <div className="split">
        <div className="split-list stack-sm">
          <input className="control" type="search" placeholder="Cari plat, nama, atau nomor PKB" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari PKB" />
          <div className="tabs" role="group" aria-label="Filter status">{filters.map((f) => <button key={f.key} type="button" className="tab" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>)}</div>
          {shown.length ? <ul className="list">{shown.map((p) => (
            <li key={p.id}>
              <span className="only-desktop"><PkbRow pkb={p} current={selected?.id === p.id} onSelect={() => setParams({ id: p.id })} /></span>
              <span className="only-mobile"><PkbRow pkb={p} to={`/servis/${p.id}`} /></span>
            </li>))}</ul> : <Empty title="Tidak ada PKB">Ubah filter atau kata kunci.</Empty>}
        </div>
        <div className="split-detail only-desktop" data-empty={selected ? 'false' : 'true'}>{selected ? <Preview pkb={selected} /> : <Empty title="Pilih PKB" />}</div>
      </div>
    </div>
  )
}
