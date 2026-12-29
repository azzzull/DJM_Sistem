import { useRef, useState } from 'react'
import { DialogShell } from '../../shared/ui/DialogShell'
import { unavailableContextualApi } from '../pkb/contextualApi'
import { useCustomerApi } from '../pkb/customerApi'
import { CustomerForm } from '../pkb/CustomerForm'
import { OwnershipTransferForm } from '../pkb/OwnershipTransferForm'
import { CustomerPicker } from '../pkb/pickers'
import type { Customer } from '../pkb/selection'

/** Cari pelanggan tujuan (atau buat baru), lalu konfirmasi pindah tangan. */
export function VehicleTransferDialog({ vehicleId, plate, onDismiss, onDone }: {
  vehicleId: string; plate: string | null; onDismiss: () => void; onDone: (customer: Customer) => void
}) {
  const api = useCustomerApi(unavailableContextualApi)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  if (adding !== null) return <CustomerForm prefill={adding} api={api} onDismiss={() => setAdding(null)}
    onSelect={(created) => { setCustomer(created); setAdding(null) }} />
  return <DialogShell open layout="sheet" title="Pindah Tangan" description={plate ?? 'Kendaraan tanpa plat'} onDismiss={onDismiss}>
    {customer ? <OwnershipTransferForm vehicleId={vehicleId} customer={customer} onBack={() => setCustomer(null)} onDone={() => onDone(customer)} />
      : <CustomerPicker searchCustomers={api.searchCustomers} input={input} onChange={setCustomer} onAdd={setAdding} />}
  </DialogShell>
}
