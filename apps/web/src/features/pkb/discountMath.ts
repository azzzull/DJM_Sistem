/**
 * Hitungan diskon penawaran dan tagihan aktual (048). Murni, tanpa jaringan; server tetap menghitung ulang dan memvalidasi.
 * Nominal disimpan sebagai sen (bigint) agar tidak ada galat pecahan.
 */
export type DiscountKind = 'none' | 'percent' | 'amount'

/** "150000.5" / "150000.50" / "1.000" → sen. Digit ketiga desimal diabaikan (nominal uang selalu 2 desimal). */
export function toCents(value: string): bigint {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(value.trim())
  if (!match) return 0n
  return BigInt(match[1]!) * 100n + BigInt(((match[2] ?? '') + '00').slice(0, 2))
}

/** Sen → teks API tanpa pemisah ribuan, mis. 1234550n → "12345.50". */
export function centsValue(cents: bigint): string {
  const whole = cents / 100n
  const fraction = cents % 100n
  return `${whole}.${fraction.toString().padStart(2, '0')}`
}

/** Persen (maks. 2 desimal) dibulatkan setengah ke atas seperti `round(numeric, 2)` di PostgreSQL. */
export function percentOf(base: bigint, percent: string): bigint | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(percent.trim())
  if (!match) return null
  const hundredths = BigInt(match[1]!) * 100n + BigInt(((match[2] ?? '') + '00').slice(0, 2))
  if (hundredths > 10000n) return null
  return (base * hundredths + 5000n) / 10000n
}

export type DiscountLine = { id: string; amount: bigint }
export type DiscountResult = {
  lineTotal: bigint; order: bigint; grand: bigint
  /** Pesan kesalahan pertama, atau null bila valid. */
  error: string | null
  invalidLines: string[]
}

/**
 * Diskon item lebih dulu, lalu diskon total (persen/nominal) dari sisa setelah diskon item.
 * Sama dengan `djm_decide_pkb_quote_review` dan `djm_decide_pkb_final_bill` di 048.
 */
export function computeDiscount(subtotal: bigint, lines: readonly DiscountLine[], lineValues: Readonly<Record<string, string>>,
  kind: DiscountKind, value: string): DiscountResult {
  const invalidLines: string[] = []
  let lineTotal = 0n
  for (const line of lines) {
    const raw = (lineValues[line.id] ?? '').trim()
    if (!raw) continue
    if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(raw)) { invalidLines.push(line.id); continue }
    const cents = toCents(raw)
    if (cents > line.amount) invalidLines.push(line.id)
    else lineTotal += cents
  }
  const base = subtotal - lineTotal
  let order = 0n
  let error: string | null = invalidLines.length ? 'Diskon item tidak boleh melebihi nilai item.' : null
  if (kind !== 'none') {
    const raw = value.trim()
    if (!raw) error ??= kind === 'percent' ? 'Isi persentase diskon.' : 'Isi nominal diskon.'
    else if (kind === 'percent') {
      const computed = percentOf(base, raw)
      if (computed === null) error ??= 'Persentase diskon 0–100 dengan maksimal 2 desimal.'
      else order = computed
    } else if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(raw)) error ??= 'Nominal diskon tidak valid.'
    else {
      order = toCents(raw)
      if (order > base) error ??= 'Diskon total melebihi sisa setelah diskon item.'
    }
  }
  if (error) order = 0n
  return { lineTotal, order, grand: subtotal - lineTotal - order, error, invalidLines }
}

export type LaborKind = 'none' | 'flat' | 'percent' | 'amount'

/**
 * Harga borongan atau potongan atas total jasa, dibagi ke setiap baris jasa menurut nilainya sebagai diskon item.
 * Dibagi dalam rupiah utuh bila semua nilainya utuh; pembulatan kumulatif menjaga jumlahnya tepat dan tidak melebihi nilai baris.
 */
export function spreadLabor(lines: readonly DiscountLine[], kind: LaborKind, value: string): { values: Record<string, string>; error: string | null } {
  const total = lines.reduce((sum, line) => sum + line.amount, 0n)
  const raw = value.trim()
  if (kind === 'none' || total === 0n) return { values: {}, error: null }
  const fail = (error: string) => ({ values: {}, error })
  let cut: bigint | null
  if (kind === 'percent') {
    cut = percentOf(total, raw)
    if (cut === null) return fail(raw ? 'Persentase potongan jasa 0–100 dengan maksimal 2 desimal.' : 'Isi persentase potongan jasa.')
  } else {
    if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(raw)) return fail(kind === 'flat' ? 'Isi harga borongan jasa.' : 'Isi nominal potongan jasa.')
    const cents = toCents(raw)
    if (cents > total) return fail(kind === 'flat' ? 'Harga borongan tidak boleh melebihi total harga jasa.' : 'Potongan melebihi total harga jasa.')
    cut = kind === 'flat' ? total - cents : cents
  }
  const unit = [cut, ...lines.map((line) => line.amount)].every((cents) => cents % 100n === 0n) ? 100n : 1n
  const values: Record<string, string> = {}
  let seen = 0n
  let given = 0n
  for (const line of lines) {
    seen += line.amount
    const until = (cut / unit) * seen / total * unit
    values[line.id] = centsValue(until - given)
    given = until
  }
  return { values, error: null }
}

/** Daftar untuk RPC: hanya baris dengan diskon > 0. */
export function lineDiscountPayload(lines: readonly DiscountLine[], lineValues: Readonly<Record<string, string>>) {
  return lines.flatMap(({ id }) => {
    const raw = (lineValues[id] ?? '').trim()
    return raw && toCents(raw) > 0n ? [{ line_id: id, amount: centsValue(toCents(raw)) }] : []
  })
}
