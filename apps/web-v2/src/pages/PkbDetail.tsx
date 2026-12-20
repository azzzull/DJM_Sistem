import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, jobStep, jobTotal, pkbStatus, stageLabels, stageTone, stepLabels, useData, type Step } from '../data/store.ts'
import { dateTime, fromLocalInput, rupiah, toLocalInput } from '../data/format.ts'
import { custodyItems, custodyKeys, type CustodyKey, type CustodyPlan, type Job, type Pkb } from '../data/types.ts'
import { Badge, Button, Card, CheckBox, Empty, Field, PageHead, Progress, Radio, Sheet, TextArea, TextField, useToast } from '../ui.tsx'
import { BackLink, StatusBadge, usePkbInfo } from './common.tsx'

const stages = ['Diterima', 'Pengecekan', 'Penawaran', 'Disetujui', 'Dikerjakan', 'Selesai']
const stageIndex = { received: 0, diagnosing: 1, awaiting: 2, approved: 3, in_progress: 4, completed: 5 } as const

type Dialog = null | { kind: 'inspect' } | { kind: 'job' } | { kind: 'custody' } | { kind: 'decide' | 'assign' | 'complete'; job: Job }

export function PkbDetail() {
  const { id = '' } = useParams(); const go = useNavigate(); const toast = useToast()
  const pkb = useData((s) => s.pkbs.find((p) => p.id === id))
  const [dialog, setDialog] = useState<Dialog>(null)
  if (!pkb) return <Empty title="PKB tidak ditemukan"><Link to="/servis">Kembali ke daftar</Link></Empty>
  return <Body pkb={pkb} dialog={dialog} setDialog={setDialog} onQuote={() => go(`/servis/${pkb.id}/penawaran`)} toast={toast} />
}

function Body({ pkb, dialog, setDialog, onQuote, toast }: { pkb: Pkb; dialog: Dialog; setDialog: (d: Dialog) => void; onQuote: () => void; toast: (m: string) => void }) {
  const { customer, vehicle } = usePkbInfo(pkb)
  const mechanics = useData((s) => s.mechanics)
  const status = pkbStatus(pkb)
  const focus = pkb.jobs.find((j) => jobStep(j))
  const act = (j: Job, step: Step) => {
    if (step === 'quote' || step === 'revise') onQuote()
    else if (step === 'decide') setDialog({ kind: 'decide', job: j })
    else if (step === 'assign') setDialog({ kind: 'assign', job: j })
    else if (step === 'start') { api.startJob(pkb.id, j.id); toast('Pekerjaan dimulai') }
    else setDialog({ kind: 'complete', job: j })
  }
  return (
    <div className="stack">
      <PageHead back={<BackLink to="/servis">Daftar PKB</BackLink>} eyebrow={pkb.number} title={`${vehicle?.plate ?? ''} · ${vehicle?.brand ?? ''} ${vehicle?.model ?? ''}`}>
        <div className="row"><StatusBadge pkb={pkb} /><span className="hint">{customer?.name} · masuk {dateTime(pkb.checkedInAt)}</span></div>
      </PageHead>
      <Card><Progress steps={stages} index={stageIndex[status]} /></Card>
      <div className="split split-wide">
        <div className="stack">
          <section className="card card-pad stack" style={{ borderColor: '#f1b7ba', background: 'linear-gradient(#fff,#fff7f7)' }}>
            <p className="eyebrow">Langkah berikutnya</p>
            {focus ? (
              <><h2 className="card-title">{focus.desc}</h2><p className="hint">{stageLabels[focus.stage]}</p><div className="row"><Button onClick={() => act(focus, jobStep(focus)!)}>{stepLabels[jobStep(focus)!]}</Button></div></>
            ) : pkb.jobs.length === 0 ? (
              <><h2 className="card-title">Catat hasil pengecekan</h2><p className="hint">Tulis temuan teknisi. Pekerjaan yang perlu dikerjakan akan dibuat otomatis.</p><div className="row"><Button onClick={() => setDialog({ kind: 'inspect' })}>Catat Pengecekan</Button></div></>
            ) : <p className="hint">Tidak ada langkah yang menunggu. {status === 'completed' ? 'PKB selesai.' : ''}</p>}
          </section>
          <Card title="Pekerjaan" action={<div className="row"><Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'inspect' })}>Catat Pengecekan</Button><Button size="sm" variant="soft" onClick={() => setDialog({ kind: 'job' })}>+ Pekerjaan</Button></div>}>
            {pkb.jobs.length ? (
              <ul className="list">{pkb.jobs.map((j) => {
                const step = jobStep(j)
                return (
                  <li key={j.id} className="item" style={j === focus ? { borderColor: '#ED1B24' } : undefined}>
                    <span className="row-between"><span className="item-title">{j.desc}</span><Badge tone={stageTone[j.stage]}>{stageLabels[j.stage]}</Badge></span>
                    <span className="hint">{j.mechanics.length ? `Mekanik: ${j.mechanics.map((m) => mechanics.find((x) => x.id === m)?.name).join(', ')}` : 'Mekanik belum dipilih'}{j.lines.length ? ` · ${rupiah(jobTotal(j))}` : ''}</span>
                    {j.priceRequests.some((r) => r.state === 'pending') || j.nonStock.some((n) => n.state === 'proposed') ? <span><Badge tone="badge-warn">Menunggu Owner</Badge></span> : null}
                    {step ? <span><Button size="sm" variant="soft" onClick={() => act(j, step)}>{stepLabels[step]}</Button></span> : null}
                  </li>
                )
              })}</ul>
            ) : <Empty title="Belum ada pekerjaan">Catat pengecekan atau tambah pekerjaan langsung.</Empty>}
          </Card>
        </div>
        <aside className="stack" aria-label="Ringkasan PKB">
          <Card title="Pelanggan & kendaraan">
            <dl className="kv"><div><dt>Pelanggan</dt><dd>{customer?.name}</dd></div><div><dt>Telepon</dt><dd>{customer?.phone}</dd></div>
              <div><dt>Kendaraan</dt><dd>{vehicle?.brand} {vehicle?.model} {vehicle?.config}</dd></div><div><dt>Tahun · warna</dt><dd>{vehicle?.year ?? '—'} · {vehicle?.color || '—'}</dd></div>
              <div><dt>Kilometer masuk</dt><dd>{pkb.km?.toLocaleString('id-ID') ?? '—'}</dd></div><div><dt>Keluhan</dt><dd>{pkb.complaint || '—'}</dd></div></dl>
            {pkb.note ? <p className="hint">Catatan: {pkb.note}</p> : null}
          </Card>
          <Card title="Penitipan" action={<Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'custody' })}>{pkb.custody.status === 'unknown' ? 'Catat' : 'Ubah'}</Button>}>
            {pkb.custody.status === 'unknown' && pkb.custody.plan === 'undecided' ? <p className="hint">Belum dicatat. Kendaraan menginap di bengkel?</p> : (
              <>
                <div className="row"><Badge tone="badge-info">{pkb.custody.status === 'left' ? 'Ditinggal di bengkel' : pkb.custody.status === 'picked_up' ? 'Sudah diambil' : pkb.custody.plan === 'overnight' ? 'Rencana menginap' : 'Dibawa pulang'}</Badge></div>
                {pkb.custody.items.length || pkb.custody.other ? <p className="hint">Barang: {[...pkb.custody.items.map((k) => custodyItems[k]), pkb.custody.other].filter(Boolean).join(', ')}</p> : null}
                {pkb.custody.condition ? <p className="hint">Kondisi: {pkb.custody.condition}</p> : null}
                {pkb.custody.expectedAt ? <p className="hint">Perkiraan diambil: {dateTime(pkb.custody.expectedAt)}</p> : null}
                {pkb.custody.status === 'left' ? <Button size="sm" onClick={() => { api.saveCustody(pkb.id, { pickUp: true }); toast('Kendaraan diambil pelanggan') }}>Diambil pelanggan</Button> : null}
              </>
            )}
          </Card>
          <Card title="Riwayat">
            <ul className="list">
              {pkb.inspections.map((i) => <li key={i.id} className="item"><span className="item-title">{i.source === 'inspection' ? 'Pengecekan' : 'Permintaan langsung'}</span><span className="hint">{i.findings || i.items.join(', ')} · {i.by} · {dateTime(i.at)}</span></li>)}
              {pkb.custody.history.map((h, k) => <li key={k} className="item"><span className="item-title">{h.status === 'left' ? 'Ditinggal' : 'Diambil pelanggan'}</span><span className="hint">{h.by} · {dateTime(h.at)}</span></li>)}
              <li className="item"><span className="item-title">PKB dibuat</span><span className="hint">{pkb.createdBy} · {dateTime(pkb.checkedInAt)}</span></li>
            </ul>
          </Card>
        </aside>
      </div>
      <Dialogs pkb={pkb} dialog={dialog} close={() => setDialog(null)} toast={toast} />
    </div>
  )
}

function Dialogs({ pkb, dialog, close, toast }: { pkb: Pkb; dialog: Dialog; close: () => void; toast: (m: string) => void }) {
  const mechanics = useData((s) => s.mechanics.filter((m) => m.active))
  const [text, setText] = useState(''); const [suspect, setSuspect] = useState(''); const [items, setItems] = useState(''); const [picked, setPicked] = useState<string[]>([])
  const [source, setSource] = useState<'inspection' | 'direct_request'>('inspection')
  const [plan, setPlan] = useState<CustodyPlan>(pkb.custody.plan); const [ci, setCi] = useState<CustodyKey[]>(pkb.custody.items)
  const [other, setOther] = useState(pkb.custody.other); const [cond, setCond] = useState(pkb.custody.condition); const [exp, setExp] = useState(pkb.custody.expectedAt ? toLocalInput(pkb.custody.expectedAt) : '')
  const [cnote, setCnote] = useState(pkb.custody.notes)
  const [used, setUsed] = useState<Record<string, number>>({})
  const [approve, setApprove] = useState<string[]>(() => pkb.jobs.filter((j) => j.stage === 'awaiting_customer').map((j) => j.id))
  const done = (m: string) => { toast(m); close(); setText(''); setItems(''); setSuspect(''); setPicked([]) }
  const kind = dialog?.kind
  const togglePick = (id: string) => setPicked((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  return (
    <>
      <Sheet open={kind === 'inspect'} onClose={close} title="Catat pengecekan">
        <fieldset className="seg" style={{ border: 0, padding: 0, margin: 0 }}><legend className="label">Sumber</legend>
          <Radio name="src" label="Hasil pengecekan" checked={source === 'inspection'} onChange={() => setSource('inspection')} /><Radio name="src" label="Permintaan langsung" checked={source === 'direct_request'} onChange={() => setSource('direct_request')} /></fieldset>
        <TextArea label="Temuan teknisi" value={text} onChange={setText} />
        <TextField label="Dugaan penyebab" value={suspect} onChange={setSuspect} />
        <TextArea label="Pekerjaan yang diperlukan" hint="Satu baris = satu pekerjaan." value={items} onChange={setItems} />
        <div className="checks">{mechanics.map((m) => <CheckBox key={m.id} label={m.name} checked={picked.includes(m.id)} onChange={() => togglePick(m.id)} />)}</div>
        <Button disabled={!text.trim() && !items.trim()} onClick={() => { api.recordInspection(pkb.id, { source, findings: text.trim(), suspect: suspect.trim(), items: items.split('\n').map((x) => x.trim()).filter(Boolean), mechanics: picked }); done('Pengecekan tersimpan') }}>Simpan</Button>
      </Sheet>
      <Sheet open={kind === 'job'} onClose={close} title="Tambah pekerjaan">
        <TextField label="Pekerjaan" value={text} onChange={setText} placeholder="Contoh: Ganti oli mesin" />
        <p className="hint">Barang di luar stok ditambahkan saat menyusun penawaran.</p>
        <Button disabled={!text.trim()} onClick={() => { api.addJob(pkb.id, text.trim()); done('Pekerjaan ditambahkan') }}>Tambah</Button>
      </Sheet>
      <Sheet open={kind === 'custody'} onClose={close} title="Penitipan kendaraan">
        <fieldset className="seg" style={{ border: 0, padding: 0, margin: 0 }}><legend className="label">Menginap di bengkel</legend>
          {([['undecided', 'Belum dipastikan'], ['overnight', 'Ya, menginap di bengkel'], ['take_home', 'Tidak, kendaraan dibawa pulang']] as const).map(([v, l]) => <Radio key={v} name="plan2" label={l} checked={plan === v} onChange={() => setPlan(v)} />)}</fieldset>
        <div className="checks">{custodyKeys.map((k) => <CheckBox key={k} label={custodyItems[k]} checked={ci.includes(k)} onChange={() => setCi((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))} />)}</div>
        <TextField label="Lainnya" value={other} onChange={setOther} /><TextArea label="Kondisi kendaraan" value={cond} onChange={setCond} />
        <Field label="Perkiraan diambil (WIB)">{(id) => <input id={id} className="control" type="datetime-local" value={exp} onChange={(e) => setExp(e.target.value)} />}</Field>
        <TextField label="Catatan" value={cnote} onChange={setCnote} />
        <Button onClick={() => { api.saveCustody(pkb.id, { plan, items: ci, other, condition: cond, notes: cnote, expectedAt: fromLocalInput(exp), dropOff: plan === 'overnight' && pkb.custody.status !== 'left', actualAt: pkb.custody.actualAt ?? new Date().toISOString() }); done('Penitipan tersimpan') }}>Simpan</Button>
      </Sheet>
      <Sheet open={kind === 'decide'} onClose={close} title="Keputusan pelanggan">
        <p className="hint">Penawaran {pkb.jobs.find((j) => j.quoteNo)?.quoteNo} · centang pekerjaan yang disetujui pelanggan. Sisanya dicatat ditolak.</p>
        <div className="stack-sm">{pkb.jobs.filter((j) => j.stage === 'awaiting_customer').map((j) => (
          <CheckBox key={j.id} label={<>{j.desc}<br /><span className="money">{rupiah(jobTotal(j))}</span></>} checked={approve.includes(j.id)} onChange={() => setApprove((c) => (c.includes(j.id) ? c.filter((x) => x !== j.id) : [...c, j.id]))} />))}</div>
        <p className="money">Total disetujui {rupiah(pkb.jobs.filter((j) => approve.includes(j.id)).reduce((t, j) => t + jobTotal(j), 0))}</p>
        <Button onClick={() => { const waiting = pkb.jobs.filter((j) => j.stage === 'awaiting_customer').map((j) => j.id); api.decideQuote(pkb.id, approve, 'approved'); api.decideQuote(pkb.id, waiting.filter((x) => !approve.includes(x)), 'rejected'); done('Keputusan dicatat') }}>Simpan keputusan</Button>
      </Sheet>
      <Sheet open={kind === 'assign'} onClose={close} title="Pilih mekanik">
        {dialog && 'job' in dialog ? <><div className="checks">{mechanics.map((m) => <CheckBox key={m.id} label={<>{m.name}<br /><span className="hint">{m.specialization}</span></>} checked={picked.includes(m.id)} onChange={() => togglePick(m.id)} />)}</div>
          <Button disabled={!picked.length} onClick={() => { api.assignMechanics(pkb.id, dialog.job.id, picked); done('Mekanik dipilih') }}>Simpan</Button></> : null}
      </Sheet>
      <Sheet open={kind === 'complete'} onClose={close} title="Selesaikan pekerjaan">
        {dialog && 'job' in dialog ? <><p>{dialog.job.desc}</p>
          {dialog.job.lines.filter((l) => l.kind === 'part').map((l) => (
            <Field key={l.id} label={`${l.label} terpakai (${l.unit})`}>{(id) => <input id={id} className="control" type="number" min={0} value={used[l.id] ?? l.qty} onChange={(e) => setUsed({ ...used, [l.id]: Number(e.target.value) })} />}</Field>))}
          <p className="hint">Stok sparepart berkurang sesuai jumlah terpakai.</p>
          <Button onClick={() => { api.completeJob(pkb.id, dialog.job.id, Object.fromEntries(dialog.job.lines.filter((l) => l.kind === 'part').map((l) => [l.id, used[l.id] ?? l.qty]))); setUsed({}); done('Pekerjaan selesai') }}>Selesaikan</Button></> : null}
      </Sheet>
    </>
  )
}
