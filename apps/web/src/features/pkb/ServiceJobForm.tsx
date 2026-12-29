import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField } from '../../shared/ui/primitives'
import { StockQuantityInput, stockAmount, stockMillis } from '../inventory-stock/StockQuantityInput'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics, MechanicOption } from '../mechanics/mechanicApi'
import type { ServiceJob, ServiceJobsApi } from './serviceJobsApi'
import { usePkbEstimation } from './pkbEstimationApi'
import type { ActualPartInput } from './pkbEstimationApi'
import { useCommand } from './useCommand'
import { useRead } from './useRead'

import { saveFailure } from './workshopSaveFailure'
import type { WorkshopSaveFailure } from './workshopSaveFailure'

const titles = {
  edit_job: 'Edit Rekomendasi', assign_job: 'Atur Mekanik Pekerjaan',
  start: 'Mulai Pengerjaan', progress: 'Catat Progres',
  complete: 'Selesaikan Pekerjaan',
} as const

type JobAction = 'edit_job' | 'assign_job' | 'start' | 'progress' | 'complete'
export type ServiceFormAction = { action: JobAction; job: ServiceJob }

export function ServiceJobForm({ api, pkbId, selection, load, onDismiss, onRefresh, onSaved }: {
  api: ServiceJobsApi; pkbId: string; selection: ServiceFormAction; load?: LoadActiveMechanics
  onDismiss: () => void; onRefresh: () => void; onSaved: () => void
}) {
  const { action, job } = selection
  const assigned = job.mechanics
  const [mechanics, setMechanics] = useState<MechanicOption[]>(() => [...assigned])
  const describing = action === 'edit_job'
  const picking = action === 'assign_job'
  const finishing = action === 'complete'
  const estimate = usePkbEstimation()
  const loadEstimate = useCallback((signal: AbortSignal) => estimate!.load(pkbId, signal), [estimate, pkbId])
  const completion = useRead(finishing && estimate ? loadEstimate : null)
  const completionJob = completion.result.status === 'ready' ? completion.result.data.jobs.find(({ id }) => id === job.id) : null
  const quote = completionJob?.quotes[0]
  const approved = quote?.lines.filter((line) => line.kind === 'part' && line.decision?.outcome === 'approved') ?? []
  const completionReady = Boolean(completionJob?.status === 'in_progress' && completionJob.version === job.version &&
    approved.every(({ stock }) => stock !== null))
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const selectedQuantity = (id: string, qty: string) => quantities[id] ?? stockAmount(stockMillis(qty), false)
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [skipped, setSkipped] = useState<Record<string, boolean>>({})
  const mandatory = job.status === 'in_progress'
  const [value, setValue] = useState(action === 'edit_job' ? job.description : '')
  const [requestKey] = useState(() => crypto.randomUUID())
  const lastActual = useRef<ActualPartInput[]>([])
  const [failure, setFailure] = useState<WorkshopSaveFailure | null>(null)
  const firstField = useRef<HTMLTextAreaElement>(null)
  const overview = useRef<HTMLParagraphElement>(null)
  const warning = useRef<HTMLParagraphElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const form = useId()
  const command = useCommand()
  const locked = command.pending || (failure !== null && failure.next !== 'edit')
  const canSubmit = !command.pending && failure?.next !== 'close' && failure?.next !== 'refresh' &&
    (picking ? !!load && (!mandatory || mechanics.length > 0) && mechanics.every((item) => item.active !== false)
      : finishing ? completionReady : action === 'start' || !!value.trim())
  const label = describing ? 'Deskripsi rekomendasi'
    : action === 'complete' ? 'Catatan penyelesaian' : 'Catatan progres'

  useEffect(() => { if (failure) warning.current?.focus() }, [failure])

  async function save(signal: AbortSignal, actual: ActualPartInput[]) {
    const text = value.trim()
    const mechanicIds = mechanics.map(({ id }) => id)
    switch (selection.action) {
      case 'assign_job':
        return api.saveTask(pkbId, requestKey, { action: selection.action, target: selection.job, mechanicIds }, signal)
      case 'edit_job':
        return api.saveTask(pkbId, requestKey, { action: selection.action, target: selection.job, text }, signal)
      case 'start':
        return api.save(pkbId, requestKey, { action: selection.action, job: selection.job }, signal)
      case 'complete':
        if (finishing && estimate) return estimate.complete(pkbId, selection.job, requestKey, quote?.id ?? null, text, actual, signal)
        return api.save(pkbId, requestKey, { action: selection.action, job: selection.job, note: text }, signal)
      case 'progress':
        return api.save(pkbId, requestKey, { action: selection.action, job: selection.job, note: text }, signal)
    }
  }

  return <DialogShell open title={titles[action]} layout={action === 'start' ? 'popup' : 'compact'}
    initialFocusRef={finishing ? overview : picking || action === 'start' ? cancel : firstField}
    onDismiss={failure?.next === 'retry' ? onRefresh : onDismiss} allowClose={() => !command.pending} footer={<>
      <Button ref={cancel} variant="ghost" disabled={command.pending} onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
      }}>{failure?.next === 'close' ? 'Tutup' : 'Batal'}</Button>
      {failure?.next === 'refresh' ? <Button onClick={(event) => {
        event.currentTarget.closest('dialog')?.close()
        onRefresh()
      }}>Muat ulang</Button> : <Button type="submit" form={form} disabled={!canSubmit}>
        {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba lagi' : finishing
          ? approved.length ? 'Selesaikan dan Catat Pemakaian' : 'Selesaikan Pekerjaan' : action === 'start' ? 'Mulai' : 'Simpan'}
      </Button>}
    </>}>
    <form id={form} method="post" className="grid min-w-0 gap-3" aria-busy={command.pending} onKeyDown={(event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.name === 'mechanic_id')
        event.preventDefault()
    }} onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      const dialog = event.currentTarget.closest('dialog')
      const actual: ActualPartInput[] = failure?.next === 'retry' ? lastActual.current : []
      const fields = new FormData(event.currentTarget)
      for (const line of failure?.next === 'retry' ? [] : approved) {
        if (!line.stock) return
        const entered = selectedQuantity(line.id, line.qty)
        const qty = stockMillis(entered)
        const posted = stockMillis(line.stock.issued)
        const short = qty - posted > stockMillis(line.stock.available)
        const counted = short && !skipped[line.id] ? counts[line.id] ?? '' : ''
        if (qty < posted || qty > stockMillis(line.qty) || (counted && stockMillis(counted) < qty - posted)) {
          const reason = qty < posted ? 'catat retur fisik untuk barang yang sudah keluar dan tidak dipakai.'
            : qty > stockMillis(line.qty) ? 'jumlah melebihi yang disetujui pelanggan.' : 'stok fisik sebelum dipakai tidak boleh kurang dari jumlah terpakai.'
          setFailure({ next: qty < posted ? 'close' : 'edit', message: `${line.sku ?? line.label} · ${reason}` })
          return
        }
        actual.push({ line_id: line.id, qty: entered.replace(',', '.'), stock_revision: line.stock.revision,
          ...(fields.has(`fitment-${line.id}`) ? { fitment_confirmed: true } : {}),
          ...(counted ? { counted: counted.replace(',', '.') } : short && skipped[line.id] ? { uncounted: true } : {}) })
      }
      lastActual.current = actual
      setFailure(null)
      void command.execute((signal) => save(signal, actual), () => {
        dialog?.close()
        onSaved()
      }, (error) => setFailure(saveFailure(error)))
    }}>
      {!describing && <p ref={overview} tabIndex={finishing ? -1 : undefined} className="wrap-anywhere">{job.description}</p>}
      {finishing && completion.result.status === 'loading' && <LoadingState label="Memuat sparepart yang disetujui…" />}
      {finishing && completion.result.status === 'error' && <ErrorState title="Pemakaian sparepart gagal dimuat"
        description={completion.result.description} onRetry={completion.retry} />}
      {finishing && completion.result.status === 'ready' && !completionReady && <ErrorState title="Pekerjaan sudah berubah"
        description="Buka kembali pekerjaan untuk melihat data terbaru." onRetry={onRefresh} />}
      {finishing && completionReady && approved.length > 0 && <fieldset disabled={locked} className="grid min-w-0 gap-3">
        <legend className="mb-2 font-semibold">Sparepart terpakai</legend>
        <p className="field-hint">Jumlah diisi dari penawaran yang disetujui. Sesuaikan dengan pemakaian fisik sebelum selesai.</p>
        {approved.map((line) => {
          const stock = line.stock!
          const qty = selectedQuantity(line.id, line.qty)
          const needed = qty ? stockMillis(qty) - stockMillis(stock.issued) : 0n
          return <div key={line.id} className="grid min-w-0 gap-2 rounded-lg border border-line p-3">
            <p className="font-semibold wrap-anywhere">{line.sku} · {line.label}</p>
            <FormField label={`Jumlah terpakai (${line.unit})`} required
              hint={`Disetujui ${stockAmount(stockMillis(line.qty))} · Sudah keluar ${stockAmount(stockMillis(stock.issued))} · Stok tersedia ${stockAmount(stockMillis(stock.available))}`}>
              {(props) => <StockQuantityInput {...props} label={`Jumlah terpakai ${line.sku}`} name={`actual-${line.id}`}
                value={qty} whole={line.whole_quantity} required onValueChange={(value) =>
                  setQuantities((current) => ({ ...current, [line.id]: value }))} />}
            </FormField>
            {needed > stockMillis(stock.available) && <>
              {!skipped[line.id] && <FormField label={`Stok fisik sebelum dipakai (${line.unit})`} required
                hint={`Stok di sistem kurang. Hitung semua, termasuk ${stockAmount(needed)} ${line.unit} yang dipakai di sini.`}>
                {(props) => <StockQuantityInput {...props} label={`Stok fisik ${line.sku}`} name={`counted-${line.id}`}
                  value={counts[line.id] ?? ''} whole={line.whole_quantity} positive required onValueChange={(value) =>
                    setCounts((current) => ({ ...current, [line.id]: value }))} />}
              </FormField>}
              <label className="flex min-h-12 items-center gap-2">
                <input type="checkbox" className="size-5 shrink-0 accent-action" checked={skipped[line.id] ?? false}
                  onChange={(event) => { const { checked } = event.target; setSkipped((current) => ({ ...current, [line.id]: checked })) }} />
                Lewati, tandai belum diopname
              </label>
            </>}
            {line.requires_issue_fitment && needed > 0n && <label className="flex min-h-12 items-center gap-2">
              <input type="checkbox" name={`fitment-${line.id}`} className="size-5 shrink-0 accent-action" required />
              Kecocokan SKU ini sudah diperiksa untuk PKB ini
            </label>}
          </div>
        })}
      </fieldset>}
      {picking ? <MechanicPicker load={load} assigned={assigned} value={mechanics} onChange={setMechanics} disabled={locked} />
        : action === 'start' ? <p className="subheading">Mulai pekerjaan ini?</p>
        : <FormField label={label} required={!finishing}>
          {(props) => <textarea {...props} className="field-control" rows={describing ? 3 : 4}
            ref={firstField} name="note" required={!finishing} maxLength={describing ? 500 : 3000}
            value={value} readOnly={locked} onChange={(event) => setValue(event.target.value)} />}
        </FormField>}
      {failure && <p role="alert" ref={warning} tabIndex={-1} className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}
