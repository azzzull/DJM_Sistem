import { useId, useRef, useState } from 'react'
import { DateTimePicker } from '../../shared/ui/DateTimePicker'
import { DialogShell } from '../../shared/ui/DialogShell'
import { workshopTimeZone } from '../../shared/ui/dateTime'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { useCurrentStaff } from '../auth/AuthProvider'
import { custodyDate, custodyItemKeys, custodyItems } from './overnightCustody'
import type { OvernightApi, OvernightCustodyDraft } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { saveFailure } from './workshopSaveFailure'

export type OvernightPlanState = Awaited<ReturnType<OvernightApi['read']>>
export type SaveOvernightCustody = NonNullable<OvernightApi['saveCustodyPlan']>

export function OvernightCustodyForm({ action, pkbId, plan, save, close, refresh }: {
  action: 'overnight' | 'take_home'; pkbId: string; plan: OvernightPlanState; save: SaveOvernightCustody
  close: () => void; refresh: () => void
}) {
  const staff = useCurrentStaff()
  const formId = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  const [key] = useState(() => crypto.randomUUID())
  const [failure, setFailure] = useState<ReturnType<typeof saveFailure> | null>(null)
  const { pending, execute } = useCommand()
  const dropOff = action === 'overnight'
  const current = dropOff && plan.custody?.status === 'left' ? plan.custody : null
  const details = current ? plan.details : null
  const locked = pending || (failure !== null && failure.next !== 'edit')
  const submit = !!staff && !pending && failure?.next !== 'refresh' && failure?.next !== 'close'
  const timeId = `${formId}-time`

  return <DialogShell open layout={dropOff ? 'sheet' : 'compact'}
    title={dropOff ? 'Catat Titip Kendaraan' : 'Konfirmasi Pengambilan Kendaraan'}
    initialFocusRef={cancel} allowClose={() => !pending}
    onDismiss={failure?.next === 'retry' ? refresh : close}
    footer={<>
      <Button ref={cancel} variant="ghost" disabled={pending} onClick={(e) => e.currentTarget.closest('dialog')?.close()}>
        {failure?.next === 'close' ? 'Tutup' : 'Batal'}
      </Button>
      {failure?.next === 'refresh' ? <Button onClick={refresh}>Muat ulang</Button> :
        <Button type="submit" form={formId} disabled={!submit}>
          {pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba lagi' : dropOff ? 'Simpan Penitipan' : 'Simpan Pengambilan'}
        </Button>}
    </>}>
    <form id={formId} method="post" aria-busy={pending} className="grid min-w-0 gap-3" onSubmit={(event) => {
      event.preventDefault()
      if (!submit) return
      const form = event.currentTarget
      const data = new FormData(form)
      const actualAt = custodyDate(data, 'actual_at', current?.actualAt)
      const expectedAt = custodyDate(data, 'expected_at', current?.expectedAt)
      if (!actualAt || expectedAt === undefined) {
        setFailure({ next: 'edit', message: 'Pilih tanggal dan waktu aktual dalam WIB.' })
        form.querySelector<HTMLButtonElement>('[data-actual-picker] button')?.focus()
        return
      }
      const value = (name: string) => String(data.get(name) ?? '').trim() || null
      const draft: OvernightCustodyDraft = {
        status: action, actualAt, expectedAt, notes: value('notes'), conditionNote: value('condition_note'),
        items: custodyItemKeys.filter((item) => data.getAll('items').includes(item)), otherItems: value('other_items'),
      }
      setFailure(null)
      void execute((signal) => save(pkbId, key, plan, draft, signal), refresh, (error) => setFailure(saveFailure(error)))
    }}>
      <dl className="management-details"><div><dt>Petugas pencatat</dt><dd>{staff?.full_name ?? 'Sesi staf belum tersedia'}</dd></div></dl>
      <div className="grid min-w-0 gap-3" inert={locked}>
        <div data-actual-picker>
          <FormField label={dropOff ? 'Waktu aktual ditinggal' : 'Waktu aktual diambil'} hint="Waktu WIB." required>
            {(props) => <DateTimePicker {...props} optional name="actual_at" timeZone={workshopTimeZone}
              initialValue={current?.actualAt} aria-describedby={[props['aria-describedby'], failure?.next === 'edit' ? timeId : ''].filter(Boolean).join(' ')} />}
          </FormField>
        </div>
        {dropOff && <>
          <FormField label="Perkiraan selesai" hint="Opsional, waktu WIB.">
            {(props) => <DateTimePicker {...props} optional name="expected_at" timeZone={workshopTimeZone}
              initialValue={current?.expectedAt} />}
          </FormField>
          <FormField label="Catatan penitipan">
            {(props) => <textarea {...props} className="field-control" name="notes" rows={2} maxLength={1000}
              defaultValue={current?.reason ?? ''} />}
          </FormField>
          <FormField label="Kondisi kendaraan">
            {(props) => <textarea {...props} className="field-control" name="condition_note" rows={2} maxLength={1000}
              defaultValue={details?.conditionNote ?? plan.letter?.conditionNote ?? ''} />}
          </FormField>
          <fieldset className="min-w-0">
            <legend className="field-label">Barang di kendaraan</legend>
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-3">
              {custodyItemKeys.map((item) => <label key={item} className="flex min-h-10 min-w-0 items-center gap-2 text-sm">
                <input type="checkbox" className="accent-action" name="items" value={item}
                  defaultChecked={details?.items.includes(item)} />
                {custodyItems[item]}
              </label>)}
            </div>
          </fieldset>
          <FormField label="Lainnya" hint="Tulis barang tambahan bila ada.">
            {(props) => <Input {...props} name="other_items" maxLength={500} defaultValue={details?.otherItems ?? ''} />}
          </FormField>
        </>}
      </div>
      {failure && <p id={timeId} role="alert" className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}
