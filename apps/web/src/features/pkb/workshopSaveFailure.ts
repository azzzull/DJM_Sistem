import { billLockedMessage } from './pkbEstimationApi'

export type WorkshopSaveFailure = { next: 'refresh' | 'retry' | 'edit' | 'close'; message: string }

export function saveFailure(error: unknown): WorkshopSaveFailure {
  const info = error && typeof error === 'object' ? error : {}
  const code = 'code' in info ? info.code : null
  const status = 'status' in info ? info.status : null
  const details = 'details' in info ? info.details : null
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303')
    return { next: 'close', message: 'Sesi tidak berlaku. Masuk kembali untuk melanjutkan.' }
  if (status === 403 || code === '42501') return { next: 'close', message: 'Akses ditolak. Periksa izin staf.' }
  if (code === 'PGRST202') return { next: 'close', message: 'Layanan bengkel belum tersedia.' }
  if (code === 'DJ083' || code === 'DJ080') return { next: 'edit', message: 'Periksa jumlah aktual, satuan, dan batas persetujuan setiap SKU.' }
  if (code === 'DJ084') return { next: 'close', message: 'Catat retur fisik untuk barang yang sudah keluar dan tidak dipakai, lalu buka kembali penyelesaian.' }
  if (code === 'DJ073') return { next: 'edit', message: 'Stok fisik tidak mencukupi atau satuan SKU sudah berubah.' }
  if (code === 'DJ079' || code === 'DJ085' || code === 'DJ071' || code === 'DJ074')
    return { next: 'refresh', message: 'Periksa status, persetujuan, dan kecocokan pada PKB terbaru.' }
  if (details === 'bill_approved') return { next: 'refresh', message: billLockedMessage }
  if (details === 'job_approval_required')
    return { next: 'refresh', message: 'Persetujuan pelanggan untuk item estimasi pekerjaan ini belum tercatat.' }
  if (details === 'workshop_mechanic_ineligible' || details === 'job_mechanic_ineligible')
    return { next: 'refresh', message: 'Pilihan mekanik sudah berubah. Muat ulang untuk melihat mekanik aktif.' }
  if (code === '40001' || code === 'P0002' || code === '23514' || details === 'workshop_state_invalid' ||
    details === 'job_request_mismatch' || details === 'workshop_request_mismatch')
    return { next: 'refresh', message: 'Data sudah berubah. Muat ulang untuk melihat kondisi terbaru.' }
  if (details === 'custody_input_invalid')
    return { next: 'edit', message: 'Periksa waktu aktual dan perkiraan selesai.' }
  if (details === 'overnight_custody_input_invalid')
    return { next: 'edit', message: 'Periksa waktu aktual, isi checklist, dan catatan penitipan.' }
  if (details === 'workshop_record_photo_invalid')
    return { next: 'edit', message: 'Foto ditolak. Hapus foto tersebut dan pilih berkas gambar lain.' }
  if (details === 'workshop_plan_service_invalid')
    return { next: 'edit', message: 'Jenis pekerjaan sudah tidak aktif di Master Jasa. Pilih jenis pekerjaan lain.' }
  if (details === 'workshop_plan_part_invalid')
    return { next: 'edit', message: 'Ada sparepart yang sudah tidak aktif. Hapus komponen itu atau tulis sebagai komponen bebas.' }
  if (code === '22023') return { next: 'edit', message: 'Periksa kembali isian.' }
  return { next: 'retry', message: 'Hasil simpan belum terkonfirmasi. Coba lagi untuk memeriksa permintaan yang sama.' }
}
