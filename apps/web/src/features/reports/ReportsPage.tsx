import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Link } from 'react-router'
import { sparepartMasterPath as sparepartPath } from '../../app/navigation'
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
import { changeText, marginPercent, marginTotal, reportRange, reportUnit, reportYears } from './reportMath'
import type { MarginPart, OwnerReport, ReportPeriod } from './reportMath'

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
    <PageHeader title="Laporan Bengkel" description="Margin, asalnya, dan angka pendukungnya" />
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
  const count = (value: number) => value.toLocaleString('id-ID')
  const figures = [
    { title: 'Penjualan', now: formatRupiahCents(current.sales), change: changeText(current.sales, previous.sales),
      hint: `Servis ${formatRupiahCents(current.serviceSales)} (${count(current.serviceDocuments)} kwitansi), langsung ${formatRupiahCents(current.counterSales)} (${count(current.counterDocuments)} nota)` },
    { title: 'Uang masuk', now: formatRupiahCents(current.cash), change: changeText(current.cash, previous.cash), hint: 'Termasuk uang muka, dikurangi pengembalian' },
    { title: 'Belanja sparepart', now: formatRupiahCents(current.purchases), change: changeText(current.purchases, previous.purchases), hint: 'Barang yang sudah diterima' },
    { title: 'PKB', now: `${count(current.pkbIn)} masuk`, change: `${count(current.pkbDone)} selesai`, hint: `Sebelumnya ${count(previous.pkbIn)} masuk, ${count(previous.pkbDone)} selesai` },
  ]
  return <div className="grid min-w-0 gap-4">
    <Card className="report-card report-hero">
      <div className="report-hero-main">
        <h2>Margin</h2>
        <p className="report-hero-figure">{formatRupiahCents(margin.sales - margin.cost)}</p>
        {margin.sales > 0n && <p className="report-hero-rate">{marginPercent(margin)} dari penjualan yang dihitung</p>}
        <MarginBar part={margin} />
        <dl className="report-sum">
          <div><dt>Penjualan yang dihitung</dt><dd>{formatRupiahCents(margin.sales)}</dd></div>
          <div><dt>Modal barang</dt><dd>{formatRupiahCents(-margin.cost)}</dd></div>
        </dl>
        <Change text={changeText(margin.sales - margin.cost, before.sales - before.cost)} />
        {margin.unknown > 0n && <p className="report-missing"><strong>Penjualan {formatRupiahCents(margin.unknown)} belum masuk margin</strong> Modalnya
          tidak tercatat saat barang keluar. <Link to={sparepartPath}>Isi harga modal di Master Sparepart</Link> supaya penjualan berikutnya ikut dihitung.</p>}
      </div>
      <div className="report-hero-parts">
        <h3>Asal margin</h3>
        <dl className="report-margin">{marginRows(current).slice(0, -1).map(([name, part]) => <div key={name}>
          <dt>{name}</dt>
          <dd>{formatRupiahCents(part.sales - part.cost)}</dd>
          <dd className="report-margin-note">{part.cost > 0n ? `${formatRupiahCents(part.sales)} − modal ${formatRupiahCents(part.cost)}` : `Penjualan ${formatRupiahCents(part.sales)}`}</dd>
          <dd className="report-margin-note">{marginPercent(part)}</dd>
          <dd className="report-margin-bar"><MarginBar part={part} /></dd></div>)}</dl>
        <p className="report-key" aria-hidden="true"><i /> Margin <i /> Modal</p>
      </div>
    </Card>
    {data.series.length > 1 && <Card className="report-card"><h2 className="belanja-title">{data.unit === 'day' ? 'Perkembangan per hari' : 'Perkembangan per bulan'}</h2>
      <ReportChart key={data.from + data.to} days={data.series} unit={data.unit} /></Card>}
    <dl className="report-totals">{figures.map(({ title, now, change, hint }) => <div key={title} className="card">
      <dt>{title}</dt><dd>{now}</dd><dd><Change text={change} /><small>{hint}</small></dd></div>)}</dl>
    <p className="field-hint">Semua perbandingan memakai periode {range(data.previousFrom, data.previousTo)}.</p>
    <div className="report-grid">
      <Card className="report-card"><h2 className="belanja-title">Jasa terbanyak</h2>
        <BarList empty="Belum ada pekerjaan selesai pada periode ini" more={data.services.length - shown} rows={data.services.slice(0, shown).map((row) => ({ name: row.name, value: `${count(row.count)} pekerjaan`, size: row.count }))} /></Card>
      <Card className="report-card"><h2 className="belanja-title">Sparepart terbanyak keluar</h2>
        <BarList empty="Belum ada sparepart keluar pada periode ini" more={data.parts.length - shown} rows={data.parts.slice(0, shown).map((row) => ({ name: row.name, value: `${Number(row.qty).toLocaleString('id-ID', { maximumFractionDigits: 3 })} ${row.unit}` }))} /></Card>
    </div>
    <ButtonLink variant="ghost" className="justify-self-start" to={materialPurchasePath}>Buka Laporan Pembelian</ButtonLink>
  </div>
}

/** Lintasan = penjualan; merah = margin, sisanya modal. Rugi atau tanpa penjualan: tanpa merah. Angkanya selalu tertulis di sampingnya. */
function MarginBar({ part: { sales, cost } }: { part: MarginPart }) {
  const share = sales > cost ? Number((sales - cost) * 10_000n / sales) / 100 : 0
  return <span className="report-track" data-cost={sales > 0n || undefined} aria-hidden="true">{share > 0 && <span className="report-bar" style={{ inlineSize: `${share}%` }} />}</span>
}

/** Arah perubahan memakai ikon; naik tidak selalu baik (mis. belanja), jadi tanpa warna penilaian. */
function Change({ text }: { text: string }) {
  const Icon = text.startsWith('Naik') ? ArrowUpRight : text.startsWith('Turun') ? ArrowDownRight : null
  return <small className="report-change">{Icon && <Icon size={14} aria-hidden="true" />}{text}</small>
}

/** Batang dibandingkan dengan baris terbesar. */
function BarList({ rows, empty, more = 0 }: { more?: number; rows: { name: string; value: string; size?: number }[]; empty: string }) {
  if (!rows.length) return <p className="subheading">{empty}</p>
  const largest = Math.max(...rows.map((row) => row.size ?? 0))
  return <><ol className="report-bars">{rows.map((row) => <li key={row.name}>
    <span className="report-bar-text"><span className="wrap-anywhere">{row.name}</span><strong>{row.value}</strong></span>
    {/* Sparepart tanpa batang: satuannya berbeda-beda, jadi panjangnya tidak sebanding. */}
    {row.size !== undefined && <span className="report-track" aria-hidden="true"><span className="report-bar" style={{ inlineSize: `${row.size / largest * 100}%` }} /></span>}
  </li>)}</ol>
  {more > 0 && <p className="field-hint">{more.toLocaleString('id-ID')} lainnya ada di file unduhan.</p>}</>
}
