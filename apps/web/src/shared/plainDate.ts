/** Tanggal kalender `YYYY-MM-DD` → "25 Desember 2026" tanpa pergeseran zona waktu. */
export function formatPlainDate(value: string, month: 'long' | 'short' = 'long', year = true) {
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month, ...(year && { year: 'numeric' }), timeZone: 'UTC' })
    .format(new Date(`${value}T00:00:00Z`))
}
