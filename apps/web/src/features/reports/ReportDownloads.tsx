import { useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '../../shared/ui/primitives'
import { loadOvernightLetterLogo } from '../pkb/overnightLetter'
import { useCommand } from '../pkb/useCommand'
import { reportCsv, reportFileName } from './reportExport'
import type { OwnerReport } from './reportMath'

function saveCsv(data: OwnerReport) {
  const url = URL.createObjectURL(new Blob([reportCsv(data)], { type: 'text/csv;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: reportFileName(data, 'csv') })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** File dibuat di perangkat dari angka yang sedang tampil, sehingga selalu sama dengan layar. */
export function ReportDownloads({ data }: { data: OwnerReport }) {
  const [error, setError] = useState('')
  const { pending, execute } = useCommand()
  return <div className="report-downloads">
    <Button variant="ghost" disabled={pending} onClick={() => {
      setError('')
      void execute(async (signal) => {
        const [logo, pdf] = await Promise.all([loadOvernightLetterLogo(signal), import('./reportPdf')])
        pdf.downloadReportPdf(data, logo, new Date())
      }, () => undefined, () => setError('PDF laporan gagal dibuat. Coba lagi.'))
    }}><Download size={16} aria-hidden="true" />{pending ? 'Menyiapkan…' : 'Unduh PDF'}</Button>
    <Button variant="ghost" onClick={() => saveCsv(data)}><Download size={16} aria-hidden="true" />Unduh CSV</Button>
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>
}
