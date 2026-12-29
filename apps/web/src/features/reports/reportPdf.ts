import { jsPDF } from 'jspdf'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { letterAddress, letterWorkshop } from '../pkb/overnightLetter'
import { cellText, rangeText, reportFileName, reportTables } from './reportExport'
import type { OwnerReport } from './reportMath'

const margin = 16
const right = 210 - margin
const pageBottom = 278

/** Font bawaan PDF hanya mendukung aksara Latin. */
function latin(value: string) { return value.normalize('NFC').replaceAll('–', '-').replace(/[^\x20-\x7e\u00a0-\u00ff]/gu, '?') }

export function downloadReportPdf(report: OwnerReport, logo: ArrayBuffer, printedAt: Date) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true })
  const title = 'LAPORAN BENGKEL'
  pdf.setProperties({ title: `${title} ${latin(rangeText(report.from, report.to))}`, author: letterWorkshop })
  const logoBytes = new Uint8Array(logo)
  const { width, height } = pdf.getImageProperties(logoBytes)
  const scale = Math.min(29 / width, 23 / height)
  pdf.addImage(logoBytes, 'JPEG', margin, 15, width * scale, height * scale)
  const textX = margin + 35
  pdf.setTextColor('#241F20').setFont('helvetica', 'bold').setFontSize(19)
  pdf.text(letterWorkshop, textX, 21)
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  pdf.text(pdf.splitTextToSize(letterAddress, right - textX) as string[], textX, 27)
  pdf.setDrawColor('#ED1B24').setLineWidth(0.6).line(margin, 41, right, 41)
  pdf.setFont('helvetica', 'bold').setFontSize(14).text(title, 105, 50, { align: 'center' })
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  pdf.text(latin(`Periode ${rangeText(report.from, report.to)}`), 105, 56, { align: 'center' })
  pdf.text(`Dicetak ${formatWorkshopTimestamp(printedAt.toISOString())}`, 105, 61, { align: 'center' })

  let y = 71
  const ensure = (needed: number) => {
    if (y + needed <= pageBottom) return false
    pdf.addPage()
    y = 20
    return true
  }
  for (const { title: heading, head, rows } of reportTables(report)) {
    // Kolom pertama teks; sisanya rata kanan dengan lebar sama.
    const step = head.length > 4 ? 34 : head.length > 3 ? 38 : head.length === 3 ? 48 : 40
    const edge = (index: number) => right - (head.length - 1 - index) * step
    const labelWidth = edge(1) - step - margin
    const header = () => {
      pdf.setFont('helvetica', 'bold').setFontSize(8.5)
      head.forEach((text, index) => pdf.text(latin(text), index ? edge(index) : margin, y, { align: index ? 'right' : 'left' }))
      pdf.setDrawColor('#CFC6C6').setLineWidth(0.2).line(margin, y + 1.8, right, y + 1.8)
      y += 6.2
    }
    ensure(24)
    pdf.setFillColor('#F5F2F2').rect(margin, y - 4, right - margin, 6.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(10).text(heading, margin + 2, y)
    y += 7
    if (!rows.length) {
      pdf.setFont('helvetica', 'normal').setFontSize(9).text('Tidak ada data pada periode ini.', margin, y)
      y += 6
    } else header()
    for (const row of rows) {
      pdf.setFont('helvetica', 'normal').setFontSize(9)
      const label = pdf.splitTextToSize(latin(cellText(row[0]!)), labelWidth) as string[]
      if (ensure(label.length * 4.4 + 1)) header()
      pdf.setFont('helvetica', 'normal').setFontSize(9)
      pdf.text(label, margin, y)
      row.slice(1).forEach((value, index) => pdf.text(latin(cellText(value)), edge(index + 1), y, { align: 'right' }))
      y += label.length * 4.4 + 0.8
    }
    y += 6
  }
  ensure(18)
  pdf.setFontSize(8).setTextColor('#5F5759')
  pdf.text(pdf.splitTextToSize('Penjualan: kwitansi servis terbit dan nota lunas. Uang masuk: pembayaran diterima termasuk uang muka, dikurangi pengembalian. Belanja sparepart: barang yang sudah diterima. Margin: harga setelah semua diskon dikurangi modal saat barang keluar; jasa tanpa modal. Penjualan yang modalnya tidak tercatat tidak ikut margin.', right - margin) as string[], margin, y)
  const pages = pdf.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) pdf.setPage(page).text(`${page} / ${pages}`, right, 288, { align: 'right' })
  pdf.save(reportFileName(report, 'pdf'))
}
