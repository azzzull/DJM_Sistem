# Kontrak revisi final P2-03

Ketentuan ini menggantikan langkah pemeriksaan manual pada kontrak registrasi 012 dan aturan katalog 011 yang membatasi koreksi nama ke Owner atau membolehkan penonaktifan merek dengan model aktif. Kontrak PRD dan migration historis tetap menjadi arsip sumber keputusan sebelumnya.

## Registrasi dan resolusi duplikasi

- Pendaftaran normal memakai pelanggan aktif, plat, dan merek aktif. Model, tahun, warna, VIN dan mesin opsional. Opsi **Kendaraan tanpa plat** mensyaratkan VIN atau nomor mesin yang diverifikasi oleh staf. Konfirmasi staf juga diperlukan bila VIN atau mesin tersedia pada alur normal. Form mempertahankan grid, urutan input, serta penambahan merek dan model inline.
- **Simpan Pelanggan** dan **Simpan Kendaraan** memvalidasi isian, memeriksa kandidat, lalu menyimpan jika hasil kosong. Error, timeout, atau respons yang tidak konsisten memblokir penyimpanan. Setelah percobaan tulis yang hasilnya belum diketahui, retry dengan draft yang sama memakai request key yang sama. Registrasi kendaraan tetap memeriksa ulang identitas dalam transaksi 012.
- Kandidat ditampilkan pada dialog yang sama. Kembali ke form mempertahankan draft. Pelanggan aktif existing dapat dipilih dengan ID kanonik, atau operator dapat mengonfirmasi **Tetap Tambah Pelanggan** secara eksplisit karena nama dan kontak dapat dipakai bersama.
- Kendaraan existing hanya dapat dipakai saat kandidat tunggal, aktif, dan kepemilikan sesuai pelanggan. Pilihan ini tersedia jika kecocokan kuat atau plat aktif cocok tanpa perbedaan identitas yang diketahui. Persetujuan operator memakai UUID existing. PKB membaca ulang daftar kepemilikan sebelum menampilkan kendaraan terpilih. Kepemilikan berbeda menuju tinjauan P2-04. Benturan identitas, hasil ambigu, kendaraan nonaktif, dan plat historis yang belum terverifikasi memblokir registrasi.
- Kandidat kendaraan menampilkan merek/model, plat, status, kepemilikan relatif, dan sinyal pencocokan. 013 menambahkan tahun dan warna bila tersedia. VIN dan mesin ditampilkan sebagai akhiran terbatas. Payload kandidat tidak memuat alamat, kontak pemilik, atau data finansial.

## RPC dan izin 013

| RPC | Izin dan efek |
|---|---|
| `djm_get_vehicle_detail` | Owner/Admin aktif. Menambahkan `row_version`, `brand_id` dan `model_id` ke hasil 012. |
| `djm_update_vehicle_details` | Owner/Admin aktif. Mengubah merek, model, tahun dan warna dengan versi baris. Pasangan baru harus aktif dan kanonik. Simpan snapshot sebelum/sesudah pada audit. |
| `djm_update_vehicle_identity` | Owner/Admin aktif untuk plat, mesin, dan pengisian VIN kosong. Perubahan VIN yang sudah tercatat memerlukan Owner. Semua perubahan wajib memiliki alasan dan konfirmasi verifikasi. |
| `djm_deactivate_vehicle` | Owner aktif dengan versi dan alasan. Blokir jika ada PKB aktif, titipan belum dilepas, kewajiban tagihan, atau pengingat aktif. Kepemilikan, identitas, dan histori tetap terhubung ke UUID yang sama. |
| `djm_update_vehicle_brand`, `djm_update_vehicle_model` | Owner/Admin aktif. Melanjutkan normalisasi nama, indeks unik, versi, audit, dan UUID kanonik dari 011. |
| `djm_deactivate_vehicle_brand`, `djm_deactivate_vehicle_model` | Owner aktif. Merek masih digunakan jika model atau kendaraan aktif merujuknya. Model masih digunakan jika kendaraan aktif merujuknya. Referensi historis yang nonaktif dipertahankan. |

Perubahan identitas dimulai dengan lock baris dan pemeriksaan versi, lalu mengambil advisory lock untuk nilai lama dan baru dalam urutan yang dipakai registrasi 012. Identitas baru diperiksa pada kendaraan lain, termasuk histori plat/mesin dan kendaraan nonaktif. Transaksi mempertahankan satu periode aktif per jenis. Saat periode aktif belum tercatat, nilai master lama disimpan dengan awal paling akhir yang diketahui dari histori atau waktu kendaraan masuk ke registry. Pergantian mesin dan koreksi salah input dibedakan dalam audit. Tanggal efektif opsional memakai tanggal WIB saat ini, dan tanggal sebelum pencatatan atau histori terbaru ditolak.

Penonaktifan mengambil lock kendaraan dan memeriksa kewajiban secara transaksional. Lock singkat atas tabel PKB, titipan, tagihan dan pembayaran gagal cepat saat ada penulis. Pengingat baru atau pengingat yang diaktifkan kembali harus terkait kendaraan aktif. Jalur transaksi tetap menggunakan schema internal `djm`, RPC publik, `require_staff`, search path terkunci, dan grant minimum.

## Rollout dan verifikasi

- Jalankan preflight agregat dan rekonsiliasi fingerprint pada baseline 012 sebelum merencanakan deployment. Benturan identitas, hubungan katalog aktif terhadap katalog nonaktif, atau pengingat aktif untuk kendaraan nonaktif perlu diselesaikan terlebih dahulu.
- Jalankan `pwsh -NoProfile -File supabase/tests/05_customer_management_concurrency.ps1 -VerifyVehicleRevision` pada fixture PostgreSQL 17. Runner menjalankan smoke dan race registrasi 012, smoke 013, serta race versi, perubahan identitas, dan penonaktifan katalog.
- Aktifkan `VITE_DJM_VEHICLE_MANAGEMENT_API` hanya setelah deployment 013 dan postflight target terverifikasi. Form satu aksi tetap dapat memakai API pelanggan yang sudah diterapkan dan registrasi 012. Selama flag 013 mati, koreksi katalog tetap dibatasi pada Owner dan UI penonaktifan katalog menunggu perlindungan 013.
- Penyelesaian kepemilikan menunggu P2-04. Pembuatan dan histori PKB menunggu Phase 3.

[Status migrasi](../../supabase/MIGRATION_STATUS.md)
