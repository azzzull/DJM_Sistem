import type { Letterhead } from '../settings/workshopSettings'
import { formatRupiahCents } from '../../shared/rupiah'
import { letterAddress, letterWorkshop } from '../pkb/overnightLetter'
import type { CashierDocument } from './cashierDocument'
import { terbilang } from './terbilang'

export function PrintHeader({ head }: { head: Letterhead }) {
  return <header><strong>{letterWorkshop}</strong><p>{letterAddress}</p>{head.contact && <p>{head.contact}</p>}</header>
}

/** Lembar hitam-putih tanpa ukuran kertas tetap: lebarnya mengikuti kertas yang dipilih di printer (dot matrix rangkap, struk, atau A4). */
export function PrintSheet({ doc, head }: { doc: CashierDocument; head: Letterhead }) {
  const row = (label: string, value: string, key: string = label, strong = false) => <p key={key} className="print-row" data-strong={strong || undefined}><span>{label}</span><span>{value}</span></p>
  return <article className="print-sheet">
    <PrintHeader head={head} />
    <h1>{doc.title}</h1>
    <dl>{doc.info.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>: {value}</dd></div>)}</dl>
    {doc.groups.map((group) => <section key={group.title}>
      <h2>{group.title}</h2>
      {group.lines.map((line, index) => <div key={index} className="print-line">
        {row(line.label, line.amount === null ? '' : formatRupiahCents(line.amount))}
        {line.detail && <p>{line.detail}</p>}
        {line.discount > 0n && <p>Diskon item {formatRupiahCents(-line.discount)}</p>}
      </div>)}
      {group.total !== null && row(`Total ${group.title.toLowerCase()}`, formatRupiahCents(group.total), 'total', true)}
    </section>)}
    <section>
      {doc.totals.map(([label, value]) => row(label, formatRupiahCents(value)))}
      {row(doc.grandLabel, formatRupiahCents(doc.grand), 'grand', true)}
      {doc.payments.map(([label, value], index) => row(label, formatRupiahCents(value), `bayar-${index}`))}
    </section>
    <p>Terbilang: {terbilang(doc.grand)}</p>
    {doc.payTo && head.paymentInfo && <p className="print-lines">Pembayaran transfer ke:{'\n'}{head.paymentInfo}</p>}
    <p>{doc.note}</p>
    <footer>{doc.signatures.map((label) => <p key={label}>{label}</p>)}</footer>
  </article>
}
