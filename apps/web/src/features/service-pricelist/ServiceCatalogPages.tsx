import { useCallback, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { masterPath } from '../../app/navigation'
import { formatRupiahCents, rupiahInputCents } from '../../shared/rupiah'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { DataToolbar, DetailHeader, DetailSection, Pagination, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { OilServiceSection } from '../oil-reminder/OilServiceSection'
import { useCommand } from '../pkb/useCommand'
import { useRead } from '../pkb/useRead'
import { configurationLabel, useConfigurations } from '../vehicle-catalog/configurationApi'
import { ServiceForm } from './ServiceForm'
import { pkbServiceError, tariffLabels, useServicePricelist } from './servicePricelistApi'
import type { ServiceDetail, ServicePricelistApi, ServiceSummary } from './servicePricelistApi'

export const serviceCatalogPath = `${masterPath}/jasa-servis`
const unavailable = 'Harga Perlu Ditetapkan Owner'
const pageSize = 20

function amount(value: string) {
  const cents = rupiahInputCents(value)
  return cents === null ? unavailable : formatRupiahCents(cents)
}

function badge(item: ServiceSummary) {
  return <StatusBadge tone={item.active ? 'green' : 'neutral'}>{item.active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

function coverage(item: ServiceSummary) {
  return `${item.modelCount.toLocaleString('id-ID')} model${item.generalTariff !== null ? ' · Tarif umum tersedia' : ''}`
}

function ReadResult<T>({ read, label, children }: {
  read: ReturnType<typeof useRead<T>>; label: string; children: (data: T) => ReactNode
}) {
  if (read.result.status === 'ready') return children(read.result.data)
  if (read.result.status === 'error') return <ErrorState title={`${label} gagal dimuat`}
    description={read.result.description} onRetry={read.retry} />
  return <LoadingState label={`Memuat ${label.toLocaleLowerCase('id-ID')}…`} />
}

const columns: DataColumn<ServiceSummary>[] = [
  { key: 'code', label: 'Kode Jasa', width: '19%', render: ({ code }) => code },
  { key: 'name', label: 'Nama Jasa', rowHeader: true, width: '29%', render: ({ id, name }) => <Link
    to={`${serviceCatalogPath}/${id}`} className="management-row-link whitespace-normal wrap-anywhere">{name}</Link> },
  { key: 'category', label: 'Kategori', width: '17%', render: ({ category }) => category ?? '—' },
  { key: 'coverage', label: 'Cakupan Tarif', render: coverage },
  { key: 'status', label: 'Status', width: '16%', render: badge },
]

function ServiceDirectory({ items, isOwner }: { items: ServiceSummary[]; isOwner: boolean }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [status, setStatus] = useState('all')
  const [offset, setOffset] = useState(0)
  const results = useRef<HTMLElement>(null)
  const search = query.trim().toLocaleLowerCase('id-ID')
  const categories = [...new Set(items.flatMap(({ category }) => category ? [category] : []))].sort((a, b) => a.localeCompare(b, 'id-ID'))
  const filtered = items.filter((item) => (category === 'all' || category === `category:${item.category}`)
    && (status === 'all' || item.active === (status === 'active'))
    && (!search || [item.name, item.code].some((value) => value.toLocaleLowerCase('id-ID').includes(search))))
  const rows = filtered.slice(offset, offset + pageSize)

  return <Card className="management-panel min-w-0">
    <search><DataToolbar className="min-[900px]:grid-cols-3">
      <FormField label="Cari jasa">{(props) => <Input {...props} type="search" autoComplete="off" value={query}
        onChange={(event) => { setQuery(event.target.value); setOffset(0) }} />}</FormField>
      <FormField label="Kategori">{(props) => <SelectField {...props} value={category} options={[
        { value: 'all', label: 'Semua kategori' }, ...categories.map((name) => ({ value: `category:${name}`, label: name })),
      ]} onValueChange={(value) => { setCategory(value); setOffset(0) }} />}</FormField>
      {isOwner && <FormField label="Status">{(props) => <SelectField {...props} value={status} options={[
        { value: 'all', label: 'Semua status' }, { value: 'active', label: 'Aktif' }, { value: 'inactive', label: 'Nonaktif' },
      ]} onValueChange={(value) => { setStatus(value); setOffset(0) }} />}</FormField>}
    </DataToolbar></search>
    <section aria-label="Hasil pencarian jasa" tabIndex={-1} ref={results}>
      {!rows.length ? <EmptyState title={items.length ? 'Jasa tidak ditemukan' : isOwner ? 'Belum ada jasa' : 'Belum ada jasa aktif'} />
        : <ResponsiveDataList label="Daftar jasa" rows={rows} columns={columns} renderCard={(item) => (
          <Link to={`${serviceCatalogPath}/${item.id}`} className="management-list-card">
            <div className="min-w-0 wrap-anywhere"><strong>{item.name}</strong>
              <div className="management-list-meta subheading"><span>{item.code}</span><span>{item.category}</span>
                <span>{coverage(item)}</span>{badge(item)}</div>
            </div>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        )} />}
      {filtered.length > pageSize && <Pagination offset={offset} limit={pageSize} count={rows.length} total={filtered.length}
        maxOffset={filtered.length - 1} onChange={(next) => { setOffset(next); results.current?.focus() }} />}
    </section>
  </Card>
}

export function ServiceCatalogPage() {
  const { api, isOwner } = useServicePricelist()
  const read = useRead(api.list)
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  return <>
    <DetailHeader title="Katalog & Pricelist Jasa" backTo={masterPath} backLabel="Master Data" alignActionWithTitle
      action={isOwner && <Button onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" />Tambah Jasa</Button>} />
    <ReadResult read={read} label="Katalog jasa">{(items) => <ServiceDirectory items={items} isOwner={isOwner} />}</ReadResult>
    {isOwner && creating && <ServiceForm api={api} onClose={() => setCreating(false)} onSaved={(item) => {
      setCreating(false)
      navigate(`${serviceCatalogPath}/${item.id}`)
    }} />}
  </>
}

function ServicePriceLookup({ api, item }: { api: ServicePricelistApi; item: ServiceDetail }) {
  const [model, setModel] = useState('')
  const [configuration, setConfiguration] = useState('model-default')
  const { api: catalog } = useConfigurations()
  const models = useRead(api.models)
  const loadConfigurations = useCallback((signal: AbortSignal) => catalog?.list(signal, model) ?? Promise.resolve([]), [catalog, model])
  const configurations = useRead(model ? loadConfigurations : null)
  const resolver = useCallback((signal: AbortSignal) => api.resolve(item.id, model, signal,
    configuration === 'model-default' ? null : configuration), [api, item.id, model, configuration])
  const price = useRead(model ? resolver : null)
  return <DetailSection title="Cek Tarif Kendaraan">
    <ReadResult read={models} label="Model kendaraan">{(brands) => {
      const options = brands.flatMap((brand) => brand.models.map(({ id, name }) => ({ value: id, label: `${brand.name} ${name}` })))
      return options.length ? <FormField label="Model kendaraan">{(props) => <SelectField {...props} value={model}
        options={options} placeholder="Pilih model kendaraan" onValueChange={(id) => { setModel(id); setConfiguration('model-default') }} />}</FormField>
        : <EmptyState title="Belum ada model kendaraan aktif" />
    }}</ReadResult>
    {model && <ReadResult read={configurations} label="Konfigurasi kendaraan">{(choices) => {
      const active = choices.filter(({ catalog_active }) => catalog_active)
      return active.length ? <FormField label="Konfigurasi kendaraan">{(props) => <SelectField {...props} wrapLabels value={configuration}
        onValueChange={setConfiguration} options={[{ value: 'model-default', label: tariffLabels.MODEL_SPECIFIC }, ...active.map((entry) => ({
          value: entry.id, label: configurationLabel(entry, false),
        }))]} />}</FormField> : <p className="field-hint">Belum ada konfigurasi aktif untuk model ini.</p>
    }}</ReadResult>}
    {model && <ReadResult read={price} label="Tarif kendaraan">{(result) => <p role="status" className="wrap-anywhere">
      {result.source === 'UNAVAILABLE' ? (`${tariffLabels.UNAVAILABLE} · ${unavailable}`)
        : <><strong>{amount(result.tariff)}</strong>{' · '}{tariffLabels[result.source]}</>}
    </p>}</ReadResult>}
  </DetailSection>
}

/** Keputusan Owner atas jasa yang diketik di PKB. Keduanya tidak mengubah PKB asalnya. */
function PkbServiceReview({ api, item, version, onDone }: {
  api: ServicePricelistApi; item: ServiceDetail; version: number; onDone: (message: string) => void
}) {
  const [keys] = useState(() => ({ yes: crypto.randomUUID(), no: crypto.randomUUID() }))
  const [error, setError] = useState('')
  const command = useCommand()
  const decide = (accept: boolean) => {
    setError('')
    void command.execute((signal) => api.reviewPkbService(item.id, accept ? keys.yes : keys.no, version, accept, signal),
      () => onDone(accept ? 'Jasa masuk ke Master Jasa.' : 'Jasa tetap khusus PKB asalnya.'), (failure) => setError(pkbServiceError(failure)))
  }
  return <DetailSection title="Konfirmasi Jasa Baru">
    <p>Jasa ini diketik di PKB dengan harga {item.generalTariff === null ? unavailable : amount(item.generalTariff)}. Nama dan tarif bisa diubah dulu lewat Edit Jasa.</p>
    {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    <div className="flex min-w-0 flex-wrap gap-2">
      <Button disabled={command.pending} onClick={() => decide(true)}>Masukkan ke Master Jasa</Button>
      <Button variant="light" disabled={command.pending} onClick={() => decide(false)}>Khusus PKB Itu Saja</Button>
    </div>
  </DetailSection>
}

export function ServiceCatalogDetailPage({ id }: { id: string }) {
  const { api, isOwner } = useServicePricelist()
  const reader = useCallback((signal: AbortSignal) => api.get(id, signal), [api, id])
  const read = useRead(reader)
  const item = read.result.status === 'ready' ? read.result.data : null
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  return <>
    <DetailHeader title={item?.name ?? 'Detail Jasa'} backTo={serviceCatalogPath} backLabel="Katalog Jasa" alignActionWithTitle
      action={isOwner && item?.editVersion && <Button onClick={() => setEditing(true)}>Edit Jasa</Button>} />
    <p role="status" className={notice ? 'notice' : 'sr-only'}>{notice}</p>
    <ReadResult read={read} label="Detail jasa">{(current) => current ? <div className="grid min-w-0 gap-4">
      {isOwner && current.masterStatus === 'pending' && current.editVersion && <PkbServiceReview key={current.editVersion} api={api}
        item={current} version={current.editVersion} onDone={(message) => { setNotice(message); read.retry() }} />}
      <DetailSection title="Informasi Jasa">
        <dl className="grid min-w-0 gap-3 wrap-anywhere min-[550px]:grid-cols-2">
          <div><dt className="subheading">Kode Jasa</dt><dd>{current.code}</dd></div>
          <div><dt className="subheading">Kategori</dt><dd>{current.category ?? 'Belum dikategorikan'}</dd></div>
          <div><dt className="subheading">Status</dt><dd>{badge(current)}{current.masterStatus !== 'active' && ' Belum masuk Master Jasa'}</dd></div>
          {current.notes && <div><dt className="subheading">Keterangan</dt><dd className="whitespace-pre-wrap">{current.notes}</dd></div>}
        </dl>
      </DetailSection>
      <DetailSection title="Tarif Resmi">
        <dl className="grid min-w-0 gap-4 wrap-anywhere">
          <div><dt className="subheading">Tarif Umum</dt><dd>{current.generalTariff === null
            ? 'Belum ditetapkan' : amount(current.generalTariff)}</dd></div>
          <div><dt className="subheading">{tariffLabels.MODEL_SPECIFIC} · {current.modelCount.toLocaleString('id-ID')} model</dt>
            <dd>{current.tariffs.length ? <ul className="grid gap-2" role="list">
              {current.tariffs.map((row) => <li key={row.modelId} className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1 border-b border-[var(--color-line)] py-2">
                <span>{row.brandName} {row.modelName}{!row.modelActive && ' (Nonaktif)'}</span><strong>{amount(row.tariff)}</strong>
              </li>)}
            </ul> : 'Belum ada tarif khusus'}</dd></div>
          {(current.configurationTariffs.length > 0) && <div>
            <dt className="subheading">{tariffLabels.CONFIGURATION_SPECIFIC}</dt>
            <dd><ul className="grid gap-2">{current.configurationTariffs.map(({ configuration, tariff }) => (
              <li key={configuration.id} className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1 border-b border-line py-2">
                <span>{configurationLabel(configuration)}{!configuration.catalog_active && ' (Nonaktif)'}</span><strong>{amount(tariff)}</strong>
              </li>))}</ul></dd>
          </div>}
        </dl>
      </DetailSection>
      <OilServiceSection serviceId={current.id} isOwner={isOwner} />
      {current.active && <ServicePriceLookup api={api} item={current} />}
      {editing && isOwner && current.editVersion && <ServiceForm api={api} item={current} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); setNotice('Perubahan jasa tersimpan.'); read.retry() }} />}
    </div> : <EmptyState title="Jasa tidak ditemukan" />}</ReadResult>
  </>
}
