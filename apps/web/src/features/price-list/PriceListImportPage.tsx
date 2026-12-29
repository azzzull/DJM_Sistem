import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { formatPlainDate } from '../../shared/plainDate'
import { formatRupiah } from '../../shared/rupiah'
import { DatePicker } from '../../shared/ui/DatePicker'
import { EmptyState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, DetailSection, Pagination } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { InventoryRead } from '../inventory-master/InventoryUi'
import { useRead } from '../pkb/useRead'
import { importStatuses, priceListError, priceListImportPath, priceListPath, rowGroups, usePriceList } from './priceListApi'
import type { ImportPreview, ImportRow, RowGroup } from './priceListApi'
import { findHeaderRow, guessHeaderRow, headerKey, readRows } from './priceListFile'
import type { PriceListColumns, PriceListField, PriceListProfile, PriceListRow, SheetCells } from './priceListFile'

type ReadySheet = { profile: PriceListProfile; headerRow: number; rows: PriceListRow[] }
type FileSheet = SheetCells & { ready: ReadySheet | null }

const count = new Intl.NumberFormat('id-ID')
const fieldLabels: Record<PriceListField, string> = { part: 'Part number', name: 'Nama barang', price: 'Harga', category: 'Kategori',
  references: 'Nomor referensi', fitment: 'Mobil' }
const required: PriceListField[] = ['part', 'name', 'price']
const unused = '-'

function matchSheet(sheet: SheetCells, profiles: PriceListProfile[]): ReadySheet | null {
  const profile = profiles.find(({ sheetKey }) => sheetKey === headerKey(sheet.sheet))
  const headerRow = profile ? findHeaderRow(sheet.data, profile.columns) : -1
  return profile && headerRow >= 0 ? { profile, headerRow, rows: readRows(sheet, headerRow, profile.columns) } : null
}

/** Proses bertahap yang boleh lebih lama dari satu permintaan; berhenti bila halaman ditinggalkan. */
function useLongTask() {
  const active = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => () => active.current?.abort(), [])
  async function run(label: string, task: (signal: AbortSignal, report: (text: string) => void) => Promise<void>, done: () => void) {
    if (active.current) return
    const controller = active.current = new AbortController()
    setError('')
    setProgress(label)
    try {
      await task(controller.signal, (text) => { if (!controller.signal.aborted) setProgress(text) })
      if (!controller.signal.aborted) done()
    } catch (failure) {
      if (!controller.signal.aborted) setError(priceListError(failure))
    } finally {
      active.current = null
      if (!controller.signal.aborted) setProgress(null)
    }
  }
  return { progress, error, run }
}

function ColumnForm({ sheet, onSave, onCancel, pending }: {
  sheet: SheetCells; onSave: (profile: PriceListProfile) => void; onCancel: () => void; pending: boolean
}) {
  const [headerRow, setHeaderRow] = useState(() => guessHeaderRow(sheet.data))
  const [brand, setBrand] = useState('')
  const [picked, setPicked] = useState<Partial<Record<PriceListField, string>>>({})
  const [error, setError] = useState('')
  const headers = [...new Map((sheet.data[headerRow] ?? []).map((cell) => [headerKey(cell), String(cell).trim()] as const).filter(([key]) => key))]
  const save = () => {
    const columns = Object.fromEntries(Object.keys(fieldLabels).map((field) => {
      const key = picked[field as PriceListField]
      return [field, key && key !== unused ? [key] : []]
    })) as PriceListColumns
    if (!brand.trim() || required.some((field) => !columns[field].length)) return setError('Isi merek, lalu pilih kolom part number, nama barang, dan harga.')
    if (!headerKey(sheet.sheet)) return setError('Nama sheet hanya berisi angka. Ubah nama sheet di Excel lalu pilih ulang file.')
    setError('')
    onSave({ sheetKey: headerKey(sheet.sheet), brand: brand.trim().toUpperCase(), columns })
  }
  return <div className="grid min-w-0 gap-3">
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <FormField label="Merek sparepart" required>{(props) => <Input {...props} maxLength={80} value={brand} onChange={(event) => setBrand(event.target.value)} />}</FormField>
      <FormField label="Baris judul di Excel" required>{(props) => <SelectField {...props} value={String(headerRow)}
        options={sheet.data.slice(0, 20).map((_, index) => ({ value: String(index), label: `Baris ${index + 1}` }))}
        onValueChange={(value) => { setHeaderRow(Number(value)); setPicked({}) }} />}</FormField>
      {(Object.keys(fieldLabels) as PriceListField[]).map((field) => <FormField key={field} label={`Kolom ${fieldLabels[field].toLowerCase()}`} required={required.includes(field)}>
        {(props) => <SelectField {...props} value={picked[field] ?? ''} placeholder={headers.length ? 'Pilih kolom' : 'Tidak ada judul di baris ini'}
          options={[...(required.includes(field) ? [] : [{ value: unused, label: 'Tidak dipakai' }]), ...headers.map(([value, label]) => ({ value, label }))]}
          onValueChange={(value) => setPicked({ ...picked, [field]: value })} />}</FormField>)}
    </div>
    <p className="field-hint">Kolom stok pemasok tidak perlu dipilih. Stok DJM tidak berubah lewat import.</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={pending} onClick={save}>Simpan Pengaturan Kolom</Button>
      <Button variant="ghost" disabled={pending} onClick={onCancel}>Batal</Button>
    </div>
  </div>
}

function ImportStart({ profiles }: { profiles: PriceListProfile[] }) {
  const { api } = usePriceList()
  const navigate = useNavigate()
  const task = useLongTask()
  const [file, setFile] = useState<{ name: string; sheets: FileSheet[] } | null>(null)
  const [fileError, setFileError] = useState('')
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [date, setDate] = useState('')
  const [dateError, setDateError] = useState('')
  const chosen = file?.sheets.flatMap(({ sheet, ready }) => ready?.rows.length && !skipped.has(sheet) ? [{ sheet, brand: ready.profile.brand, rows: ready.rows }] : []) ?? []
  const total = chosen.reduce((sum, { rows }) => sum + rows.length, 0)
  const busy = task.progress !== null

  const open = (selected: File | undefined) => {
    if (!selected) return
    setFile(null); setFileError(''); setSkipped(new Set()); setEditing(null)
    void task.run('Membaca Excel…', async (signal) => {
      try {
        const { default: readExcelFile } = await import('read-excel-file/browser')
        const sheets = await readExcelFile(selected)
        if (signal.aborted) return
        setFile({ name: selected.name, sheets: sheets.map((sheet) => ({ ...sheet, ready: matchSheet(sheet, profiles) })) })
      } catch { if (!signal.aborted) setFileError('File tidak bisa dibaca. Pastikan formatnya .xlsx dan tidak dikunci kata sandi.') }
    }, () => undefined)
  }
  const saveProfile = (sheet: FileSheet, profile: PriceListProfile) => void task.run('Menyimpan pengaturan kolom…', (signal) => api.saveProfile(profile, signal), () => {
    setFile((current) => current && { ...current, sheets: current.sheets.map((entry) => entry.sheet === sheet.sheet ? { ...entry, ready: matchSheet(entry, [profile]) } : entry) })
    setEditing(null)
  })
  const check = () => {
    if (!file) return
    if (!date) return setDateError('Pilih tanggal harga mulai berlaku.')
    const id = crypto.randomUUID()
    void task.run('Mengirim baris…', (signal, report) => api.upload(id, file.name, date, chosen, signal,
      (sent) => report(`Memeriksa ${count.format(sent)} dari ${count.format(total)} baris…`)), () => void navigate(`${priceListImportPath}/${id}`))
  }

  return <DetailSection title="Import baru">
    <div className="grid min-w-0 gap-4">
      <FormField label="File Excel pemasok" hint="Format .xlsx. Belum ada yang disimpan sampai kamu menyetujui hasil pemeriksaan.">{(props) => <Input {...props} type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(event) => open(event.target.files?.[0])} />}</FormField>
      {fileError && <p className="field-error" role="alert">{fileError}</p>}
      {file && <ul className="grid min-w-0 gap-3" aria-label="Sheet di file">{file.sheets.map((sheet) => <li key={sheet.sheet} className="grid min-w-0 gap-2 rounded-lg border border-line p-3 wrap-anywhere">
        <strong>{sheet.sheet}</strong>
        {sheet.ready ? <>
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-action" disabled={busy || !sheet.ready.rows.length} checked={sheet.ready.rows.length > 0 && !skipped.has(sheet.sheet)}
              onChange={(event) => { const next = new Set(skipped); if (event.target.checked) next.delete(sheet.sheet); else next.add(sheet.sheet); setSkipped(next) }} />
            <span>Import {count.format(sheet.ready.rows.length)} baris · merek {sheet.ready.profile.brand}</span>
          </label>
          {sheet.ready.rows[0] && <p className="field-hint">Baris pertama: {sheet.ready.rows[0].part} · {sheet.ready.rows[0].name} · {sheet.ready.rows[0].price}</p>}
        </> : <p className="field-hint">Kolom belum dikenali atau ada judul yang sama. Sheet ini dilewati sampai kolomnya diatur.</p>}
        {editing === sheet.sheet ? <ColumnForm sheet={sheet} pending={busy} onCancel={() => setEditing(null)} onSave={(profile) => saveProfile(sheet, profile)} />
          : <Button variant="light" className="justify-self-start" disabled={busy} onClick={() => setEditing(sheet.sheet)}>{sheet.ready ? 'Ubah Kolom' : 'Atur Kolom'}</Button>}
      </li>)}</ul>}
      {file && <FormField label="Harga berlaku sejak" required error={dateError}>{(props) => <DatePicker {...props} value={date} disabled={busy}
        onChange={(value) => { setDate(value); setDateError('') }} />}</FormField>}
      <p role="status" className={task.progress ? 'field-hint' : 'sr-only'}>{task.progress}</p>
      {task.error && <p className="field-error" role="alert">{task.error}</p>}
      {file && <Button className="justify-self-start" disabled={busy || total === 0 || editing !== null} onClick={check}>Periksa {count.format(total)} Baris</Button>}
    </div>
  </DetailSection>
}

export function PriceListImportPage() {
  const { api } = usePriceList()
  const reader = useCallback((signal: AbortSignal) => Promise.all([api.profiles(signal), api.imports(signal)]), [api])
  const read = useRead(reader)
  return <>
    <DetailHeader title="Import Daftar Harga" description="Periksa dulu, baru simpan. Stok, harga modal, dan harga jual tidak berubah."
      backTo={priceListPath} backLabel="Kembali ke Daftar Harga Pemasok" />
    <InventoryRead read={read} label="Import daftar harga">{([profiles, imports]) => <div className="grid min-w-0 gap-4">
      <ImportStart profiles={profiles} />
      <DetailSection title="Riwayat import">
        {imports.length === 0 ? <EmptyState title="Belum ada import" /> : <ul className="grid min-w-0 gap-2">{imports.map((entry) => <li key={entry.id}
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-line pt-2 wrap-anywhere">
          <div className="min-w-0"><Link className="text-action underline" to={`${priceListImportPath}/${entry.id}`}>{entry.fileName}</Link>
            <p className="field-hint">{count.format(entry.expectedRows)} baris · berlaku {formatPlainDate(entry.priceDate)}{entry.actor && ` · ${entry.actor}`}</p></div>
          <StatusBadge>{importStatuses[entry.status]}</StatusBadge>
        </li>)}</ul>}
      </DetailSection>
    </div>}</InventoryRead>
  </>
}

function RowItem({ row }: { row: ImportRow }) {
  const percent = row.price !== null && row.oldPrice ? Math.round((row.price - row.oldPrice) / row.oldPrice * 1000) / 10 : null
  return <li className="grid min-w-0 gap-1 border-t border-line p-4 wrap-anywhere">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <strong>{row.partNumber ?? 'Tanpa part number'}</strong>
      <StatusBadge>{rowGroups[row.status]}</StatusBadge>
    </div>
    <span>{row.name ?? 'Tanpa nama'}</span>
    <span>{row.price === null ? 'Harga tidak terbaca' : row.oldPrice === null || row.status === 'same' ? formatRupiah(row.price)
      : `${formatRupiah(row.oldPrice)} → ${formatRupiah(row.price)}`}{percent !== null && percent !== 0 && ` (${percent > 0 ? '+' : ''}${percent.toLocaleString('id-ID')}%)`}</span>
    <span className="field-hint">{row.sheet}, baris {row.row}</span>
    {row.unusual && <span className="field-error">Berubah lebih dari 30%</span>}
    {row.note && <span className="field-error">{row.note}</span>}
  </li>
}

function ImportActions({ item, onDone }: { item: ImportPreview; onDone: () => void }) {
  const { api } = usePriceList()
  const task = useLongTask()
  const [skipUnusual, setSkipUnusual] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const { counts, status } = item
  const busy = task.progress !== null
  const saving = counts.new + counts.up + counts.down - (skipUnusual ? counts.unusual : 0)
  const report = (label: string) => (show: (text: string) => void) => (remaining: number) => show(`${label}, sisa ${count.format(remaining)} baris…`)
  const apply = () => void task.run('Menyimpan…', (signal, show) => api.apply(item.id, skipUnusual, signal, report('Menyimpan')(show)), onDone)
  const revert = () => void task.run('Membatalkan…', (signal, show) => api.revert(item.id, signal, report('Membatalkan')(show)), onDone)
  if (status === 'reverted') return <p className="field-hint">Import ini sudah dibatalkan. Harga acuan kembali seperti sebelumnya.</p>
  return <div className="grid min-w-0 gap-3">
    {status === 'draft' && <>
      {counts.error > 0 && <p className="field-hint">{count.format(counts.error)} baris bermasalah tidak akan disimpan.</p>}
      {counts.unusual > 0 && <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <input type="checkbox" className="size-5 shrink-0 accent-action" checked={skipUnusual} disabled={busy} onChange={(event) => setSkipUnusual(event.target.checked)} />
        <span>Lewati {count.format(counts.unusual)} barang yang harganya berubah lebih dari 30%</span></label>}
      <Button className="justify-self-start" disabled={busy || saving === 0} onClick={apply}>Simpan {count.format(saving)} Harga Acuan</Button>
      {saving === 0 && <p className="field-hint">Tidak ada harga acuan yang perlu diperbarui.</p>}
    </>}
    {status === 'applying' && <Button className="justify-self-start" disabled={busy} onClick={apply}>Lanjutkan Penyimpanan</Button>}
    {status === 'reverting' && <Button className="justify-self-start" disabled={busy} onClick={revert}>Lanjutkan Pembatalan</Button>}
    {(status === 'applied' || status === 'applying') && (confirming ? <div className="grid min-w-0 gap-2">
      <p>Kembalikan {count.format(counts.applied)} harga acuan ke keadaan sebelum import ini? Barang yang baru masuk disembunyikan dari pencarian.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={revert}>Ya, Batalkan Import</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Tidak Jadi</Button>
      </div>
    </div> : <Button variant="ghost" className="justify-self-start" disabled={busy} onClick={() => setConfirming(true)}>Batalkan Import</Button>)}
    <p role="status" className={task.progress ? 'field-hint' : 'sr-only'}>{task.progress}</p>
    {busy && <p className="field-hint">Jangan tutup halaman ini. Bila terputus, proses bisa dilanjutkan dari Riwayat import.</p>}
    {task.error && <p className="field-error" role="alert">{task.error}</p>}
  </div>
}

export function PriceListPreviewPage({ id }: { id: string }) {
  const { api } = usePriceList()
  const [group, setGroup] = useState<RowGroup>('all')
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const results = useRef<HTMLElement>(null)
  // Ringkasan dan daftar baris dibaca terpisah agar menyaring baris tidak mengganggu proses simpan.
  const summaryReader = useCallback((signal: AbortSignal) => api.preview(id, 'all', '', 0, signal), [api, id])
  const summary = useRead(summaryReader)
  const rowsReader = useCallback((signal: AbortSignal) => api.preview(id, group, query.trim(), offset, signal), [api, id, group, query, offset])
  const rows = useRead(rowsReader, 300)
  return <>
    <DetailHeader title="Hasil Pemeriksaan" description="Bandingkan harga acuan sebelum disimpan." backTo={priceListImportPath} backLabel="Kembali ke Import Daftar Harga" />
    <div className="grid min-w-0 gap-4">
      <InventoryRead read={summary} label="Hasil pemeriksaan">{(item) => <DetailSection title={item.fileName} action={<StatusBadge>{importStatuses[item.status]}</StatusBadge>}>
        <div className="grid min-w-0 gap-4">
          <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">{(['new', 'up', 'down', 'same', 'error', 'unusual'] as const).map((key) => <div key={key} className="min-w-0">
            <dt className="field-hint">{rowGroups[key]}</dt><dd className="text-lg font-semibold">{count.format(item.counts[key])}</dd></div>)}</dl>
          <p className="field-hint">{count.format(item.counts.total)} baris · harga berlaku sejak {formatPlainDate(item.priceDate)}</p>
          <ImportActions item={item} onDone={() => { summary.retry(); rows.retry() }} />
        </div>
      </DetailSection>}</InventoryRead>
      <Card className="management-panel min-w-0">
        <search><DataToolbar>
          <FormField label="Cari part number atau nama">{(props) => <Input {...props} type="search" autoComplete="off" maxLength={100} value={query}
            onChange={(event) => { setQuery(event.target.value); setOffset(0) }} />}</FormField>
          <FormField label="Kelompok">{(props) => <SelectField {...props} value={group} options={Object.entries(rowGroups).map(([value, label]) => ({ value, label }))}
            onValueChange={(value) => { setGroup(value as RowGroup); setOffset(0) }} />}</FormField>
        </DataToolbar></search>
        <section ref={results} tabIndex={-1} aria-label="Baris import">
          <InventoryRead read={rows} label="Baris import">{(item) => item.matches === 0 ? <EmptyState title="Tidak ada baris di kelompok ini" /> : <>
            <ul aria-label="Baris hasil pemeriksaan">{item.rows.map((row) => <RowItem key={row.id} row={row} />)}</ul>
            {item.matches > 50 && <Pagination count={item.rows.length} limit={50} offset={offset} total={item.matches} maxOffset={item.matches - 1}
              onChange={(next) => { setOffset(next); results.current?.focus() }} />}
          </>}</InventoryRead>
        </section>
      </Card>
    </div>
  </>
}
