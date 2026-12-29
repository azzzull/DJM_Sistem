import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { useCallback, useState } from 'react'
import { formatRupiahCents } from '../../shared/rupiah'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ButtonLink, Card, FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { jakartaDate, materialPurchasePath } from '../material-purchase/materialPurchaseApi'
import { useOilReminder } from '../oil-reminder/oilReminderApi'
import { useRead } from '../pkb/useRead'
import { ReportChart } from './ReportChart'
import { ReportDownloads } from './ReportDownloads'
import { marginRows, rangeText as range } from './reportExport'
import { changeText, marginPercent, marginTotal, pointLabel, reportRange, reportUnit, reportYears } from './reportMath'
import type { OwnerReport, ReportPeriod } from './reportMath'

const periods: { value: ReportPeriod; label: string }[] = [
  { value: 'today', label: 'Hari ini' }, { value: '7', label: '7 hari terakhir' }, { value: '30', label: '30 hari terakhir' },
  { value: 'month', label: 'Bulan ini' }, { value: 'last-month', label: 'Bulan lalu' },
]
/** Baris teratas di layar; daftar lengkap ada di PDF dan CSV. */
const shown = 5

export default function ReportsPage() {
  const api = useOilReminder()
  const [period, setPeriod] = useState<ReportPeriod>('month')
  const today = jakartaDate()
  const [from, to] = reportRange(period, today)
  const unit = reportUnit(period)
  const read = useCallback((signal: AbortSignal) => api.report(from, to, unit, signal), [api, from, to, unit])
  const { result, retry } = useRead(read)
  return <>
    <PageHeader title="Laporan Bengkel" description="Penjualan, margin, uang masuk, dan pekerjaan servis." />
    <div className="belanja-toolbar report-toolbar">
      <FormField label="Periode" labelHidden>{(props) => <SelectField {...props} aria-label="Periode laporan" value={period}
        options={[...periods, ...reportYears(today).map((year) => ({ value: `year-${year}`, label: `Tahun ${year}` }))]}
        onValueChange={(value) => setPeriod(value as ReportPeriod)} />}</FormField>
      <p className="subheading">{range(from, to)}</p>
      {result.status === 'ready' && <ReportDownloads key={from + to + unit} data={result.data} />}
    </div>
    {result.status === 'ready' ? <Report data={result.data} />
      : result.status === 'error' ? <ErrorState title="Laporan gagal dimuat" description={result.description} onRetry={retry} />
      : <LoadingState label="Memuat laporan…" />}
  </>
}

function Report({ data }: { data: OwnerReport }) {
  const { current, previous } = data
  const margin = marginTotal(current.margin)
  const before = marginTotal(previous.margin)
  const money = [
    { title: 'Penjualan', now: current.sales, before: previous.sales, hint: 'Kwitansi servis terbit dan nota lunas' },
    { title: 'Margin', now: margin.sales - margin.cost, before: before.sales - before.cost, hint: 'Harga setelah diskon dikurangi modal; jasa tanpa modal' },
    { title: 'Uang masuk', now: current.cash, before: previous.cash, hint: 'Pembayaran diterima termasuk uang muka, dikurangi pengembalian' },
    { title: 'Belanja sparepart', now: current.purchases, before: previous.purchases, hint: 'Barang yang sudah diterima' },
  ]
  const share = (part: bigint) => `${Math.round(Number(part) / Number(current.sales) * 100)}%`
  return <div className="grid min-w-0 gap-4">
    <dl className="report-totals">{money.map(({ title, now, before, hint }) => <div key={title} className="card">
      <dt>{title}</dt><dd>{formatRupiahCents(now)}</dd><Change text={changeText(now, before)} /><small>{hint}</small></div>)}</dl>
    <p className="field-hint">Pembanding: {range(data.previousFrom, data.previousTo)}.</p>
    {data.series.length > 1 && <Card className="report-card"><h2 className="belanja-title">{data.unit === 'day' ? 'Penjualan, margin, dan uang masuk per hari' : 'Penjualan, margin, dan uang masuk per bulan'}</h2>
      <ReportChart key={data.from + data.to} days={data.series} unit={data.unit} /></Card>}
    <Card className="report-card"><h2 className="belanja-title">Margin</h2>
      <dl className="report-margin">{marginRows(current).map(([name, part]) => <div key={name}>
        <dt>{name}<small>{part.cost > 0n ? `${formatRupiahCents(part.sales)} − modal ${formatRupiahCents(part.cost)}` : formatRupiahCents(part.sales)}</small></dt>
        <dd>{formatRupiahCents(part.sales - part.cost)}<small>{marginPercent(part)}</small></dd></div>)}</dl>
      {margin.unknown > 0n && <p className="field-hint">Penjualan {formatRupiahCents(margin.unknown)} tidak dihitung karena modalnya tidak tercatat saat
        barang keluar. Isi harga modal di Master Sparepart supaya penjualan berikutnya ikut dihitung.</p>}
      {data.series.length > 1 && <details className="chart-table">
        <summary>Lihat margin per {data.unit === 'day' ? 'hari' : 'bulan'}</summary>
        <table>
          <thead><tr><th scope="col">{data.unit === 'day' ? 'Tanggal' : 'Bulan'}</th><th scope="col">Jasa</th><th scope="col">Sparepart</th><th scope="col">Total</th></tr></thead>
          <tbody>{data.series.map((point) => <tr key={point.date}><th scope="row">{pointLabel(point.date, data.unit, true)}</th>
            <td>{formatRupiahCents(point.laborMargin)}</td><td>{formatRupiahCents(point.partsMargin)}</td><td>{formatRupiahCents(point.margin)}</td></tr>)}</tbody>
        </table>
      </details>}</Card>
    <div className="report-grid">
      <Card className="report-card"><h2 className="belanja-title">Sumber penjualan</h2>
        <BarList whole={Number(current.sales)} empty="Belum ada penjualan pada periode ini" rows={current.sales > 0n ? [
          { name: 'Servis', note: `${current.serviceDocuments.toLocaleString('id-ID')} kwitansi · ${share(current.serviceSales)}`, value: formatRupiahCents(current.serviceSales), size: Number(current.serviceSales) },
          { name: 'Penjualan langsung', note: `${current.counterDocuments.toLocaleString('id-ID')} nota · ${share(current.counterSales)}`, value: formatRupiahCents(current.counterSales), size: Number(current.counterSales) },
        ] : []} /></Card>
      <Card className="report-card"><h2 className="belanja-title">PKB</h2>
        <dl className="report-figures">
          <div><dt>Masuk</dt><dd>{current.pkbIn.toLocaleString('id-ID')}</dd><small>sebelumnya {previous.pkbIn.toLocaleString('id-ID')}</small></div>
          <div><dt>Selesai</dt><dd>{current.pkbDone.toLocaleString('id-ID')}</dd><small>sebelumnya {previous.pkbDone.toLocaleString('id-ID')}</small></div>
        </dl></Card>
      <Card className="report-card"><h2 className="belanja-title">Jasa terbanyak</h2>
        <BarList empty="Belum ada pekerjaan selesai pada periode ini" more={data.services.length - shown} rows={data.services.slice(0, shown).map((row) => ({ name: row.name, value: `${row.count.toLocaleString('id-ID')} pekerjaan`, size: row.count }))} /></Card>
      <Card className="report-card"><h2 className="belanja-title">Sparepart terbanyak keluar</h2>
        <BarList empty="Belum ada sparepart keluar pada periode ini" more={data.parts.length - shown} rows={data.parts.slice(0, shown).map((row) => ({ name: row.name, value: `${Number(row.qty).toLocaleString('id-ID', { maximumFractionDigits: 3 })} ${row.unit}` }))} /></Card>
    </div>
    <ButtonLink variant="ghost" className="justify-self-start" to={materialPurchasePath}>Buka Laporan Pembelian</ButtonLink>
  </div>
}

/** Arah perubahan memakai ikon; naik tidak selalu baik (mis. belanja), jadi tanpa warna penilaian. */
function Change({ text }: { text: string }) {
  const Icon = text.startsWith('Naik') ? ArrowUpRight : text.startsWith('Turun') ? ArrowDownRight : null
  return <small>{Icon && <Icon size={14} aria-hidden="true" />}{text}</small>
}

/** `whole` = nilai penuh lintasan; tanpa itu, batang dibandingkan dengan baris terbesar. */
function BarList({ rows, empty, more = 0, whole }: { more?: number; whole?: number; rows: { name: string; note?: string; value: string; size?: number }[]; empty: string }) {
  if (!rows.length) return <p className="subheading">{empty}</p>
  const largest = whole ?? Math.max(...rows.map((row) => row.size ?? 0))
  return <><ol className="report-bars">{rows.map((row) => <li key={row.name}>
    <span className="report-bar-text"><span className="wrap-anywhere">{row.name}{row.note && <small> · {row.note}</small>}</span><strong>{row.value}</strong></span>
    {/* Sparepart tanpa batang: satuannya berbeda-beda, jadi panjangnya tidak sebanding. */}
    {row.size !== undefined && <span className="report-track" aria-hidden="true"><span className="report-bar" style={{ inlineSize: `${row.size / largest * 100}%` }} /></span>}
  </li>)}</ol>
  {more > 0 && <p className="field-hint">{more.toLocaleString('id-ID')} lainnya ada di file unduhan.</p>}</>
}
