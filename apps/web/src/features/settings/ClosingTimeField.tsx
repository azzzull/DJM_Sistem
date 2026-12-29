import { useCallback, useState } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { parseWorkshopSettings, useWorkshopRpc } from './workshopSettings'

// 12.00–23.30 per 30 menit, sama dengan batas di server (081).
const times = Array.from({ length: 24 }, (_, index) => `${12 + Math.floor(index / 2)}:${index % 2 ? '30' : '00'}`)
const parse = (value: unknown) => parseWorkshopSettings(value).closingTime

/** Khusus Owner (081). Batas untuk daftar Kendaraan Menginap. */
export function ClosingTimeField() {
  const rpc = useWorkshopRpc()
  const [revision, setRevision] = useState(0)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const command = useCommand()
  const read = useCallback(async (signal: AbortSignal) => parse(await rpc!('djm_get_workshop_settings', undefined, signal)), [rpc])
  const { result, retry } = useRead(rpc ? read : null, 0, revision)
  if (result.status === 'error') return <ErrorState title="Jam tutup gagal dimuat" description={result.description} onRetry={retry} />
  if (result.status !== 'ready') return <LoadingState label="Memuat jam tutup…" />
  const save = (time: string) => {
    setMessage(null)
    void command.execute(async (signal) => parse(await rpc!('djm_set_closing_time', { p_time: time }, signal)),
      () => { setMessage({ error: false, text: 'Jam tutup tersimpan.' }); setRevision((value) => value + 1) },
      () => { setMessage({ error: true, text: 'Jam tutup belum terkonfirmasi. Periksa koneksi, lalu lihat lagi jamnya.' }); setRevision((value) => value + 1) })
  }
  return <div className="grid min-w-0 gap-3">
    <FormField label="Jam tutup (WIB)" hint="Berlaku setiap hari. Mobil yang masih di bengkel setelah jam ini masuk daftar Kendaraan Menginap.">
      {(props) => <SelectField {...props} value={result.data} disabled={command.pending} onValueChange={save}
        options={times.map((time) => ({ value: time, label: time.replace(':', '.') }))} />}
    </FormField>
    {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'field-error' : 'field-hint'}>{message.text}</p>}
  </div>
}
