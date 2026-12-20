import { useCallback, useState } from 'react'
import { field, InventoryDialog, InventoryFields, InventoryRead } from '../inventory-master/InventoryUi'
import type { InventoryApi } from '../inventory-master/inventoryApi'
import { isPackagedOil } from '../inventory-master/workshopParts'
import { useRead } from '../pkb/useRead'
import { EmptyState } from '../../shared/ui/feedback'
import { FormField, Input } from '../../shared/ui/primitives'
import { StockQuantityInput, stockAmount, stockDifference, stockMillis } from './StockQuantityInput'

export function opnameConfirmation(movement: string | null) {
  return movement ? 'Stok opname tersimpan. Mutasi tercatat.' : 'Hitungan fisik tercatat. Saldo tetap.'
}

export function StockOpnameDialog({ api, id, onClose, onSaved }: {
  api: InventoryApi; id: string; onClose: () => void; onSaved: (movement: string | null) => void
}) {
  const [requestKey] = useState(() => crypto.randomUUID())
  const [counted, setCounted] = useState('')
  const reader = useCallback((signal: AbortSignal) => api.getStockDetail(id, signal), [api, id])
  const read = useRead(reader)
  const item = read.result.status === 'ready' ? read.result.data : null
  const ready = item !== null && item.revision !== null

  return <InventoryDialog title="Stok Opname" ready={ready} onClose={onClose} onSaved={onSaved}
    onSave={(values, signal) => {
      if (!item || item.revision === null) throw new Error('Saldo sistem belum tersedia.')
      return api.recordOpname(requestKey, item, field(values, 'counted').replace(',', '.'), field(values, 'reason'), signal)
    }}>
    <InventoryRead read={read} label="Saldo sistem">{(current) => {
      if (!current) return <EmptyState title="Sparepart tidak ditemukan" />
      if (current.revision === null) return <p className="field-hint">{current.unit.trim()
        ? 'Catat stok awal terverifikasi melalui Edit Sparepart.' : 'Satuan belum tercatat. Periksa data Master Sparepart.'}</p>
      return <>
        <InventoryFields values={[
          ['Sparepart', current.name], ['SKU', current.sku],
          ['Stok sistem', `${stockAmount(stockMillis(current.physical))} ${current.unit.trim()}`],
        ]} />
        <FormField label="Jumlah fisik hasil hitung" required>
          {(props) => <StockQuantityInput {...props} name="counted" label="Jumlah fisik hasil hitung" required
            value={counted} whole={isPackagedOil(current.category)} onValueChange={setCounted} />}
        </FormField>
        <InventoryFields values={[[ 'Selisih stok', <output>{stockDifference(counted, current.physical, current.unit.trim())}</output> ]]} />
        <FormField label="Alasan penyesuaian stok" required>
          {(props) => <Input {...props} name="reason" required maxLength={500} pattern={String.raw`.*\S.*`} />}
        </FormField>
      </>
    }}</InventoryRead>
  </InventoryDialog>
}
