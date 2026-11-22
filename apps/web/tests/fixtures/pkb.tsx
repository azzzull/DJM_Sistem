import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { AppShell } from '../../src/app/AppShell'
import { AuthProvider, useCurrentStaff } from '../../src/features/auth/AuthProvider'
import { ProtectedRoute } from '../../src/features/auth/guards'
import { LoginPage } from '../../src/features/auth/LoginPage'
import { supabase } from '../../src/features/auth/supabase'
import PkbPage from '../../src/features/pkb/PkbPage'
import type { Customer, SearchCustomers } from '../../src/features/pkb/selection'
import type { CandidatePage, FindVehicleCandidates } from '../../src/features/pkb/vehicleRegistration'
import type { ContextualApi, MasterOption, VehicleRegistrationResult } from '../../src/features/pkb/contextualApi'
import '../../src/styles/index.css'

const customers: Customer[] = [
  { id: '7f64c85c-d92e-4a93-9b41-5cdc849ad001', name: 'Pelanggan A', phone: '0000001234' },
  { id: '7f64c85c-d92e-4a93-9b41-5cdc849ad002', name: 'Pelanggan B' },
]

const searchCustomers: SearchCustomers = async (query, signal) => {
  signal.throwIfAborted()
  return customers.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()))
}

const findVehicleCandidates: FindVehicleCandidates = async (customerId, identity, signal) => {
  const response = await fetch('/api/pkb-fixture-candidates', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerId, identity }), signal,
  })
  if (!response.ok) throw new Error('Fixture pemeriksaan gagal')
  return await response.json() as CandidatePage
}

async function fixtureCommand<T>(action: string, body: object, signal: AbortSignal): Promise<T> {
  const result = await fetch(`/api/contextual-fixture/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  })
  if (!result.ok) throw new Error('Fixture gagal')
  return await result.json() as T
}

const contextual: ContextualApi = {
  searchCustomers: (query, signal) => fixtureCommand<readonly Customer[]>('search', { query }, signal),
  checkCustomer: (draft, signal) => fixtureCommand<readonly Customer[]>('check-customer', draft, signal),
  createCustomer: (draft, key, signal) => fixtureCommand<Customer>('create-customer', { draft, key }, signal),
  findVehicleCandidates,
  createCatalogOption: (request, signal) => fixtureCommand<MasterOption>('catalog', request, signal),
  registerVehicle: (customerId, draft, identityConfirmed, key, signal) =>
    fixtureCommand<VehicleRegistrationResult>('register', { customerId, draft, identityConfirmed, key }, signal),
}

function Fixture() {
  const staff = useCurrentStaff()
  if (!staff) return null
  return (
    <AppShell role={staff.role} section="service">
      <PkbPage api={location.hash === '#contextual-fixture' ? contextual : {
        searchCustomers,
        findVehicleCandidates: location.hash === '#candidate-fixture' ? findVehicleCandidates : undefined,
        registerVehicle: location.hash === '#candidate-fixture' ? async () => { throw new Error('Fixture menolak write') } : undefined,
      }} />
    </AppShell>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider client={supabase}>
        <Routes>
          <Route path="/masuk" element={<LoginPage />} />
          <Route element={<ProtectedRoute />}>
            <Route path="*" element={<Fixture />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
