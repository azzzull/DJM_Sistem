import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, useData } from '../data/store.ts'
import { custodyItems, custodyKeys, type CustodyKey, type CustodyPlan } from '../data/types.ts'
import { fromLocalInput, toLocalInput } from '../data/format.ts'
import { Button, Card, CheckBox, Field, NumberField, PageHead, Radio, SelectField, Stepper, TextArea, TextField, useToast } from '../ui.tsx'
import { BackLink } from './common.tsx'

const steps = ['Pelanggan', 'Kendaraan', 'Data Masuk', 'Penitipan']
const planOptions: { value: CustodyPlan; label: string }[] = [
  { value: 'undecided', label: 'Belum dipastikan' }, { value: 'overnight', label: 'Ya, menginap di bengkel' }, { value: 'take_home', label: 'Tidak, kendaraan dibawa pulang' },
]

export function Intake() {
  const go = useNavigate(); const toast = useToast()
  const customers = useData((s) => s.customers); const vehicles = useData((s) => s.vehicles); const catalog = useData((s) => s.catalog)
  const [step, setStep] = useState(0)
  const [customerId, setCustomerId] = useState(''); const [newCustomer, setNewCustomer] = useState(false)
  const [c, setC] = useState({ name: '', phone: '', wa: '', address: '' })
  const [vehicleId, setVehicleId] = useState(''); const [newVehicle, setNewVehicle] = useState(false)
  const [v, setV] = useState({ plate: '', brand: '', model: '', config: '', year: null as number | null, color: '' })
  const [km, setKm] = useState<number | null>(null)
  const [at, setAt] = useState(() => toLocalInput(new Date()))
  const [complaint, setComplaint] = useState(''); const [note, setNote] = useState('')
  const [plan, setPlan] = useState<CustodyPlan>('undecided')
  const [items, setItems] = useState<CustodyKey[]>([]); const [other, setOther] = useState(''); const [condition, setCondition] = useState('')
  const [expected, setExpected] = useState(''); const [custodyNote, setCustodyNote] = useState('')
  const [err, setErr] = useState<Record<string, string>>({})

  const ownVehicles = vehicles.filter((x) => x.customerId === customerId)
  const brands = catalog.map((b) => ({ value: b.name, label: b.name }))
  const models = (catalog.find((b) => b.name === v.brand)?.models ?? []).map((m) => ({ value: m.name, label: m.name }))
  const configs = (catalog.find((b) => b.name === v.brand)?.models.find((m) => m.name === v.model)?.configs ?? []).map((m) => ({ value: m, label: m }))
  const customer = customers.find((x) => x.id === customerId)
  const vehicle = vehicles.find((x) => x.id === vehicleId)
  const customerName = newCustomer ? c.name : customer?.name
  const vehicleName = newVehicle ? `${v.plate} · ${v.brand} ${v.model}` : vehicle ? `${vehicle.plate} · ${vehicle.brand} ${vehicle.model}` : ''
  const lastKm = useMemo(() => (newVehicle ? null : vehicle?.lastKm ?? null), [newVehicle, vehicle])

  function validate(n: number) {
    const e: Record<string, string> = {}
    if (n === 0) { if (newCustomer) { if (!c.name.trim()) e.name = 'Nama wajib diisi.'; if (!c.phone.trim()) e.phone = 'Nomor telepon wajib diisi.' } else if (!customerId) e.customer = 'Pilih pelanggan atau tambah baru.' }
    if (n === 1) { if (newVehicle) { if (!v.plate.trim()) e.plate = 'Plat wajib diisi.'; if (!v.brand) e.brand = 'Pilih merek.'; if (!v.model) e.model = 'Pilih model.' } else if (!vehicleId) e.vehicle = 'Pilih kendaraan atau tambah baru.' }
    if (n === 2) { if (!complaint.trim()) e.complaint = 'Tulis keluhan pelanggan.'; if (km !== null && lastKm !== null && km < lastKm) e.km = `Kilometer lebih kecil dari catatan terakhir (${lastKm.toLocaleString('id-ID')}).` }
    setErr(e); return Object.keys(e).length === 0
  }
  const next = () => { if (validate(step)) setStep(step + 1) }
  function save() {
    if (!validate(2)) { setStep(2); return }
    let cid = customerId
    if (newCustomer) { cid = api.newId('c'); api.upsert('customers', { id: cid, ...c, note: '', active: true }) }
    let vid = vehicleId
    if (newVehicle) { vid = api.newId('v'); api.upsert('vehicles', { id: vid, customerId: cid, ...v, vin: '', engine: '', verified: false, lastKm: null, active: true }) }
    const id = api.createPkb({ customerId: cid, vehicleId: vid, km, checkedInAt: fromLocalInput(at) ?? new Date().toISOString(), complaint: complaint.trim(), note: note.trim(),
      custody: plan === 'undecided' && !items.length ? null : { plan, items, other, condition, notes: custodyNote, expectedAt: fromLocalInput(expected) } })
    toast('PKB tersimpan'); go(`/servis/${id}`)
  }
  const toggle = (k: CustodyKey) => setItems((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]))

  return (
    <div className="stack">
      <PageHead back={<BackLink to="/servis">Daftar PKB</BackLink>} eyebrow="Terima Kendaraan" title="PKB baru" />
      <Stepper steps={steps} current={step} />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (step < 3) next(); else save() }} noValidate>
        {step === 0 ? (
          <Card title="Siapa pelanggannya?">
            {!newCustomer ? (
              <>
                <SelectField label="Pelanggan" value={customerId} onChange={(x) => { setCustomerId(x); setVehicleId('') }} error={err.customer}
                  options={customers.filter((x) => x.active).map((x) => ({ value: x.id, label: x.name, hint: x.phone }))} placeholder="Cari / pilih pelanggan" />
                <Button variant="soft" onClick={() => { setNewCustomer(true); setCustomerId('') }}>+ Pelanggan baru</Button>
              </>
            ) : (
              <>
                <TextField label="Nama" value={c.name} onChange={(x) => setC({ ...c, name: x })} error={err.name} />
                <div className="grid-2"><TextField label="Telepon" inputMode="tel" value={c.phone} onChange={(x) => setC({ ...c, phone: x })} error={err.phone} /><TextField label="WhatsApp" hint="Kosongkan bila sama dengan telepon." inputMode="tel" value={c.wa} onChange={(x) => setC({ ...c, wa: x })} /></div>
                <TextField label="Alamat" value={c.address} onChange={(x) => setC({ ...c, address: x })} />
                <Button variant="text" onClick={() => setNewCustomer(false)}>Pilih pelanggan yang sudah ada</Button>
              </>
            )}
          </Card>
        ) : null}
        {step === 1 ? (
          <Card title={`Kendaraan ${customerName ?? ''}`}>
            {!newVehicle ? (
              <>
                {ownVehicles.length ? <ul className="list">{ownVehicles.map((x) => (
                  <li key={x.id}><button type="button" className="item" aria-current={vehicleId === x.id ? 'true' : undefined} onClick={() => setVehicleId(x.id)}>
                    <span className="item-title">{x.plate} · {x.brand} {x.model}</span><span className="hint">{x.config} · {x.year ?? '—'} · KM terakhir {x.lastKm?.toLocaleString('id-ID') ?? '—'}</span></button></li>))}</ul>
                  : <p className="hint">Pelanggan ini belum punya kendaraan terdaftar.</p>}
                {err.vehicle ? <p className="err" role="alert">{err.vehicle}</p> : null}
                <Button variant="soft" onClick={() => { setNewVehicle(true); setVehicleId('') }}>+ Kendaraan baru</Button>
              </>
            ) : (
              <>
                <TextField label="Plat nomor" value={v.plate} onChange={(x) => setV({ ...v, plate: x.toUpperCase() })} error={err.plate} placeholder="B 1234 XYZ" />
                <div className="grid-2">
                  <SelectField label="Merek" value={v.brand} onChange={(x) => setV({ ...v, brand: x, model: '', config: '' })} options={brands} error={err.brand} />
                  <SelectField label="Model" value={v.model} onChange={(x) => setV({ ...v, model: x, config: '' })} options={models} disabled={!v.brand} error={err.model} />
                  <SelectField label="Konfigurasi" value={v.config} onChange={(x) => setV({ ...v, config: x })} options={configs} disabled={!v.model} hint="Dipakai untuk mencocokkan sparepart." />
                  <NumberField label="Tahun" value={v.year} onChange={(x) => setV({ ...v, year: x })} />
                </div>
                <TextField label="Warna" value={v.color} onChange={(x) => setV({ ...v, color: x })} />
                <Button variant="text" onClick={() => setNewVehicle(false)}>Pilih kendaraan yang sudah ada</Button>
              </>
            )}
          </Card>
        ) : null}
        {step === 2 ? (
          <Card title="Data masuk">
            <div className="grid-2">
              <NumberField label="Kilometer masuk" value={km} onChange={setKm} error={err.km} hint={lastKm !== null ? `Catatan terakhir: ${lastKm.toLocaleString('id-ID')} km` : undefined} />
              <Field label="Tanggal dan waktu masuk (WIB)">{(id) => <input id={id} className="control" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
            </div>
            <Field label="Keluhan pelanggan" error={err.complaint}>{(id, bad) => <textarea id={id} className="control" aria-invalid={bad} value={complaint} onChange={(e) => setComplaint(e.target.value)} placeholder="Contoh: rem berdecit saat pelan" />}</Field>
            <TextArea label="Catatan tambahan" value={note} onChange={setNote} />
          </Card>
        ) : null}
        {step === 3 ? (
          <>
            <Card title="Kendaraan ditinggal?" >
              <fieldset className="seg" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="label" style={{ marginBlockEnd: '0.5rem' }}>Menginap di bengkel</legend>
                {planOptions.map((o) => <Radio key={o.value} name="plan" label={o.label} checked={plan === o.value} onChange={() => setPlan(o.value)} />)}
              </fieldset>
              {plan === 'overnight' ? (
                <>
                  <h3 className="label">Barang di kendaraan</h3>
                  <div className="checks">{custodyKeys.map((k) => <CheckBox key={k} label={custodyItems[k]} checked={items.includes(k)} onChange={() => toggle(k)} />)}</div>
                  <TextField label="Lainnya" value={other} onChange={setOther} placeholder="Contoh: jas hujan" />
                  <TextArea label="Kondisi kendaraan saat diterima" value={condition} onChange={setCondition} placeholder="Contoh: baret kecil bumper depan" />
                  <div className="grid-2">
                    <Field label="Perkiraan diambil (WIB)">{(id) => <input id={id} className="control" type="datetime-local" value={expected} onChange={(e) => setExpected(e.target.value)} />}</Field>
                    <TextField label="Catatan penitipan" value={custodyNote} onChange={setCustodyNote} placeholder="Lokasi parkir, kunci, dll." />
                  </div>
                </>
              ) : <p className="hint">Bisa diisi nanti dari halaman PKB.</p>}
            </Card>
            <Card title="Ringkasan">
              <dl className="kv"><div><dt>Pelanggan</dt><dd>{customerName}</dd></div><div><dt>Kendaraan</dt><dd>{vehicleName}</dd></div><div><dt>Keluhan</dt><dd>{complaint}</dd></div><div><dt>Kilometer</dt><dd>{km?.toLocaleString('id-ID') ?? '—'}</dd></div></dl>
            </Card>
          </>
        ) : null}
        <div className="action-bar">
          {step > 0 ? <Button variant="ghost" onClick={() => setStep(step - 1)}>Kembali</Button> : null}
          {step < 3 ? <Button onClick={next}>Lanjut</Button> : <Button onClick={save}>Simpan PKB</Button>}
        </div>
      </form>
    </div>
  )
}
