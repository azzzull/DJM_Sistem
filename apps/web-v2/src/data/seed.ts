import type { Custody, Job, Pkb, State } from './types.ts'

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()
const hoursAhead = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()
const noCustody = (): Custody => ({ plan: 'undecided', status: 'unknown', actualAt: null, expectedAt: null, notes: '', condition: '', items: [], other: '', history: [] })

function job(id: string, desc: string, stage: Job['stage'], extra: Partial<Job> = {}): Job {
  return { id, desc, stage, mechanics: [], lines: [], nonStock: [], priceRequests: [], quoteNo: null, quoteChannel: null, quoteAt: null,
    note: '', createdAt: hoursAgo(5), startedAt: null, completedAt: null, ...extra }
}

export function seed(): State {
  const pkbs: Pkb[] = [
    { id: 'pkb1', number: 'PKB-0142', customerId: 'c1', vehicleId: 'v1', km: 84200, checkedInAt: hoursAgo(3), complaint: 'Rem berdecit saat pelan', note: '',
      custody: { plan: 'overnight', status: 'left', actualAt: hoursAgo(2.9), expectedAt: hoursAhead(40), notes: 'Parkir sisi kiri', condition: 'Baret kecil bumper depan',
        items: ['stnk', 'jack', 'dashcam', 'etoll'], other: 'Jas hujan', history: [{ status: 'left', at: hoursAgo(2.9), by: 'Sari', note: 'Ditinggal' }] },
      inspections: [{ id: 'i1', source: 'inspection', findings: 'Kampas rem depan tinggal 2 mm.', suspect: 'Piringan cakram', items: ['Ganti kampas rem depan'], mechanics: ['m1'], at: hoursAgo(2), by: 'Sari' }],
      jobs: [
        job('j1', 'Ganti kampas rem depan', 'need_quote'),
        job('j2', 'Servis berkala 80.000 KM', 'ready', { mechanics: ['m1', 'm2'], quoteNo: 'Q-0142', quoteChannel: 'WhatsApp', quoteAt: hoursAgo(1),
          lines: [
            { id: 'l1', kind: 'service', label: 'Jasa Service', qty: 1, unit: 'paket', price: 350000, refId: 's1', fit: null, source: 'umum' },
            { id: 'l2', kind: 'part', label: 'Oli mesin 5W-30', qty: 4, unit: 'liter', price: 80000, refId: 'p1', fit: 'universal', source: 'resmi' },
            { id: 'l3', kind: 'part', label: 'Filter oli', qty: 1, unit: 'pcs', price: 100000, refId: 'p2', fit: 'ok', source: 'resmi' }] }),
      ], createdBy: 'Sari', cancelled: false },
    { id: 'pkb2', number: 'PKB-0141', customerId: 'c2', vehicleId: 'v2', km: 52100, checkedInAt: hoursAgo(26), complaint: 'AC kurang dingin', note: 'Kunci cadangan diterima',
      custody: noCustody(), inspections: [{ id: 'i2', source: 'inspection', findings: 'Freon kurang, kompresor normal.', suspect: '', items: ['Isi freon AC'], mechanics: ['m3'], at: hoursAgo(24), by: 'Sari' }],
      jobs: [job('j3', 'Isi freon AC', 'in_progress', { mechanics: ['m3'], startedAt: hoursAgo(1), quoteNo: 'Q-0141', quoteChannel: 'WhatsApp', quoteAt: hoursAgo(20),
        lines: [{ id: 'l4', kind: 'service', label: 'Jasa AC', qty: 1, unit: 'paket', price: 250000, refId: 's3', fit: null, source: 'umum' }] })], createdBy: 'Sari', cancelled: false },
    { id: 'pkb3', number: 'PKB-0140', customerId: 'c3', vehicleId: 'v3', km: 101500, checkedInAt: hoursAgo(50), complaint: 'Ganti oli dan cek rem', note: '',
      custody: noCustody(), inspections: [], jobs: [job('j4', 'Ganti oli dan filter oli', 'awaiting_customer', { quoteNo: 'Q-0140', quoteChannel: 'WhatsApp', quoteAt: hoursAgo(30),
        lines: [{ id: 'l5', kind: 'service', label: 'Jasa Service', qty: 1, unit: 'paket', price: 150000, refId: 's1', fit: null, source: 'model' }] })], createdBy: 'Sari', cancelled: false },
    { id: 'pkb4', number: 'PKB-0143', customerId: 'c4', vehicleId: 'v4', km: null, checkedInAt: hoursAgo(0.4), complaint: 'Mesin kasar saat dingin', note: '',
      custody: noCustody(), inspections: [], jobs: [], createdBy: 'Sari', cancelled: false },
    { id: 'pkb5', number: 'PKB-0139', customerId: 'c1', vehicleId: 'v5', km: 45000, checkedInAt: hoursAgo(120), complaint: 'Servis rutin', note: '',
      custody: noCustody(), inspections: [], jobs: [job('j5', 'Servis rutin 45.000 KM', 'done', { mechanics: ['m1'], startedAt: hoursAgo(100), completedAt: hoursAgo(96), quoteNo: 'Q-0139', quoteAt: hoursAgo(110),
        lines: [{ id: 'l6', kind: 'service', label: 'Jasa Service', qty: 1, unit: 'paket', price: 300000, refId: 's1', fit: null, source: 'umum' }] })], createdBy: 'Sari', cancelled: false },
  ]
  // Permintaan harga dan barang non-stok yang menunggu Owner.
  pkbs[0]!.jobs[0]!.priceRequests.push({ id: 'pr1', serviceId: 's5', note: 'Pelanggan minta sekalian balancing', state: 'pending', price: null, reason: '', by: 'Sari', at: hoursAgo(1) })
  pkbs[0]!.jobs[0]!.nonStock.push({ id: 'ns1', label: 'Kanvas rem khusus', qty: 2, unit: 'set', proposed: 150000, price: null, state: 'proposed' })
  pkbs[0]!.jobs[0]!.nonStock.push({ id: 'ns2', label: 'Selang radiator', qty: 1, unit: 'pcs', proposed: null, price: null, state: 'proposed' })

  return {
    seq: 100,
    customers: [
      { id: 'c1', name: 'Budi Santoso', phone: '0812 3000 0011', wa: '0812 3000 0012', address: 'Jl. Melati 12, Bekasi', note: '', active: true },
      { id: 'c2', name: 'Rina Wijaya', phone: '0813 4000 0021', wa: '', address: 'Jl. Kenanga 7, Depok', note: 'Pelanggan lama', active: true },
      { id: 'c3', name: 'CV Maju Jaya', phone: '021 555 0101', wa: '0811 555 0102', address: 'Kawasan Industri Jababeka', note: 'Armada niaga', active: true },
      { id: 'c4', name: 'Andi Pratama', phone: '0856 7000 0031', wa: '0856 7000 0031', address: 'Jl. Mawar 3, Jakarta Timur', note: '', active: true },
    ],
    vehicles: [
      { id: 'v1', customerId: 'c1', plate: 'B 1234 XYZ', brand: 'Toyota', model: 'Avanza', config: '1.3 MT', year: 2019, color: 'Putih', vin: 'MHKA1BA1JKJ000123', engine: '1NRFE-0012345', verified: true, lastKm: 84200, active: true },
      { id: 'v2', customerId: 'c2', plate: 'B 2300 QA', brand: 'Kia', model: 'Rio', config: '1.4 AT', year: 2017, color: 'Merah', vin: 'KNADN512AH6123456', engine: 'G4FA-998877', verified: true, lastKm: 52100, active: true },
      { id: 'v3', customerId: 'c3', plate: 'B 9961 FU', brand: 'Daihatsu', model: 'GranMax', config: '1.5 MT Blind Van', year: 2021, color: 'Azul', vin: 'MHKV1BA2JMK000456', engine: '3SZ-VE-445566', verified: false, lastKm: 101500, active: true },
      { id: 'v4', customerId: 'c4', plate: 'B 4521 KJ', brand: 'Honda', model: 'Brio', config: 'RS CVT', year: 2020, color: 'Kuning', vin: '', engine: '', verified: false, lastKm: null, active: true },
      { id: 'v5', customerId: 'c1', plate: 'B 7788 RT', brand: 'Hyundai', model: 'Creta', config: '1.5 IVT', year: 2022, color: 'Hitam', vin: 'MALC381CALM000789', engine: 'G4LD-221133', verified: true, lastKm: 45000, active: true },
    ],
    mechanics: [
      { id: 'm1', name: 'Budi', phone: '0812 1000 0001', specialization: 'Mesin dan servis berkala', active: true },
      { id: 'm2', name: 'Andi', phone: '0812 1000 0002', specialization: 'Kaki-kaki dan rem', active: true },
      { id: 'm3', name: 'Rizky', phone: '0812 1000 0003', specialization: 'Kelistrikan dan AC', active: true },
    ],
    services: [
      { id: 's1', code: 'JS-001', name: 'Jasa Service', category: 'Servis berkala', desc: 'Servis berkala sesuai jarak tempuh', generalTariff: 350000, modelTariffs: [{ model: 'GranMax', price: 150000 }], active: true },
      { id: 's2', code: 'JS-002', name: 'Ganti kampas rem', category: 'Rem', desc: '', generalTariff: 200000, modelTariffs: [], active: true },
      { id: 's3', code: 'JS-003', name: 'Jasa AC', category: 'AC', desc: 'Isi freon dan cek kebocoran', generalTariff: 250000, modelTariffs: [], active: true },
      { id: 's4', code: 'JS-004', name: 'Spooring', category: 'Kaki-kaki', desc: '', generalTariff: 180000, modelTariffs: [{ model: 'Creta', price: 220000 }], active: true },
      { id: 's5', code: 'JS-005', name: 'Balancing', category: 'Kaki-kaki', desc: 'Tarif umum belum ditetapkan', generalTariff: null, modelTariffs: [], active: true },
      { id: 's6', code: 'JS-006', name: 'Tune up', category: 'Mesin', desc: '', generalTariff: 300000, modelTariffs: [], active: true },
    ],
    racks: [
      { id: 'r1', code: 'A2', name: 'Oli dan cairan', area: 'Gudang depan', fits: [], active: true },
      { id: 'r2', code: 'B1', name: 'Filter', area: 'Gudang depan', fits: ['Avanza', 'Brio'], active: true },
      { id: 'r3', code: 'C3', name: 'Rem', area: 'Gudang belakang', fits: ['Avanza', 'Rio'], active: true },
      { id: 'r4', code: 'D1', name: 'Kelistrikan', area: 'Gudang belakang', fits: [], active: true },
    ],
    suppliers: [
      { id: 'sp1', name: 'CV Sumber Oli', phone: '021 777 1001', address: 'Pulogadung, Jakarta', active: true },
      { id: 'sp2', name: 'Toko Mitra Part', phone: '0812 9000 0003', address: 'Glodok, Jakarta', active: true },
      { id: 'sp3', name: 'PT Rem Prima', phone: '021 888 2002', address: 'Cikarang', active: true },
    ],
    catalog: [
      { id: 'b1', name: 'Toyota', models: [{ id: 'mo1', name: 'Avanza', configs: ['1.3 MT', '1.5 AT'] }, { id: 'mo2', name: 'Innova', configs: ['2.0 MT'] }] },
      { id: 'b2', name: 'Daihatsu', models: [{ id: 'mo3', name: 'GranMax', configs: ['1.5 MT Blind Van', '1.5 MT Pickup'] }] },
      { id: 'b3', name: 'Honda', models: [{ id: 'mo4', name: 'Brio', configs: ['RS CVT', 'Satya MT'] }] },
      { id: 'b4', name: 'Hyundai', models: [{ id: 'mo5', name: 'Creta', configs: ['1.5 IVT'] }] },
      { id: 'b5', name: 'Kia', models: [{ id: 'mo6', name: 'Rio', configs: ['1.4 AT'] }] },
    ],
    parts: [
      { id: 'p1', sku: 'OLI-530', name: 'Oli mesin 5W-30', brand: 'Shell', partNo: '', category: 'Oli', unit: 'liter', rack: 'A2', supplier: 'CV Sumber Oli', price: 80000, cost: 62000, stock: 3, min: 12, universal: true, fits: [], status: 'active', active: true },
      { id: 'p2', sku: 'FLT-014', name: 'Filter oli Avanza', brand: 'Denso', partNo: '90915-YZZE1', category: 'Filter', unit: 'pcs', rack: 'B1', supplier: 'Toko Mitra Part', price: 100000, cost: 70000, stock: 24, min: 8, universal: false, fits: ['Avanza'], status: 'active', active: true },
      { id: 'p3', sku: 'BRK-221', name: 'Kampas rem depan', brand: 'Bendix', partNo: '04465-BZ010', category: 'Rem', unit: 'set', rack: 'C3', supplier: 'PT Rem Prima', price: 280000, cost: 210000, stock: 6, min: 4, universal: false, fits: ['Avanza', 'Rio'], status: 'active', active: true },
      { id: 'p4', sku: 'BAT-045', name: 'Aki 45Ah', brand: 'GS', partNo: '', category: 'Kelistrikan', unit: 'pcs', rack: 'D1', supplier: 'Toko Mitra Part', price: 950000, cost: 780000, stock: 0, min: 2, universal: false, fits: ['Brio', 'Avanza'], status: 'active', active: true },
      { id: 'p5', sku: 'WPR-018', name: 'Wiper 18 inci', brand: 'Bosch', partNo: '', category: 'Aksesori', unit: 'pcs', rack: 'D1', supplier: 'Toko Mitra Part', price: 60000, cost: 38000, stock: 15, min: 6, universal: true, fits: [], status: 'active', active: true },
      { id: 'p6', sku: 'LMP-H4', name: 'Lampu H4', brand: 'Philips', partNo: '', category: 'Kelistrikan', unit: 'pcs', rack: 'D1', supplier: 'Toko Mitra Part', price: 55000, cost: 36000, stock: 20, min: 6, universal: true, fits: [], status: 'active', active: true },
      { id: 'p7', sku: 'CLN-001', name: 'Coolant hijau 1 L', brand: 'Prestone', partNo: '', category: 'Cairan', unit: 'liter', rack: 'A2', supplier: 'CV Sumber Oli', price: 45000, cost: 30000, stock: 18, min: 8, universal: false, fits: [], status: 'active', active: true },
      { id: 'p8', sku: 'FLT-022', name: 'Filter udara Brio', brand: 'Sakura', partNo: '17220-RB0', category: 'Filter', unit: 'pcs', rack: 'B1', supplier: 'Toko Mitra Part', price: 120000, cost: 85000, stock: 5, min: 4, universal: false, fits: ['Brio'], status: 'active', active: true },
      { id: 'p9', sku: 'SPK-110', name: 'Busi iridium', brand: 'NGK', partNo: 'ILKAR7B11', category: 'Mesin', unit: 'pcs', rack: 'D1', supplier: 'Toko Mitra Part', price: 95000, cost: 70000, stock: 32, min: 12, universal: false, fits: ['Avanza', 'Creta'], status: 'pending', active: false },
    ],
    pkbs,
    procurements: [
      { id: 'pr-1', number: 'PR-0031', type: 'request', pkbId: null, reason: 'Stok oli menipis', lines: [{ id: 'pl1', partId: 'p1', qty: 24 }, { id: 'pl2', partId: 'p7', qty: 12 }],
        estimate: 1850000, supplier: 'CV Sumber Oli', limit: null, status: 'pending', decisionNote: '', by: 'Sari', at: hoursAgo(6), purchase: null, receipt: null },
      { id: 'pr-2', number: 'PR-0030', type: 'direct', pkbId: 'pkb2', reason: 'Freon R134a untuk PKB-0141', lines: [{ id: 'pl3', partId: 'p7', qty: 1 }],
        estimate: 120000, supplier: 'Toko Mitra Part', limit: 150000, status: 'approved', decisionNote: 'Boleh', by: 'Sari', at: hoursAgo(28), purchase: null, receipt: null },
    ],
    movements: [
      { id: 'mv1', partId: 'p1', kind: 'out_service', qty: -4, before: 7, after: 3, ref: 'PKB-0139', at: hoursAgo(96) },
      { id: 'mv2', partId: 'p1', kind: 'in_purchase', qty: 7, before: 0, after: 7, ref: 'PB-0028', at: hoursAgo(200) },
    ],
  }
}
