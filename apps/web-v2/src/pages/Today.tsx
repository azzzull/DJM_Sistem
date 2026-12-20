import { Link } from 'react-router'
import { CarFront, Clock, Plus, Wrench, Warehouse } from 'lucide-react'
import { jobStep, pkbStatus, stepLabels, useData, useSession } from '../data/store.ts'
import { Card } from '../ui.tsx'
import { PkbRow, usePkbInfo } from './common.tsx'
import type { Pkb } from '../data/types.ts'

function NextCard({ pkb }: { pkb: Pkb }) {
  const { vehicle, customer } = usePkbInfo(pkb)
  const job = pkb.jobs.find((j) => jobStep(j))
  const step = job ? jobStep(job) : null
  const label = step ? stepLabels[step] : pkb.jobs.length === 0 ? 'Catat Pengecekan' : 'Buka PKB'
  const to = job && (step === 'quote' || step === 'revise') ? `/servis/${pkb.id}/penawaran` : `/servis/${pkb.id}`
  return (
    <Link to={to} className="item" style={{ borderColor: '#f1b7ba' }}>
      <span className="row-between"><span className="item-title">{vehicle?.plate} · {customer?.name}</span><span className="badge badge-red">{label}</span></span>
      <span className="hint">{job ? job.desc : pkb.complaint}</span>
    </Link>
  )
}

export function Today() {
  const session = useSession()
  const pkbs = useData((s) => s.pkbs.filter((p) => !p.cancelled))
  const active = pkbs.filter((p) => pkbStatus(p) !== 'completed')
  const stats = [
    { label: 'Perlu tindakan', value: active.filter((p) => p.jobs.some((j) => jobStep(j) === 'quote') || p.jobs.length === 0).length },
    { label: 'Menunggu pelanggan', value: active.filter((p) => pkbStatus(p) === 'awaiting').length },
    { label: 'Dikerjakan', value: active.filter((p) => pkbStatus(p) === 'in_progress').length },
    { label: 'Ditinggal di bengkel', value: active.filter((p) => p.custody.status === 'left').length },
  ]
  const todo = active.filter((p) => p.jobs.length === 0 || p.jobs.some((j) => ['need_quote', 'rejected', 'pick_mechanic', 'ready'].includes(j.stage)))
  const icons = [CarFront, Clock, Wrench, Warehouse]
  return (
    <div className="stack">
      <section className="hero">
        <div><p className="hero-eyebrow">Hari ini · {new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jakarta' }).format(new Date())}</p>
          <h1 className="hero-title">Halo, {session?.name}</h1><p className="hero-sub">{todo.length ? `${todo.length} kendaraan menunggu tindakan Anda.` : 'Semua beres, tidak ada yang menunggu.'}</p></div>
        <Link to="/servis/baru" className="btn hero-btn"><Plus aria-hidden />Terima Kendaraan</Link>
      </section>
      <div className="stat-grid">
        {stats.map((s, i) => { const I = icons[i]!; return <div key={s.label} className="stat"><span className="stat-ico"><I aria-hidden /></span><div><p className="stat-n">{s.value}</p><p className="hint">{s.label}</p></div></div> })}
      </div>
      <div className="split split-wide">
        <Card title="Perlu tindakan">
          {todo.length ? <ul className="list">{todo.map((p) => <li key={p.id}><NextCard pkb={p} /></li>)}</ul> : <p className="hint">Semua beres. Tidak ada yang menunggu.</p>}
        </Card>
        <Card title="Kendaraan di bengkel" action={<Link className="btn btn-text btn-sm" to="/servis">Semua</Link>}>
          <ul className="list">{active.slice(0, 5).map((p) => <li key={p.id}><PkbRow pkb={p} to={`/servis/${p.id}`} /></li>)}</ul>
        </Card>
      </div>
    </div>
  )
}
