import { jsPDF } from 'jspdf'
import { formatRupiahCents } from '../../shared/rupiah'
import { letterAddress, letterWorkshop } from '../pkb/overnightLetter'
import type { Letterhead } from '../settings/workshopSettings'
import type { CashierDocument } from './cashierDocument'
import { terbilang } from './terbilang'

const margin = 16
const pageWidth = 210
const pageBottom = 275
const right = pageWidth - margin

/** Font bawaan PDF hanya mendukung aksara Latin; karakter lain diganti agar teks tetap terbaca. */
function latin(value: string) { return value.normalize('NFC').replace(/[^\x20-\x7e\u00a0-\u00ff]/gu, '?') }
const latinLines = (value: string) => value.split('\n').map(latin).join('\n')
function money(value: bigint) { return value < 0n ? `- ${formatRupiahCents(-value)}` : formatRupiahCents(value) }

/** Penawaran, invoice, kwitansi, atau nota dalam A4. Dibuat di perangkat dari data yang sudah tersimpan di server. */
export function cashierPdf(doc: CashierDocument, { logo, contact, paymentInfo }: Letterhead) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true })
  pdf.setProperties({ title: `${doc.title} ${doc.number}`, author: letterWorkshop })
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
  pdf.text(contact, textX, 27 + address.length * 4)
  pdf.setDrawColor('#ED1B24').setLineWidth(0.6)
  pdf.line(margin, 41, right, 41)
  pdf.setFont('helvetica', 'bold').setFontSize(14)
  pdf.text(doc.title, pageWidth / 2, 50, { align: 'center' })

  let y = 58
  pdf.setFontSize(9.5)
  const infoRow = (label: string, value: string, x: number, top: number, width: number) => {
    const text: string[] = pdf.setFont('helvetica', 'normal').splitTextToSize(latin(value), width - 31)
    pdf.text(':', x + 28, top).text(text, x + 31, top)
    pdf.setFont('helvetica', 'bold').text(label, x, top)
    return top + text.length * 4.6 + 0.6
  }
  const half = (right - margin - 6) / 2
  const column = (rows: [string, string][], x: number) => rows.reduce((top, [label, value]) => infoRow(label, value, x, top, half), y)
  y = Math.max(column(doc.info.left, margin), column(doc.info.right, margin + half + 6))
  if (doc.complaint) y = infoRow('Keluhan', doc.complaint, margin, y, right - margin)
  y += 3
  let group = ''
  const header = () => {
    pdf.setFillColor('#F5F2F2').rect(margin, y - 4.5, right - margin, 7, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(9)
    pdf.text(group, margin + 2, y)
    pdf.text('Jumlah', right - 1, y, { align: 'right' })
    y += 7
  }
  const ensure = (needed: number) => {
    if (y + needed <= pageBottom) return
    pdf.addPage()
    pdf.setFont('helvetica', 'bold').setFontSize(9).text(`${doc.title} ${doc.number}`, margin, 16)
    y = 26
    header()
  }
  const textWidth = right - margin - 48
  for (const { title, lines, total } of doc.groups) {
    ensure(20)
    group = title
    header()
    for (const line of lines) {
      pdf.setFont('helvetica', 'normal').setFontSize(9.5)
      const label: string[] = pdf.splitTextToSize(latin(line.label), textWidth)
      pdf.setFontSize(8.5)
      const detail: string[] = pdf.splitTextToSize(latin(line.detail), textWidth).filter(Boolean)
      const height = label.length * 4.6 + detail.length * 4 + (line.discount > 0n ? 4 : 0) + 1.5
      ensure(height)
      pdf.setFontSize(9.5).setTextColor('#241F20')
      pdf.text(label, margin + 2, y)
      if (line.amount !== null) pdf.text(money(line.amount), right - 1, y, { align: 'right' })
      y += label.length * 4.6
      pdf.setFontSize(8.5).setTextColor('#6B6466')
      pdf.text(detail, margin + 2, y - 0.6)
      y += detail.length * 4
      if (line.discount > 0n) {
        pdf.setTextColor('#B3121A').text(`Diskon item - ${formatRupiahCents(line.discount)}`, margin + 2, y - 0.6)
        y += 4
      }
      pdf.setTextColor('#241F20')
      pdf.setDrawColor('#E4DEDE').setLineWidth(0.15).line(margin, y - 1.8, right, y - 1.8)
      y += 1.5
    }
    if (total !== null) {
      ensure(8)
      pdf.setFont('helvetica', 'bold').setFontSize(9.5)
      pdf.text(`Total ${title.toLowerCase()}`, right - 78, y + 0.5)
      pdf.text(money(total), right - 1, y + 0.5, { align: 'right' })
      y += 5
    }
    y += 4
  }

  ensure(14 + doc.totals.length * 5.5 + doc.payments.length * 5)
  const labelX = right - 78
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  for (const [label, value] of doc.totals) {
    pdf.text(latin(label), labelX, y)
    pdf.text(money(value), right - 1, y, { align: 'right' })
    y += 5.5
  }
  pdf.setDrawColor('#ED1B24').setLineWidth(0.5).line(labelX, y - 3, right, y - 3)
  pdf.setFont('helvetica', 'bold').setFontSize(12)
  pdf.text(doc.grandLabel, labelX, y + 3)
  pdf.text(money(doc.grand), right - 1, y + 3, { align: 'right' })
  y += 10
  pdf.setFont('helvetica', 'normal').setFontSize(9)
  for (const [label, value] of doc.payments) {
    const text: string[] = pdf.splitTextToSize(latin(label), right - margin - 42)
    pdf.setFont('helvetica', label === 'Sisa tagihan' ? 'bold' : 'normal')
    pdf.text(text, margin, y)
    pdf.text(money(value), right - 1, y, { align: 'right' })
    y += text.length * 4.4 + 0.6
  }

  ensure(46)
  y += 3
  pdf.setFont('helvetica', 'bold').setFontSize(9.5).text('Terbilang', margin, y)
  pdf.setFont('helvetica', 'italic')
  const spelled: string[] = pdf.splitTextToSize(`: ${terbilang(doc.grand)}`, right - margin - 22)
  pdf.text(spelled, margin + 22, y)
  y += spelled.length * 4.6 + 2
  if (doc.payTo && paymentInfo) {
    const accounts: string[] = pdf.splitTextToSize(latinLines(paymentInfo), right - margin - 8)
    ensure(accounts.length * 4.6 + 50)
    pdf.setFillColor('#F5F2F2').rect(margin, y, right - margin, accounts.length * 4.6 + 9, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(9.5).text('Pembayaran transfer ke', margin + 4, y + 5)
    pdf.setFont('helvetica', 'normal').text(accounts, margin + 4, y + 10)
    y += accounts.length * 4.6 + 15
  }
  pdf.setFont('helvetica', 'normal').setFontSize(9)
  const note: string[] = pdf.splitTextToSize(latin(doc.note), right - margin)
  pdf.text(note, margin, y)
  y += note.length * 4.4 + 4
  pdf.setDrawColor('#453B3C').setLineWidth(0.22).setFontSize(9)
  doc.signatures.forEach((label, index) => {
    const x = margin + index * (half + 6)
    pdf.line(x + 4, y + 19, x + half - 4, y + 19)
    pdf.text(latin(label), x + half / 2, y + 24, { align: 'center' })
  })
  const pages = pdf.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page)
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor('#6B6466')
    pdf.text(`${doc.title} ${doc.number} · dibuat dari sistem DJM`, margin, 288)
    if (pages > 1) pdf.text(`${page} / ${pages}`, right, 288, { align: 'right' })
  }
  return pdf
}

export function downloadCashierPdf(doc: CashierDocument, head: Letterhead) {
  cashierPdf(doc, head).save(doc.fileName)
}
