import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button } from '../../shared/ui/primitives'
import type { ContextualApi } from './contextualApi'
import { OvernightCustodyForm } from './OvernightCustodyForm'
import type { SaveOvernightCustody } from './OvernightCustodyForm'
import { loadOvernightLetterLogo, overnightLetter, printOvernightLetter } from './overnightLetter'
import type { PkbDetail } from './pkbApi'
import { overnightOptions } from './serviceJobsApi'
import type { OvernightApi, OvernightStatus } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { useRead } from './useRead'
import { saveFailure } from './workshopSaveFailure'

type Plan = Awaited<ReturnType<OvernightApi['read']>>

function OvernightChoices({ value, choose, disabled, hint, guided }: {
  value: OvernightStatus; choose?: (status: OvernightStatus) => void; disabled: boolean; hint?: string; guided?: boolean
}) {
  const group = useId()
  const hintId = `${group}-hint`
  return <fieldset disabled={disabled} aria-describedby={hint ? hintId : undefined} className="grid min-w-0 gap-1">
    <legend className="field-label mb-1">Apakah kendaraan akan menginap di bengkel?</legend>
    {hint && <p id={hintId} className="field-hint">{hint}</p>}
    {(Object.keys(overnightOptions) as OvernightStatus[]).map((status) =>
      <label key={status} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm has-disabled:cursor-not-allowed">
        <input type="radio" name={group} checked={value === status} onChange={() => choose?.(status)}
          onClick={() => { if (guided && value === status) choose?.(status) }}
          className="accent-action enabled:cursor-pointer disabled:cursor-not-allowed" />
        {guided && status === 'take_home' ? 'Kendaraan dibawa pulang / diambil pelanggan' : overnightOptions[status]}
      </label>)}
  </fieldset>
}

export function OvernightPlanUnavailable() {
  return <OvernightChoices value="undecided" disabled hint="Penyimpanan rencana menginap belum tersedia." />
}

function OvernightLetterActions({ api, pkb, getCustomer, refresh }: {
  api: OvernightApi; pkb: PkbDetail; getCustomer: NonNullable<ContextualApi['getCustomer']>; refresh: () => void
}) {
  const { pending, execute } = useCommand()
  const [error, setError] = useState('')

  function generate(action: 'download' | 'print') {
    if (!pkb.customerId || pending) return
    const customerId = pkb.customerId
    const popup = action === 'print' ? window.open('', '_blank') : null
    if (action === 'print' && !popup) {
      setError('Izinkan jendela cetak di browser, lalu coba lagi.')
      return
    }
    if (popup) {
      popup.opener = null
      popup.document.body.textContent = 'Menyiapkan surat inap…'
    }
    setError('')
    void execute(async (signal) => {
      const cancelPrint = () => { popup?.close() }
      signal.addEventListener('abort', cancelPrint, { once: true })
      try {
        const [customer, logo, pdf] = await Promise.all([
          getCustomer(customerId, signal), loadOvernightLetterLogo(signal),
          action === 'download' ? import('./overnightLetterPdf') : null,
        ])
        const plan = await api.read(pkb.id, signal)
        if (!plan.letter) return null
        const letter = overnightLetter(pkb, customer, plan.letter)
        signal.throwIfAborted()
        if (popup) await printOvernightLetter(popup, letter, logo)
        return { letter, logo, pdf }
      } finally {
        signal.removeEventListener('abort', cancelPrint)
      }
    }, (result) => {
      if (!result) {
        popup?.close()
        refresh()
        return
      }
      result.pdf?.downloadOvernightLetter(result.letter, result.logo)
    }, () => {
      popup?.close()
      setError('Surat inap gagal disiapkan. Periksa sesi dan coba lagi.')
    })
  }

  return <div className="grid min-w-0 gap-1">
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="ghost" disabled={pending} onClick={() => generate('download')}>Unduh PDF Surat Inap</Button>
      <Button variant="text" disabled={pending} onClick={() => generate('print')}>Cetak Surat Inap</Button>
    </div>
    {pending && <p role="status" className="field-hint">Menyiapkan surat inap…</p>}
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>
}

function OvernightEditor({ plan, api, pkb, getCustomer, retry }: {
  plan: Plan; api: OvernightApi; pkb: PkbDetail; getCustomer?: ContextualApi['getCustomer']; retry: () => void
}) {
  const [status, setStatus] = useState(plan.status)
  const [failure, setFailure] = useState<ReturnType<typeof saveFailure> | null>(null)
  const key = useRef<string | null>(null)
  const { pending, execute } = useCommand()
  const hasChanges = status !== plan.status || plan.reconfirm
  const locked = pending || !!(failure && failure.next !== 'edit')

  function save() {
    key.current ??= crypto.randomUUID()
    const requestKey = key.current
    setFailure(null)
    void execute((signal) => api.save(pkb.id, requestKey, plan, status, signal), retry,
      (error) => setFailure(saveFailure(error)))
  }

  return <div className="grid min-w-0 gap-2">
    <form method="post" aria-busy={pending} className="grid min-w-0 gap-2" onSubmit={(event) => {
      event.preventDefault()
      if (hasChanges && !pending && failure?.next !== 'close' && failure?.next !== 'refresh') save()
    }}>
      <OvernightChoices value={status} choose={(next) => { setStatus(next); setFailure(null); key.current = null }}
        disabled={locked} hint={plan.reconfirm ? 'Konfirmasi ulang rencana untuk titipan berikutnya.' : undefined} />
      {failure && <p role="alert" className="field-error">{failure.message}</p>}
      {(hasChanges || failure) && <div>
        {failure?.next === 'refresh' ? <Button variant="ghost" onClick={retry}>Muat ulang</Button> :
          <Button type="submit" variant="ghost" disabled={pending || failure?.next === 'close'}>
            {pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba lagi' : 'Simpan Rencana Menginap'}
          </Button>}
      </div>}
    </form>
    {plan.letter && !hasChanges && getCustomer && pkb.customerId &&
      <OvernightLetterActions api={api} pkb={pkb} getCustomer={getCustomer} refresh={retry} />}
  </div>
}

function GuidedOvernightEditor({ plan, api, pkb, getCustomer, retry, refreshCustody, save }: {
  plan: Plan; api: OvernightApi; pkb: PkbDetail; getCustomer?: ContextualApi['getCustomer']
  retry: () => void; refreshCustody: () => void; save: SaveOvernightCustody
}) {
  const [params, setParams] = useSearchParams()
  const wantsDropOff = params.get('titip') === '1'
  const [dialog, setDialog] = useState<'overnight' | 'take_home' | null>(() => wantsDropOff && plan.custody?.status !== 'left' ? 'overnight' : null)
  useEffect(() => {
    if (!wantsDropOff) return
    const next = new URLSearchParams(params)
    next.delete('titip')
    setParams(next, { replace: true })
  }, [wantsDropOff, params, setParams])
  const [failure, setFailure] = useState<ReturnType<typeof saveFailure> | null>(null)
  const direct = useRef<{ key: string; status: OvernightStatus } | null>(null)
  const { pending, execute } = useCommand()
  const refresh = () => {
    setDialog(null)
    retry()
    refreshCustody()
  }
  function submitDirect(status: OvernightStatus) {
    if (direct.current?.status !== status) direct.current = { key: crypto.randomUUID(), status }
    const key = direct.current.key
    setFailure(null)
    void execute((signal) => save(pkb.id, key, plan, {
      status, actualAt: null, expectedAt: null, notes: null, conditionNote: null, items: [], otherItems: null,
    }, signal), retry, (error) => setFailure(saveFailure(error)))
  }
  function choose(status: OvernightStatus) {
    if (status === 'overnight' || (status === 'take_home' && plan.custody?.status === 'left')) {
      setDialog(status)
    } else if (status !== plan.status) submitDirect(status)
  }
  return <div className="grid min-w-0 gap-2">
    <OvernightChoices value={plan.status} choose={choose} disabled={pending || !!failure} guided
      hint={plan.reconfirm ? 'Konfirmasi ulang rencana untuk titipan berikutnya.' : undefined} />
    {pending && <p role="status" className="field-hint">Menyimpan rencana menginap…</p>}
    {failure && <p role="alert" className="field-error">{failure.message}</p>}
    {failure?.next === 'retry' && direct.current &&
      <div><Button variant="ghost" onClick={() => { if (direct.current) submitDirect(direct.current.status) }}>Coba lagi</Button></div>}
    {failure?.next === 'refresh' && <div><Button variant="ghost" onClick={refresh}>Muat ulang</Button></div>}
    {dialog && <OvernightCustodyForm action={dialog} pkbId={pkb.id} plan={plan} save={save}
      close={() => setDialog(null)} refresh={refresh} />}
    {plan.letter && !pending && !failure && !dialog && getCustomer && pkb.customerId &&
      <OvernightLetterActions api={api} pkb={pkb} getCustomer={getCustomer} refresh={refresh} />}
  </div>
}

export function OvernightPlan({ api, pkb, getCustomer, custodyVersion, refreshCustody }: {
  api: OvernightApi; pkb: PkbDetail; getCustomer?: ContextualApi['getCustomer']; custodyVersion: number; refreshCustody: () => void
}) {
  const read = useCallback((signal: AbortSignal) => api.read(pkb.id, signal), [api, pkb.id])
  const { result, retry } = useRead(read, 0, custodyVersion)
  if (result.status === 'ready') {
    const key = `${result.data.version}:${result.data.custodyVersion}`
    return api.saveCustodyPlan ? <GuidedOvernightEditor key={key} plan={result.data} api={api} pkb={pkb}
      getCustomer={getCustomer} retry={retry} refreshCustody={refreshCustody} save={api.saveCustodyPlan} /> :
      <OvernightEditor key={key} plan={result.data} api={api} pkb={pkb} getCustomer={getCustomer} retry={retry} />
  }
  if (result.status === 'error') return <ErrorState title="Rencana menginap gagal dimuat"
    description={result.description} onRetry={retry} />
  return <LoadingState label="Memuat rencana menginap…" />
}
