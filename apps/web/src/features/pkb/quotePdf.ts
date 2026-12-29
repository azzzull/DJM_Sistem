import { jsPDF } from 'jspdf'
import { formatRupiahCents } from '../../shared/rupiah'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { letterAddress, letterContact, letterWorkshop } from './overnightLetter'
import type { QuoteSheet } from './quoteSheet'

const margin = 16
const pageWidth = 210
const pageBottom = 275
const right = pageWidth - margin
const title = 'PENAWARAN SERVIS'
const intro = 'Berikut rincian pekerjaan dan sparepart yang kami tawarkan. Pekerjaan dimulai setelah pelanggan menyetujui penawaran ini.'
const signatures = ['Tanda tangan pelanggan / pemilik', 'Tanda tangan petugas bengkel']

function money(value: bigint) { return formatRupiahCents(value) }
/** Font bawaan PDF hanya mendukung aksara Latin; karakter lain diganti agar teks tetap terbaca. */
function latin(value: string) { return value.normalize('NFC').replace(/[^\x20-\x7e\u00a0-\u00ff]/gu, '?') }

export function downloadQuotePdf(sheet: QuoteSheet, logo: ArrayBuffer, printedAt: Date) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true })
  pdf.setProperties({ title: `${title} ${sheet.number}`, author: letterWorkshop })
  const logoBytes = new Uint8Array(logo)
  const { width, height } = pdf.getImageProperties(logoBytes)
  const scale = Math.min(29 / width, 23 / height)
  pdf.addImage(logoBytes, 'JPEG', margin, 15, width * scale, height * scale)
  const textX = margin + 35
  pdf.setTextColor('#241F20')
  pdf.setFont('helvetica', 'bold').setFontSize(19)
  pdf.text(letterWorkshop, textX, 21)
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  const address: string[] = pdf.splitTextToSize(letterAddress, right - textX)
  pdf.text(address, textX, 27)
  pdf.text(letterContact, textX, 27 + address.length * 4)
  pdf.setDrawColor('#ED1B24').setLineWidth(0.6)
  pdf.line(margin, 41, right, 41)
  pdf.setFont('helvetica', 'bold').setFontSize(14)
  pdf.text(title, pageWidth / 2, 50, { align: 'center' })

  let y = 58
  const info: [string, string][] = [
    ['Nomor PKB', sheet.number], ['Tanggal', formatWorkshopTimestamp(printedAt.toISOString())],
    ['Pelanggan', sheet.customer || 'Belum tercatat'],
    ['Kendaraan', [sheet.vehicle, sheet.plate].filter(Boolean).join(', ') || 'Belum tercatat'],
  ]
  pdf.setFontSize(9.5)
  for (const [label, value] of info) {
    pdf.setFont('helvetica', 'bold').text(label, margin, y)
    pdf.setFont('helvetica', 'normal').text(': ' + latin(value), margin + 28, y)
    y += 5
  }
  y += 2
  const ensure = (needed: number) => {
    if (y + needed <= pageBottom) return
    pdf.addPage()
    pdf.setFont('helvetica', 'bold').setFontSize(9).text(`${title} ${sheet.number}`, margin, 16)
    y = 24
  }
  const cols = { item: margin + 2, qty: 112, price: 150, amount: right - 1 }
  for (const section of sheet.sections) {
    ensure(24)
    pdf.setFillColor('#F5F2F2').rect(margin, y - 4, right - margin, 6.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(10)
    const heading: string[] = pdf.splitTextToSize(latin(section.title), right - margin - 4)
    pdf.text(heading[0] ?? '', margin + 2, y)
    y += 6
    for (const extra of heading.slice(1)) { ensure(5); pdf.text(extra, margin + 2, y); y += 4.6 }
    pdf.setFontSize(8.5)
    pdf.text('Item', cols.item, y)
    pdf.text('Jumlah', cols.qty, y)
    pdf.text('Harga', cols.price, y, { align: 'right' })
    pdf.text('Total', cols.amount, y, { align: 'right' })
    y += 1.8
    pdf.setDrawColor('#CFC6C6').setLineWidth(0.2).line(margin, y, right, y)
    y += 4.4
    pdf.setFont('helvetica', 'normal').setFontSize(9.5)
    for (const line of section.lines) {
      const label: string[] = pdf.splitTextToSize(latin(line.label), cols.qty - cols.item - 4)
      ensure(label.length * 4.6 + 1)
      pdf.text(label, cols.item, y)
      pdf.text(latin(line.qty), cols.qty, y)
      if (line.priced) {
        pdf.text(money(line.price), cols.price, y, { align: 'right' })
        pdf.text(money(line.amount), cols.amount, y, { align: 'right' })
      }
      y += label.length * 4.6 + 0.8
    }
    if (!section.lines.some(({ priced }) => priced)) { y += 4; continue }
    ensure(8)
    pdf.setFont('helvetica', 'bold')
    pdf.text('Subtotal', cols.price, y, { align: 'right' })
    pdf.text(money(section.subtotal), cols.amount, y, { align: 'right' })
    y += 9
  }
  const deductions = [['Diskon item', sheet.discount.item], ['Diskon total', sheet.discount.order]] as const
  ensure(56)
  if (sheet.labor !== null) {
    pdf.setFont('helvetica', 'bold').setFontSize(10)
    pdf.text('Total jasa', margin + 82, y)
    pdf.text(money(sheet.labor), right - 1, y, { align: 'right' })
    y += 8
  }
  if (sheet.subtotal !== sheet.total) {
    pdf.setFont('helvetica', 'normal').setFontSize(9.5)
    pdf.text('Jumlah sebelum diskon', margin + 82, y)
    pdf.text(money(sheet.subtotal), right - 1, y, { align: 'right' })
    y += 5
    for (const [label, value] of deductions) {
      if (value === 0n) continue
      pdf.text(label, margin + 82, y)
      pdf.text(money(-value), right - 1, y, { align: 'right' })
      y += 5
    }
    y += 2
  }
  pdf.setDrawColor('#ED1B24').setLineWidth(0.5).line(margin + 80, y - 3, right, y - 3)
  pdf.setFont('helvetica', 'bold').setFontSize(12)
  pdf.text('TOTAL KESELURUHAN', margin + 82, y + 3)
  pdf.text(money(sheet.total), right - 1, y + 3, { align: 'right' })
  y += 12
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  const note: string[] = pdf.splitTextToSize(intro, right - margin)
  pdf.text(note, margin, y)
  y += note.length * 4.6 + 4
  ensure(30)
  const half = (right - margin - 6) / 2
  pdf.setDrawColor('#453B3C').setLineWidth(0.22).setFontSize(9)
  signatures.forEach((label, index) => {
    const x = margin + index * (half + 6)
    pdf.line(x + 4, y + 19, x + half - 4, y + 19)
    pdf.text(label, x + half / 2, y + 24, { align: 'center' })
  })
  const pages = pdf.getNumberOfPages()
  for (let page = 1; pages > 1 && page <= pages; page += 1) {
    pdf.setPage(page)
    pdf.setFont('helvetica', 'normal').setFontSize(8)
    pdf.text(`${page} / ${pages}`, right, 288, { align: 'right' })
  }
  pdf.save(`penawaran-${sheet.number.replace(/[^a-z0-9_-]+/gi, '-')}.pdf`)
}
