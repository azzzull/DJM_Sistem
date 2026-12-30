import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { Button } from '../../shared/ui/primitives'
import { usePrintSheet } from '../cashier/PrintButton'
import { PrintHeader } from '../cashier/PrintSheet'
import { useLetterhead } from '../settings/workshopSettings'
import type { Letterhead } from '../settings/workshopSettings'
import { kilometerText } from './inspectionSheet'
import type { PkbDetail } from './pkbApi'
import { useCommand } from './useCommand'

/** Lembar keluhan untuk mekanik: data kendaraan dan keluhan tercetak, temuan dan sparepart diisi tangan. */
export function ComplaintPrintButton({ pkb }: { pkb: PkbDetail }) {
  const { pending, execute } = useCommand()
  const letterhead = useLetterhead()
  const [error, setError] = useState('')
  const [head, setHead] = usePrintSheet<Letterhead>()
  const info = [['Nomor PKB', pkb.number], ['Masuk', formatWorkshopTimestamp(pkb.checkedInAt)],
    ['Pelanggan', pkb.customer], ['Telepon', pkb.customerPhone ?? 'Belum tercatat'],
    ['Kendaraan', [pkb.vehicle, pkb.plate].filter(Boolean).join(', ')], ['Kilometer', kilometerText(pkb.odometerKm)]]
  return <div className="grid min-w-0 justify-items-start gap-1">
    <Button variant="light" disabled={pending} onClick={() => {
      setError('')
      void execute(letterhead, setHead, () => setError('Lembar keluhan gagal disiapkan. Coba lagi.'))
    }}><Printer size={16} aria-hidden="true" /> {pending ? 'Menyiapkan…' : 'Cetak untuk Mekanik'}</Button>
    {error && <p role="alert" className="field-error">{error}</p>}
    {head && createPortal(<article className="print-sheet">
      <PrintHeader head={head} />
      <h1>Lembar Keluhan</h1>
      <dl>{info.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>: {value}</dd></div>)}</dl>
      <section><h2>Keluhan pelanggan</h2><p className="print-lines">{pkb.complaint || 'Belum ada keluhan tercatat.'}</p></section>
      {pkb.note && <section><h2>Catatan</h2><p className="print-lines">{pkb.note}</p></section>}
      <section className="print-blank"><h2>Temuan mekanik</h2></section>
      <section className="print-blank"><h2>Sparepart yang perlu diganti dan jumlahnya</h2></section>
      <footer><p>Admin</p><p>Mekanik</p></footer>
    </article>, document.body)}
  </div>
}
