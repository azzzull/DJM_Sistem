import { jsPDF } from 'jspdf'
import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { letterAddress, letterWorkshop } from './overnightLetter'
import type { Letterhead } from '../settings/workshopSettings'
import { kilometerText } from './inspectionSheet'
import type { InspectionSheet } from './inspectionSheet'

const margin = 16
const pageWidth = 210
const pageBottom = 275
const right = pageWidth - margin
const width = right - margin
const title = 'HASIL PEMERIKSAAN KENDARAAN'
const closing = 'Hasil pemeriksaan ini disusun oleh mekanik kami sebagai bahan pertimbangan pelanggan. ' +
  'Rincian biaya disampaikan terpisah melalui penawaran servis. Pekerjaan dimulai setelah pelanggan menyetujui penawaran.'
const signatures = ['Mekanik pemeriksa', 'Pelanggan / pemilik']

/** Font bawaan PDF hanya mendukung aksara Latin; karakter lain diganti agar teks tetap terbaca. */
function latin(value: string) { return value.normalize('NFC').replace(/[^\x20-\x7e\u00a0-\u00ff]/gu, '?') }

export function downloadInspectionPdf(sheet: InspectionSheet, { logo, contact }: Letterhead, photos: readonly string[], printedAt: Date) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true })
  pdf.setProperties({ title: `${title} ${sheet.number}`, author: letterWorkshop })
  const logoBytes = new Uint8Array(logo)
  const size = pdf.getImageProperties(logoBytes)
  const scale = Math.min(29 / size.width, 23 / size.height)
  pdf.addImage(logoBytes, 'JPEG', margin, 15, size.width * scale, size.height * scale)
  const textX = margin + 35
  pdf.setTextColor('#241F20')
  pdf.setFont('helvetica', 'bold').setFontSize(19)
  pdf.text(letterWorkshop, textX, 21)
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  const address: string[] = pdf.splitTextToSize(letterAddress, right - textX)
  pdf.text(address, textX, 27)
  pdf.text(contact, textX, 27 + address.length * 4)
  pdf.setDrawColor('#ED1B24').setLineWidth(0.6)
  pdf.line(margin, 41, right, 41)
  pdf.setFont('helvetica', 'bold').setFontSize(14)
  pdf.text(title, pageWidth / 2, 50, { align: 'center' })

  let y = 58
  const ensure = (needed: number) => {
    if (y + needed <= pageBottom) return
    pdf.addPage()
    pdf.setFont('helvetica', 'bold').setFontSize(9).text(`${title} ${sheet.number}`, margin, 16)
    y = 24
  }
  const paragraph = (value: string, indent = 0, lead = 4.6) => {
    const lines: string[] = pdf.splitTextToSize(latin(value), width - indent)
    for (const line of lines) { ensure(lead); pdf.text(line, margin + indent, y); y += lead }
  }

  const info: [string, string][] = [
    ['Nomor PKB', sheet.number],
    ['Tanggal periksa', sheet.inspectedAt ? formatWorkshopTimestamp(sheet.inspectedAt) : formatWorkshopTimestamp(printedAt.toISOString())],
    ['Pelanggan', sheet.customer || 'Belum tercatat'],
    ['Telepon', sheet.phone ?? 'Belum tercatat'],
    ['Kendaraan', [sheet.vehicle, sheet.plate].filter(Boolean).join(', ') || 'Belum tercatat'],
    ['Kilometer', kilometerText(sheet.odometerKm)],
    ['Mekanik pemeriksa', sheet.mechanics.join(', ') || '-'],
  ]
  pdf.setFontSize(9.5)
  for (const [label, value] of info) {
    pdf.setFont('helvetica', 'bold').text(label, margin, y)
    pdf.setFont('helvetica', 'normal')
    const lines: string[] = pdf.splitTextToSize(': ' + latin(value), width - 34)
    pdf.text(lines, margin + 34, y)
    y += lines.length * 5
  }
  y += 2

  if (sheet.summary) {
    ensure(14)
    pdf.setFont('helvetica', 'bold').setFontSize(10).text('Kondisi umum', margin, y)
    y += 5
    pdf.setFont('helvetica', 'normal').setFontSize(9.5)
    paragraph(sheet.summary)
    y += 3
  }

  const cols = { no: margin + 2, name: margin + 10, code: 128, qty: right - 1 }
  sheet.groups.forEach((group, index) => {
    ensure(26)
    pdf.setFillColor('#F5F2F2').rect(margin, y - 4, width, 6.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(10)
    const heading: string[] = pdf.splitTextToSize(latin(`Rekomendasi ${index + 1}: ${group.service}`), width - 4)
    pdf.text(heading[0] ?? '', margin + 2, y)
    y += 6
    for (const extra of heading.slice(1)) { ensure(5); pdf.text(extra, margin + 2, y); y += 4.6 }
    if (group.finding) {
      pdf.setFont('helvetica', 'bold').setFontSize(9).text('Deskripsi kerusakan', margin + 2, y)
      y += 4.6
      pdf.setFont('helvetica', 'normal').setFontSize(9.5)
      paragraph(group.finding, 2)
      y += 1.5
    }
    if (group.parts.length) {
      ensure(12)
      pdf.setFont('helvetica', 'bold').setFontSize(8.5)
      pdf.text('No', cols.no, y)
      pdf.text('Komponen yang perlu diganti', cols.name, y)
      pdf.text('Kode', cols.code, y)
      pdf.text('Jumlah', cols.qty, y, { align: 'right' })
      y += 1.8
      pdf.setDrawColor('#CFC6C6').setLineWidth(0.2).line(margin, y, right, y)
      y += 4.4
      pdf.setFont('helvetica', 'normal').setFontSize(9.5)
      group.parts.forEach((part, partIndex) => {
        const name: string[] = pdf.splitTextToSize(latin(part.name), cols.code - cols.name - 4)
        const code: string[] = pdf.splitTextToSize(latin(part.code), cols.qty - cols.code - 18)
        const lines = Math.max(name.length, code.length)
        ensure(lines * 4.6 + 1)
        pdf.text(String(partIndex + 1), cols.no, y)
        pdf.text(name, cols.name, y)
        pdf.text(code, cols.code, y)
        pdf.text(latin(part.qty), cols.qty, y, { align: 'right' })
        y += lines * 4.6 + 0.8
      })
    } else {
      pdf.setFont('helvetica', 'italic').setFontSize(9).text('Tanpa penggantian komponen.', margin + 2, y)
      y += 4.6
    }
    y += 5
  })

  if (photos.length) {
    const cell = (width - 6) / 2
    const boxHeight = 62
    ensure(12 + boxHeight)
    pdf.setFont('helvetica', 'bold').setFontSize(10).setTextColor('#241F20').text('Bukti foto', margin, y)
    y += 4
    photos.forEach((photo, index) => {
      const column = index % 2
      if (column === 0) ensure(boxHeight + 8)
      const x = margin + column * (cell + 6)
      const props = pdf.getImageProperties(photo)
      const fit = Math.min(cell / props.width, boxHeight / props.height)
      const w = props.width * fit
      const h = props.height * fit
      pdf.setDrawColor('#E2DCDC').setLineWidth(0.2).rect(x, y, cell, boxHeight)
      pdf.addImage(photo, 'JPEG', x + (cell - w) / 2, y + (boxHeight - h) / 2, w, h)
      pdf.setFont('helvetica', 'normal').setFontSize(8).text(`Foto ${index + 1}`, x, y + boxHeight + 4)
      if (column === 1 || index === photos.length - 1) y += boxHeight + 9
    })
  }

  ensure(14)
  pdf.setFont('helvetica', 'normal').setFontSize(9)
  paragraph(closing, 0, 4.4)
  y += 4
  ensure(30)
  const half = (width - 6) / 2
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
  pdf.save(`hasil-pemeriksaan-${sheet.number.replace(/[^a-z0-9_-]+/gi, '-')}.pdf`)
}
