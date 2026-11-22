# PRODUCT REQUIREMENTS DOCUMENT
## Diant Jaya Motor — Workshop Management System

**Developer:** Azzz Work  
**Client:** Diant Jaya Motor  
**Versi:** 0.2  
**Tanggal:** 19 November 2026  
**Status:** Draft — Internal Development  
**Target Platform:** Mobile-First Progressive Web Application (PWA)

---

## 1. Product Overview

Diant Jaya Motor Workshop Management System merupakan aplikasi operasional bengkel mobil berbasis web yang dirancang dengan pendekatan **mobile-first, user-friendly, secure, dan reliable**.

Sistem mengintegrasikan manajemen pelanggan, identitas kendaraan, pekerjaan servis, inventori sparepart, pembelian, transaksi, approval, dan laporan ke dalam satu platform.

Aplikasi digunakan oleh Owner dan Admin/Kasir. Mekanik tetap tercatat dalam sistem, tetapi tidak memiliki akses login pada versi awal.

### Product Principles

**Simplicity First**

Setiap aktivitas utama harus dapat diselesaikan melalui alur yang sederhana, dengan istilah yang mudah dimengerti oleh pengguna bengkel.

**Mobile-First Experience**

Aplikasi harus nyaman digunakan dari smartphone, bukan sekadar tampilan desktop yang diperkecil.

**Data Integrity by Design**

Seluruh transaksi operasional penting harus tervalidasi dan tidak boleh menghasilkan stok, pembayaran, atau approval yang tidak konsisten.

**Traceability**

Perubahan penting pada transaksi, stok, harga, dan persetujuan memiliki riwayat yang dapat diaudit.

**Scalable Architecture**

Struktur aplikasi harus memungkinkan penambahan fitur tanpa mengubah fondasi sistem secara besar-besaran.

---

## 2. User Roles & Permissions

### Owner

Memiliki akses penuh terhadap operasional, keuangan, approval, laporan, pengaturan harga, dan manajemen pengguna.

### Admin / Kasir

Mengelola pekerjaan sehari-hari, meliputi:

- Pelanggan dan kendaraan.
- Diagnosis, estimasi, PKB, dan revisi pekerjaan.
- Penugasan mekanik dan pencatatan progres.
- Pembelian dan pemakaian sparepart.
- Inventory, rak penyimpanan, dan stock opname.
- Pembuatan kwitansi dan pengajuan diskon.
- Pencatatan pembayaran.
- Pembuatan dokumen administrasi bengkel.

**Batasan:** Admin tidak boleh mengubah harga jual, menyetujui diskon sendiri, menyetujui koreksi stok sendiri, atau mengakses laporan finansial internal. Admin boleh mengetahui harga modal, sehingga pembatasan tampilan margin bukan jaminan kerahasiaan margin secara matematis.

### Mekanik

Tercatat sebagai data petugas pekerjaan, tanpa akun login.

### Customer

Tidak memiliki akun aplikasi. Akses hanya ke halaman tracking publik melalui mekanisme verifikasi yang aman.

---

## 3. User Experience & Design Requirements

### 3.1 Mobile-First Architecture

Aplikasi harus dirancang pertama kali untuk smartphone, lalu diadaptasi ke layar tablet dan desktop.

**Smartphone**

- Navigasi menggunakan fixed bottom navigation.
- Maksimal lima menu utama.
- Tata letak satu kolom.
- Tombol dan area sentuh berukuran nyaman.
- Form menggunakan input yang sesuai, termasuk keyboard angka untuk nominal dan nomor kendaraan.
- Pencarian cepat dan filter yang mudah digunakan.
- Aksi utama selalu mudah dijangkau.
- Tidak boleh terjadi horizontal overflow.
- Daftar panjang menggunakan card atau tampilan responsif ketika tabel tidak cocok.
- Mendukung safe area, keyboard virtual, dan orientasi layar.

**Desktop dan Tablet**

- Sidebar navigasi, dapat diperkecil bila diperlukan.
- Tabel data dengan sorting, pencarian, dan filter.
- Layout multi-kolom.
- Pemanfaatan ruang layar yang efisien.

### 3.2 Navigation Structure

Usulan bottom navigation Admin:

1. Beranda
2. Servis
3. Stok
4. Kasir
5. Lainnya

Usulan bottom navigation Owner:

1. Beranda
2. Persetujuan
3. Servis
4. Laporan
5. Lainnya

Navigasi dapat disesuaikan berdasarkan hasil usability testing.

### 3.3 Design System

**Brand Reference:** Identitas visual Diant Jaya Motor, dengan warna merah sebagai brand accent.

Palet awal yang diusulkan:

- Primary Red: `#B42318`
- Dark Charcoal: `#1F2937`
- Soft Background: `#F8FAFC`
- Surface: `#FFFFFF`
- Border: `#E5E7EB`

Warna final mengikuti logo asli DJM setelah aset diterima.

Desain menggunakan prinsip:

- Modern minimalism.
- White space yang konsisten.
- Hierarki tipografi jelas.
- Kontras teks yang baik.
- Penggunaan warna secara proporsional.
- Iconography sederhana dan konsisten.
- Feedback visual untuk setiap aksi.
- Empty state, loading state, dan error state yang informatif.

Warna status operasional tidak boleh bergantung pada warna saja; setiap status harus disertai label yang jelas.

### 3.4 Interaction Principles

- Menghindari input berulang.
- Data pelanggan dan kendaraan otomatis terisi apabila sudah terdaftar.
- Form panjang dipecah menjadi tahapan yang masuk akal.
- Tampilkan konfirmasi untuk tindakan yang berdampak pada stok atau pembayaran.
- Validasi input dilakukan seawal mungkin.
- Pesan kesalahan harus mudah dipahami, bukan berupa pesan teknis database.
- Perubahan data penting memberikan feedback keberhasilan yang jelas.
- Prioritaskan tindakan operasional yang sering digunakan.

---

## 4. Customer & Vehicle Management

### FR-01 — Master Data Pelanggan

Setiap pelanggan mempunyai identitas internal unik dan informasi kontak.

Data utama:

- ID pelanggan.
- Nama pelanggan.
- Nomor telepon.
- Alamat, bila diperlukan.
- Catatan pelanggan.
- Riwayat kunjungan.

Satu pelanggan dapat memiliki beberapa kendaraan.

### FR-02 — Master Data Kendaraan

Identitas kendaraan tidak boleh bergantung hanya pada nomor polisi.

**Data kendaraan:**

- ID kendaraan internal (permanen).
- Nomor polisi aktif.
- Nomor rangka / VIN.
- Nomor mesin.
- Merek.
- Model / tipe.
- Tahun.
- Warna.
- Kilometer terakhir.
- Pemilik atau pelanggan terkait.

Nomor rangka dan nomor mesin dicatat apabila tersedia dan telah diverifikasi.

### Vehicle Identity Rules

1. Setiap kendaraan menggunakan ID internal permanen yang tidak berubah ketika plat nomor berganti.
2. Perubahan nomor polisi tidak membuat kendaraan baru secara otomatis.
3. Perubahan pemilik kendaraan dicatat dalam histori kepemilikan.
4. Nomor rangka digunakan sebagai identifikasi tambahan yang kuat, dengan pemeriksaan duplikasi.
5. Nomor mesin dapat diperbarui apabila terjadi penggantian mesin.
6. Jika identitas belum lengkap, kendaraan tetap dapat didaftarkan dengan status kelengkapan data.
7. Riwayat servis tetap terkait kendaraan yang sama meskipun plat atau pemilik berubah.

**Catatan privasi:** Pergantian pemilik kendaraan tidak otomatis memberikan akses kepada pemilik baru terhadap informasi pribadi dan transaksi milik pemilik sebelumnya.

---

## 5. Service Order Management

### FR-03 — Vehicle Check-In

Admin mencatat:

- Pelanggan.
- Kendaraan.
- Kilometer saat datang.
- Tanggal dan jam masuk.
- Keluhan.
- Catatan awal.

### FR-04 — Diagnosis & Estimasi

Admin mencatat hasil diagnosis, kebutuhan sparepart, jasa, dan estimasi harga.

Pelanggan harus menyetujui estimasi sebelum pekerjaan dilakukan.

Persetujuan dapat diperoleh melalui WhatsApp atau telepon, kemudian dicatat oleh admin.

### FR-05 — Work Order / PKB

Setelah persetujuan, admin mengelola:

- Daftar pekerjaan.
- Mekanik yang ditugaskan.
- Status pengerjaan.
- Penggunaan sparepart.
- Jasa eksternal.
- Catatan hasil servis.

Satu Service Order dapat menggunakan kombinasi sparepart gudang, pembelian langsung, jasa internal, dan jasa pihak ketiga.

### FR-06 — Revisi Estimasi

Pekerjaan tambahan yang meningkatkan biaya harus mendapatkan persetujuan pelanggan.

Sistem menyimpan estimasi awal, revisi, tanggal, status, dan petugas yang mencatat persetujuan.

### FR-07 — Vehicle Handover

Untuk kendaraan yang ditinggal atau menginap, sistem menyediakan Surat Tanda Terima Titipan Kendaraan.

Dokumen memuat:

- Data pelanggan dan kendaraan.
- Tanggal/jam penerimaan.
- Kilometer dan level BBM.
- Checklist kelengkapan: STNK, dongkrak, kunci roda, ban serep, audio, dan barang lainnya.
- Kondisi kendaraan.
- Catatan tambahan.
- Tanda tangan atau kolom tanda tangan pada dokumen.
- Status kendaraan saat diserahkan kembali.

---

## 6. Inventory & Purchasing

### FR-08 — Master Sparepart

- Kode dan nama barang.
- Kategori dan merek.
- Satuan.
- Harga modal.
- Harga jual.
- Jumlah stok.
- Nomor rak.
- Status aktif.

Setiap sparepart mempunyai satu lokasi rak aktif pada MVP.

### FR-09 — Stock Movement

- Barang masuk.
- Pemakaian untuk servis.
- Penjualan langsung.
- Retur dan pembatalan.
- Penyesuaian hasil stock opname.

Pemakaian sparepart tidak boleh menghasilkan pengurangan stok ganda.

### FR-10 — Rack Management

- Pembuatan kode rak.
- Penempatan sparepart.
- Pencarian lokasi.
- Perpindahan lokasi rak.
- Riwayat perubahan lokasi.

Satu rak dapat berisi beberapa produk yang berkaitan.

### FR-11 — Stock Opname

Admin mencatat jumlah stok fisik dan selisih terhadap sistem.

Owner menyetujui koreksi sebelum saldo stok diperbarui.

### FR-12 — Purchasing & External Services

Sistem mendukung:

- Pembelian sparepart untuk gudang.
- Pembelian langsung dari toko lain untuk pekerjaan tertentu.
- Pencatatan supplier.
- Jasa eksternal, misalnya bubut.
- Harga modal dan nilai pembelian.
- Laporan pembelian.

Pembelian langsung untuk servis tidak wajib melalui Purchase Order formal.

---

## 7. Billing, Sales & Approval

### FR-13 — Kwitansi Bengkel

Admin menyusun rincian tagihan pekerjaan dan sparepart.

Owner melakukan approval sesuai kebijakan bengkel.

Diskon harus mendapatkan persetujuan owner.

Admin mencatat pembayaran yang diterima.

### FR-14 — Direct Sales

Penjualan sparepart langsung kepada pelanggan atau bengkel lain tidak memerlukan Service Order.

Transaksi menghasilkan nota tunai dan mencatat stok keluar sesuai aturan transaksi yang sah.

### FR-15 — Financial Access

Owner dapat melihat informasi keuangan dan laporan internal.

Admin hanya mendapatkan informasi yang diperlukan untuk melaksanakan operasional dan pembayaran.

---

## 8. Reports & Dashboard

### Owner Dashboard

- Omzet harian.
- Ringkasan pekerjaan servis.
- Total transaksi penjualan langsung.
- Pembelian sparepart.
- Pengeluaran yang tercatat.
- Aktivitas stok.
- Persetujuan yang menunggu tindakan.

### Admin Dashboard

- Kendaraan masuk hari ini.
- Pekerjaan yang berlangsung.
- Estimasi menunggu persetujuan.
- Pekerjaan selesai.
- Aktivitas inventory.
- Kwitansi yang menunggu approval.

### Laporan Prioritas

- Omzet harian.
- Laporan pembelian part.
- Pemakaian sparepart harian.
- Riwayat servis.
- Mutasi stok.
- Hasil stock opname.

---

## 9. Document Generation

Empat dokumen utama yang harus dapat dicetak:

1. PKB — Perintah Kerja Bengkel.
2. Kwitansi Bengkel.
3. Nota Cash / Kwitansi Tunai.
4. Surat Tanda Terima Titipan Kendaraan.

Template final mengikuti kebutuhan dan persetujuan Diant Jaya Motor.

---

## 10. Customer Service Tracking — Bonus Feature

**Status:** Proposed / Optional Enhancement

### 10.1 Objective

Memberikan kemudahan kepada pelanggan untuk melihat perkembangan pengerjaan kendaraan tanpa harus membuat akun.

Pengalaman pengguna mengadopsi konsep tracking resi ekspedisi, tetapi informasi yang ditampilkan adalah **status pekerjaan servis**, bukan lokasi kendaraan secara real-time.

### 10.2 Customer Flow

1. Admin membuat Service Order.
2. Sistem membuat kode atau tautan tracking unik.
3. Admin membagikan tautan melalui WhatsApp atau QR Code pada dokumen.
4. Pelanggan membuka halaman tracking.
5. Sistem menampilkan status pekerjaan terkini.
6. Status berubah ketika admin memperbarui progres di aplikasi.

### 10.3 Suggested Statuses

- Kendaraan Diterima.
- Dalam Pemeriksaan.
- Menunggu Persetujuan Estimasi.
- Menunggu Pengerjaan.
- Sedang Dikerjakan.
- Menunggu Sparepart.
- Pemeriksaan Akhir.
- Siap Diambil.
- Selesai.

Status harus diatur agar mencerminkan kondisi sebenarnya. Tidak semua pekerjaan wajib melalui setiap status.

### 10.4 Tracking Information

Informasi publik dibatasi pada:

- Nomor referensi servis.
- Identitas kendaraan yang disamarkan seperlunya.
- Status servis.
- Waktu pembaruan terakhir.
- Timeline perkembangan.
- Informasi bahwa kendaraan siap diambil, jika berlaku.

Data berikut tidak boleh ditampilkan secara publik:

- Harga modal atau margin.
- Nomor rangka/mesin lengkap.
- Alamat serta nomor telepon pelanggan.
- Catatan internal mekanik.
- Dokumen pribadi.
- Data atau riwayat pemilik kendaraan sebelumnya.

### 10.5 Security Requirements

Nama pelanggan, plat nomor, nomor rangka, atau nomor mesin tidak boleh menjadi satu-satunya bukti hak akses.

**Pendekatan yang dipilih:**

- Kode tracking acak yang sulit ditebak.
- QR Code atau tautan unik.
- Token berbeda untuk setiap Service Order.
- Token dapat kedaluwarsa atau dicabut.
- Pembatasan jumlah percobaan akses.
- Endpoint publik hanya mengembalikan informasi yang diizinkan.

Apabila diperlukan pencarian berdasarkan identitas kendaraan ketika kode tracking hilang, harus ditambahkan verifikasi lain yang sesuai, bukan langsung membuka hasil pencarian.

### 10.6 Feature Scope

Untuk versi awal, tracking cukup berupa halaman read-only dengan pembaruan status manual dari admin.

Tidak memerlukan akun pelanggan, integrasi WhatsApp API otomatis, maupun pelacakan GPS.

Fitur ini merupakan bonus kandidat dan hanya masuk MVP apabila pengujian, keamanan, serta estimasi pengerjaannya masih sesuai ruang lingkup proyek.

---

## 11. Non-Functional Requirements

### NFR-01 — Performance

Aplikasi harus responsif pada smartphone kelas menengah dengan koneksi seluler normal.

Target pengembangan awal:

- Halaman utama berupaya tampil dalam sekitar 3 detik pada skenario pengujian 4G yang ditentukan.
- Navigasi terasa responsif dan menampilkan feedback ketika memuat data.
- Menggunakan code splitting, lazy loading, pagination, dan optimasi query sesuai kebutuhan.
- Menghindari pemuatan seluruh inventory atau history sekaligus.
- Menghindari render ulang komponen yang tidak diperlukan.
- Gambar dan dokumen dioptimalkan ukurannya.

Target performa akan diuji pada perangkat nyata dan dapat disesuaikan menurut kondisi jaringan serta kapasitas layanan.

### NFR-02 — PWA

- Web app manifest.
- Ikon aplikasi.
- Instalasi ke home screen pada browser/perangkat yang mendukung.
- Tampilan standalone bila didukung.
- HTTPS.
- Service worker untuk caching aset statis yang aman.
- Indikator koneksi ketika jaringan terganggu.

**Pendekatan awal: Online-first.**

Perubahan data operasional penting tidak boleh dianggap berhasil ketika server belum mengonfirmasi penyimpanan. Offline transaction sync belum termasuk MVP.

### NFR-03 — Backend & Data Integrity

- PostgreSQL sebagai sumber kebenaran utama.
- Foreign key dan constraints.
- Validasi pada database/backend, bukan hanya frontend.
- Transaksi atomik untuk mutasi stok dan proses yang saling bergantung.
- Pencegahan duplikasi melalui idempotency.
- Tidak memperbolehkan stok negatif pada alur normal kecuali aturan khusus telah disetujui.
- Audit log untuk transaksi dan perubahan penting.
- Penanganan kegagalan jaringan dan pengulangan request.
- Proteksi terhadap race condition saat transaksi bersamaan.

### NFR-04 — Security

- Supabase Authentication untuk Owner dan Admin.
- Role-Based Access Control.
- Row Level Security.
- Pembatasan akses kolom dan data sensitif.
- Operasi berisiko menggunakan fungsi backend/database yang tervalidasi.
- Tidak mengekspos secret key atau service-role key pada frontend.
- Session management yang aman.
- Input validation.
- Rate limiting untuk endpoint yang berisiko.
- Perlindungan data pelanggan dan dokumen.
- Pengujian permission menggunakan akun Owner, Admin, dan pengguna anonim.

### NFR-05 — Data Backup & Recovery

- Backup database ke penyimpanan terpisah.
- Jadwal backup dan retensi ditentukan sebelum go-live.
- Pengujian restore.
- Dokumentasi pemulihan data.
- Pemantauan kapasitas database dan storage.

Sistem harus memiliki prosedur pemulihan ketika terjadi kesalahan pengguna, kehilangan data, atau gangguan layanan.

### NFR-06 — Usability

- Desain konsisten.
- Form dan alur mudah dipahami.
- Feedback error dan success jelas.
- Navigasi konsisten antara modul.
- Mobile tidak memiliki horizontal overflow.
- Pengujian dengan skenario admin bengkel yang sebenarnya.
- Hindari langkah dan konfirmasi berulang yang tidak diperlukan.

---

## 12. Technical Stack

| Layer | Technology |
|---|---|
| Frontend | React + TypeScript + Vite |
| Styling | Tailwind CSS |
| PWA | Web Manifest + Service Worker |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| Authorization | RBAC + RLS + pembatasan akses data |
| Server Logic | PostgreSQL Functions / Supabase Edge Functions |
| Storage | Supabase Storage sesuai kebutuhan |
| Hosting | Netlify |
| Documents | PDF Generation |

Untuk fitur tracking publik, request diproses melalui endpoint terkontrol yang hanya mengembalikan data status aman. Tabel pelanggan dan servis tidak diberikan akses baca publik secara langsung.

---

## 13. Acceptance Criteria

Aplikasi harus memenuhi kriteria berikut sebelum digunakan secara operasional:

1. Dapat digunakan dengan nyaman pada smartphone tanpa horizontal overflow.
2. Menyediakan bottom navigation pada smartphone dan sidebar pada layar lebih besar.
3. PWA dapat dipasang ke home screen pada perangkat yang mendukung.
4. Admin dapat menyelesaikan alur servis inti tanpa mengisi data pelanggan yang sama berulang kali.
5. Kendaraan tetap dikenali meskipun nomor polisi berubah.
6. Riwayat nomor polisi dan kepemilikan tersimpan.
7. Perubahan stok hanya terjadi melalui transaksi yang tervalidasi.
8. Pengulangan request tidak mengurangi stok dua kali.
9. Admin tidak dapat mengubah harga jual melalui UI maupun manipulasi API.
10. Approval owner tidak dapat dipalsukan menggunakan akun admin.
11. Empat dokumen operasional dapat dihasilkan dengan benar.
12. Dashboard owner dan admin menampilkan data sesuai hak akses.
13. Sistem mampu menangani kegagalan koneksi tanpa melaporkan transaksi gagal sebagai berhasil.
14. Backup dan restore telah diuji.
15. Tidak ada data finansial internal atau data pribadi sensitif yang terbuka melalui endpoint publik.
16. Bila tracking diaktifkan, hanya pemegang kode tracking valid yang dapat melihat informasi servis yang diizinkan.

---

## 14. Scope & Prioritization

### Core MVP — Wajib

- Mobile-first responsive PWA.
- Owner dan Admin/Kasir.
- Pelanggan dan identitas kendaraan lengkap.
- Service Order, diagnosis, estimasi, PKB, dan approval.
- Titipan kendaraan.
- Inventory, nomor rak, dan stock opname.
- Pembelian barang dan jasa luar.
- Kwitansi, diskon, dan penjualan langsung.
- Laporan utama.
- Database security, audit, backup, dan pengujian.

### Enhancement — Opsional

- Customer tracking tanpa login.
- Notifikasi progres otomatis.
- Customer self-service.
- Advanced analytics.
- Import data historis berskala besar.
- Integrasi pihak ketiga berbayar.

Prioritas utama pengembangan adalah stabilitas dan keakuratan fungsi operasional inti, bukan jumlah fitur.

---

## 15. Open Decisions

Keputusan yang belum dikunci:

- Approval final untuk kwitansi tanpa diskon dan nota tunai.
- Detail status pembayaran parsial atau DP.
- Prosedur retur sparepart dan pembatalan transaksi setelah pencatatan stok.
- Jadwal stock opname.
- Format laporan pembelian part.
- Template final empat dokumen.
- Detail visual berdasarkan logo asli Diant Jaya Motor.
- Apakah customer tracking dimasukkan sebagai bonus MVP atau tahap setelah MVP.
- Mekanisme alternatif jika pelanggan kehilangan kode tracking.

---

**End of PRD v0.2**

*Dokumen kerja Azzz Work — Diant Jaya Motor Workshop Management System.*

---

# ADDENDUM PRD v0.3 — PENAMBAHAN MODUL PENGINGAT GANTI OLI

**Jenis perubahan:** Penambahan fitur saja. Seluruh isi PRD v0.2 di atas tetap berlaku dan tidak diubah.  
**Tanggal addendum:** 19 November 2026  
**Modul:** Oil Change Reminder & Customer Follow-Up  
**Kode requirement:** FR-16  
**Prioritas:** Wajib (permintaan Owner), pengiriman WhatsApp manual.

## 16. FR-16 — Oil Change Reminder & Customer Follow-Up

### 16.1 Tujuan

Membantu Owner dan Admin/Kasir menindaklanjuti jadwal pergantian oli kendaraan pelanggan setiap **6 bulan kalender sejak tanggal pergantian oli terakhir yang benar-benar terjadi**. Sistem memberikan notifikasi dalam aplikasi agar petugas dapat mengirim pesan pengingat secara manual melalui WhatsApp. Jadwal harus diperbarui akurat ketika ada pergantian oli baru dan tidak boleh berubah hanya karena pesan WhatsApp diabaikan.

### 16.2 Ruang Lingkup Fitur

- Setiap kendaraan dapat mempunyai jadwal pengingat ganti **oli mesin** yang terhubung ke `vehicle_id` permanen, bukan berdasarkan nomor polisi.
- Jadwal dibuat atau diperbarui setelah pencatatan pergantian oli mesin yang selesai dan sah, baik di DJM maupun penggantian di luar bengkel yang diinformasikan pelanggan.
- Periode default jatuh tempo: enam bulan kalender sejak **tanggal penggantian aktual**; tidak dihitung dari tanggal kwitansi, tanggal follow-up, atau tanggal entry data bila berbeda.
- Dashboard Owner/Admin menampilkan pengingat jatuh tempo, terlambat, ditunda, dan dinonaktifkan sesuai hak akses.
- Owner/Admin dapat membuka WhatsApp pelanggan melalui template pesan; pengiriman pesan tetap manual dan tidak memerlukan WhatsApp Business API berbayar.
- Hasil komunikasi dicatat, termasuk tanggal, petugas, metode kontak, respons pelanggan, dan tindakan lanjutan.
- Pelanggan dapat meminta agar pengingat dihentikan; petugas dapat menonaktifkannya dan mengaktifkan kembali bila diizinkan pelanggan.

### 16.3 Alur Dasar Penggantian Oli di DJM

1. Admin mencatat jenis pekerjaan **Ganti Oli Mesin** pada Service Order kendaraan.
2. Ketika pengerjaan benar-benar selesai, admin mencatat tanggal pergantian aktual dan mengonfirmasi pekerjaan selesai.
3. Backend membuat `vehicle_maintenance_event` baru yang terkait ke kendaraan dan Service Order; apabila event sama telah tercatat, sistem tidak menduplikasinya.
4. Sistem menetapkan tanggal jatuh tempo berikutnya = tanggal pergantian aktual + **6 bulan kalender**.
5. Jadwal pengingat lama untuk jenis oli yang sama diperbarui secara atomik, dan hasil follow-up sebelumnya tetap tersimpan sebagai history.
6. Ketika tanggal pengingat tiba, Owner/Admin melihat item pada daftar pengingat dan dapat menghubungi pelanggan.
7. Pencatatan penggantian oli yang lebih baru me-reset jadwal dari tanggal penggantian terbaru, bukan dari reminder sebelumnya.

### 16.4 Hasil Follow-Up Pelanggan dan Perubahan Jadwal

| Respons / Kejadian | Aksi yang Diizinkan | Perubahan Jadwal |
|---|---|---|
| Oli diganti lagi di DJM | Gunakan event servis selesai yang terbaru | Tanggal jatuh tempo = tanggal penggantian baru + 6 bulan |
| Sudah ganti oli di bengkel lain, tanggal diketahui | Catat event eksternal, sumber informasi pelanggan dan tanggal aktual | Tanggal jatuh tempo = tanggal penggantian eksternal + 6 bulan |
| Sudah ganti di tempat lain, tanggal tidak diketahui | Catat respons dengan tanggal tidak diketahui; minta konfirmasi bila memungkinkan | **Jangan** memalsukan tanggal pergantian; jadwal kontak boleh diatur manual, jatuh tempo berbasis servis belum bisa dihitung ulang dengan tepat |
| Tidak menjawab WhatsApp/telepon | Catat hasil `no_response` dan tunda follow-up | `next_followup_at` dapat digeser, default contoh +6 bulan sejak tanggal kontak; **tanggal pergantian dan jatuh tempo servis tetap** |
| Belum mau ganti oli | Catat `not_ready` dan pilih tanggal kontak berikutnya | Hanya jadwal follow-up berubah |
| Tidak ingin diingatkan | Catat `opt_out` dan nonaktifkan reminder | Tidak mengirim/munculkan reminder aktif sampai diaktifkan kembali dengan persetujuan yang sesuai |
| Mengaktifkan kembali reminder | Admin/Owner mengaktifkan, setelah memastikan kontak pelanggan saat ini | Jadwal dihitung dari event penggantian aktual terakhir yang valid, atau diatur follow-up manual bila data aktual belum tersedia |

**Aturan utama:** `last_oil_change_at`, `maintenance_due_at`, dan `next_followup_at` merupakan tiga data berbeda. Tidak boleh saling menimpa secara otomatis.

### 16.5 Contoh Skenario

- Penggantian oli mesin selesai pada **19 November 2026**. Jatuh tempo berikutnya: **19 Mei 2027**.
- Pada 19 Mei 2027, admin mengirim reminder dan pelanggan tidak menjawab. Jika dipilih tunda 6 bulan, `next_followup_at` menjadi **19 November 2027**, tetapi `maintenance_due_at` tetap **19 Mei 2027** dengan catatan belum ada penggantian oli terkonfirmasi.
- Pada 4 Juni 2027 pelanggan kemudian mengganti oli di DJM. Setelah servis selesai dan dicatat, `maintenance_due_at` menjadi **4 Desember 2027**. Penundaan yang merujuk siklus lama tidak boleh mengalahkan jadwal baru.
- Jika pelanggan menyatakan telah mengganti oli di tempat lain pada 10 Mei 2027, admin mencatat tanggal dan sumber eksternal; jadwal berikutnya menjadi **10 November 2027**.

### 16.6 Tampilan dan UX Mobile-First

Menu **Pengingat Oli** dapat diakses dari area Operasional/Lainnya dan ringkasan notifikasi Beranda, tanpa menambah tab bottom navigation melebihi batas lima menu yang sudah ditetapkan pada PRD v0.2.

Informasi tiap kartu pengingat:

- Nama pelanggan aktif dan kendaraan.
- Nomor polisi yang berlaku sekarang, bila ada.
- Tanggal terakhir ganti oli aktual yang tercatat, beserta sumber (DJM / laporan pelanggan dari luar).
- Jatuh tempo servis berikutnya.
- Tanggal follow-up berikutnya, bila berbeda.
- Label status yang jelas: Jatuh Tempo, Terlambat, Ditunda, Nonaktif, atau Selesai/Reset.
- Aksi utama: **Hubungi via WhatsApp**, **Catat Respons**, dan **Lihat Riwayat**.

Petugas tidak perlu mengisi ulang identitas pelanggan atau kendaraan. Tindakan follow-up harus dapat dilakukan melalui form ringkas yang mudah dipahami di HP. Ketika nomor pelanggan tidak ada atau tidak valid, tombol WhatsApp tidak boleh membuka nomor yang salah; sediakan arahan untuk melengkapi kontak.

### 16.7 Hak Akses dan Privasi

- Owner dan Admin/Kasir dapat melihat reminder serta mencatat follow-up sesuai cakupan operasional yang telah ditentukan.
- Mekanik tidak mempunyai akses login.
- Sistem menggunakan **kontak pemilik/pelanggan yang berlaku saat ini**. Ketika kendaraan berpindah tangan, petugas harus memastikan nomor yang dihubungi telah benar dan berhak menerima komunikasi terkait kendaraan tersebut.
- Jangan tampilkan nomor rangka/mesin penuh atau detail servis pribadi dalam template WhatsApp.
- Status `opt_out` harus dihormati. Pengingat tidak boleh diaktifkan otomatis hanya karena ada histori kendaraan baru tanpa memperhatikan preferensi kontak.
- Pembuatan link WhatsApp bukan bukti pesan terkirim; admin harus mencatat hasil follow-up secara eksplisit.

### 16.8 Aturan Backend & Data Integrity

1. Jadwal diidentifikasi oleh pasangan `vehicle_id` + `maintenance_type` (untuk modul awal: `engine_oil`) sehingga tidak tercampur dengan oli transmisi atau jenis servis lain.
2. Gunakan tanggal lokal bengkel (`Asia/Jakarta`) untuk penentuan hari jatuh tempo dan notifikasi. Penambahan enam bulan memakai **bulan kalender**, bukan 180 hari; tanggal di akhir bulan yang tidak ada pada bulan tujuan disesuaikan dengan hari terakhir bulan tujuan.
3. Event pergantian oli hanya menjadi dasar reset setelah status penggantian dikonfirmasi selesai. Membuat estimasi atau draft PKB saja tidak me-reset pengingat.
4. Pencatatan ulang request, retry jaringan, perubahan tampilan, atau cetak ulang kwitansi tidak boleh membuat duplikat event atau mereset jadwal dua kali.
5. Perubahan event masa lalu tidak boleh menggantikan event terbaru secara keliru; backend memilih pergantian aktual terakhir yang valid berdasarkan tanggal kejadian, dengan audit koreksi.
6. Pada transaksi yang membatalkan atau membetulkan catatan servis, jadwal dihitung ulang dari riwayat event valid yang tersisa dan perubahan dicatat pada audit log.
7. Penundaan `no_response` tidak mengubah data pergantian oli aktual maupun jatuh tempo servis. Notifikasi aktif untuk siklus yang ditunda harus mengikuti `next_followup_at`, agar tidak muncul setiap hari sebagai tugas follow-up baru.
8. Penggantian oli baru membatalkan follow-up tertunda yang masih merujuk siklus pergantian lama.
9. Tidak boleh ada lebih dari satu jadwal aktif untuk kendaraan dan jenis perawatan yang sama. Perubahan jadwal harus atomik dan aman terhadap dua admin yang mengubah data hampir bersamaan.
10. Petugas dan waktu perubahan, sumber informasi, nilai lama/baru, serta alasan override manual harus disimpan dalam audit trail.
11. Halaman tracking pelanggan (fitur bonus pada PRD v0.2), jika nantinya diaktifkan, tidak boleh secara otomatis mengekspos daftar pengingat, data kontak, atau histori follow-up internal.

### 16.9 Struktur Data yang Diusulkan

**`vehicle_maintenance_events`** — fakta kejadian perawatan: `id`, `vehicle_id`, `maintenance_type`, `occurred_at`, `source` (`djm` / `external_self_reported`), `service_order_id` (opsional), `reported_by_customer_id` (opsional), `recorded_by_user_id`, `status`, `notes`, `created_at`, `updated_at`.

**`maintenance_schedules`** — satu jadwal aktif per kendaraan dan jenis perawatan: `id`, `vehicle_id`, `maintenance_type`, `latest_event_id`, `maintenance_due_at`, `next_followup_at`, `reminder_enabled`, `followup_status`, `snoozed_until`, `last_contacted_at`, `updated_at`, `version`.

**`maintenance_reminder_logs`** — histori tindakan follow-up: `id`, `schedule_id`, `vehicle_id`, `actor_user_id`, `contact_method`, `contacted_at`, `outcome`, `previous_followup_at`, `next_followup_at`, `notes`, `created_at`.

**`app_notifications`** *(opsional untuk implementasi)* — ringkasan notifikasi internal Owner/Admin, dengan unique reference ke jadwal dan siklus jatuh tempo untuk mencegah duplikasi.

Tabel/kolom adalah usulan tambahan addendum; detail akhir dan constraint dikunci pada tahap database schema, tanpa mengganti requirement v0.2.

### 16.10 Mekanisme Pemeriksaan Jatuh Tempo

- Backend melakukan pemeriksaan jadwal jatuh tempo setidaknya sekali per hari melalui mekanisme terjadwal yang tersedia di lingkungan deployment.
- Dashboard juga memuat daftar pengingat jatuh tempo langsung dari data terkini agar petugas tetap dapat melihatnya walaupun proses terjadwal terlambat/gagal.
- Pemeriksaan berulang tidak boleh menghasilkan notifikasi duplikat untuk kendaraan, jenis perawatan, dan siklus pengingat yang sama.
- Pengiriman WhatsApp tetap dilakukan manual melalui aplikasi WhatsApp; tidak ada klaim bahwa notifikasi WhatsApp telah otomatis terkirim.

### 16.11 Acceptance Criteria Tambahan

1. Penggantian oli 19 November 2026 menghasilkan jadwal berikutnya 19 Mei 2027.
2. Penggantian baru pada 4 Juni 2027 mengganti jadwal menjadi 4 Desember 2027, bukan enam bulan dari reminder terakhir.
3. Pelanggan tidak menjawab: follow-up dapat ditunda enam bulan, namun tanggal pergantian aktual dan jatuh tempo lama tidak berubah.
4. Pelanggan menyatakan mengganti oli di luar: jika tanggal diketahui, jadwal dihitung dari tanggal tersebut dan sumber eksternal tercatat.
5. Jika tanggal penggantian luar tidak diketahui, sistem tidak boleh mengisi tanggal pergantian fiktif.
6. `opt_out` menghentikan pengingat aktif dan riwayat komunikasi tetap tersedia untuk petugas berwenang.
7. Perubahan nomor polisi atau pemilik tidak membuat jadwal ganti oli ganda untuk kendaraan yang sama.
8. Penggantian oli mesin tidak me-reset jadwal oli transmisi, dan sebaliknya.
9. Request yang sama dikirim ulang tidak menciptakan event duplikat maupun jadwal baru yang berbeda.
10. Dua pengguna yang melakukan update bersamaan tidak menghasilkan dua jadwal aktif atau hilangnya histori.
11. Pembatalan/koreksi pekerjaan ganti oli mengembalikan perhitungan jadwal ke event valid terakhir.
12. Owner/Admin dapat mengakses daftar pengingat dan menghubungi pelanggan melalui WhatsApp secara manual dari perangkat mobile.
13. Membuka WhatsApp tidak otomatis menandai pesan berhasil dikirim.
14. Semua tindakan follow-up menyimpan waktu, pelaksana, dan hasilnya dalam histori.
15. Tanggal akhir bulan dan tahun kabisat dihitung dengan benar menggunakan penambahan enam bulan kalender.
16. Data pengingat dan kontak pelanggan tidak dapat dibaca oleh pengguna publik tanpa izin.

### 16.12 Batasan Scope Tambahan

**Termasuk:** pengingat internal aplikasi, enam bulan kalender sebagai default, reset berdasarkan servis aktual, pencatatan servis luar, snooze, opt-out, histori follow-up, template WhatsApp manual, dan validasi backend.

**Belum termasuk:** pengiriman WhatsApp otomatis atau API berbayar, broadcast marketing, prediksi pergantian berdasarkan sensor kendaraan, dan aplikasi pelanggan dengan login.

**Akhir Addendum PRD v0.3.**
