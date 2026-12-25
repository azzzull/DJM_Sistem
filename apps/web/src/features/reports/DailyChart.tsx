import { useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { formatPlainDate } from '../../shared/plainDate'
import { formatRupiahCents } from '../../shared/rupiah'
import { niceMax } from './reportMath'
import type { ReportDay } from './reportMath'

const seriesText = { sales: 'Penjualan', cash: 'Uang masuk' }
type Series = keyof typeof seriesText

export function DailyChart({ days }: { days: ReportDay[] }) {
  const [series, setSeries] = useState<Series>('sales')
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
  return <div className="grid min-w-0 gap-3">
    <div className="qb-seg-tabs" role="group" aria-label="Data grafik">
      {(Object.keys(seriesText) as Series[]).map((key) => <button key={key} type="button" aria-pressed={series === key} onClick={() => setSeries(key)}>{seriesText[key]}</button>)}
    </div>
    <p className="chart-readout">{active
      ? <><strong>{formatRupiahCents(active[series])}</strong><span>{seriesText[series]} · {formatPlainDate(active.date)}</span></>
      : <span>Sentuh grafik untuk melihat nilai per hari.</span>}</p>
    <div className="chart-plot" role="slider" tabIndex={0} aria-label={`${seriesText[series]} per hari`} aria-valuemin={1} aria-valuemax={days.length}
      aria-valuenow={(selected ?? days.length - 1) + 1} aria-valuetext={`${formatPlainDate(spoken.date)}: ${formatRupiahCents(spoken[series])}`}
      onPointerDown={pick} onPointerMove={pick} onKeyDown={move}>
      <span className="chart-line" style={{ insetBlockEnd: '100%' }}><small>{formatRupiahCents(top)}</small></span>
      <span className="chart-line" style={{ insetBlockEnd: `${share(bottom + top / 2n)}%` }}><small>{formatRupiahCents(top / 2n)}</small></span>
      <span className="chart-line chart-line--base" style={{ insetBlockEnd: `${share(bottom)}%` }} />
      <div className="chart-bars" aria-hidden="true">{values.map((value, index) => <span key={days[index]!.date} className="chart-slot" data-active={index === selected || undefined}>
        {value !== 0n && <span className={value < 0n ? 'chart-bar chart-bar--negative' : 'chart-bar'}
          style={{ insetBlockEnd: `${share(value < 0n ? bottom + value : bottom)}%`, blockSize: `max(2px, ${share(value < 0n ? -value : value)}%)` }} />}
      </span>)}</div>
    </div>
    <p className="chart-dates" aria-hidden="true"><span>{formatPlainDate(days[0]!.date, 'short', false)}</span><span>{formatPlainDate(days.at(-1)!.date, 'short', false)}</span></p>
    <details className="chart-table">
      <summary>Lihat tabel harian</summary>
      <table>
        <thead><tr><th scope="col">Tanggal</th><th scope="col">Penjualan</th><th scope="col">Uang masuk</th></tr></thead>
        <tbody>{days.map((day) => <tr key={day.date}><th scope="row">{formatPlainDate(day.date, 'short', false)}</th>
          <td>{formatRupiahCents(day.sales)}</td><td>{formatRupiahCents(day.cash)}</td></tr>)}</tbody>
      </table>
    </details>
  </div>
}
