import type { WorkshopPlan } from './workshopPlanApi.ts'

type SheetRecord = { id: string; source: string; occurredAt: string; mechanics: readonly { name: string }[]; photos: readonly string[] }
type SheetPkb = { number: string; customer: string | null; plate: string | null; vehicle: string | null; customerPhone: string | null; odometerKm: number | null }

export function kilometerText(value: number | null) { return value === null ? 'Belum tercatat' : `${value.toLocaleString('id-ID')} km` }

function quantity(value: string) {
  const [whole, fraction = ''] = value.split('.')
  const rest = fraction.replace(/0+$/, '')
  return rest ? `${whole},${rest}` : whole
}

/**
 * Isi PDF Hasil Pemeriksaan: semua rekomendasi dari hasil pengecekan mekanik (bukan permintaan langsung), tanpa harga.
 * Komponen di luar Master Sparepart tetap dicetak dengan namanya.
 */
export function inspectionSheet(pkb: SheetPkb, plans: readonly WorkshopPlan[], records: readonly SheetRecord[]) {
  const inspected = plans.filter(({ source }) => source === 'inspection')
  const ids = new Set(inspected.map(({ recordId }) => recordId))
  const used = records.filter(({ id, source }) => ids.has(id) && source === 'inspection')
  const mechanics = [...new Set(used.flatMap(({ mechanics: list }) => list.map(({ name }) => name)))]
  const summaries = [...new Set(inspected.flatMap(({ summary }) => summary ? [summary] : []))]
  const dates = inspected.map(({ recordedAt }) => recordedAt).sort()
  return {
    number: pkb.number, customer: pkb.customer, plate: pkb.plate, vehicle: pkb.vehicle,
    phone: pkb.customerPhone, odometerKm: pkb.odometerKm,
    inspectedAt: dates.at(-1) ?? null, mechanics, summary: summaries.join('\n\n') || null,
    groups: inspected.map((plan) => ({
      service: plan.service.name, finding: plan.finding ?? '',
      parts: plan.parts.map((part) => ({ name: part.name, code: part.sku ?? '-',
        qty: [quantity(part.qty), part.unit].filter(Boolean).join(' ') })),
    })),
    photoIds: used.flatMap(({ photos }) => photos),
  }
}

export type InspectionSheet = ReturnType<typeof inspectionSheet>
