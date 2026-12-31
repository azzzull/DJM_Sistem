import type { Letterhead } from '../settings/workshopSettings'
import { formatRupiahCents } from '../../shared/rupiah'
import { letterAddress, letterWorkshop } from '../pkb/overnightLetter'
import type { CashierDocument } from './cashierDocument'
import { terbilang } from './terbilang'

type SheetProps = { doc: CashierDocument; head: Letterhead }

function Row({ label, value, kind }: { label: string; value: bigint | null; kind?: 'total' | 'grand' | 'payment' }) {
  return <p className="print-row" data-kind={kind}><span>{label}</span><span>{value !== null && formatRupiahCents(value)}</span></p>
}

function Info({ doc }: { doc: CashierDocument }) {
  const rows = (items: [string, string][]) => <dl>{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>: {value}</dd></div>)}</dl>
  return <div className="print-info">{rows(doc.info.left)}{rows(doc.info.right)}{doc.complaint && rows([['Keluhan', doc.complaint]])}</div>
}

function Costs({ doc }: { doc: CashierDocument }) {
  return <>
    {doc.totals.map(([label, value]) => <Row key={label} label={label} value={value} />)}
    <Row label={doc.grandLabel} value={doc.grand} kind="grand" />
    {doc.payments.map(([label, value], index) => <Row key={index} label={label} value={value} kind="payment" />)}
  </>
}

function Closing({ doc, head }: SheetProps) {
  return <>
    <p>Terbilang: {terbilang(doc.grand)}</p>
    <div className="print-notes">
      {doc.payTo && head.paymentInfo && <p className="print-lines">Pembayaran transfer ke:{'\n'}{head.paymentInfo}</p>}
      <p>{doc.note}</p>
    </div>
    <footer>{doc.signatures.map((label) => <p key={label}>{label}</p>)}</footer>
  </>
}

type Group = CashierDocument['groups'][number]
const Lines = ({ group }: { group: Group }) => group.lines.map((line, index) => <div key={index} className="print-line">
  <Row label={line.label} value={line.amount} />
  {line.detail && <p>{line.detail}</p>}
  {line.discount > 0n && <p>Diskon item {formatRupiahCents(-line.discount)}</p>}
</div>)

/** Lembar A4 berlogo untuk HVS, sama seperti PDF. */
function DesignSheet({ doc, head }: SheetProps) {
  return <article className="print-sheet print-design">
    <header><img src="/djm-logo-official-reference.jpg" alt="" /><strong>{letterWorkshop}</strong><p>{letterAddress}</p>{head.contact && <p>{head.contact}</p>}</header>
    <h1>{doc.title}</h1>
    <Info doc={doc} />
    {doc.groups.map((group) => <section key={group.title}>
      <h2><span>{group.title}</span><span>Jumlah</span></h2>
      <Lines group={group} />
      {group.total !== null && <Row label={`Total ${group.title.toLowerCase()}`} value={group.total} kind="total" />}
    </section>)}
    <section><Costs doc={doc} /></section>
    <Closing doc={doc} head={head} />
  </article>
}

/** Susunan kwitansi rangkap bengkel: uraian pekerjaan dan biaya di atas, lampiran sparepart di bawah. Hitam-putih, lebarnya mengikuti kertas printer. */
function PlainSheet({ doc, head }: SheetProps) {
  const services = doc.groups.find((group) => group.title === 'Jasa')
  const parts = doc.groups.find((group) => group.title === 'Sparepart')
  const attachment = parts && <section className="print-parts">
    <h2>{services ? 'LAMPIRAN SPAREPART' : 'SPAREPART'}</h2>
    <p className="print-part print-part-head"><span>No.</span><span>Nama</span><span>Jumlah</span><span>Harga satuan</span><span>Total</span></p>
    {parts.lines.map((line, index) => <p key={index} className="print-part">
      <span>{index + 1}</span><span>{line.label}{line.discount > 0n && ` (diskon ${formatRupiahCents(line.discount)})`}</span>
      <span>{line.unit?.[0]}</span><span>{line.unit?.[1]}</span><span>{line.amount !== null && formatRupiahCents(line.amount)}</span></p>)}
    {parts.total !== null && <Row label="Total sparepart" value={parts.total} kind="total" />}
  </section>
  return <article className="print-sheet print-plain">
    <header><strong>{letterWorkshop}</strong><p>{letterAddress}</p>{head.contact && <p>{head.contact}</p>}</header>
    <h1>{doc.title}</h1>
    <Info doc={doc} />
    {!services && attachment}
    <div className="print-body">
      {services && <section><h2>Uraian Pekerjaan</h2><Lines group={services} /></section>}
      <section><h2>Uraian Biaya</h2>
        {doc.groups.map((group) => group.total !== null && <Row key={group.title} label={group.title} value={group.total} />)}
        <Costs doc={doc} />
      </section>
    </div>
    <Closing doc={doc} head={head} />
    {services && attachment}
  </article>
}

export function PrintSheet({ design, ...props }: SheetProps & { design: boolean }) {
  return design ? <DesignSheet {...props} /> : <PlainSheet {...props} />
}
