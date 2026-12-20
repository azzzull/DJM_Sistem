import { useRef } from 'react'
import type { ComponentProps } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button, Input } from '../../shared/ui/primitives'

const plainAmount = new Intl.NumberFormat('id-ID', { useGrouping: false })
const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })

const wholeStockPattern = '[0-9]{1,13}'
const stockPattern = `${wholeStockPattern}([.,][0-9]{1,3})?`
const positiveStockPattern = `(?!0+([.,]0+)?$)${stockPattern}`
const stockNumber = new RegExp(`^${stockPattern}$`)
const wholeStockNumber = new RegExp(`^${wholeStockPattern}$`)
const stockDraft = new RegExp(`^${wholeStockPattern}([.,][0-9]{0,3})?$`)

export function StockQuantityInput({ label, value, onValueChange, whole = false, positive = false, ...props }:
  Pick<ComponentProps<'input'>, 'id' | 'name' | 'required' | 'aria-describedby' | 'aria-invalid'> & {
    label: string; value: string; onValueChange: (value: string) => void; whole?: boolean; positive?: boolean
  }) {
  const input = useRef<HTMLInputElement>(null)
  const amount = value ? stockMillis(value) : 0n
  const lower = amount > 1000n ? amount - 1000n : 0n
  const upper = amount + 1000n
  const canIncrease = upper < 10000000000000000n
  const draftPattern = whole ? wholeStockNumber : stockDraft
  const control = label.toLowerCase()
  function update(next: string) {
    input.current?.setCustomValidity('')
    onValueChange(next)
  }
  function step(up: boolean) {
    if (up ? canIncrease : amount > 0n) {
      const next = up ? upper : lower
      update(positive && next === 0n ? '' : stockAmount(next, false))
    }
  }

  return <div role="group" aria-label={`Kontrol ${control}`} className="relative min-w-0">
    <Input {...props} ref={input} className="block min-h-[3.125rem] pe-11 tabular-nums pointer-coarse:pe-24" value={value}
      inputMode={whole ? 'numeric' : 'decimal'} pattern={whole ? wholeStockPattern : positive ? positiveStockPattern : stockPattern}
      onChange={(event) => {
        const next = event.currentTarget.value
        if (!next || draftPattern.test(next)) update(next)
        else event.currentTarget.setCustomValidity(whole ? 'Isi stok dengan bilangan bulat, maksimal 13 digit.'
          : 'Isi stok dengan maksimal 13 digit dan hingga tiga angka setelah koma.')
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        step(event.key === 'ArrowUp')
      }} />
    <div className="absolute inset-y-px end-px grid w-8 grid-rows-2 border-s border-line pointer-coarse:w-[5.625rem] pointer-coarse:grid-cols-2 pointer-coarse:grid-rows-1">
      <Button variant="text" className="min-h-0 rounded-none rounded-se-lg border-0 border-b border-line p-0 focus-visible:z-10 pointer-coarse:rounded-se-none pointer-coarse:border-e pointer-coarse:border-b-0"
        aria-label={`Tambah ${control}`} aria-controls={props.id} disabled={!canIncrease} onClick={() => step(true)}>
        <ChevronUp size={14} aria-hidden="true" />
      </Button>
      <Button variant="text" className="min-h-0 rounded-none rounded-ee-lg border-0 p-0 focus-visible:z-10 pointer-coarse:rounded-se-lg"
        aria-label={`Kurangi ${control}`} aria-controls={props.id} disabled={amount === 0n} onClick={() => step(false)}>
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
    </div>
  </div>
}

export function stockMillis(value: string) {
  const [whole, fraction = ''] = value.split(/[.,]/)
  return BigInt(whole + fraction.padEnd(3, '0'))
}

export function stockAmount(millis: bigint, grouping = true) {
  const absolute = millis < 0n ? -millis : millis
  const fraction = (absolute % 1000n).toString().padStart(3, '0').replace(/0+$/, '')
  return `${(grouping ? quantity : plainAmount).format(absolute / 1000n)}${fraction ? `,${fraction}` : ''}`
}

export function stockDifference(counted: string, physical: string, unit: string) {
  if (!stockNumber.test(counted)) return '—'
  const delta = stockMillis(counted) - stockMillis(physical)
  return `${delta > 0n ? '+' : delta < 0n ? '−' : ''}${stockAmount(delta)} ${unit}`
}

