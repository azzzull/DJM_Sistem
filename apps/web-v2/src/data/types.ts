export type Role = 'admin' | 'owner'

export const custodyItems = {
  stnk: 'STNK', jack: 'Dongkrak', spare_tire: 'Ban serep', toolkit: 'Toolkit / kunci-kunci', audio: 'Audio / head unit',
  dashcam: 'Dashcam', mats: 'Karpet / alas', accessories: 'Aksesoris tambahan', etoll: 'E-Toll / E-Money',
} as const
export type CustodyKey = keyof typeof custodyItems
export const custodyKeys = Object.keys(custodyItems) as CustodyKey[]

export type Customer = { id: string; name: string; phone: string; wa: string; address: string; note: string; active: boolean }
export type Vehicle = {
  id: string; customerId: string; plate: string; brand: string; model: string; config: string; year: number | null
  color: string; vin: string; engine: string; verified: boolean; lastKm: number | null; active: boolean
}
export type Mechanic = { id: string; name: string; phone: string; specialization: string; active: boolean }
export type ServiceItem = {
  id: string; code: string; name: string; category: string; desc: string; generalTariff: number | null
  modelTariffs: { model: string; price: number }[]; active: boolean
}
export type Part = {
  id: string; sku: string; name: string; brand: string; partNo: string; category: string; unit: string; rack: string
  supplier: string; price: number; cost: number; stock: number; min: number; universal: boolean; fits: string[]
  status: 'active' | 'pending'; active: boolean
}
export type Rack = { id: string; code: string; name: string; area: string; fits: string[]; active: boolean }
export type Supplier = { id: string; name: string; phone: string; address: string; active: boolean }
export type CatalogBrand = { id: string; name: string; models: { id: string; name: string; configs: string[] }[] }

export type CustodyPlan = 'undecided' | 'overnight' | 'take_home'
export type CustodyStatus = 'unknown' | 'left' | 'picked_up'
export type CustodyEvent = { status: CustodyStatus; at: string; by: string; note: string }
export type Custody = {
  plan: CustodyPlan; status: CustodyStatus; actualAt: string | null; expectedAt: string | null; notes: string
  condition: string; items: CustodyKey[]; other: string; history: CustodyEvent[]
}

export type QuoteLine = {
  id: string; kind: 'service' | 'part' | 'nonstock'; label: string; qty: number; unit: string; price: number
  refId: string | null; fit: 'ok' | 'universal' | 'confirmed' | null; source: 'umum' | 'model' | 'owner' | 'resmi' | 'owner_nonstock' | null
}
export type NonStock = { id: string; label: string; qty: number; unit: string; proposed: number | null; price: number | null; state: 'proposed' | 'authorized' | 'cancelled' }
export type PriceRequest = { id: string; serviceId: string; note: string; state: 'pending' | 'decided'; price: number | null; reason: string; by: string; at: string }
export type JobStage = 'need_quote' | 'awaiting_customer' | 'rejected' | 'pick_mechanic' | 'ready' | 'in_progress' | 'done'
export type Job = {
  id: string; desc: string; stage: JobStage; mechanics: string[]; lines: QuoteLine[]; nonStock: NonStock[]
  priceRequests: PriceRequest[]; quoteNo: string | null; quoteChannel: string | null; quoteAt: string | null
  note: string; createdAt: string; startedAt: string | null; completedAt: string | null
}
export type Inspection = { id: string; source: 'inspection' | 'direct_request'; findings: string; suspect: string; items: string[]; mechanics: string[]; at: string; by: string }
export type Pkb = {
  id: string; number: string; customerId: string; vehicleId: string; km: number | null; checkedInAt: string
  complaint: string; note: string; custody: Custody; jobs: Job[]; inspections: Inspection[]; createdBy: string; cancelled: boolean
}
export type PkbStatus = 'received' | 'diagnosing' | 'awaiting' | 'approved' | 'in_progress' | 'completed'

export type ProcStatus = 'pending' | 'approved' | 'rejected' | 'purchased' | 'received'
export type ProcLine = { id: string; partId: string; qty: number }
export type Procurement = {
  id: string; number: string; type: 'request' | 'direct'; pkbId: string | null; reason: string; lines: ProcLine[]
  estimate: number; supplier: string; limit: number | null; status: ProcStatus; decisionNote: string; by: string; at: string
  purchase: { supplier: string; date: string; invoice: string; unitCost: number; diffReason: string } | null
  receipt: { rack: string; officer: string; at: string; qty: Record<string, number> } | null
}
export type Movement = { id: string; partId: string; kind: 'in_purchase' | 'out_service' | 'out_sale' | 'return_in' | 'return_out' | 'opname'; qty: number; before: number; after: number; ref: string; at: string }

export type State = {
  customers: Customer[]; vehicles: Vehicle[]; mechanics: Mechanic[]; services: ServiceItem[]; parts: Part[]
  racks: Rack[]; suppliers: Supplier[]; catalog: CatalogBrand[]; pkbs: Pkb[]; procurements: Procurement[]; movements: Movement[]
  seq: number
}
