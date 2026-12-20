import { Link } from 'react-router'
import { Badge, Card, PageHead } from '../ui.tsx'

export function Proposals() {
  const items = [
    { t: 'Kasir', d: 'Pembayaran per PKB: tagihan dari pekerjaan selesai, metode bayar, cetak nota. Menunggu keputusan alur pembayaran.' },
    { t: 'Laporan Owner', d: 'Ringkasan pendapatan, pekerjaan per mekanik, stok kritis. Menunggu definisi angka yang dipakai Owner.' },
    { t: 'Dokumen Bengkel terpusat', d: 'Semua penawaran, surat inap, dan nota dalam satu tempat dengan pencarian.' },
  ]
  return (
    <div className="stack"><PageHead back={<Link className="back" to="/master">← Data master</Link>} eyebrow="Usulan" title="Belum ada di sistem"><p className="hint">Tiga hal ini belum dibangun di sistem saat ini. Ditampilkan sebagai usulan, bukan fitur jadi.</p></PageHead>
      {items.map((i) => <Card key={i.t} title={i.t} action={<Badge tone="badge-info">Usulan</Badge>}><p className="hint">{i.d}</p></Card>)}</div>
  )
}
