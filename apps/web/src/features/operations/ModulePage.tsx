import { useId, useState } from 'react'
import { Bell, Boxes, ChartNoAxesColumn, ClipboardList, Filter, Plus, Receipt, Search, Truck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { FormEvent } from 'react'
import { pkbPath, sections } from '../../app/navigation'
import type { Section } from '../../app/navigation'
import { DialogShell } from '../../shared/ui/DialogShell'
import { EmptyState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, ButtonLink, Card, FormField, Input, MetricCard, StatusBadge } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { PkbList } from '../pkb/PkbList'
import { pkbApiEnabled } from '../pkb/pkbApi'
import { pkbStatusSyncEnabled } from '../pkb/statusSyncConfig'
import type { PkbStatus } from '../pkb/pkbApi'

type ModuleSection = Exclude<Section, 'home' | 'more'>

const modules = {
  service: { title: 'Pekerjaan Servis', description: 'Pantau progres kendaraan, estimasi, dan Perintah Kerja Bengkel.', listTitle: 'Daftar pekerjaan' },
  stock: { title: 'Inventory Sparepart', description: 'Tinjau ketersediaan sparepart dan lokasi rak.', listTitle: 'Daftar sparepart' },
  cashier: { title: 'Kasir & Kwitansi', description: 'Ruang kerja untuk tagihan servis dan penjualan sparepart.', listTitle: 'Tagihan servis' },
  approvals: { title: 'Pusat Persetujuan', description: 'Ruang kerja Owner untuk meninjau pengajuan.', listTitle: 'Menunggu persetujuan' },
  reports: { title: 'Laporan Bengkel', description: 'Ringkasan operasional untuk pemilik bengkel.', listTitle: 'Ringkasan laporan' },
} satisfies Record<ModuleSection, { title: string; description: string; listTitle: string }>

const serviceFilters: { label: string; status: PkbStatus | '' }[] = [
  { label: 'Semua', status: '' },
  { label: 'Sedang dikerjakan', status: 'in_progress' },
  { label: 'Menunggu estimasi', status: 'diagnosing' },
  { label: 'Siap diambil', status: 'ready_for_pickup' },
  { label: 'Menunggu sparepart', status: 'waiting_parts' },
]
/** Nilai Radix Select tidak boleh kosong; '' (semua status) dipetakan ke penanda ini. */
const allStatuses = 'all'
const syncedFilters: typeof serviceFilters = [
  { label: 'Semua', status: '' },
  { label: 'Menunggu estimasi', status: 'diagnosing' },
  { label: 'Menunggu persetujuan', status: 'awaiting_customer_approval' },
  { label: 'Disetujui', status: 'approved' },
  { label: 'Sedang dikerjakan', status: 'in_progress' },
  { label: 'Menunggu sparepart', status: 'waiting_parts' },
  { label: 'Siap diambil', status: 'ready_for_pickup' },
]
const metrics: Partial<Record<ModuleSection, { title: string; icon: LucideIcon }[]>> = {
  stock: [{ title: 'Produk aktif', icon: Boxes }, { title: 'Perlu restock', icon: Bell }],
  approvals: [{ title: 'Kwitansi', icon: Receipt }, { title: 'Stock opname', icon: ClipboardList }],
  reports: [{ title: 'Omzet hari ini', icon: ChartNoAxesColumn }, { title: 'Pembelian part', icon: Truck }],
}

const stockFilters = [
  { value: 'all', label: 'Semua sparepart' },
  { value: 'available', label: 'Stok tersedia' },
  { value: 'low', label: 'Stok di bawah batas minimum dan perlu pengisian kembali' },
]

function StockFilter({ open, onDismiss, filter, onApply }: {
  open: boolean
  onDismiss: () => void
  filter: string
  onApply: (value: string) => void
}) {
  const [draft, setDraft] = useState(filter)
  const formId = useId()

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onApply(draft)
    event.currentTarget.closest('dialog')?.close()
  }

  return (
    <DialogShell
      open={open}
      onDismiss={onDismiss}
      layout="compact"
      title="Filter Sparepart"
      description="Pilih ketersediaan yang ingin ditampilkan."
      footer={<Button type="submit" form={formId}>Terapkan</Button>}
    >
      <form id={formId} onSubmit={apply}>
        <FormField label="Ketersediaan stok">
          {(props) => <SelectField {...props} value={draft} onValueChange={setDraft} options={stockFilters} />}
        </FormField>
      </form>
    </DialogShell>
  )
}

export default function ModulePage({ section }: { section: ModuleSection }) {
  const { title, description, listTitle } = modules[section]
  const [query, setQuery] = useState('')
  const [serviceFilter, setServiceFilter] = useState<PkbStatus | ''>('')
  const [stockFilter, setStockFilter] = useState('all')
  const [showFilter, setShowFilter] = useState(false)
  const searchable = section === 'stock' || section === 'service'
  const searchLabel = section === 'stock' ? 'Cari part atau kode rak' : 'Cari plat, pelanggan, atau nomor PKB'
  const filtered = Boolean(query.trim()) || Boolean(serviceFilter) || stockFilter !== 'all'

  return (
    <>
      <PageHeader title={title} description={description} action={section === 'service' && (
        <div className="flex flex-wrap gap-2">
          {pkbStatusSyncEnabled && <ButtonLink to="/servis/riwayat" variant="light">Riwayat Servis</ButtonLink>}
          <ButtonLink to={pkbPath}><Plus size={16} aria-hidden="true" /> Buat PKB</ButtonLink>
        </div>
      )} />
      {metrics[section] && (
        <div className="metrics metrics--pair">
          {metrics[section].map((metric) => <MetricCard key={metric.title} {...metric} />)}
        </div>
      )}
      {searchable && (
        <div className="toolbar">
          <div className="search-field">
            <Search size={17} aria-hidden="true" />
            <FormField label={searchLabel} labelHidden>
              {(props) => (
                <Input {...props} type="search" placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} />
              )}
            </FormField>
          </div>
          {section === 'service' && (
            <div className="toolbar-select">
              <FormField label="Filter status pekerjaan" labelHidden>
                {(props) => <SelectField {...props} value={serviceFilter || allStatuses}
                  onValueChange={(value) => setServiceFilter(value === allStatuses ? '' : value as PkbStatus)}
                  options={(pkbStatusSyncEnabled ? syncedFilters : serviceFilters).map(({ label, status }) =>
                    ({ value: status || allStatuses, label: status ? label : 'Semua status' }))} />}
              </FormField>
            </div>
          )}
          {section === 'stock' && (
            <Button variant="ghost" onClick={() => setShowFilter(true)}><Filter size={16} aria-hidden="true" /> Filter</Button>
          )}
        </div>
      )}
      <Card>
        <div className="card-heading">
          <h2>{listTitle}</h2>
          {stockFilter !== 'all' && <StatusBadge tone="red">{stockFilters.find(({ value }) => value === stockFilter)?.label}</StatusBadge>}
        </div>
        {section === 'service' && pkbApiEnabled() ? (
          <PkbList key={JSON.stringify([query.trim(), serviceFilter])} query={query.trim()} status={serviceFilter} scope={pkbStatusSyncEnabled ? 'active' : undefined} />
        ) : <EmptyState
          icon={sections[section].icon}
          title={filtered ? 'Pratinjau filter' : 'Data operasional belum tersedia'}
          description={filtered ? 'Hasil pencarian dan filter akan tampil setelah data tersedia.' : undefined}
        />}
      </Card>
      {section === 'cashier' && (
        <Card className="card-spaced">
          <div className="card-heading"><h2>Penjualan sparepart langsung</h2></div>
          <EmptyState icon={Receipt} title="Nota tunai belum tersedia" />
        </Card>
      )}
      {showFilter && (
        <StockFilter open={showFilter} onDismiss={() => setShowFilter(false)} filter={stockFilter} onApply={setStockFilter} />
      )}
    </>
  )
}
