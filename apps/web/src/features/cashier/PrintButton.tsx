import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer } from 'lucide-react'
import { Button } from '../../shared/ui/primitives'
import { useCommand } from '../pkb/useCommand'
import { useLetterhead } from '../settings/workshopSettings'
import type { Letterhead } from '../settings/workshopSettings'
import type { CashierDocument } from './cashierDocument'
import { PrintSheet } from './PrintSheet'

/** PDF A4, cetak HVS dengan desain yang sama, atau cetak polos untuk kertas rangkap dan struk. jsPDF dimuat saat diperlukan agar halaman tetap ringan. */
export function PrintButton({ name, build }: { name: string; build: (signal: AbortSignal) => CashierDocument | Promise<CashierDocument> }) {
  const { pending, execute } = useCommand()
  const letterhead = useLetterhead()
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState<{ doc: CashierDocument; head: Letterhead; design: boolean } | null>(null)
  useEffect(() => {
    if (!sheet) return
    const close = () => setSheet(null)
    let active = true
    window.addEventListener('afterprint', close, { once: true })
    // Logo harus sudah tergambar sebelum dialog cetak; bila gagal dimuat, dokumennya tetap dicetak.
    const logo = document.querySelector<HTMLImageElement>('.print-sheet img')
    void Promise.resolve(logo?.decode()).catch(() => undefined).then(() => { if (active) window.print() })
    return () => { active = false; window.removeEventListener('afterprint', close) }
  }, [sheet])
  const make = (target: 'pdf' | 'hvs' | 'plain') => {
    setError('')
    void execute(async (signal) => {
      const [head, pdf, doc] = await Promise.all([letterhead(signal), target !== 'pdf' ? null : import('./cashierPdf'), build(signal)])
      pdf?.downloadCashierPdf(doc, head)
      return target === 'pdf' ? null : { doc, head, design: target === 'hvs' }
    }, setSheet, () => setError(`${name} gagal disiapkan. Coba lagi.`))
  }
  return <div className="grid min-w-0 justify-items-start gap-1">
    <div className="flex flex-wrap gap-2">
      <Button variant="light" disabled={pending} onClick={() => make('pdf')}><Download size={16} aria-hidden="true" /> Unduh PDF {name}</Button>
      <Button variant="light" disabled={pending} onClick={() => make('hvs')}><Printer size={16} aria-hidden="true" /> Cetak {name}</Button>
      <Button variant="light" disabled={pending} aria-label={`Cetak Rangkap / Struk ${name}`} onClick={() => make('plain')}><Printer size={16} aria-hidden="true" /> Cetak Rangkap / Struk</Button>
    </div>
    {pending && <p role="status" className="field-hint">Menyiapkan {name.toLowerCase()}…</p>}
    {error && <p role="alert" className="field-error">{error}</p>}
    {sheet && createPortal(<PrintSheet {...sheet} />, document.body)}
  </div>
}
