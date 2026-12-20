import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Plus } from 'lucide-react'
import { masterPath } from '../../app/navigation'
import { Button, Card, FormField, Input, StatusBadge } from '../../shared/ui/primitives'
import { EmptyState } from '../../shared/ui/feedback'
import { SelectField } from '../../shared/ui/SelectField'
import { DetailHeader, DetailSection } from '../../shared/ui/management'
import type { DataColumn } from '../../shared/ui/management'
import { useRead } from '../pkb/useRead'
import { field, InventoryDialog, InventoryDirectory, InventoryFields, InventoryRead } from './InventoryUi'
import { useInventory } from './inventoryApi'
import type { InventoryApi, Supplier } from './inventoryApi'

const statuses = [{ value: 'active', label: 'Aktif' }, { value: 'inactive', label: 'Nonaktif' }]

function supplierBadge(item: Supplier) {
  return <StatusBadge tone={item.active ? 'green' : 'neutral'}>{item.active ? 'Aktif' : 'Nonaktif'}</StatusBadge>
}

function SupplierDialog({ api, item, onClose, onSaved }: {
  api: InventoryApi; item?: Supplier; onClose: () => void; onSaved: (item: Supplier) => void
}) {
  const [id] = useState(() => item?.id ?? crypto.randomUUID())
  const [status, setStatus] = useState(item?.active === false ? 'inactive' : 'active')
  return <InventoryDialog title={item ? 'Edit Supplier' : 'Tambah Supplier'} onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => api.saveSupplier(id, item?.row_version ?? 0, {
      name: field(values, 'name'), phone: field(values, 'phone'), address: field(values, 'address'), active: status === 'active',
    }, signal)}>
    <FormField label="Nama supplier" required>{(props) => <Input {...props} name="name" autoComplete="organization" required maxLength={200}
      defaultValue={item?.name} />}</FormField>
    <FormField label="Telepon / WhatsApp">{(props) => <Input {...props} name="phone" type="tel" autoComplete="tel" maxLength={80}
      defaultValue={item?.phone ?? ''} />}</FormField>
    <FormField label="Alamat">{(props) => <textarea {...props} name="address" className="field-control w-full resize-y" autoComplete="street-address"
      rows={3} maxLength={500} defaultValue={item?.address ?? ''} />}</FormField>
    {item && <FormField label="Status">{(props) => <SelectField {...props} name="status" value={status} options={statuses}
      onValueChange={setStatus} />}</FormField>}
  </InventoryDialog>
}

export function SupplierDirectoryPage({ path }: { path: string }) {
  const { api, isOwner } = useInventory()
  const read = useRead(api.listSuppliers)
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const columns: DataColumn<Supplier>[] = [
    { key: 'name', label: 'Nama supplier', rowHeader: true, width: '34%', render: (item) => (
      <Link to={`${path}/${item.id}`} className="management-row-link whitespace-normal wrap-anywhere">{item.name}</Link>
    ) },
    { key: 'phone', label: 'Telepon / WhatsApp', width: '23%', render: (item) => <span className="wrap-anywhere">{item.phone || '—'}</span> },
    { key: 'address', label: 'Alamat', render: (item) => <span className="wrap-anywhere">{item.address || '—'}</span> },
    { key: 'status', label: 'Status', width: '17%', render: supplierBadge },
  ]
  return <>
    <DetailHeader title="Master Supplier" backTo={masterPath} backLabel="Kembali ke Master Data"
      action={isOwner && <Button onClick={() => setCreating(true)}><Plus size={17} aria-hidden="true" />Tambah Supplier</Button>} />
    <InventoryRead read={read} label="Daftar supplier">{(items) => <InventoryDirectory items={items} label="Supplier" path={path}
      columns={columns} options={statuses} statusOf={(item) => item.active ? 'active' : 'inactive'}
      searchValues={(item) => [item.name, item.phone, item.address]}
      cardSummary={(item) => <>{item.phone && <span>{item.phone}</span>}{supplierBadge(item)}</>} />}</InventoryRead>
    {creating && isOwner && <SupplierDialog api={api} onClose={() => setCreating(false)} onSaved={(item) => navigate(`${path}/${item.id}`)} />}
  </>
}

export function SupplierDetailPage({ path, id }: { path: string; id: string }) {
  const { api, isOwner } = useInventory()
  const reader = useCallback((signal: AbortSignal) => api.getSupplier(id, signal), [api, id])
  const read = useRead(reader)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const item = read.result.status === 'ready' ? read.result.data : null
  return <>
    <DetailHeader title={item?.name ?? 'Detail Supplier'} backTo={path} backLabel="Kembali ke Supplier"
      action={item && isOwner && <Button onClick={() => setEditing(true)}>Edit Supplier</Button>} />
    <p role="status" className={notice ? 'field-hint pb-3' : 'sr-only'}>{notice}</p>
    <InventoryRead read={read} label="Detail supplier">{(current) => current ? <>
      <DetailSection title="Informasi supplier">
        <InventoryFields values={[
          ['Status', supplierBadge(current)], ['Telepon / WhatsApp', current.phone],
          ['Alamat', current.address && <span className="whitespace-pre-line">{current.address}</span>],
        ]} />
      </DetailSection>
      {editing && isOwner && <SupplierDialog api={api} item={current} onClose={() => setEditing(false)} onSaved={() => {
        setEditing(false)
        setNotice('Perubahan supplier tersimpan.')
        read.retry()
      }} />}
    </> : <Card><EmptyState title="Supplier tidak ditemukan" /></Card>}</InventoryRead>
  </>
}
