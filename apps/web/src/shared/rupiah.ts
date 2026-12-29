export const rupiahPrefix = 'Rp.'

const rupiahNumber = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const groupedWhole = '(?:[0-9]{1,3}(?:\\.[0-9]{3}){1,4}|[0-9](?:\\.[0-9]{3}){5})'
const commaGroupedWhole = groupedWhole.replaceAll('\\.', ',')
const prefix = /^[Rr][Pp]\.?\s*/
const grouping = new RegExp(`^${groupedWhole}$`)
const commaGrouping = new RegExp(`^${commaGroupedWhole}(?:\\.[0-9]{1,2})?$`)

export const rupiahInputPattern = `(?:[Rr][Pp]\\.?\\s*)?(?:[0-9]{1,16}(?:[.,][0-9]{1,2})?|${groupedWhole}(?:,[0-9]{1,2})?|${commaGroupedWhole}(?:\\.[0-9]{1,2})?)`
const validInput = new RegExp(`^${rupiahInputPattern}$`)
export const rupiahDraftPattern = /^(?:[0-9]{1,16}(?:\.[0-9]{0,2})?)?$/

export function formatRupiah(value: number | bigint) {
  return `${value < 0 ? '-' : ''}${rupiahPrefix} ${rupiahNumber.format(value < 0 ? -value : value)}`
}

export function parseRupiahInput(value: string): string | null {
  const input = value.trim()
  if (!validInput.test(input)) return null
  const number = input.replace(prefix, '')
  if (commaGrouping.test(number)) return number.replaceAll(',', '')
  if (number.includes(',')) return number.replaceAll('.', '').replace(',', '.')
  return grouping.test(number) ? number.replaceAll('.', '') : number
}

export function rupiahInputCents(value: string): bigint | null {
  const canonical = parseRupiahInput(value)
  if (canonical === null) return null
  const [whole = '0', fraction = ''] = canonical.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function formatUnsignedCents(value: bigint) {
  const fraction = (value % 100n).toString().padStart(2, '0').replace(/0+$/, '')
  return `${rupiahNumber.format(value / 100n)}${fraction ? `,${fraction}` : ''}`
}

export function formatRupiahCents(value: bigint) {
  return `${value < 0n ? '-' : ''}${rupiahPrefix} ${formatUnsignedCents(value < 0n ? -value : value)}`
}

/** Harga jual terendah barang non-stok dalam sen: modal x 1,2, dibulatkan ke atas. Null bila modal kosong atau bukan angka. */
export function minimumSellingCents(cost: string | null | undefined) {
  const cents = cost ? rupiahInputCents(cost) : null
  return cents === null ? null : (cents * 6n + 4n) / 5n
}

export function formatRupiahInput(value: string) {
  const amount = rupiahInputCents(value)
  return amount === null ? value : formatUnsignedCents(amount)
}

export function formatRupiahDraft(value: string) {
  const [whole = '', fraction] = value.split('.')
  return whole.replace(/\B(?=(?:[0-9]{3})+$)/g, '.') + (fraction === undefined ? '' : ',' + fraction)
}
