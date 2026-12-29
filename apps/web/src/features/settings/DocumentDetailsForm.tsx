import { useCallback, useState } from 'react'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { parseWorkshopSettings, useWorkshopRpc } from './workshopSettings'

type Details = Pick<ReturnType<typeof parseWorkshopSettings>, 'phone' | 'paymentInfo'>

/** Khusus Owner (079). Telepon tampil di kop semua dokumen; rekening di invoice. */
export function DocumentDetailsForm() {
  const rpc = useWorkshopRpc()
  const read = useCallback(async (signal: AbortSignal) => parseWorkshopSettings(await rpc!('djm_get_workshop_settings', undefined, signal)), [rpc])
  const { result, retry } = useRead(rpc ? read : null)
  if (result.status === 'error') return <ErrorState title="Data dokumen gagal dimuat" description={result.description} onRetry={retry} />
  if (result.status !== 'ready') return <LoadingState label="Memuat data dokumen…" />
  return <Editor initial={result.data} save={async (draft, signal) => parseWorkshopSettings(await rpc!('djm_set_workshop_document_details',
    { p_phone: draft.phone, p_payment_info: draft.paymentInfo }, signal))} />
}

function Editor({ initial, save }: { initial: Details; save: (draft: Details, signal: AbortSignal) => Promise<Details> }) {
  const [draft, setDraft] = useState(initial)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const command = useCommand()
  const edit = (change: Partial<Details>) => { setDraft({ ...draft, ...change }); setNotice('') }
  return <form className="grid min-w-0 gap-3" onSubmit={(event) => {
    event.preventDefault()
    setNotice('')
    setError('')
    void command.execute((signal) => save(draft, signal), (saved) => { setDraft(saved); setNotice('Tersimpan. Dokumen berikutnya memakai data ini.') },
      () => setError('Data belum tersimpan. Periksa koneksi, lalu simpan lagi.'))
  }}>
    <FormField label="Telepon / WhatsApp bengkel" hint="Tampil di kop semua dokumen">{(props) => <Input {...props} type="tel" maxLength={60} value={draft.phone}
      disabled={command.pending} onChange={(event) => edit({ phone: event.target.value })} />}</FormField>
    <FormField label="Nomor rekening" hint="Tampil di invoice. Satu rekening per baris, misalnya: Bank, nomor, a.n. nama pemilik">{(props) => <textarea {...props}
      className="field-control w-full resize-y" rows={3} maxLength={500} value={draft.paymentInfo} disabled={command.pending}
      onChange={(event) => edit({ paymentInfo: event.target.value })} />}</FormField>
    {error && <p role="alert" className="field-error">{error}</p>}
    {notice && <p role="status" className="field-hint">{notice}</p>}
    <Button type="submit" className="justify-self-start" disabled={command.pending}>{command.pending ? 'Menyimpan…' : 'Simpan'}</Button>
  </form>
}
