import { useCallback, useState } from 'react'
import { formatPlainDate } from '../../shared/plainDate'
import { formatRupiahCents } from '../../shared/rupiah'
import { ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ButtonLink, Card, FormField } from '../../shared/ui/primitives'
import { SelectField } from '../../shared/ui/SelectField'
import { jakartaDate, materialPurchasePath } from '../material-purchase/materialPurchaseApi'
import { useOilReminder } from '../oil-reminder/oilReminderApi'
import { useRead } from '../pkb/useRead'
import { DailyChart } from './DailyChart'
import { changeText, reportRange } from './reportMath'
import type { OwnerReport, ReportPeriod } from './reportMath'

const periods: { value: ReportPeriod; label: string }[] = [
  { value: 'today', label: 'Hari ini' }, { value: '7', label: '7 hari terakhir' }, { value: '30', label: '30 hari terakhir' },
  { value: 'month', label: 'Bulan ini' }, { value: 'last-month', label: 'Bulan lalu' },
]
const range = (from: string, to: string) => from === to ? formatPlainDate(from) : `${formatPlainDate(from, 'short')} – ${formatPlainDate(to, 'short')}`

export default function ReportsPage() {
  const api = useOilReminder()
  const [period, setPeriod] = useState<ReportPeriod>('month')
  const [from, to] = reportRange(period, jakartaDate())
  const read = useCallback((signal: AbortSignal) => api.report(from, to, signal), [api, from, to])
  const { result, retry } = useRead(read)
  return <>
    <PageHeader title="Laporan Bengkel" description="Penjualan, uang masuk, dan pekerjaan servis." />
    <div className="belanja-toolbar report-toolbar">
      <FormField label="Periode" labelHidden>{(props) => <SelectField {...props} aria-label="Periode laporan" value={period} options={periods}
        onValueChange={(value) => setPeriod(value as ReportPeriod)} />}</FormField>
      <p className="subheading">{range(from, to)}</p>
    </div>
    {result.status === 'ready' ? <Report data={result.data} />
      : result.status === 'error' ? <ErrorState title="Laporan gagal dimuat" description={result.description} onRetry={retry} />
      : <LoadingState label="Memuat laporan…" />}
  </>
}

function Report({ data }: { data: OwnerReport }) {
  const { current, previous } = data
  const money = [
    { title: 'Penjualan', now: current.sales, before: previous.sales, hint: 'Kwitansi servis terbit dan nota lunas' },
    { title: 'Uang masuk', now: current.cash, before: previous.cash, hint: 'Pembayaran diterima termasuk uang muka, dikurangi pengembalian' },
    { title: 'Belanja sparepart', now: current.purchases, before: previous.purchases, hint: 'Barang yang sudah diterima' },
  ]
  return <div className="grid min-w-0 gap-4">
    <dl className="report-totals">{money.map(({ title, now, before, hint }) => <div key={title} className="card">
      <dt>{title}</dt><dd>{formatRupiahCents(now)}</dd><small>{changeText(now, before)}</small><small>{hint}</small></div>)}</dl>
    <p className="field-hint">Pembanding: {range(data.previousFrom, data.previousTo)}.</p>
    {data.days.length > 1 && <Card className="report-card"><h2 className="belanja-title">Per hari</h2><DailyChart key={data.from + data.to} days={data.days} /></Card>}
    <div className="report-grid">
      <Card className="report-card"><h2 className="belanja-title">Sumber penjualan</h2>
        <BarList empty="Belum ada penjualan pada periode ini" rows={current.sales > 0n ? [
          { name: 'Servis', note: `${current.serviceDocuments.toLocaleString('id-ID')} kwitansi`, value: formatRupiahCents(current.serviceSales), size: Number(current.serviceSales) },
          { name: 'Penjualan langsung', note: `${current.counterDocuments.toLocaleString('id-ID')} nota`, value: formatRupiahCents(current.counterSales), size: Number(current.counterSales) },
        ] : []} /></Card>
      <Card className="report-card"><h2 className="belanja-title">PKB</h2>
        <dl className="cashier-meta">
          <div><dt>Masuk</dt><dd>{current.pkbIn.toLocaleString('id-ID')} · sebelumnya {previous.pkbIn.toLocaleString('id-ID')}</dd></div>
          <div><dt>Selesai</dt><dd>{current.pkbDone.toLocaleString('id-ID')} · sebelumnya {previous.pkbDone.toLocaleString('id-ID')}</dd></div>
        </dl></Card>
      <Card className="report-card"><h2 className="belanja-title">Jasa terbanyak</h2>
        <BarList empty="Belum ada pekerjaan selesai pada periode ini" rows={data.services.map((row) => ({ name: row.name, value: `${row.count.toLocaleString('id-ID')} pekerjaan`, size: row.count }))} /></Card>
      <Card className="report-card"><h2 className="belanja-title">Sparepart terbanyak keluar</h2>
        <BarList empty="Belum ada sparepart keluar pada periode ini" rows={data.parts.map((row) => ({ name: row.name, value: `${Number(row.qty).toLocaleString('id-ID', { maximumFractionDigits: 3 })} ${row.unit}` }))} /></Card>
    </div>
    <ButtonLink variant="ghost" to={materialPurchasePath}>Buka Laporan Pembelian</ButtonLink>
  </div>
}

function BarList({ rows, empty }: { rows: { name: string; note?: string; value: string; size?: number }[]; empty: string }) {
  if (!rows.length) return <p className="subheading">{empty}</p>
  const largest = Math.max(...rows.map((row) => row.size ?? 0))
  return <ol className="report-bars">{rows.map((row) => <li key={row.name}>
    <span className="report-bar-text"><span className="wrap-anywhere">{row.name}{row.note && <small> · {row.note}</small>}</span><strong>{row.value}</strong></span>
    {/* Sparepart tanpa batang: satuannya berbeda-beda, jadi panjangnya tidak sebanding. */}
    {row.size !== undefined && <span className="report-bar" aria-hidden="true" style={{ inlineSize: `${row.size / largest * 100}%` }} />}
  </li>)}</ol>
}
