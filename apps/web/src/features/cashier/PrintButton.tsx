import { useState } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '../../shared/ui/primitives'
import { loadOvernightLetterLogo } from '../pkb/overnightLetter'
import { useCommand } from '../pkb/useCommand'
import type { CashierDocument } from './cashierDocument'

/** Unduh PDF A4 kwitansi/nota. Modul jsPDF dimuat saat tombol ditekan agar halaman Kasir tetap ringan. */
export function PrintButton({ label, build, variant = 'light' }: { label: string; build: () => CashierDocument; variant?: 'light' | 'primary' }) {
  const { pending, execute } = useCommand()
  const [error, setError] = useState('')
  return <div className="grid min-w-0 justify-items-start gap-1">
    <Button variant={variant} disabled={pending} onClick={() => {
      setError('')
      void execute(async (signal) => {
        const [logo, pdf] = await Promise.all([loadOvernightLetterLogo(signal), import('./cashierPdf')])
        pdf.downloadCashierPdf(build(), logo)
        return 'ok'
      }, () => undefined, () => setError('PDF gagal dibuat. Coba lagi.'))
    }}><Printer size={17} aria-hidden="true" /> {pending ? 'Menyiapkan PDF…' : label}</Button>
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>
}
