import { formatWorkshopTimestamp } from '../../shared/ui/dateTime'
import { kilometerText } from './inspectionSheet'
import { custodyItemKeys, custodyItems } from './overnightCustody'
import type { PkbDetail } from './pkbApi'
import type { Letterhead } from '../settings/workshopSettings'
import { customerPrimaryContact } from './selection'
import type { Customer } from './selection'
import type { OvernightApi } from './serviceJobsApi'

export const letterTitle = 'SURAT TANDA TERIMA PENITIPAN KENDARAAN'
export const letterWorkshop = 'Diant Jaya Motor'
export const letterAddress = 'BSD Autopart Blok G No. 19, Lengkong Gudang Timur, Kec. Serpong, Kota Tangerang Selatan, Banten 15310'
export const letterStatement = 'Kendaraan tersebut diterima oleh Diant Jaya Motor untuk pemeriksaan atau servis. Daftar barang dan catatan kondisi di atas menjadi rujukan bersama selama penitipan hingga kendaraan diserahkan kembali.'
export const letterSignatures = ['Tanda tangan pelanggan / pemilik', 'Tanda tangan petugas bengkel']

type LetterCustody = NonNullable<Awaited<ReturnType<OvernightApi['read']>>['letter']>
type LetterRow = [label: string, value: string]
type LetterGroup = { title: string; rows: LetterRow[] }

export async function loadOvernightLetterLogo(signal: AbortSignal) {
  const response = await fetch('/djm-logo-official-reference.jpg', { signal })
  if (!response.ok) throw new Error('Logo bengkel gagal dimuat.')
  return await response.arrayBuffer()
}

export function overnightLetter(pkb: PkbDetail, customer: Customer, custody: LetterCustody) {
  if (customer.id !== pkb.customerId) throw new Error('Identitas pelanggan berbeda.')
  const vehicle: LetterRow[] = [
    ['Merek / model', pkb.vehicle || 'Belum tercatat'],
    ['Nomor polisi', pkb.plate || 'Belum tercatat'],
  ]
  if (custody.vin) vehicle.push(['Nomor rangka / VIN', custody.vin])
  if (custody.engineNumber) vehicle.push(['Nomor mesin', custody.engineNumber])
  vehicle.push(['Odometer masuk', kilometerText(pkb.odometerKm)])
  const custodyRows: LetterRow[] = [
    ['Waktu kendaraan ditinggal', formatWorkshopTimestamp(custody.actualAt)],
    ['Petugas penerima tercatat', custody.staff],
  ]
  if (custody.expectedAt) custodyRows.push(['Perkiraan selesai', formatWorkshopTimestamp(custody.expectedAt)])
  const left: LetterGroup[] = [
    { title: 'Data Pelanggan', rows: [
      ['Nama pelanggan', customer.name], ['Kontak', customerPrimaryContact(customer) ?? 'Belum tercatat'],
      ['Alamat', customer.address?.trim() || 'Belum tercatat'],
    ] },
    { title: 'Data PKB', rows: [
      ['Nomor PKB', pkb.number], ['Waktu masuk', formatWorkshopTimestamp(pkb.checkedInAt)],
      ['Petugas penerimaan PKB', pkb.creator || 'Belum tercatat'],
    ] },
  ]
  const right: LetterGroup[] = [
    { title: 'Data Kendaraan', rows: vehicle },
    { title: 'Penitipan', rows: custodyRows },
  ]
  const notes: LetterRow[] = []
  if (custody.conditionNote) notes.push(['Kondisi kendaraan', custody.conditionNote])
  if (custody.notes) notes.push(['Catatan penitipan', custody.notes])
  if (pkb.complaint.trim()) notes.push(['Keluhan saat penerimaan', pkb.complaint])
  if (pkb.note?.trim()) notes.push(['Catatan penerimaan', pkb.note])
  if (pkb.entrustedItems.length) notes.push(['Barang titipan pada PKB', pkb.entrustedItems.join('\n')])
  return {
    number: pkb.number, left, right, notes, otherItems: custody.otherItems,
    checklist: custody.items === null ? null : custodyItemKeys.map((item) => ({
      label: custodyItems[item], checked: custody.items?.includes(item) ?? false,
    })),
  }
}

export type OvernightLetter = ReturnType<typeof overnightLetter>

export async function printOvernightLetter(target: Window, letter: OvernightLetter, { logo, contact: phone }: Pick<Letterhead, 'logo' | 'contact'>) {
  if (target.closed) throw new Error('Jendela cetak sudah ditutup.')
  const doc = target.document
  doc.title = `Surat Inap ${letter.number}`
  doc.documentElement.lang = 'id'
  const style = doc.createElement('style')
  style.textContent = `
    @page { size: A4 portrait; margin: 16mm; }
    body { color: #242327; font: 9.5pt/1.4 system-ui, sans-serif; margin: 0; }
    main { max-width: 178mm; margin: auto; overflow-wrap: anywhere; }
    header { display: flex; align-items: center; gap: 6mm; border-bottom: 2px solid #ed1b24; padding: 0 0 4mm; }
    header img { width: 29mm; height: 24mm; object-fit: contain; }
    header strong { font-size: 20pt; display: block; }
    header p { margin: 0; }
    h1 { text-align: center; font-size: 14pt; margin: 4mm 0; }
    h2 { font-size: 10pt; background: #f5f2f2; border-bottom: 1px solid #ddd4d4; margin: 0 0 2mm; padding: 1mm 2mm; break-after: avoid; }
    section { margin-bottom: 3mm; }
    .summary, ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 5mm; }
    dl, ul { margin: 0; padding: 0; }
    dl div { margin-bottom: 1.2mm; }
    dt { font-weight: bold; break-after: avoid; font-size: 8.5pt; }
    dd { margin: 0; white-space: pre-wrap; }
    ul { list-style: none; }
    li { display: flex; align-items: baseline; gap: 1.5mm; }
    li span { display: inline-block; width: 3mm; flex-shrink: 0; }
    .statement { border-top: 1px solid #dfd8d8; padding-top: 2mm; }
    footer { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 11mm; break-inside: avoid; }
    footer p { margin: 22mm 0 0; text-align: center; border-top: 1px solid #444; padding-top: 1mm; }
    @media screen { body { padding: 1rem; } }
    @media screen and (max-width: 480px) { .summary { grid-template-columns: 1fr; } }
  `
  doc.head.append(style)
  const appendText = (parent: HTMLElement, tag: string, text: string) => {
    const node = doc.createElement(tag)
    node.textContent = text
    parent.append(node)
  }
  function group(title: string) {
    const section = doc.createElement('section')
    appendText(section, 'h2', title)
    return section
  }
  function listRows(parent: HTMLElement, rows: LetterRow[]) {
    const list = doc.createElement('dl')
    for (const [label, value] of rows) {
      const row = doc.createElement('div')
      appendText(row, 'dt', label)
      appendText(row, 'dd', value)
      list.append(row)
    }
    parent.append(list)
  }
  const main = doc.createElement('main')
  const header = doc.createElement('header')
  const image = doc.createElement('img')
  const logoUrl = URL.createObjectURL(new Blob([logo], { type: 'image/jpeg' }))
  image.src = logoUrl
  image.alt = 'Logo Diant Jaya Motor'
  const contact = doc.createElement('div')
  appendText(contact, 'strong', letterWorkshop)
  appendText(contact, 'p', letterAddress)
  if (phone) appendText(contact, 'p', phone)
  header.append(image, contact)
  main.append(header)
  appendText(main, 'h1', letterTitle)
  const summary = doc.createElement('div')
  summary.className = 'summary'
  for (const groups of [letter.left, letter.right]) {
    const column = doc.createElement('div')
    for (const { title, rows } of groups) {
      const section = group(title)
      listRows(section, rows)
      column.append(section)
    }
    summary.append(column)
  }
  main.append(summary)
  const items = group('Barang di Kendaraan')
  if (letter.checklist) {
    const list = doc.createElement('ul')
    for (const item of letter.checklist) {
      const entry = doc.createElement('li')
      appendText(entry, 'span', item.checked ? '☑' : '☐')
      entry.append(item.label)
      list.append(entry)
    }
    items.append(list)
  } else appendText(items, 'p', 'Checklist belum tercatat.')
  if (letter.otherItems) listRows(items, [['Lainnya', letter.otherItems]])
  main.append(items)
  if (letter.notes.length) {
    const notes = group('Kondisi dan Catatan')
    listRows(notes, letter.notes)
    main.append(notes)
  }
  const statement = doc.createElement('p')
  statement.className = 'statement'
  statement.textContent = letterStatement
  const signatures = doc.createElement('footer')
  for (const label of letterSignatures) appendText(signatures, 'p', label)
  main.append(statement, signatures)
  doc.body.replaceChildren(main)
  try {
    await image.decode()
    target.addEventListener('afterprint', () => target.close(), { once: true })
    target.focus()
    target.print()
  } finally {
    URL.revokeObjectURL(logoUrl)
  }
}
