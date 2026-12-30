import { useCallback, useId, useRef, useState } from 'react'
import { MechanicPicker } from '../mechanics/MechanicPicker'
import type { LoadActiveMechanics, MechanicOption } from '../mechanics/mechanicApi'
import { useInventory } from '../inventory-master/inventoryApi'
import type { Sparepart } from '../inventory-master/inventoryApi'
import { sparepartTitle } from '../inventory-master/sparepartProducts'
import { ManualServiceForm } from '../service-pricelist/ManualServiceForm'
import { useServicePricelist } from '../service-pricelist/servicePricelistApi'
import type { ServiceSummary } from '../service-pricelist/servicePricelistApi'
import { bypassLabel, usePriceList } from '../price-list/priceListApi'
import type { PriceListItem } from '../price-list/priceListApi'
import { formatRupiah } from '../../shared/rupiah'
import { DialogShell } from '../../shared/ui/DialogShell'
import { CatalogPicker, SearchableCombobox } from '../../shared/ui/Combobox'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { Button, FormField } from '../../shared/ui/primitives'
import { StockQuantityInput } from '../inventory-stock/StockQuantityInput'
import { workshopRecordLimits } from './serviceJobsApi'
import type { WorkshopContext, WorkshopRecordSource } from './serviceJobsApi'
import { useCommand } from './useCommand'
import { useRead } from './useRead'
import { workshopPlanLimits } from './workshopPlanApi'
import type { PlanPartDraft, WorkshopPlanApi, WorkshopPlanDraft } from './workshopPlanApi'
import { prepareWorkshopPhoto, WorkshopPhotoError, workshopPhotoInputBytes, workshopPhotoTypes } from './workshopPhoto'
import { saveFailure } from './workshopSaveFailure'
import type { WorkshopSaveFailure } from './workshopSaveFailure'

type PartRow = { key: string; sparepartId: string | null; label: string; detail: string; qty: string }
type Group = { key: string; serviceId: string; finding: string; parts: PartRow[]; query: string }

const freePrefix = 'free:'
const listPrefix = 'list:'
const qtyPattern = /^\d{1,6}([.,]\d{1,3})?$/
const emptyGroup = (): Group => ({ key: crypto.randomUUID(), serviceId: '', finding: '', parts: [], query: '' })

function partOptions(parts: readonly Sparepart[], group: Group, listed: readonly PriceListItem[]) {
  const term = group.query.trim().toLocaleLowerCase('id-ID')
  if (!term) return []
  const taken = new Set(group.parts.map(({ sparepartId }) => sparepartId))
  const matches = parts.filter((part) => !taken.has(part.id) && [part.name, part.display_name, part.brand, part.series,
    part.part_number, part.sku, part.specification].some((field) => field?.toLocaleLowerCase('id-ID').includes(term)))
  return [
    ...matches.slice(0, 8).map((part) => ({ id: part.id,
      label: [sparepartTitle(part), part.sku].filter(Boolean).join(' · ') })),
    ...listed.slice(0, 8).map((item) => ({ id: listPrefix + item.id,
      label: `${bypassLabel(item)} · ${item.brand} · acuan ${formatRupiah(item.price)} · stok bypass` })),
    { id: freePrefix + group.query.trim(), label: `Tambahkan “${group.query.trim()}” (di luar Master Sparepart)` },
  ]
}

/** Satu kolom cari untuk Master Sparepart, Daftar Harga Pemasok, dan barang dari luar. */
function PartSearch({ id, label, group, parts, disabled, onQuery, onAdd }: {
  id: string; label: string; group: Group; parts: readonly Sparepart[]; disabled: boolean
  onQuery: (query: string) => void; onAdd: (part: Omit<PartRow, 'key' | 'qty'>) => void
}) {
  const { api } = usePriceList()
  const term = group.query.trim().slice(0, 100)
  const enough = term.length >= 3
  const reader = useCallback((signal: AbortSignal) => api.search(term, 0, signal), [api, term])
  const { result } = useRead(enough ? reader : null, 300)
  const listed = result.status === 'ready' ? result.data.items.filter((item) => !item.master &&
    !group.parts.some((part) => part.label === bypassLabel(item))) : []
  return <div className="grid min-w-0 gap-1">
    <SearchableCombobox id={id} aria-label={label} placeholder="Cari nama atau part number" query={group.query} disabled={disabled}
      openOnFocus={false} options={partOptions(parts, group, listed)} onQuery={onQuery} onSelect={(choice) => {
        const part = parts.find(({ id: partId }) => partId === choice)
        const item = listed.find(({ id: itemId }) => listPrefix + itemId === choice)
        if (part) onAdd({ sparepartId: part.id, label: sparepartTitle(part), detail: [part.sku, part.unit].join(' · ') })
        else if (item) onAdd({ sparepartId: null, label: bypassLabel(item),
          detail: `Stok bypass · belum di Master dan belum diopname · acuan ${formatRupiah(item.price)}` })
        else if (choice.startsWith(freePrefix)) onAdd({ sparepartId: null, label: choice.slice(freePrefix.length).slice(0, workshopPlanLimits.label),
          detail: 'Stok bypass dari luar · isi modal dan harga jual di penawaran' })
      }} />
    {enough && result.status === 'loading' && <p role="status" className="field-hint">Mencari di Daftar Harga Pemasok…</p>}
    {enough && result.status === 'error' && <p role="alert" className="field-error">Daftar Harga Pemasok gagal dimuat. Master dan ketik manual tetap bisa dipakai.</p>}
  </div>
}

/** Catat Pengecekan: setiap rekomendasi = deskripsi kerusakan + jenis pekerjaan Master Jasa + komponen yang diduga rusak. */
export function WorkshopPlanForm({ api, pkbId, inspection, allowInspection, load, onDismiss, onRefresh, onSaved }: {
  api: WorkshopPlanApi; pkbId: string; inspection: WorkshopContext['inspection']; allowInspection: boolean
  load?: LoadActiveMechanics; onDismiss: () => void; onRefresh: () => void; onSaved: (source: WorkshopRecordSource) => void
}) {
  const inspectable = allowInspection && Boolean(load)
  const [source, setSource] = useState<WorkshopRecordSource>(inspectable ? 'inspection' : 'direct_request')
  const actual = source === 'inspection'
  const [mechanics, setMechanics] = useState<MechanicOption[]>(() => [...(inspection?.mechanics ?? [])])
  const [summary, setSummary] = useState('')
  const [groups, setGroups] = useState<Group[]>(() => [emptyGroup()])
  const [photos, setPhotos] = useState<{ id: string; file: File }[]>([])
  const [failure, setFailure] = useState<WorkshopSaveFailure | null>(null)
  const attempt = useRef<{ key: string; draft: WorkshopPlanDraft } | null>(null)
  const initialFocus = useRef<HTMLInputElement>(null)
  const groupList = useRef<HTMLOListElement>(null)
  const id = useId()
  const command = useCommand()
  const { api: services } = useServicePricelist()
  const { api: inventory } = useInventory()
  const readCatalog = useCallback((signal: AbortSignal) => Promise.all([services.list(signal), inventory.listParts(signal),
    services.listPkb(pkbId, signal)]), [services, inventory, pkbId])
  const catalog = useRead(readCatalog)
  const catalogData = catalog.result.status === 'ready' ? catalog.result.data : null
  const [manualServices, setManualServices] = useState<ServiceSummary[]>([])
  const [manualFor, setManualFor] = useState<string | null>(null)
  const activeServices = catalogData ? [...catalogData[0].filter(({ active }) => active),
    ...catalogData[2].filter(({ id: old }) => !manualServices.some(({ id: next }) => next === old)), ...manualServices] : []
  const activeParts = catalogData?.[1].filter(({ master_status: status }) => status === 'active') ?? []
  const locked = command.pending || (failure !== null && failure.next !== 'edit')
  const canSubmit = !command.pending && catalogData !== null && failure?.next !== 'close' && failure?.next !== 'refresh'

  const patch = (key: string, change: Partial<Group> | ((group: Group) => Partial<Group>)) =>
    setGroups((current) => current.map((group) => group.key === key
      ? { ...group, ...(typeof change === 'function' ? change(group) : change) } : group))

  function addPart(group: Group, part: Omit<PartRow, 'key' | 'qty'>) {
    if (group.parts.length >= workshopPlanLimits.parts) {
      setFailure({ next: 'edit', message: `Maksimal ${workshopPlanLimits.parts} komponen per rekomendasi.` })
      return
    }
    patch(group.key, ({ parts }) => ({ query: '', parts: [...parts, {
      ...part, key: crypto.randomUUID(), qty: '1',
    }] }))
  }

  async function save(signal: AbortSignal) {
    if (!attempt.current) {
      const evidence: string[] = []
      if (actual) {
        for (const { file } of photos) evidence.push(await prepareWorkshopPhoto(file, signal))
      }
      attempt.current = {
        key: crypto.randomUUID(),
        draft: {
          source, inspection: actual && inspection ? { id: inspection.id, version: inspection.version } : null,
          summary: actual ? summary.trim() || null : null, mechanicIds: actual ? mechanics.map(({ id: mechanicId }) => mechanicId) : [],
          photos: evidence,
          groups: groups.map((group) => ({ serviceId: group.serviceId, finding: group.finding.trim() || null,
            parts: group.parts.map((part): PlanPartDraft => {
              const qty = part.qty.trim().replace(',', '.')
              return part.sparepartId ? { sparepartId: part.sparepartId, qty } : { label: part.label, qty }
            }) })),
        },
      }
    }
    return api.save(pkbId, attempt.current.key, attempt.current.draft, signal)
  }

  function addPhotos(list: FileList | null) {
    const next = Array.from(list ?? [])
    if (photos.length + next.length > workshopRecordLimits.photos) {
      setFailure({ next: 'edit', message: 'Pilih maksimal lima foto per pengecekan.' })
      return
    }
    if (next.some((file) => !workshopPhotoTypes.includes(file.type) || file.size > workshopPhotoInputBytes || file.size === 0)) {
      setFailure({ next: 'edit', message: 'Pilih foto JPEG, PNG, atau WebP dengan ukuran maksimal 12 MB per berkas.' })
      return
    }
    setFailure(null)
    setPhotos([...photos, ...next.map((file) => ({ id: crypto.randomUUID(), file }))])
  }

  function problem() {
    const index = groups.findIndex((group) => !group.serviceId || (actual && !group.finding.trim()) ||
      group.parts.some(({ qty }) => !qtyPattern.test(qty.trim()) || Number(qty.trim().replace(',', '.')) <= 0))
    const group = groups[index]
    if (group) {
      return { index, message: !group.serviceId ? `Pilih jenis pekerjaan pada Rekomendasi ${index + 1}.`
        : actual && !group.finding.trim() ? `Isi deskripsi kerusakan pada Rekomendasi ${index + 1}.`
        : `Periksa jumlah komponen pada Rekomendasi ${index + 1}.` }
    }
    if (actual && (!mechanics.length || mechanics.some(({ active }) => active === false)))
      return { index: -1, message: 'Pilih setidaknya satu mekanik pemeriksa yang aktif.' }
    return null
  }

  return <DialogShell open title={actual ? 'Catat Pengecekan' : 'Catat Permintaan Pelanggan'} layout="compact"
    initialFocusRef={inspectable ? initialFocus : undefined}
    onDismiss={failure?.next === 'retry' && attempt.current ? onRefresh : onDismiss}
    allowClose={() => !command.pending} footer={<>
      <Button variant="ghost" disabled={command.pending} onClick={(event) => event.currentTarget.closest('dialog')?.close()}>
        {failure?.next === 'close' ? 'Tutup' : 'Batal'}
      </Button>
      {failure?.next === 'refresh' ? <Button onClick={onRefresh}>Muat Ulang</Button>
        : <Button type="submit" form={id} disabled={!canSubmit}>
          {command.pending ? 'Menyimpan…' : failure?.next === 'retry' ? 'Coba Lagi'
            : actual ? 'Simpan Hasil Pengecekan' : 'Simpan Permintaan'}
        </Button>}
    </>}>
    <form id={id} method="post" noValidate className="grid min-w-0 gap-4" aria-busy={command.pending} onSubmit={(event) => {
      event.preventDefault()
      if (!canSubmit) return
      const issue = problem()
      if (issue) {
        setFailure({ next: 'edit', message: issue.message })
        if (issue.index >= 0) groupList.current?.children[issue.index]?.querySelector<HTMLElement>('button, textarea, input')?.focus()
        return
      }
      setFailure(null)
      void command.execute(save, () => onSaved(source), (error) => {
        const result = error instanceof WorkshopPhotoError ? { next: 'edit' as const, message: error.message } : saveFailure(error)
        if (result.next === 'edit') attempt.current = null
        setFailure(result)
      })
    }}>
      {inspectable ? <fieldset disabled={locked} className="grid min-w-0 gap-2">
        <legend className="field-label">Sumber catatan</legend>
        <div className="flex min-w-0 flex-wrap gap-2">
          <label className="qs-radio">
            <input ref={initialFocus} type="radio" name="source" checked={actual} onChange={() => setSource('inspection')} />
            <span>Hasil pengecekan mekanik</span>
          </label>
          <label className="qs-radio">
            <input type="radio" name="source" checked={!actual} onChange={() => setSource('direct_request')} />
            <span>Permintaan langsung pelanggan</span>
          </label>
        </div>
      </fieldset> : <p className="field-label">Permintaan langsung pelanggan</p>}
      {actual && <FormField label="Kondisi umum / keluhan" hint="Opsional. Ringkasan sebelum rincian per rekomendasi.">
        {(props) => <textarea {...props} name="summary" className="field-control" rows={2}
          maxLength={workshopPlanLimits.summary} value={summary} readOnly={locked} onChange={(event) => setSummary(event.target.value)} />}
      </FormField>}

      {catalog.result.status === 'loading' && <LoadingState label="Memuat Master Jasa dan Sparepart…" />}
      {catalog.result.status === 'error' && <ErrorState title="Master Data gagal dimuat" description={catalog.result.description}
        onRetry={catalog.retry} />}
      {catalogData && <section className="grid min-w-0 gap-3" aria-label="Rekomendasi perbaikan">
        <h3 className="field-label">{actual ? 'Rekomendasi perbaikan' : 'Pekerjaan yang diminta'}</h3>
        <ol ref={groupList} className="grid min-w-0 gap-3" role="list">
          {groups.map((group, index) => {
            const service = activeServices.find(({ id: serviceId }) => serviceId === group.serviceId)
            return <li key={group.key} className="plan-group">
              <fieldset disabled={locked} className="grid min-w-0 gap-3">
                <legend className="plan-group-head">
                  <span className="plan-group-number" aria-hidden="true">{index + 1}</span>
                  <span className="min-w-0 wrap-anywhere">Rekomendasi {index + 1}{service ? ` · ${service.name}` : ''}</span>
                </legend>
                <FormField label="Jenis pekerjaan" required
                  hint="Dari Master Jasa; tarif jasa terisi otomatis di penawaran. Belum ada? Ketik manual.">
                  {(props) => <CatalogPicker {...props} value={group.serviceId} placeholder="Pilih jenis pekerjaan"
                    searchLabel={`Cari jenis pekerjaan ${index + 1}`} emptyLabel="Jenis pekerjaan tidak ditemukan di Master Jasa."
                    options={activeServices.map((item) => ({ id: item.id, label: item.name,
                      search: [item.name, item.code, item.category] }))}
                    onChange={(serviceId) => patch(group.key, { serviceId })} />}
                </FormField>
                {manualFor === group.key ? <ManualServiceForm api={services} pkbId={pkbId} onClose={() => setManualFor(null)}
                  onSaved={(saved) => {
                    setManualServices((current) => [...current.filter(({ id: old }) => old !== saved.id), saved])
                    patch(group.key, { serviceId: saved.id })
                    setManualFor(null)
                  }} /> : <Button variant="text" className="justify-self-start" aria-label={`Ketik jasa manual ${index + 1}`}
                  onClick={() => setManualFor(group.key)}>Ketik Jasa Manual</Button>}
                <FormField label={actual ? 'Deskripsi kerusakan' : 'Catatan permintaan'} required={actual}
                  hint={actual ? 'Jelaskan temuan mekanik, misalnya tie rod oblak dan bushing arm sobek.' : 'Opsional.'}>
                  {(props) => <textarea {...props} name="finding" className="field-control" rows={2} required={actual}
                    maxLength={workshopPlanLimits.finding} value={group.finding} readOnly={locked}
                    onChange={(event) => patch(group.key, { finding: event.target.value })} />}
                </FormField>
                <div className="grid min-w-0 gap-2">
                  <p className="field-label">Komponen yang perlu diganti</p>
                  {!!group.parts.length && <ul className="plan-parts" aria-label={`Komponen rekomendasi ${index + 1}`}>
                    {group.parts.map((part, partIndex) => <li key={part.key} className="plan-part">
                      <div className="min-w-0">
                        <strong className="block wrap-anywhere">{part.label}</strong>
                        <span className="field-hint wrap-anywhere">{part.detail}</span>
                      </div>
                      <StockQuantityInput label={`Jumlah ${part.label}`} aria-label={`Jumlah ${part.label}`} value={part.qty} positive readOnly={locked}
                        aria-invalid={qtyPattern.test(part.qty.trim()) ? undefined : true}
                        onValueChange={(qty) => patch(group.key, ({ parts }) => ({ parts: parts.map((row) =>
                          row.key === part.key ? { ...row, qty } : row) }))} />
                      <Button variant="text" aria-label={`Hapus komponen ${partIndex + 1} rekomendasi ${index + 1}`}
                        onClick={() => patch(group.key, ({ parts }) => ({ parts: parts.filter(({ key }) => key !== part.key) }))}>
                        Hapus
                      </Button>
                    </li>)}
                  </ul>}
                  <PartSearch id={`${id}-part-${group.key}`} label={`Cari komponen rekomendasi ${index + 1}`} group={group}
                    parts={activeParts} disabled={locked} onQuery={(query) => patch(group.key, { query })}
                    onAdd={(part) => addPart(group, part)} />
                </div>
                {groups.length > 1 && <Button variant="text" className="justify-self-start"
                  onClick={() => setGroups(groups.filter(({ key }) => key !== group.key))}>Hapus rekomendasi {index + 1}</Button>}
              </fieldset>
            </li>
          })}
        </ol>
        <Button variant="ghost" className="justify-self-start" disabled={locked || groups.length >= workshopPlanLimits.groups}
          onClick={() => setGroups([...groups, emptyGroup()])}>Tambah Rekomendasi</Button>
      </section>}

      {actual && <>
        <FormField label="Bukti foto" hint="Opsional. Maksimal lima foto JPEG, PNG, atau WebP. Ikut tercetak di PDF Hasil Pemeriksaan.">
          {(props) => <input {...props} name="photos" type="file" multiple accept={workshopPhotoTypes.join(',')}
            className="field-control w-full min-w-0" disabled={locked || photos.length >= workshopRecordLimits.photos}
            onChange={(event) => { addPhotos(event.currentTarget.files); event.currentTarget.value = '' }} />}
        </FormField>
        {!!photos.length && <ul aria-label="Foto terpilih" role="list" className="grid min-w-0 gap-1">
          {photos.map(({ id: photoId, file }, index) => <li key={photoId} className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 wrap-anywhere">{file.name}</span>
            <Button variant="text" disabled={locked} onClick={() => setPhotos(photos.filter(({ id: other }) => other !== photoId))}>
              Hapus foto {index + 1}
            </Button>
          </li>)}
        </ul>}
        <MechanicPicker label="Mekanik pemeriksa" load={load} assigned={inspection?.mechanics} value={mechanics}
          onChange={setMechanics} disabled={locked} />
        <p className="field-hint">Mekanik ini langsung mengerjakan pekerjaan di atas. Ganti lewat Atur Mekanik bila berbeda.</p>
      </>}
      {failure && <p role="alert" className="field-error wrap-anywhere">{failure.message}</p>}
    </form>
  </DialogShell>
}
