import { useState } from 'react'
import { FormField, Input } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { field, InventoryDialog } from './InventoryUi'
import type { InventoryApi, Rack } from './inventoryApi'

export const rackStatuses = [{ value: 'active', label: 'Aktif' }, { value: 'inactive', label: 'Nonaktif' }]

export function RackForm({ api, item, onClose, onSaved }: {
  api: InventoryApi; item?: Rack; onClose: () => void; onSaved: (item: Rack) => void
}) {
  const [key] = useState(() => crypto.randomUUID())
  const [status, setStatus] = useState(item?.active === false ? 'inactive' : 'active')
  return <InventoryDialog title={item ? 'Edit Rak' : 'Tambah Rak Baru'} onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => api.saveRack(key, item, {
      code: field(values, 'code'), name: field(values, 'name'), notes: field(values, 'notes'), active: status === 'active',
    }, signal)}>
    <FormField label="Kode rak" required>{(props) => <Input {...props} name="code" required maxLength={50} pattern={'.*\\S.*'}
      autoCapitalize="characters" spellCheck={false} defaultValue={item?.code} />}</FormField>
    <FormField label="Nama / Area Rak" required>{(props) => <Input {...props} name="name" required maxLength={100} pattern={'.*\\S.*'}
      defaultValue={item?.name ?? ''} />}</FormField>
    <FormField label="Keterangan">{(props) => <textarea {...props} name="notes" className="field-control w-full resize-y"
      rows={3} maxLength={500} defaultValue={item?.notes ?? ''} />}</FormField>
    {item && <FormField label="Status" hint={item.active && item.partCount > 0
      ? 'Pindahkan sparepart ke rak aktif lain sebelum menonaktifkan rak ini.' : undefined}>
      {(props) => <SelectField {...props} value={status} options={rackStatuses} onValueChange={setStatus} />}
    </FormField>}
  </InventoryDialog>
}
