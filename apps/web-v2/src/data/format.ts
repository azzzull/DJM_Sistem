export function rupiah(value: number | null | undefined) {
  if (value === null || value === undefined) return '—'
  const sign = value < 0 ? '-' : ''
  return `${sign}Rp. ${Math.abs(Math.round(value)).toLocaleString('id-ID')}`
}
const zone = 'Asia/Jakarta'
export function dateTime(iso: string | null | undefined) {
  if (!iso) return '—'
  const d = new Date(iso)
  const date = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone }).format(d)
  const time = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone }).format(d).replace(':', '.')
  return `${date}, ${time} WIB`
}
export function shortDate(iso: string) {
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: zone }).format(new Date(iso))
}
/** Nilai untuk input datetime-local dalam WIB. */
export function toLocalInput(iso: string | Date) {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  return p.replace(' ', 'T')
}
export function fromLocalInput(value: string) {
  return value ? new Date(`${value}:00+07:00`).toISOString() : null
}
export function parseMoney(text: string) {
  const digits = text.replace(/[^\d]/g, '')
  return digits ? Number(digits) : null
}
