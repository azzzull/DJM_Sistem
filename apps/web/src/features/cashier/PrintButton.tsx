import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer } from 'lucide-react'
import { Button } from '../../shared/ui/primitives'
import { useCommand } from '../pkb/useCommand'
import { useLetterhead } from '../settings/workshopSettings'
import type { Letterhead } from '../settings/workshopSettings'
import type { CashierDocument } from './cashierDocument'
import { PrintSheet } from './PrintSheet'

/** Isi lembar cetak; dialog printer terbuka begitu diisi dan lembarnya hilang setelah mencetak. */
export function usePrintSheet<T>() {
  const [sheet, setSheet] = useState<T | null>(null)
  useEffect(() => {
    if (!sheet) return
    const close = () => setSheet(null)
    window.addEventListener('afterprint', close, { once: true })
    window.print()
    return () => window.removeEventListener('afterprint', close)
  }, [sheet])
  return [sheet, setSheet] as const
}

/** PDF A4 berwarna, atau cetak langsung ke printer (dot matrix rangkap, struk, A4). jsPDF dimuat saat diperlukan agar halaman tetap ringan. */
export function PrintButton({ name, build }: { name: string; build: (signal: AbortSignal) => CashierDocument | Promise<CashierDocument> }) {
  const { pending, execute } = useCommand()
  const letterhead = useLetterhead()
  const [error, setError] = useState('')
  const [sheet, setSheet] = usePrintSheet<{ doc: CashierDocument; head: Letterhead }>()
  const make = (print: boolean) => {
    setError('')
    void execute(async (signal) => {
      const [head, pdf, doc] = await Promise.all([letterhead(signal), print ? null : import('./cashierPdf'), build(signal)])
      pdf?.downloadCashierPdf(doc, head)
      return print ? { doc, head } : null
    }, setSheet, () => setError(`${name} gagal disiapkan. Coba lagi.`))
  }
  return <div className="grid min-w-0 justify-items-start gap-1">
    <div className="flex flex-wrap gap-2">
      <Button variant="light" disabled={pending} onClick={() => make(false)}><Download size={16} aria-hidden="true" /> Unduh PDF {name}</Button>
      <Button variant="light" disabled={pending} onClick={() => make(true)}><Printer size={16} aria-hidden="true" /> Cetak {name}</Button>
    </div>
    {pending && <p role="status" className="field-hint">Menyiapkan {name.toLowerCase()}…</p>}
    {error && <p role="alert" className="field-error">{error}</p>}
    {sheet && createPortal(<PrintSheet {...sheet} />, document.body)}
  </div>
}
