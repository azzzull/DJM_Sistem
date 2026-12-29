import { useMemo, useState } from 'react'
import { rupiahInputCents } from '../../shared/rupiah'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { useCommand } from '../pkb/useCommand'
import { pkbServiceError } from './servicePricelistApi'
import type { ServicePricelistApi, ServiceSummary } from './servicePricelistApi'

/** Jasa di luar Master untuk satu PKB. Dipasang di dalam form lain, jadi tidak memakai <form> sendiri. */
export function ManualServiceForm({ api, pkbId, current, name: initialName = '', onSaved, onClose }: {
  api: ServicePricelistApi; pkbId: string; name?: string
  /** Terisi bila mengubah harga jasa manual yang sudah ada. */
  current?: ServiceSummary
  onSaved: (service: ServiceSummary) => void; onClose: () => void
}) {
  const [name, setName] = useState(current?.name ?? initialName)
  const [price, setPrice] = useState(current?.generalTariff ?? '')
  const [error, setError] = useState('')
  const key = useMemo(() => crypto.randomUUID(), [name, price]) // eslint-disable-line react-hooks/exhaustive-deps
  const command = useCommand()
  function save() {
    setError('')
    if (!name.trim()) { setError('Isi nama jasa.'); return }
    if (!rupiahInputCents(price)) { setError('Isi harga jasa dalam Rupiah.'); return }
    void command.execute((signal) => api.savePkbService(pkbId, key, name.trim(), price, signal), onSaved,
      (failure) => setError(pkbServiceError(failure)))
  }
  return <div role="group" aria-label={current ? 'Ubah harga jasa' : 'Jasa di luar Master'} className="grid min-w-0 gap-2 rounded-lg border border-line p-3"
    onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); if (!command.pending) save() } }}>
    <FormField label="Nama jasa" required>{(props) => <Input {...props} value={name} maxLength={120} autoComplete="off"
      readOnly={Boolean(current) || command.pending} onChange={(event) => setName(event.target.value)} />}</FormField>
    <FormField label="Harga jasa" required hint={current ? undefined : 'Langsung bisa dipakai di PKB ini. Owner memutuskan apakah masuk Master Jasa.'}>
      {(props) => <RupiahInput {...props} value={price} readOnly={command.pending} onValueChange={setPrice} />}</FormField>
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    <div className="flex min-w-0 flex-wrap gap-2">
      <Button disabled={command.pending} onClick={save}>{command.pending ? 'Menyimpan…' : 'Simpan Jasa'}</Button>
      <Button variant="ghost" disabled={command.pending} onClick={onClose}>Batal</Button>
    </div>
  </div>
}
