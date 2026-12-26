import { useState } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '../../shared/ui/primitives'
import { loadOvernightLetterLogo } from '../pkb/overnightLetter'
import { useCommand } from '../pkb/useCommand'
import type { CashierDocument } from './cashierDocument'

/** Unduh PDF A4 invoice/kwitansi/nota. Modul jsPDF dimuat saat tombol ditekan agar halaman Kasir tetap ringan. */
export function PrintButton({ label, build, variant = 'light' }: { label: string; build: (signal: AbortSignal) => CashierDocument | Promise<CashierDocument>; variant?: 'light' | 'primary' }) {
  const { pending, execute } = useCommand()
  const [error, setError] = useState('')
  return <div className="grid min-w-0 justify-items-start gap-1">
    <Button variant={variant} disabled={pending} onClick={() => {
      setError('')
      void execute(async (signal) => {
        const [logo, pdf, doc] = await Promise.all([loadOvernightLetterLogo(signal), import('./cashierPdf'), build(signal)])
        pdf.downloadCashierPdf(doc, logo)
        return 'ok'
      }, () => undefined, () => setError('PDF gagal dibuat. Coba lagi.'))
    }}><Printer size={16} aria-hidden="true" /> {pending ? 'Menyiapkan PDF…' : label}</Button>
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>
}
