# P5-01 · Pengingat Ganti Oli, kartu Beranda, dan analitik Owner

**Status: disetujui pengguna dan dikerjakan di branch (25 Desember 2026).** Migration 059 sudah diuji lokal, belum diterapkan ke produksi. Sumber: PRD bagian 8 dan FR-16, Arsitektur bagian 7, `OPEN_DECISIONS.md`.

## Kondisi yang ditemukan

- Tabel dan RPC pengingat (003, 013) ada tetapi tidak punya UI. Produksi berisi nol event dan nol jadwal oli.
- `djm_record_oil_change` untuk sumber `djm` mensyaratkan `djm.service_lines` berstatus `performed`. Alur PKB sekarang memakai `djm.service_jobs`, sehingga servis di DJM tidak dapat menghasilkan jadwal tanpa migration tambahan. PRD juga meminta hitungan mulai dari pekerjaan selesai; RPC lama menunggu PKB `completed`.
- Kartu Beranda yang belum tersambung: Omzet hari ini, Menunggu persetujuan, Pengingat oli (Owner), Stok menipis (Admin). Panel Pengingat, panel Persetujuan/Aktivitas, dan halaman Laporan juga belum terisi.

## Pengingat Ganti Oli

1. Owner menandai jasa di Master Jasa sebagai **Ganti oli mesin** (penanda, bukan pencocokan nama). `JAS-000001 Ganti Oli` diusulkan ditandai sejak awal.
2. Saat pekerjaan dengan jasa bertanda diselesaikan lewat `djm_complete_pkb_job`, transaksi yang sama membuat satu event per PKB dengan tanggal selesai WIB. Jadwal = tanggal itu + 6 bulan kalender. Tanggal dapat dikoreksi; event lama di-void dan jadwal dihitung ulang, dengan audit.
3. Halaman `/pengingat-oli` (Owner dan Admin): Perlu dihubungi, Akan datang, Ditunda, Nonaktif. Aksi: Hubungi via WhatsApp (template, kirim manual), Catat Respons, Riwayat.
4. Respons: tidak menjawab (+6 bulan, dapat diubah), belum mau (pilih tanggal), sudah ganti di luar (tanggal diketahui atau tidak), jangan diingatkan, aktifkan kembali. Tunda tidak mengubah tanggal servis maupun jatuh tempo.
5. Detail Kendaraan dapat mencatat ganti oli di luar DJM untuk kendaraan tanpa riwayat.
6. Kontak mengikuti pemilik kendaraan saat ini. Tanpa nomor valid, tombol WhatsApp diganti arahan melengkapi kontak.
7. Daftar dibaca langsung dari database saat dibuka. Notifikasi/push harian memerlukan `pg_cron` yang belum terpasang, sehingga ditunda ke tahap terpisah.

## Kartu Beranda

| Peran | Kartu | Definisi | Membuka |
|---|---|---|---|
| Owner | Uang masuk hari ini | Pembayaran PKB dikurangi pengembalian + nota langsung lunas, hari ini WIB | Laporan |
| Owner | Menunggu persetujuan | Hitungan yang sama dengan Kotak Masuk Owner | Persetujuan |
| Owner | Servis aktif | Tetap (018) | Servis |
| Owner, Admin | Pengingat oli | Jadwal aktif dengan tanggal follow-up hari ini atau lewat | Pengingat Oli |
| Admin | Stok menipis | SKU aktif, minimum > 0, stok <= minimum (aturan 058) | Stok, tersaring |
| Admin | Mobil masuk, Sedang servis, Perlu persetujuan | Tetap (018) | Servis |

Panel bawah menampilkan lima pengingat terdekat dan lima pengajuan terbaru (Owner), atau kwitansi/nota yang menunggu keputusan dan kendaraan siap diambil (Admin).

## Analitik Owner (`/laporan`)

Periode: hari ini, 7 hari, 30 hari, bulan ini, bulan lalu. Dibandingkan dengan periode sebelumnya yang sama panjang.

- **Penjualan** dan **Uang masuk** ditampilkan terpisah, sesuai keputusan terbuka tentang omzet. Penjualan = kwitansi servis terbit + nota langsung lunas. Uang masuk termasuk uang muka.
- Grafik harian penjualan dan uang masuk; pembagian servis dan penjualan langsung.
- Pengeluaran belanja sparepart (definisi laporan 058, barang diterima).
- PKB masuk dan selesai; jasa terbanyak; sparepart terbanyak dipakai/dijual.
- Hanya Owner, ditegakkan di RPC. Laba/margin tidak termasuk: modal per pemakaian perlu diverifikasi dulu.

## Database

Satu migration additive 059: penanda jasa, pencatatan otomatis saat pekerjaan selesai, koreksi/void, daftar dan riwayat pengingat, ringkasan Beranda, serta laporan Owner. Tanpa DROP atau penghapusan data. Diuji di PostgreSQL lokal sebelum meminta izin penerapan ke produksi.

## Uji penerimaan

16 kriteria FR-16.11, batas hari WIB, akhir bulan/kabisat, idempotensi, dua pengguna bersamaan, penolakan anon dan Admin pada laporan, kecocokan angka kartu dengan halaman tujuannya, serta lebar 320-1440 px.

## Keputusan (25 Desember 2026)

1. Penanda jasa oli dan pencatatan otomatis saat pekerjaan selesai: disetujui.
2. Pekerjaan oli yang sudah selesai dibuatkan jadwal dari tanggal selesainya.
3. Laporan per tahun serta unduhan PDF dan CSV ditambahkan atas permintaan pengguna.
