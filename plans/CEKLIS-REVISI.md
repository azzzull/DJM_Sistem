# Ceklis revisi DJM

Diperiksa 29 Desember 2026 terhadap [REVISI-DJM](REVISI-DJM.md), kode, dan catatan rilis. Tahap mengikuti [RENCANA-REVISI](RENCANA-REVISI.md).

`[x]` sudah aktif di aplikasi.  
`[ ]` belum selesai; tanda **sebagian** ditulis di barisnya.

Yang sudah aktif lulus tes otomatis, tetapi belum dicoba di HP asli dengan akun bengkel.

## PKB dan operasional

- [x] Mekanik cukup dipilih sekali
- [x] Jasa di luar master diketik di PKB, masuk master setelah dikonfirmasi Owner
- [x] Ganti sparepart di penawaran ke yang lebih murah *(permintaan tambahan)*
- [x] Tambah jasa dan sparepart saat PKB berjalan dengan persetujuan lisan
- [x] Tombol khusus Owner: selesaikan tagihan tanpa ACC
- [ ] Halaman kendaraan menginap dan jam tutup dari pengaturan. Tahap 6

## Sparepart dan harga

- [x] Part number ditonjolkan di tampilan sparepart
- [x] Barang di luar master masuk sebagai non-stok, dengan modal dan harga jual minimal modal × 1,2
- [x] Import Excel: cek dulu, lihat baris bermasalah, baru simpan
- [x] Pemetaan kolom disimpan; part number dibaca sebagai teks
- [x] Preview: barang baru, harga naik, turun, sama, bermasalah, dan tidak wajar
- [x] Barang yang tidak ada di file tidak dihapus
- [x] Riwayat harga, dan modal terkunci per transaksi
- [x] Kedua Excel sudah masuk Daftar Harga Pemasok (53 ribu barang). Barang masuk Master saat dipilih, dengan stok 0
- [x] Model mobil dan pemasok MANDO/HMI-QP terhubung otomatis *(permintaan tambahan)*
- [x] Barang "ALL" tampil untuk semua mobil Hyundai *(permintaan tambahan)*
- [x] Pemasok HMID = Hyundai Motor Indonesia

## Stok

- [x] Barang baru berstok 0 dan import tidak mengubah stok
- [x] Opname mencatat siapa dan kapan
- [x] Barang berstok 0 bisa dipakai di PKB; stok fisik diisi di layar PKB lalu dikurangi pemakaian
- [x] Pengisian boleh dilewati, ditandai "belum diopname", dan stok tidak minus

Pengisian stok muncul saat pekerjaan diselesaikan, bukan saat barang dipilih.

## Pembayaran dan laporan

- [x] Diskon jasa dan sparepart per item
- [ ] Harga borongan atau potongan atas total jasa *(permintaan tambahan)*. **Sebagian:** selesai dibuat, menunggu izin rilis
- [ ] Diskon Admin tidak boleh di bawah modal *(permintaan tambahan)*. **Sebagian:** selesai dibuat, menunggu izin rilis
- [x] DP dihitung dari total tagihan
- [x] Catatan "DP sudah dikonfirmasi ke Owner lewat telepon". Ditulis di isian catatan, tidak wajib
- [ ] Laporan margin harian, bulanan, tahunan. Tahap 5
- [ ] Rekap yang memisahkan jasa dan sparepart. Tahap 5

## Dokumen dan cetak (Tahap 5)

- [x] PDF penawaran, invoice, kwitansi, dan nota
- [ ] Jasa dan sparepart dipisah lalu ditotal
- [ ] KM mobil dan nomor telepon pelanggan di semua dokumen
- [ ] Nomor rekening di invoice
- [ ] Cetak 3 lapis

## Kendaraan dan riwayat (Tahap 6)

- [ ] Cari plat atau nomor rangka lalu pindah tangan. **Sebagian:** pencarian sudah ada, pindah tangan belum
- [ ] Riwayat servis mengikuti nomor rangka
- [ ] Halaman service record, termasuk riwayat dari pemilik lama

## Pengingat (Tahap 7)

- [x] Ganti oli 6 bulan, diulang dari servis terakhir, dengan tombol WhatsApp
- [ ] Tune up, servis rem, timing belt, dan oli power steering
- [ ] WhatsApp otomatis lewat API berbayar. Tidak termasuk rencana sekarang
