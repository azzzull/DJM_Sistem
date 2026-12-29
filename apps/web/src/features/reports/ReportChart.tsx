import { useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { formatRupiahCents } from '../../shared/rupiah'
import { niceMax, pointLabel } from './reportMath'
import type { ReportPoint, ReportUnit } from './reportMath'

const seriesText = { margin: 'Margin', sales: 'Penjualan', cash: 'Uang masuk' }
type Series = keyof typeof seriesText

export function ReportChart({ days, unit }: { days: ReportPoint[]; unit: ReportUnit }) {
  const [series, setSeries] = useState<Series>('margin')
  const [selected, setSelected] = useState<number | null>(null)
  const values = days.map((day) => day[series])
  const highest = values.reduce((max, value) => value > max ? value : max, 0n)
  const lowest = values.reduce((min, value) => value < min ? value : min, 0n)
  const top = niceMax(highest)
  const bottom = lowest < 0n ? niceMax(-lowest) : 0n
  const share = (value: bigint) => Number(value * 10_000n / (top + bottom)) / 100
  const active = selected === null ? null : days[selected] ?? null
  const spoken = days[selected ?? days.length - 1]!
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    setSelected(Math.min(days.length - 1, Math.max(0, Math.floor((event.clientX - left) / width * days.length))))
  }
  const move = (event: KeyboardEvent) => {
    const current = selected ?? days.length - 1
    const next = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1, Home: 0, End: days.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    setSelected(Math.min(days.length - 1, Math.max(0, next)))
  }
  const total = values.reduce((sum, value) => sum + value, 0n)
  const each = unit === 'day' ? 'hari' : 'bulan'
  const columns: [title: string, key: 'sales' | 'cash' | 'laborMargin' | 'partsMargin' | 'margin'][] = series === 'margin'
    ? [['Jasa', 'laborMargin'], ['Sparepart', 'partsMargin'], ['Total', 'margin']] : [['Penjualan', 'sales'], ['Uang masuk', 'cash']]
  // Paling banyak empat sampai lima tanggal agar tidak bertumpuk di layar 320 px.
  const every = Math.ceil(days.length / 4)
  const marks = [...new Set([top, top / 2n, 0n])]
  return <div className="grid min-w-0 gap-3">
    <div className="chart-head">
    <p className="chart-readout">{active
      ? <><strong>{formatRupiahCents(active[series])}</strong><span>{seriesText[series]} · {pointLabel(active.date, unit)}</span></>
      : <><strong>{formatRupiahCents(total)}</strong><span>Total {seriesText[series].toLowerCase()} · sentuh grafik untuk nilai per {each}</span></>}</p>
    <div className="qb-seg-tabs" role="group" aria-label="Data grafik">
      {(Object.keys(seriesText) as Series[]).map((key) => <button key={key} type="button" aria-pressed={series === key} onClick={() => setSeries(key)}>{seriesText[key]}</button>)}
    </div>
    </div>
    <div className="chart-frame">
      <div className="chart-axis" aria-hidden="true"><i>{formatRupiahCents(top)}</i>
        {marks.map((value) => <span key={String(value)} style={{ insetBlockEnd: `${share(bottom + value)}%` }}>{formatRupiahCents(value)}</span>)}</div>
      <div className="chart-plot" role="slider" tabIndex={0} aria-label={`${seriesText[series]} per ${each}`} aria-valuemin={1} aria-valuemax={days.length}
        aria-valuenow={(selected ?? days.length - 1) + 1} aria-valuetext={`${pointLabel(spoken.date, unit)}: ${formatRupiahCents(spoken[series])}`}
        onPointerDown={pick} onPointerMove={pick} onPointerLeave={(event) => { if (event.pointerType === 'mouse') setSelected(null) }} onKeyDown={move}>
        {marks.map((value) => <span key={String(value)} className={value ? 'chart-line' : 'chart-line chart-line--base'} style={{ insetBlockEnd: `${share(bottom + value)}%` }} />)}
        <div className="chart-bars" aria-hidden="true">{values.map((value, index) => <span key={days[index]!.date} className="chart-slot" data-active={index === selected || undefined}>
          {value !== 0n && <span className={value < 0n ? 'chart-bar chart-bar--negative' : 'chart-bar'}
            style={{ insetBlockEnd: `${share(value < 0n ? bottom + value : bottom)}%`, blockSize: `max(2px, ${share(value < 0n ? -value : value)}%)` }} />}
        </span>)}</div>
      </div>
      <p className="chart-dates" aria-hidden="true">{days.map((day, index) => <span key={day.date}>{index % every === 0 && <b>{pointLabel(day.date, unit, true)}</b>}</span>)}</p>
    </div>
    <details className="chart-table">
      <summary>Lihat tabel {series === 'margin' ? 'margin ' : ''}per {each}</summary>
      <table>
        <thead><tr><th scope="col">{unit === 'day' ? 'Tanggal' : 'Bulan'}</th>{columns.map(([title]) => <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{days.map((day) => <tr key={day.date}><th scope="row">{pointLabel(day.date, unit, true)}</th>
          {columns.map(([title, key]) => <td key={title}>{formatRupiahCents(day[key])}</td>)}</tr>)}</tbody>
      </table>
    </details>
  </div>
}
