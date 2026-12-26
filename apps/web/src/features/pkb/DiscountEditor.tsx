import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { formatRupiahCents } from '../../shared/rupiah'
import { FormField, Input } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { centsValue, computeDiscount, lineDiscountPayload, toCents } from './discountMath'
import type { DiscountKind, DiscountLine } from './discountMath'

export type EditorLine = DiscountLine & { label: string; detail?: string }

/** State diskon Owner: diskon per item (opsional) dan diskon total. Dipakai ACC penawaran dan ACC tagihan aktual. */
export function useDiscountDraft(subtotal: bigint, lines: readonly EditorLine[], initial?: {
  lines?: Readonly<Record<string, bigint>>; kind?: DiscountKind; value?: string
}) {
  const [lineValues, setLineValues] = useState<Record<string, string>>(() => Object.fromEntries(
    Object.entries(initial?.lines ?? {}).filter(([, cents]) => cents > 0n).map(([id, cents]) => [id, centsValue(cents)])))
  const [kind, setKind] = useState<DiscountKind>(initial?.kind ?? 'none')
  const [value, setValue] = useState(initial?.value ?? '')
  const result = computeDiscount(subtotal, lines, lineValues, kind, kind === 'percent' ? value.replace(',', '.') : value)
  const lineCents = (id: string) => result.invalidLines.includes(id) ? 0n : toCents(lineValues[id] ?? '')
  return {
    lineCents, lineValues, kind, value, result, subtotal,
    setLine: (id: string, next: string) => setLineValues((current) => ({ ...current, [id]: next })),
    setKind: (next: DiscountKind) => { setKind(next); setValue('') },
    setValue,
    payload: () => ({
      lineDiscounts: lineDiscountPayload(lines, lineValues),
      discountType: kind === 'none' ? null : kind,
      discountValue: kind === 'none' ? null : kind === 'amount' ? centsValue(result.order) : value.trim().replace(',', '.'),
    }),
  }
}
export type DiscountDraft = ReturnType<typeof useDiscountDraft>

/** Subtotal → diskon → total di kaki bon. `draft` = diskon yang sedang diisi Owner, sehingga total ikut berubah. */
export function BillTotals({ subtotal, lineDiscount = 0n, orderDiscount = 0n, orderLabel = '', total = 'Total', draft }: {
  subtotal: bigint; lineDiscount?: bigint; orderDiscount?: bigint; orderLabel?: string; total?: string; draft?: DiscountDraft
}) {
  const item = lineDiscount + (draft?.result.lineTotal ?? 0n)
  const order = orderDiscount + (draft?.result.order ?? 0n)
  const label = draft?.kind === 'percent' && draft.result.order > 0n && !orderDiscount ? ` ${draft.value.trim().replace('.', ',')}%` : orderLabel
  return <dl className="qs-totals" {...(draft && { role: 'status', 'aria-label': 'Ringkasan diskon' })}>
    <div><dt>Subtotal</dt><dd>{formatRupiahCents(subtotal)}</dd></div>
    {item > 0n && <div><dt>Diskon item</dt><dd>− {formatRupiahCents(item)}</dd></div>}
    {order > 0n && <div><dt>Diskon{label}</dt><dd>− {formatRupiahCents(order)}</dd></div>}
    <div className="qs-grand"><dt>{total}</dt><dd>{formatRupiahCents(subtotal - item - order)}</dd></div>
  </dl>
}

export function DiscountFields({ draft, lines, name, lineDiscounts = true }: {
  draft: DiscountDraft; lines: readonly EditorLine[]; name: string; lineDiscounts?: boolean
}) {
  const { result } = draft
  const hasLineDiscount = result.lineTotal > 0n || result.invalidLines.length > 0
  return <div className="grid min-w-0 gap-3">
    {lineDiscounts && lines.length > 0 && <details className="discount-lines" open={hasLineDiscount || undefined}>
      <summary className="min-h-11 cursor-pointer text-sm font-semibold">
        <span>Diskon per item{result.lineTotal > 0n ? ` · ${formatRupiahCents(result.lineTotal)}` : ''}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <ul className="grid min-w-0 gap-2" aria-label="Diskon per item">
        {lines.map((line) => <li key={line.id} className="discount-line">
          <span className="min-w-0 wrap-anywhere text-sm">{line.label}
            <span className="field-hint block">{line.detail ? line.detail + ' · ' : ''}{formatRupiahCents(line.amount)}</span></span>
          <FormField labelHidden label={`Diskon ${line.label}`} error={result.invalidLines.includes(line.id) ? 'Melebihi nilai item.' : undefined}>
            {(props) => <RupiahInput {...props} value={draft.lineValues[line.id] ?? ''} onValueChange={(next) => draft.setLine(line.id, next)} />}
          </FormField>
        </li>)}
      </ul>
    </details>}
    <fieldset className="qs-discount">
      <legend className="mb-2 text-sm font-semibold">{lineDiscounts ? 'Diskon total (setelah diskon item)' : 'Diskon total'}</legend>
      <div role="radiogroup" aria-label="Jenis diskon" className="flex flex-wrap gap-2">
        {([['none', 'Tanpa diskon'], ['percent', 'Persen (%)'], ['amount', 'Nominal (Rp)']] as const).map(([id, label]) =>
          <label key={id} className="qs-radio"><input type="radio" name={name} checked={draft.kind === id}
            onChange={() => draft.setKind(id)} />{label}</label>)}
      </div>
      {draft.kind === 'percent' && <FormField label="Persentase diskon">{(props) =>
        <Input {...props} inputMode="decimal" value={draft.value} onChange={(event) => draft.setValue(event.target.value)} />}</FormField>}
      {draft.kind === 'amount' && <FormField label="Nominal diskon">{(props) =>
        <RupiahInput {...props} value={draft.value} onValueChange={draft.setValue} />}</FormField>}
    </fieldset>
  </div>
}
