import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Plus } from 'lucide-react'
import { masterPath } from '../../app/navigation'
import { EmptyState } from '../../shared/ui/feedback'
import { DetailHeader, DetailSection, ResponsiveDataList } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { Button, StatusBadge } from '../../shared/ui/primitives'
import { useRead } from '../pkb/useRead'
import { InventoryDirectory, InventoryFields, InventoryRead } from './InventoryUi'
import { RackForm, rackStatuses } from './RackForm'
import { useInventory } from './inventoryApi'
import type { Rack, RackPart } from './inventoryApi'
import { fitmentSummary, sparepartVariantEnabled, variantLabel } from './sparepartVariant'

type RackListItem = Rack & { name: string; area: string | null }
const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })

function rackBadge(item: Rack) {
  return <StatusBadge tone={item.active ? 'green' : 'neutral'}>{item.active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

export function RackDirectoryPage({ path }: { path: string }) {
  const { api } = useInventory()
  const read = useRead(api.listRackMaster)
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const columns: DataColumn<RackListItem>[] = [
    { key: 'code', label: 'Kode rak', rowHeader: true, width: '22%', render: (item) => (
      <Link className="management-row-link whitespace-normal wrap-anywhere" to={`${path}/${item.id}`}>{item.code}</Link>
    ) },
    { key: 'area', label: 'Nama / Area Rak', render: (item) => <span className="wrap-anywhere">{item.area ?? '—'}</span> },
    { key: 'parts', label: 'Sparepart terkait', width: '22%', render: (item) => quantity.format(item.partCount) },
    { key: 'status', label: 'Status', width: '16%', render: rackBadge },
  ]
  return <>
    <DetailHeader title="Master Rak" backTo={masterPath} backLabel="Master Data" alignActionWithTitle
      action={<Button onClick={() => setCreating(true)}><Plus size={17} aria-hidden="true" />Tambah Rak</Button>} />
    <InventoryRead read={read} label="Daftar rak">{(items) => <InventoryDirectory
      items={items.map((item) => ({ ...item, area: item.name, name: item.code }))} label="Rak" path={path}
      columns={columns} options={rackStatuses} statusOf={(item) => item.active ? 'active' : 'inactive'}
      searchValues={(item) => [item.code, item.area, item.notes]}
      cardSummary={(item) => <>{item.area && <span>{item.area}</span>}<span>{quantity.format(item.partCount)} sparepart</span>{rackBadge(item)}</>} />}
    </InventoryRead>
    {creating && <RackForm api={api} onClose={() => setCreating(false)} onSaved={(item) => {
      setCreating(false)
      navigate(`${path}/${item.id}`)
    }} />}
  </>
}

export function RackDetailPage({ path, sparepartPath, id }: { path: string; sparepartPath: string; id: string }) {
  const { api, isOwner } = useInventory()
  const reader = useCallback((signal: AbortSignal) => api.getRack(id, signal), [api, id])
  const read = useRead(reader)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const item = read.result.status === 'ready' ? read.result.data : null
  const showModels = item?.spareparts.some((part) => part.models !== null)
  const columns: DataColumn<RackPart>[] = [
    { key: 'name', label: 'Sparepart', rowHeader: true, render: (part) => <>
      <Link className="management-row-link whitespace-normal wrap-anywhere" to={`${sparepartPath}/${part.id}`}>{part.name}</Link>
      {sparepartVariantEnabled && <p className="subheading text-xs wrap-anywhere">{variantLabel(part)}</p>}
    </> },
    { key: 'sku', label: 'SKU', width: showModels ? '19%' : '24%', render: (part) => <span className="wrap-anywhere">{part.sku}</span> },
    { key: 'stock', label: 'Stok tersedia', width: showModels ? '20%' : '27%', render: (part) => <span className="wrap-anywhere">{rackStock(part)}</span> },
  ]
  if (showModels) columns.push({
    key: 'models', label: sparepartVariantEnabled ? 'Kompatibilitas' : 'Model kompatibel', width: '32%',
    render: (part) => <span className="wrap-anywhere">{rackModels(part)}</span>,
  })
  return <>
    <DetailHeader title={item?.code ?? 'Detail Rak'} backTo={path} backLabel="Daftar Rak" alignActionWithTitle
      action={item && isOwner && item.editToken && <Button onClick={() => setEditing(true)}>Edit Rak</Button>} />
    <p role="status" className={notice ? 'field-hint pb-3' : 'sr-only'}>{notice}</p>
    <InventoryRead read={read} label="Detail rak">{(current) => current ? <div className="grid min-w-0 gap-4">
      <DetailSection title="Informasi rak">
        <InventoryFields values={[
          ['Kode rak', current.code], ['Nama / Area Rak', current.name], ['Status', rackBadge(current)],
          ['Keterangan', current.notes && <span className="whitespace-pre-wrap">{current.notes}</span>],
        ]} />
      </DetailSection>
      <DetailSection title="Sparepart terkait">
        {current.spareparts.length ? <ResponsiveDataList label="Sparepart terkait" rows={current.spareparts} columns={columns}
          renderCard={(part) => <Link to={`${sparepartPath}/${part.id}`} className="management-list-card">
            <div className="min-w-0 wrap-anywhere"><strong>{part.name}</strong>
              <div className="management-list-meta subheading"><span>{part.sku}</span><span>{rackStock(part)}</span></div>
              {sparepartVariantEnabled && <p className="subheading">{variantLabel(part)}</p>}
              {showModels && <p className="subheading mt-1">{sparepartVariantEnabled ? 'Kompatibilitas' : 'Model kompatibel'} · {rackModels(part)}</p>}
            </div>
          </Link>} /> : <EmptyState title="Belum ada sparepart terkait" />}
      </DetailSection>
      {editing && isOwner && current.editToken && <RackForm api={api} item={current}
        onClose={() => setEditing(false)} onSaved={() => {
          setEditing(false)
          setNotice('Perubahan rak tersimpan.')
          read.retry()
        }} />}
    </div> : <EmptyState title="Rak tidak ditemukan" />}</InventoryRead>
  </>
}

function rackStock(part: RackPart) {
  return [quantity.format(part.available), part.unit.trim()].filter(Boolean).join(' ')
}

function rackModels(part: RackPart) {
  if (sparepartVariantEnabled) return fitmentSummary(part.models ?? undefined)
  return part.models?.map(({ brand, name, active }) => `${brand} ${name}${active ? '' : ' (Nonaktif)'}`).join(', ') || '—'
}
