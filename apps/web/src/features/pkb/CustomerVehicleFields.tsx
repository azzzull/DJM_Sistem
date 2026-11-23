import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { listVehicleCatalog, useVehicleCatalogManagement } from '../vehicle-catalog/catalogApi'
import { useVehicleRegistry } from '../vehicles/vehicleApi'
import { CustomerProfileCard } from './CustomerProfileCard'
import { CustomerPicker, VehiclePicker } from './pickers'
import { AddVehicleDialog } from './AddVehicleDialog'
import { CustomerEditDialog, CustomerForm } from './CustomerForm'
import { useCustomerApi } from './customerApi'
import { listCustomerVehicles } from './reads'
import { selectCustomer, selectVehicle } from './selection'
import type { Customer, PkbSelection } from './selection'
import type { ContextualApi } from './contextualApi'
import { unavailableContextualApi } from './contextualApi'
import { useRead } from './useRead'

export function useVehicleReads() {
  const { state } = useAuth()
  const token = state.status === 'authenticated' ? state.session.access_token : ''
  return {
    loadVehicles: useCallback((id: string, signal: AbortSignal) => listCustomerVehicles(token, id, signal), [token]),
    loadCatalog: useCallback((signal: AbortSignal) => listVehicleCatalog(token, signal), [token]),
  }
}

type SupportDialog = { kind: 'customer'; prefill: string } |
  { kind: 'edit'; customerId: string } |
  { kind: 'vehicle'; customer: Customer }

export function CustomerVehicleFields({ api: base, customerDialogLayout, selection, setSelection, refreshVersion }: {
  api: ContextualApi
  customerDialogLayout?: 'sheet' | 'popup'
  selection: PkbSelection
  setSelection: Dispatch<SetStateAction<PkbSelection>>
  refreshVersion: number
}) {
  const api = useCustomerApi(base)
  const { api: catalog } = useVehicleCatalogManagement()
  const registry = useVehicleRegistry()
  const { loadVehicles, loadCatalog } = useVehicleReads()
  const [dialog, setDialog] = useState<SupportDialog | null>(null)
  const customerId = selection.customer?.id ?? null
  const previousCustomer = useRef(customerId)
  const searchInput = useRef<HTMLInputElement>(null)
  const vehicleTitle = useRef<HTMLHeadingElement>(null)

  useLayoutEffect(() => {
    if (previousCustomer.current === customerId) return
    previousCustomer.current = customerId
    if (customerId) vehicleTitle.current?.focus()
    else searchInput.current?.focus()
  }, [customerId])
  const [vehicleRevision, refreshVehicles] = useState(0)
  const loadOwnedVehicles = useCallback((signal: AbortSignal) => {
    if (!customerId) throw new Error('Pelanggan belum dipilih.')
    return loadVehicles(customerId, signal)
  }, [customerId, loadVehicles])
  const ownedVehicles = useRead(customerId ? loadOwnedVehicles : null, 0, vehicleRevision + refreshVersion)
  const vehicleApi = base === unavailableContextualApi && registry ? { ...api,
    findVehicleCandidates: registry.findVehicleCandidates, registerVehicle: registry.registerVehicle } : api

  function changeCustomer(customer: Customer) {
    setDialog(null)
    setSelection((previous) => selectCustomer(previous, customer))
  }

  function customerConfirmed(customer: Customer) {
    if (customer.active === false) {
      setSelection({ customer: null, vehicleId: '' })
      setDialog(null)
    } else changeCustomer(customer)
  }

  function acceptVehicle(id: string, ownerId: string) {
    if (dialog?.kind !== 'vehicle' || ownerId !== dialog.customer.id || ownerId !== previousCustomer.current) return
    vehicleTitle.current?.focus()
    refreshVehicles((value) => value + 1)
    // The picker resolves this ID only from the refreshed list of actively owned vehicles.
    setSelection((previous) => previous.customer?.id === ownerId ? { ...previous, vehicleId: id } : previous)
    setDialog((current) => current === dialog ? null : current)
  }

  return (
    <div className="grid min-w-0 gap-4">
      {selection.customer ? (
        <CustomerProfileCard key={`profile-${selection.customer.id}`} customer={selection.customer} getCustomer={api.getCustomer}
          vehicleCount={ownedVehicles.result.status === 'ready' ? ownedVehicles.result.data.length : undefined}
          onChange={() => { setDialog(null); setSelection({ customer: null, vehicleId: '' }) }}
          onEdit={api.getCustomer && customerId ? () => setDialog({ kind: 'edit', customerId }) : undefined} />
      ) : (
        <CustomerPicker searchCustomers={api.searchCustomers} input={searchInput} onChange={changeCustomer}
          onAdd={(prefill) => setDialog({ kind: 'customer', prefill })} />
      )}
      <VehiclePicker key={`vehicles-${customerId ?? "none"}`} customerId={customerId} value={selection.vehicleId} ownedVehicles={ownedVehicles}
        titleRef={vehicleTitle}
        loadDetail={registry?.detail}
        onChange={(id, vehicles, vehicleId) => setSelection((previous) => selectVehicle(previous, id, vehicles, vehicleId))}
        onAdd={() => {
          if (selection.customer) setDialog({ kind: 'vehicle', customer: selection.customer })
        }} />
      {dialog?.kind === 'customer' && <CustomerForm prefill={dialog.prefill} api={api} layout={customerDialogLayout}
        onDismiss={() => setDialog(null)} onSelect={customerConfirmed} />}
      {dialog?.kind === 'edit' && <CustomerEditDialog id={dialog.customerId} api={api}
        canDeactivate={false} onSelect={customerConfirmed} onDismiss={() => setDialog(null)} />}
      {dialog?.kind === 'vehicle' && selection.customer?.id === dialog.customer.id && (
        <AddVehicleDialog customer={dialog.customer} loadCatalog={loadCatalog}
          api={catalog && !vehicleApi.createCatalogOption ? { ...vehicleApi, createCatalogOption: catalog.create } : vehicleApi}
          onUseExisting={acceptVehicle} onRegistered={acceptVehicle}
          onDismiss={() => setDialog((current) => current === dialog ? null : current)} />
      )}
    </div>
  )
}
