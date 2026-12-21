// Terbilang Rupiah untuk kwitansi dan nota. Murni, tanpa dependensi, agar dapat diuji unit.
const ones = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']

function words(value: bigint): string {
  if (value < 12n) return ones[Number(value)]!
  if (value < 20n) return `${words(value - 10n)} belas`
  if (value < 100n) return `${words(value / 10n)} puluh ${words(value % 10n)}`
  if (value < 200n) return `seratus ${words(value - 100n)}`
  if (value < 1000n) return `${words(value / 100n)} ratus ${words(value % 100n)}`
  if (value < 2000n) return `seribu ${words(value - 1000n)}`
  const scales: [bigint, string][] = [[1_000_000_000_000n, 'triliun'], [1_000_000_000n, 'miliar'], [1_000_000n, 'juta'], [1000n, 'ribu']]
  for (const [unit, name] of scales) {
    if (value >= unit) return `${words(value / unit)} ${name} ${words(value % unit)}`
  }
  return ''
}

/** Terbilang Rupiah, mis. 1.250.500 → "Satu juta dua ratus lima puluh ribu lima ratus rupiah". Sen dibulatkan ke bawah. */
export function terbilang(cents: bigint) {
  const rupiah = (cents < 0n ? -cents : cents) / 100n
  const text = rupiah === 0n ? 'nol' : words(rupiah).replace(/\s+/g, ' ').trim()
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} rupiah`
}
