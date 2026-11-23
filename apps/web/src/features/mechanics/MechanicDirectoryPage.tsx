import { useCallback, useId, useRef, useState } from 'react'
import { CircleMinus, Pencil, Plus, Wrench } from 'lucide-react'
import { masterPath } from '../../app/navigation'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { mechanicMaxOffset, mechanicPageSize, mechanicWriteError, useMechanicManagement } from './mechanicApi'
import type { Mechanic, MechanicApi, MechanicDraft, MechanicStatusFilter } from './mechanicApi'

export const mechanicPath = `${masterPath}/mekanik`

const statuses = [
  { value: 'all', label: 'Semua status' },
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
]

type Editor = { action: 'create' } | { action: 'update' | 'deactivate' | 'reactivate'; mechanic: Mechanic }

const mechanicActions = {
  create: { title: 'Tambah Mekanik', submit: 'Simpan', result: 'ditambahkan' },
  update: { title: 'Edit Mekanik', submit: 'Simpan', result: 'diperbarui' },
  deactivate: { title: 'Nonaktifkan Mekanik', submit: 'Nonaktifkan', result: 'dinonaktifkan' },
  reactivate: { title: 'Aktifkan Kembali Mekanik', submit: 'Aktifkan kembali', result: 'diaktifkan kembali' },
}

function MechanicStatus({ active }: { active: boolean }) {
  return <StatusBadge tone={active ? 'green' : 'neutral'}>{active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

function MechanicDialog({ api, editor, onDismiss, onSaved }: {
  api: MechanicApi; editor: Editor; onDismiss: () => void; onSaved: (notice: string) => void
}) {
  const record = editor.action === 'create' ? null : editor.mechanic
  const deactivating = editor.action === 'deactivate'
  const changingStatus = deactivating || editor.action === 'reactivate'
  const labels = mechanicActions[editor.action]
  const [draft, setDraft] = useState<MechanicDraft>({
    name: record?.name ?? '', phone: record?.phone ?? '', specialization: record?.specialization ?? '',
  })
  const [error, setError] = useState('')
  const [nameError, setNameError] = useState('')
  const createRequest = useRef<{ fingerprint: string; key: string } | null>(null)
  const form = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const command = useCommand()

  function change(field: keyof MechanicDraft, value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    if (field === 'name') setNameError('')
    setError('')
  }

  async function save(signal: AbortSignal) {
    if (editor.action === 'deactivate' || editor.action === 'reactivate') {
      return api.setActive(editor.mechanic, editor.action === 'reactivate', signal)
    }
    const input = { ...draft, name: draft.name.trim(), specialization: draft.specialization.trim() }
    if (editor.action === 'update') return api.update(editor.mechanic, input, signal)
    const fingerprint = JSON.stringify(input)
    if (createRequest.current?.fingerprint !== fingerprint) {
      createRequest.current = { fingerprint, key: crypto.randomUUID() }
    }
    return api.create(input, createRequest.current.key, signal)
  }

  return <DialogShell open title={labels.title} onDismiss={onDismiss} layout={editor.action === 'create' ? 'compact' : 'popup'}
    initialFocusRef={changingStatus ? cancel : nameInput} allowClose={() => !command.pending}
    footer={<>
      <Button ref={cancel} variant="ghost" onClick={onDismiss} disabled={command.pending}>Batal</Button>
      <Button type="submit" form={form} disabled={command.pending}>
        {command.pending ? 'Memproses…' : labels.submit}
      </Button>
    </>}>
    <form id={form} className="grid min-w-0 gap-3" aria-busy={command.pending} onSubmit={(event) => {
      event.preventDefault()
      setError('')
      if (!changingStatus && !draft.name.trim()) {
        setNameError('Nama mekanik wajib diisi.')
        nameInput.current?.focus()
        return
      }
      const dialog = event.currentTarget.closest('dialog')
      void command.execute(save, ({ name }) => {
        dialog?.close()
        onSaved(`${name} berhasil ${labels.result}.`)
      }, (failure) => setError(mechanicWriteError(failure)))
    }}>
      {changingStatus ? <p className="wrap-anywhere"><strong>{record?.name}</strong>{deactivating
        ? ' akan hilang dari pilihan penugasan baru. Riwayat penugasan tetap tersimpan.'
        : ' bisa dipilih lagi untuk penugasan di PKB.'}</p> : <>
        <FormField label="Nama mekanik" required error={nameError}>
          {(props) => <Input {...props} ref={nameInput} required maxLength={120} readOnly={command.pending}
            value={draft.name} onChange={(event) => change('name', event.target.value)} />}
        </FormField>
        <FormField label="Nomor telepon">
          {(props) => <Input {...props} type="tel" maxLength={32} readOnly={command.pending}
            value={draft.phone} onChange={(event) => change('phone', event.target.value)} />}
        </FormField>
        <FormField label="Spesialisasi">
          {(props) => <Input {...props} maxLength={120} readOnly={command.pending}
            value={draft.specialization} onChange={(event) => change('specialization', event.target.value)} />}
        </FormField>
      </>}
      {error && <p className="field-error" role="alert">{error}</p>}
    </form>
  </DialogShell>
}

export function MechanicDirectoryPage() {
  const { api, canDeactivate, canReactivate } = useMechanicManagement()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<MechanicStatusFilter>('all')
  const [offset, setOffset] = useState(0)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [notice, setNotice] = useState('')
  const results = useRef<HTMLElement>(null)
  const read = useCallback((signal: AbortSignal) => {
    if (!api) throw new Error('API mekanik belum tersedia.')
    return api.list(query.trim(), status, offset, signal)
  }, [api, query, status, offset])
  const { result, retry } = useRead(api ? read : null, query.trim() ? 250 : 0)

  function openEditor(next: Editor) {
    setNotice('')
    setEditor(next)
  }

  function changePage(next: number) {
    results.current?.focus({ preventScroll: true })
    results.current?.scrollIntoView({ block: 'nearest' })
    setOffset(next)
  }

  function actions(mechanic: Mechanic, compact = false) {
    const identity = [mechanic.name, mechanic.phone || mechanic.specialization].filter(Boolean).join(' · ')
    const buttonClass = compact ? 'management-icon-action' : ''
    return <div className={compact ? 'flex justify-end' : 'flex flex-wrap gap-1'}>
      <Button variant="text" className={buttonClass} aria-label={`Edit ${identity}`} onClick={() => openEditor({ action: 'update', mechanic })}>
        {compact ? <Pencil size={16} aria-hidden="true" /> : 'Edit'}
      </Button>
      {canDeactivate && mechanic.active && <Button variant="text" className={buttonClass} aria-label={`Nonaktifkan ${identity}`}
        onClick={() => openEditor({ action: 'deactivate', mechanic })}>{compact ? <CircleMinus size={16} aria-hidden="true" /> : 'Nonaktifkan'}</Button>}
      {canReactivate && !mechanic.active && <Button variant="text" aria-label={`Aktifkan kembali ${identity}`}
        onClick={() => openEditor({ action: 'reactivate', mechanic })}>{mechanicActions.reactivate.submit}</Button>}
    </div>
  }

  const columns: DataColumn<Mechanic>[] = [
    { key: 'name', label: 'Nama mekanik', rowHeader: true, render: ({ name }) => <span className="wrap-anywhere">{name}</span> },
    { key: 'phone', label: 'Kontak', width: '19%', render: ({ phone }) => <span className="wrap-anywhere">{phone || '—'}</span> },
    { key: 'specialization', label: 'Spesialisasi', width: '20%', render: ({ specialization }) => <span className="wrap-anywhere">{specialization || '—'}</span> },
    { key: 'status', label: 'Status', width: '15%', render: ({ active }) => <MechanicStatus active={active} /> },
    { key: 'actions', label: 'Aksi', width: '24%', render: actions },
  ]

  return <>
    <DetailHeader title="Mekanik" description="Kelola data mekanik bengkel." backTo={masterPath} backLabel="Master Data"
      action={<Button disabled={!api} onClick={() => openEditor({ action: 'create' })}><Plus size={17} aria-hidden="true" />Tambah Mekanik</Button>} />
    <p className={notice ? 'field-hint wrap-anywhere pb-3' : 'sr-only'} role="status">{notice}</p>
    <Card className="management-panel">
      {api && <DataToolbar>
        <FormField label="Cari mekanik">
          {(props) => <Input {...props} type="search" value={query} maxLength={120} placeholder="Nama, nomor telepon, atau spesialisasi"
            onChange={(event) => { setQuery(event.target.value); setOffset(0) }} />}
        </FormField>
        <FormField label="Status mekanik">
          {(props) => <SelectField {...props} value={status} options={statuses} onValueChange={(value) => {
            setStatus(value === 'active' || value === 'inactive' ? value : 'all')
            setOffset(0)
          }} />}
        </FormField>
      </DataToolbar>}
      <section ref={results} tabIndex={-1} aria-label="Hasil daftar mekanik">
        {result.status === 'idle' && <ErrorState title="API mekanik belum aktif" description="Layanan mekanik belum diaktifkan pada build ini." />}
        {result.status === 'loading' && <LoadingState label="Memuat daftar mekanik…" />}
        {result.status === 'error' && <ErrorState title="Daftar mekanik gagal dimuat" description={result.description} onRetry={retry} />}
        {result.status === 'ready' && (result.data.items.length ? <>
          <ResponsiveDataList label="Daftar mekanik" rows={result.data.items} columns={columns} renderCard={(mechanic) => (
            <div className="management-list-card management-list-compact mechanic-list-card wrap-anywhere">
              <strong>{mechanic.name}</strong>
              <MechanicStatus active={mechanic.active} />
              <div className="subheading">{[mechanic.phone, mechanic.specialization].filter(Boolean).join(' · ')}</div>
              {actions(mechanic, true)}
            </div>
          )} />
          <Pagination offset={offset} limit={mechanicPageSize} count={result.data.items.length} total={result.data.total}
            maxOffset={mechanicMaxOffset} onChange={changePage} />
        </> : <EmptyState icon={Wrench} title={offset ? 'Halaman hasil kosong'
          : query.trim() || status !== 'all' ? 'Tidak ada mekanik yang cocok' : 'Belum ada mekanik'}
          description={query.trim() || status !== 'all' ? 'Coba kata kunci atau status lain.' : undefined}
          action={offset ? <Button variant="ghost" onClick={() => changePage(0)}>Ke halaman pertama</Button> : undefined} />)}
      </section>
    </Card>
    {api && editor && <MechanicDialog api={api} editor={editor} onDismiss={() => setEditor(null)} onSaved={(message) => {
      setEditor(null)
      setNotice(message)
      if (editor.action === 'create') { setQuery(''); setStatus('all'); setOffset(0) }
      results.current?.focus({ preventScroll: true })
      retry()
    }} />}
  </>
}
