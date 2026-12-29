import { Banknote, Landmark, QrCode, Wallet } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { formatRupiahCents, rupiahInputCents } from '../../shared/rupiah'
import { Button, FormField, Input } from '../../shared/ui/primitives'
import { RupiahInput } from '../../shared/ui/RupiahInput'
import { centsValue } from '../pkb/discountMath'
import type { PaymentMethod } from './cashierApi'

export type CheckoutPayment = { method: PaymentMethod; amount: bigint; tendered: bigint | null; reference: string | null; note: string | null }

const methods: { value: PaymentMethod; label: string; icon: typeof Banknote }[] = [
  { value: 'cash', label: 'Tunai', icon: Banknote }, { value: 'transfer', label: 'Transfer', icon: Landmark },
  { value: 'qris', label: 'QRIS', icon: QrCode }, { value: 'other', label: 'Lainnya', icon: Wallet },
]

/** Nominal cepat untuk uang tunai: uang pas lalu pembulatan ke pecahan yang lazim diterima kasir. */
export function quickCash(due: bigint) {
  const result: bigint[] = [due]
  for (const step of [10_000_00n, 50_000_00n, 100_000_00n]) {
    const rounded = ((due + step - 1n) / step) * step
    if (rounded > due && !result.includes(rounded)) result.push(rounded)
  }
  return result.slice(0, 4)
}

/**
 * Panel pembayaran kasir. `due` null = tagihan belum di-ACC (pembayaran dicatat sebagai uang muka).
 * `requireFull` untuk nota langsung yang wajib lunas sekali bayar.
 * `locked` saat hasil simpan belum pasti: isian tidak berubah agar Bayar mengulang permintaan yang sama.
 */
export function CheckoutPanel({ due, requireFull = false, withNote = false, pending, locked = false, error, onPay, onChange, footer }: {
  due: bigint | null; requireFull?: boolean; withNote?: boolean; pending: boolean; locked?: boolean; error: string
  onPay: (payment: CheckoutPayment) => void; onChange?: () => void; footer?: ReactNode
}) {
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [tendered, setTendered] = useState(due !== null && due > 0n ? centsValue(due) : '')
  const [nominal, setNominal] = useState(due !== null && due > 0n ? centsValue(due) : '')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [local, setLocal] = useState('')
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setLocal(''); onChange?.() }
  const cash = method === 'cash'
  const received = rupiahInputCents(cash ? tendered : requireFull ? centsValue(due ?? 0n) : nominal)
  const amount = received === null ? null : due !== null && received > due ? due : received
  const change = cash && received !== null && due !== null && received > due ? received - due : 0n
  const partial = amount !== null && due !== null && amount < due

  function submit() {
    if (received === null || received <= 0n) { setLocal(cash ? 'Isi uang yang diterima.' : 'Isi nominal pembayaran.'); return }
    if (requireFull && partial) { setLocal('Uang diterima kurang dari total. Nota harus lunas sekali bayar.'); return }
    if (!cash && due !== null && received > due) { setLocal(`Nominal melebihi sisa tagihan ${formatRupiahCents(due)}.`); return }
    onPay({ method, amount: amount!, tendered: cash ? received : null, reference: cash ? null : reference.trim() || null, note: note.trim() || null })
  }

  return <section className="checkout-panel" aria-label="Pembayaran">
    <div className="checkout-due">
      <span>{due === null ? 'Uang muka' : requireFull ? 'Total bayar' : 'Sisa tagihan'}</span>
      <strong>{due === null ? 'Tagihan menunggu ACC' : formatRupiahCents(due)}</strong>
    </div>
    <fieldset disabled={pending || locked} className="checkout-fields">
      <legend className="sr-only">Rincian pembayaran</legend>
      <div className="checkout-methods" role="radiogroup" aria-label="Metode pembayaran">
        {methods.map(({ value, label, icon: Icon }) => <label key={value} className="checkout-method">
          <input type="radio" name="checkout-method" className="sr-only" checked={method === value}
            onChange={() => edit(setMethod)(value)} />
          <Icon size={20} aria-hidden="true" /><span>{label}</span>
        </label>)}
      </div>
      {cash ? <>
        <FormField label="Uang diterima">{(props) => <RupiahInput {...props} value={tendered} onValueChange={edit(setTendered)} />}</FormField>
        {due !== null && due > 0n && <div className="checkout-quick" role="group" aria-label="Nominal cepat">
          {quickCash(due).map((value, index) => <button key={String(value)} type="button" className="checkout-chip"
            aria-pressed={rupiahInputCents(tendered) === value} onClick={() => edit(setTendered)(centsValue(value))}>
            {index === 0 ? 'Uang pas' : formatRupiahCents(value)}</button>)}
        </div>}
      </> : <>
        {!requireFull && <FormField label="Nominal">{(props) => <RupiahInput {...props} value={nominal} onValueChange={edit(setNominal)} />}</FormField>}
        <FormField label="Referensi" hint="Nomor transaksi atau nama bank (opsional).">{(props) =>
          <Input {...props} value={reference} maxLength={80} onChange={(event) => edit(setReference)(event.target.value)} />}</FormField>
      </>}
      {withNote && <FormField label="Catatan" hint={due === null ? 'Misalnya: DP sudah dikonfirmasi Owner lewat telepon.' : undefined}>{(props) =>
        <Input {...props} value={note} maxLength={500} onChange={(event) => edit(setNote)(event.target.value)} />}</FormField>}
    </fieldset>
    <dl className="checkout-result" aria-live="polite">
      {amount !== null && amount > 0n && <div><dt>Dicatat</dt><dd>{formatRupiahCents(amount)}</dd></div>}
      {change > 0n && <div className="checkout-change"><dt>Kembalian</dt><dd>{formatRupiahCents(change)}</dd></div>}
      {partial && !requireFull && <div><dt>Sisa setelah bayar</dt><dd>{formatRupiahCents(due! - amount!)}</dd></div>}
    </dl>
    {partial && !requireFull && <p className="field-hint">Dicatat sebagai pembayaran sebagian. Kwitansi terbit setelah lunas.</p>}
    {(local || error) && <p role="alert" className="field-error wrap-anywhere">{local || error}</p>}
    <Button className="checkout-pay" disabled={pending} onClick={submit}>
      {pending ? 'Menyimpan…' : amount !== null && amount > 0n ? `Bayar ${formatRupiahCents(amount)}` : 'Bayar'}
    </Button>
    {footer}
  </section>
}
