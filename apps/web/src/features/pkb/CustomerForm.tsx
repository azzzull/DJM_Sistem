import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { customerContactDraft, customerPrefill, normalizeCustomerPhone, sameCustomerPhone, validateCustomer } from './contextualApi'
import type { ContextualApi, CustomerDetail, CustomerDraft } from './contextualApi'
import type { Customer } from './selection'
import { useRead } from './useRead'
import { useCommand } from './useCommand'

const formFields = [
  { field: 'name', label: 'Nama pelanggan', max: 120 },
  { field: 'phone', label: 'Nomor Telepon / WhatsApp', max: 32 },
  { field: 'whatsappPhone', label: 'Nomor WhatsApp', max: 32 },
  { field: 'address', label: 'Alamat', max: 250 },
  { field: 'note', label: 'Catatan pelanggan', max: 500 },
] as const

export function CustomerEditDialog({ id, api, canDeactivate, onSelect, onDismiss }: {
  id: string; api: ContextualApi; canDeactivate: boolean
  onSelect: (customer: Customer) => void; onDismiss: () => void
}) {
  const { getCustomer } = api
  const load = useCallback((signal: AbortSignal) => {
    if (!getCustomer) throw new Error('Detail pelanggan belum tersedia')
    return getCustomer(id, signal)
  }, [getCustomer, id])
  const { result, retry } = useRead(load)
  if (result.status === 'ready') return <CustomerForm initial={result.data} api={api} canDeactivate={canDeactivate} onSelect={onSelect} onDismiss={onDismiss} />
  return (
    <DialogShell open title="Edit Pelanggan" layout="sheet" onDismiss={onDismiss}>
      {result.status === 'error' ? <ErrorState title="Detail pelanggan gagal dimuat" description={result.description}
        retryLabel="Coba lagi" onRetry={retry} /> : <LoadingState label="Memuat detail pelanggan…" />}
    </DialogShell>
  )
}

function operationMessage(error: unknown, edit: boolean) {
  const code = typeof error === 'object' && error && 'code' in error ? error.code : null
  if (code === '40001') return 'Data pelanggan telah berubah. Tutup formulir dan buka ulang untuk memuat versi terbaru.'
  if (code === '23514') return 'Selesaikan kepemilikan, PKB, titipan, tagihan, atau pengingat yang masih aktif.'
  if (code === '42501') return 'Akses ditolak. Periksa sesi dan izin staf.'
  if (code === 'P0002') return 'Pelanggan tidak ditemukan atau sudah nonaktif. Muat ulang daftar pelanggan.'
  if (code === '22023') return 'Data atau permintaan tidak valid. Periksa kembali isian pelanggan.'
  return edit ? 'Perubahan belum terkonfirmasi. Coba lagi atau buka ulang detail untuk memeriksa hasilnya.'
    : 'Penyimpanan belum terkonfirmasi. Gunakan Simpan Pelanggan untuk mencoba lagi.'
}

export function CustomerForm({ prefill = '', initial, api, canDeactivate = false, layout = 'sheet', onSelect, onDismiss }: {
  prefill?: string
  layout?: 'sheet' | 'popup'
  initial?: CustomerDetail
  api: ContextualApi
  canDeactivate?: boolean
  onSelect: (customer: Customer) => void
  onDismiss: () => void
}) {
  const [draft, setDraft] = useState<CustomerDraft>(() => initial ?? customerPrefill(prefill))
  const [contactMode, setContactMode] = useState<'initial' | 'single' | 'separate'>(() =>
    initial?.whatsappPhone && !sameCustomerPhone(initial.phone, initial.whatsappPhone) ? 'separate' : 'initial')
  const [candidates, setCandidates] = useState<readonly Customer[] | null>(null)
  const [touched, setTouched] = useState<Partial<Record<keyof CustomerDraft, boolean>>>({})
  const command = useCommand()
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState(false)
  const [deactivating, setDeactivating] = useState(false)
  const [reason, setReason] = useState('')
  const keepEditing = useRef<HTMLButtonElement>(null)
  const reviewTitle = useRef<HTMLHeadingElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const request = useRef<{ key: string; data: string; writeStarted: boolean } | null>(null)
  const formId = useId()
  const submission = customerContactDraft(draft, contactMode, initial)
  const errors = validateCustomer(submission, initial)
  const valid = !errors.name && !errors.phone && !errors.whatsappPhone
  const prefilled = customerPrefill(prefill)
  const original = initial ?? customerContactDraft(prefilled, 'initial')
  const dirty = formFields.some(({ field }) => (submission[field] ?? '') !== (original[field] ?? ''))
  const active = initial?.active !== false
  const canSubmit = active && api.checkCustomer && (initial ? dirty && api.updateCustomer : api.createCustomer) && !command.pending

  useEffect(() => { if (discard) keepEditing.current?.focus() }, [discard])
  useEffect(() => { if (candidates && !discard) reviewTitle.current?.focus() }, [candidates, discard])

  function confirm(dialog: HTMLDialogElement | null, saved: Customer) {
    if (!saved.id || !saved.name.trim() || (initial && saved.id !== initial.id)) { setError('Respons pelanggan tidak valid.'); return }
    dialog?.close()
    onSelect(saved)
  }

  function save(dialog: HTMLDialogElement | null, reviewed = false) {
    const { checkCustomer } = api
    if (!canSubmit || !checkCustomer) return
    if (!valid) {
      setTouched({ name: true, phone: true, whatsappPhone: true })
      const field = formFields.find(({ field }) => errors[field])
      if (field) dialog?.querySelector<HTMLInputElement>(`[name="${field.field}"]`)?.focus()
      return
    }
    setError('')
    const data = JSON.stringify(submission)
    if (request.current?.data !== data) request.current = { key: crypto.randomUUID(), data, writeStarted: false }
    const attempt = request.current
    void command.execute(async (signal) => {
      if (!reviewed && !attempt.writeStarted) {
        const matches = await checkCustomer({ ...submission, phone: normalizeCustomerPhone(submission.phone) ?? '',
          whatsappPhone: normalizeCustomerPhone(submission.whatsappPhone ?? '') ?? '' }, signal, initial?.id)
        signal.throwIfAborted()
        if (matches.length) return { kind: 'review' as const, matches }
      }
      attempt.writeStarted = true
      if (initial && api.updateCustomer) return { kind: 'saved' as const, saved: await api.updateCustomer(initial.id, initial.version, submission, signal) }
      if (!initial && api.createCustomer) return { kind: 'saved' as const, saved: await api.createCustomer(submission, attempt.key, signal) }
      throw new Error('Penyimpanan belum tersedia.')
    }, (result) => {
      if (result.kind === 'review') setCandidates(result.matches)
      else confirm(dialog, result.saved)
    }, (failure) => setError(attempt.writeStarted ? operationMessage(failure, Boolean(initial))
      : 'Pemeriksaan duplikasi pelanggan gagal. Gunakan Simpan Pelanggan untuk mencoba lagi.'))
  }

  function deactivate(dialog: HTMLDialogElement | null) {
    if (!canDeactivate || !initial || !initial.active || dirty || !reason.trim() || !api.deactivateCustomer) return
    const send = api.deactivateCustomer
    setError('')
    void command.execute((signal) => send(initial.id, initial.version, reason.trim(), signal), (saved) => {
      if (saved.active) { setError('Status nonaktif belum terkonfirmasi.'); return }
      confirm(dialog, saved)
    }, (failure) => setError(operationMessage(failure, true)))
  }

  return (
    <DialogShell open title={initial ? 'Edit Pelanggan' : 'Tambah Pelanggan'} layout={layout} onDismiss={onDismiss}
      allowClose={() => {
        if (command.pending) return false
        if (dirty || (deactivating && reason.trim())) { setDiscard(!discard); return false }
        return true
      }}
      footer={discard ? <>
        <Button ref={keepEditing} variant="ghost" onClick={() => setDiscard(false)}>Lanjut isi</Button>
        <Button onClick={(event) => event.currentTarget.closest('dialog')?.close()}>Buang perubahan</Button>
      </> : deactivating ? <>
        <Button variant="ghost" disabled={command.pending} onClick={() => { setDeactivating(false); setError('') }}>Batal</Button>
        <Button type="submit" form={formId} disabled={command.pending || !reason.trim()}>Konfirmasi nonaktifkan</Button>
      </> : candidates ? <>
        <Button variant="ghost" disabled={command.pending} onClick={() => {
          setCandidates(null)
          setError('')
          requestAnimationFrame(() => saveButton.current?.focus())
        }}>Kembali ke Form</Button>
        <Button disabled={command.pending} onClick={(event) => save(event.currentTarget.closest('dialog'), true)}>
          {command.pending ? 'Menyimpan…' : initial ? 'Tetap Simpan Perubahan' : 'Tetap Tambah Pelanggan'}
        </Button>
      </> : <>
        {!api.checkCustomer && <p className="subheading basis-full">Pemeriksaan duplikasi pelanggan dan penyimpanan belum tersedia.</p>}
        {initial && canDeactivate && api.deactivateCustomer && active && (
          <Button variant="text" disabled={dirty || command.pending} onClick={() => { setDeactivating(true); setError('') }}>Nonaktifkan pelanggan</Button>
        )}
        <Button ref={saveButton} type="submit" form={formId} disabled={!canSubmit}>{command.pending ? 'Memproses…' : 'Simpan Pelanggan'}</Button>
      </>}>
      {discard && <p role="status">Buang perubahan pelanggan yang belum disimpan?</p>}
      <form id={formId} method="post" noValidate hidden={discard} onSubmit={(event) => {
        event.preventDefault()
        const dialog = event.currentTarget.closest('dialog')
        if (discard || candidates) return
        if (deactivating) deactivate(dialog); else save(dialog)
      }}>
        <div hidden={deactivating || Boolean(candidates)}>
          <div className="grid min-w-0 gap-3">
            {!active && <p>Pelanggan nonaktif.</p>}
            {formFields.map(({ field, label, max }) => field === 'whatsappPhone' && contactMode !== 'separate' ? null : (
              <div key={field} className="grid min-w-0">
                <FormField label={label} required={field === 'name'} error={touched[field] ? errors[field] : undefined}>
                  {(props) => <Input {...props} name={field} value={draft[field] ?? ''} maxLength={max} disabled={command.pending || !active}
                    type={field === 'phone' || field === 'whatsappPhone' ? 'tel' : 'text'} required={field === 'name'}
                    onBlur={() => setTouched((value) => ({ ...value, [field]: true }))}
                    onChange={(event) => {
                      const text = event.target.value
                      if (field === 'phone' && contactMode === 'initial' && initial?.whatsappPhone &&
                        !sameCustomerPhone(text, initial.phone)) setContactMode('separate')
                      setDraft((value) => ({ ...value, [field]: text }))
                      setError('')
                    }} />}
                </FormField>
                {field === 'phone' && <Button variant="text" className="field-action justify-self-start text-start"
                  disabled={command.pending || !active} aria-expanded={contactMode === 'separate'}
                  onClick={() => {
                    setContactMode(contactMode === 'separate' ? 'single' : 'separate')
                    setError('')
                  }}>
                  {contactMode === 'separate' ? 'Gunakan satu nomor' : '+ Gunakan nomor WhatsApp berbeda'}
                </Button>}
              </div>
            ))}
          </div>
        </div>
        {candidates && <section aria-labelledby={`${formId}-review`} className="grid min-w-0 gap-2">
                <h3 id={`${formId}-review`} ref={reviewTitle} tabIndex={-1} className="font-bold">Pelanggan Serupa Ditemukan</h3>
                <p>Periksa apakah {draft.name.trim()} sudah terdaftar. Nama atau kontak dapat dipakai bersama.</p>
                <ul className="grid min-w-0 gap-2">
                  {candidates.map((customer) => <li key={customer.id} className="card p-3">
                    <strong>{customer.name}</strong>
                    <p className="subheading">{[customer.phone, customer.whatsappPhone !== customer.phone ? customer.whatsappPhone : null,
                      `ID …${customer.id.slice(-8)}`, customer.active === false ? 'Nonaktif' : 'Aktif'].filter(Boolean).join(' · ')}</p>
                    {!initial && customer.active !== false && <Button variant="text" disabled={command.pending} onClick={(event) =>
                      confirm(event.currentTarget.closest('dialog'), customer)}>Gunakan Pelanggan Ini</Button>}
                  </li>)}
                </ul>
        </section>}
        {deactivating && <div className="grid gap-3">
          <p>Nonaktifkan {initial?.name}. Histori dan ID pelanggan tetap tersimpan.</p>
          <FormField label="Alasan nonaktifkan" required>
            {(props) => <Input {...props} name="reason" maxLength={250} value={reason} required disabled={command.pending} onChange={(event) => setReason(event.target.value)} />}
          </FormField>
        </div>}
        {error && <p role="alert">{error}</p>}
      </form>
    </DialogShell>
  )
}
