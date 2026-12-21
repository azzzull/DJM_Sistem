import { formatRupiahCents } from '../../shared/rupiah'
import { toCents } from '../pkb/discountMath'

/** Nominal teks API (boleh bertanda minus) → sen. */
export function signedCents(value: string) {
  return value.startsWith('-') ? -toCents(value.slice(1)) : toCents(value)
}

export function money(value: string) {
  return formatRupiahCents(signedCents(value))
}
