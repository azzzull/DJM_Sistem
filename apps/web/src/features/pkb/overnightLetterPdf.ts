import { jsPDF } from 'jspdf'
import { letterAddress, letterSignatures, letterStatement, letterTitle, letterWorkshop } from './overnightLetter'
import type { Letterhead } from '../settings/workshopSettings'
import type { OvernightLetter } from './overnightLetter'

const margin = 16
const pageWidth = 210
const textWidth = pageWidth - 2 * margin
const pageBottom = 280
const gutter = 6
const columnWidth = (textWidth - gutter) / 2
const printableLatin = /^[\x20-\x7e\u00a0-\u00ff]*$/u
const pixelsPerMm = 12

type Cursor = { x: number; width: number; page: number; y: number }

export function downloadOvernightLetter(letter: OvernightLetter, { logo, contact }: Letterhead) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true })
  pdf.setProperties({ title: letterTitle, author: letterWorkshop })
  const logoBytes = new Uint8Array(logo)
  const { width: logoWidth, height: logoHeight } = pdf.getImageProperties(logoBytes)
  const scale = Math.min(29 / logoWidth, 23 / logoHeight)
  const logoMm = [logoWidth * scale, logoHeight * scale] as const
  const headerTextX = margin + 35
  pdf.addImage(logoBytes, 'JPEG', margin, 15, ...logoMm)
  pdf.setTextColor('#241F20')
  pdf.setFont('helvetica', 'bold').setFontSize(19)
  pdf.text(letterWorkshop, headerTextX, 21)
  pdf.setFont('helvetica', 'normal').setFontSize(9.5)
  const addressLines: string[] = pdf.splitTextToSize(letterAddress, pageWidth - margin - headerTextX)
  pdf.text(addressLines, headerTextX, 27)
  pdf.text(contact, headerTextX, 27 + addressLines.length * 4)
  pdf.setDrawColor('#ED1B24').setLineWidth(0.6)
  pdf.line(margin, 41, pageWidth - margin, 41)
  pdf.setFont('helvetica', 'bold').setFontSize(14)
  pdf.text(letterTitle, pageWidth / 2, 50, { align: 'center' })

  function reserve(cursor: Cursor, height: number) {
    if (cursor.y + height > pageBottom) {
      cursor.page += 1
      if (cursor.page > pdf.getNumberOfPages()) {
        pdf.addPage()
        pdf.setFont('helvetica', 'bold').setFontSize(9)
        pdf.text(letterTitle, margin, 16)
      }
      cursor.y = 23
    }
    pdf.setPage(cursor.page)
  }

  function paragraph(cursor: Cursor, value: string, size: number, bold = false) {
    const step = size * 0.44
    for (const line of value.replace(/\t/g, '  ').split(/\r\n?|\n/)) {
      if (printableLatin.test(line)) {
        pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size)
        const parts: string[] = pdf.splitTextToSize(line, cursor.width)
        for (const part of parts) {
          reserve(cursor, step)
          pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size)
          pdf.text(part, cursor.x, cursor.y)
          cursor.y += step
        }
      } else {
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Browser tidak dapat menulis karakter pada PDF.')
        const font = `${bold ? 'bold ' : ''}${size * pixelsPerMm * 0.353}px system-ui, sans-serif`
        context.font = font
        const widthPx = Math.floor(cursor.width * pixelsPerMm)
        const draw = (part: string) => {
          reserve(cursor, step)
          canvas.width = Math.max(1, Math.min(widthPx, Math.ceil(context.measureText(part).width) + 6))
          canvas.height = Math.round((step + 0.8) * pixelsPerMm)
          context.font = font
          context.fillStyle = '#241F20'
          context.fillText(part, 2, (step - 0.35) * pixelsPerMm)
          pdf.addImage(canvas, 'PNG', cursor.x, cursor.y - step + 0.35,
            canvas.width / pixelsPerMm, canvas.height / pixelsPerMm)
          cursor.y += step
        }
        let part = ''
        for (const character of line) {
          if (part && context.measureText(part + character).width + 6 > widthPx) {
            draw(part)
            part = ''
          }
          part += character
        }
        if (part) draw(part)
      }
    }
  }

  function section(cursor: Cursor, title: string) {
    reserve(cursor, 13)
    pdf.setFillColor('#F5F2F2')
    pdf.rect(cursor.x, cursor.y - 3.5, cursor.width, 5.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(9)
    pdf.text(title, cursor.x + 2, cursor.y)
    cursor.y += 6.5
  }

  function rows(cursor: Cursor, data: [string, string][]) {
    for (const [label, value] of data) {
      reserve(cursor, 9)
      paragraph(cursor, label, 8.4, true)
      paragraph(cursor, value, 9.5)
      cursor.y += 0.7
    }
  }

  const columns: Cursor[] = [
    { x: margin, y: 57, width: columnWidth, page: 1 },
    { x: margin + columnWidth + gutter, y: 57, width: columnWidth, page: 1 },
  ]
  for (const [index, groups] of [letter.left, letter.right].entries()) {
    const column = columns[index]!
    for (const group of groups) {
      section(column, group.title)
      rows(column, group.rows)
      column.y += 1
    }
  }
  const last = columns.reduce((a, b) => a.page > b.page || (a.page === b.page && a.y > b.y) ? a : b)
  const full: Cursor = { x: margin, width: textWidth, page: last.page, y: last.y + 2 }
  section(full, 'Barang di Kendaraan')
  if (letter.checklist) {
    letter.checklist.forEach(({ label, checked }, index) => {
      if (index % 2 === 0) reserve(full, 5)
      const x = margin + (index % 2) * (columnWidth + gutter)
      const y = full.y - 2.9
      pdf.setDrawColor('#453B3C').setLineWidth(0.22)
      pdf.rect(x, y, 3, 3)
      if (checked) {
        pdf.setDrawColor('#B01820').setLineWidth(0.35)
        pdf.line(x + 0.55, y + 1.55, x + 1.25, y + 2.35)
        pdf.line(x + 1.25, y + 2.35, x + 2.5, y + 0.55)
      }
      pdf.setFont('helvetica', 'normal').setFontSize(9.5)
      pdf.text(label, x + 4.8, full.y)
      if (index % 2 === 1) full.y += 4.8
    })
  } else paragraph(full, 'Checklist belum tercatat.', 9)
  if (letter.otherItems) rows(full, [['Lainnya', letter.otherItems]])
  full.y += 2
  if (letter.notes.length) {
    section(full, 'Kondisi dan Catatan')
    rows(full, letter.notes)
  }
  full.y += 2
  paragraph(full, letterStatement, 9.5)
  reserve(full, 27)
  pdf.setDrawColor('#453B3C').setLineWidth(0.22)
  pdf.setFont('helvetica', 'normal').setFontSize(9)
  letterSignatures.forEach((label, index) => {
    const x = margin + index * (columnWidth + gutter)
    pdf.line(x + 4, full.y + 19, x + columnWidth - 4, full.y + 19)
    pdf.text(label, x + columnWidth / 2, full.y + 24, { align: 'center' })
  })
  const pages = pdf.getNumberOfPages()
  for (let page = 1; pages > 1 && page <= pages; page += 1) {
    pdf.setPage(page)
    pdf.setFont('helvetica', 'normal').setFontSize(8)
    pdf.text(`${page} / ${pages}`, pageWidth - margin, 288, { align: 'right' })
  }
  pdf.save(`surat-inap-${letter.number.replace(/[^a-z0-9_-]+/gi, '-')}.pdf`)
}
