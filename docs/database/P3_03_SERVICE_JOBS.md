# P3-03 · Pekerjaan Servis dan Progres Mekanik

Migration 021 menambahkan pekerjaan servis dan riwayat per pekerjaan. Pengguna menyetujui batas akses RPC dan RLS untuk objek baru P3-03. [PRD FR-04–06](../prd/DJM_PRD_v0.3_CANONICAL.md#fr-04--diagnosis--estimasi) · [Alur Servis](../architecture/DJM_Architecture_Business_Logic_v1.0.md) · [Kontrak PKB](P3_02B_PKB_MANAGEMENT.md) · [Migration 021](../../supabase/migrations/20261123002100_021_service_jobs.sql)

## Baseline

Detail Servis `/servis/:id` memakai `PkbDetailPage`, profil pelanggan berdasarkan UUID dari migration 020, kartu kendaraan, dan kartu penugasan mekanik dari RPC 019–020. Satu PKB dapat memiliki banyak penugasan mekanik. `djm.diagnoses` mencatat diagnosis tingkat PKB. `djm.service_lines` menyimpan item estimasi dan transaksi dengan kuantitas serta snapshot harga. Baseline belum memiliki entitas pekerjaan operasional dengan status, penanggung jawab, dan riwayat per pekerjaan.

## Alur operasional sebelum penyelarasan

1. **Terima kendaraan.** Buat PKB dengan pelanggan, kendaraan, keluhan atau permintaan, kilometer, detail penerimaan, dan tim mekanik jika diketahui. PKB mulai berstatus `received`.
2. **Tentukan kebutuhan.** Pilih jalur sesuai informasi saat kendaraan diterima.
   - **Permintaan jelas.** Dari **Tahap Servis**, pilih **Tambah Usulan Servis**. Deskripsi usulan dapat disimpan tanpa hasil pemeriksaan dan tanpa transisi PKB.
   - **Keluhan perlu diperiksa.** Pilih **Periksa Kendaraan** dan centang mekanik pemeriksa. RPC tugas menyimpan pemeriksaan dan memakai transisi `received → diagnosing` dari 019 dalam satu transaksi. **Catat Hasil Pemeriksaan** menyimpan temuan dan rekomendasi beserta snapshot pemeriksa. Hasil dapat dicatat sebelum ada usulan.
3. **Usulan dan persetujuan.** Usulan berstatus `planned` dan ditampilkan terpisah dari pengerjaan. Estimasi jasa, komponen, harga, dan keputusan pelanggan per item menunggu kontrak estimasi serta persetujuan. UI menjelaskan batas tersebut dan hanya menyediakan **Mulai Pengerjaan** jika server mengembalikan item yang dapat dimulai.

Pemilih kartu menampilkan mekanik aktif saat pemeriksaan dimulai atau penugasan pekerjaan diatur. Usulan baru cukup dengan deskripsi. Owner/Admin yang menyimpan catatan dicatat terpisah dari mekanik pada tugas.

## Kontrak pekerjaan

- Satu PKB dapat memiliki beberapa pekerjaan dengan UUID dan deskripsi masing-masing. Deskripsi dapat disunting selama direncanakan dan belum terhubung ke item estimasi. Temuan diagnosis dan catatan pengerjaan ditambahkan sebagai entri riwayat yang menyimpan waktu server, UUID, serta nama petugas saat pencatatan. Koreksi dibuat sebagai entri baru. PKB Selesai atau Dibatalkan menyediakan pembacaan saja.
- Penanggung jawab opsional ketika merencanakan pekerjaan. Mulai, catat progres, dan selesaikan pekerjaan memerlukan mekanik aktif pada tugas tersebut. Relasi baru memakai UUID mekanik dan UUID tugas, serta menyimpan waktu penetapan, pelepasan, dan pencatatan kegiatan. Event historis menyimpan snapshot mekanik pada saat pencatatan.
- Penyimpanan memvalidasi sesi, PKB, penugasan, dan versi pekerjaan dalam satu transaksi. Lock PKB didapat sebelum lock pekerjaan dan mekanik agar selaras dengan perubahan penugasan 019. `djm.command_requests` mengembalikan hasil awal untuk replay dengan UUID permintaan dan payload yang sama. Permintaan yang memakai ulang UUID dengan payload berbeda serta update berdasarkan versi lama ditolak. Perubahan data dan riwayat dikomit bersama. Trigger melindungi entri riwayat dari pembaruan, penghapusan, dan truncate.

| Status pekerjaan | Aturan |
| --- | --- |
| `planned` · Usulan | Status awal untuk usulan baru sejak PKB diterima. Staf dapat memilih mekanik yang memenuhi syarat. Riwayat diagnosis per pekerjaan dari 021 tetap dapat dibaca. |
| `in_progress` · Dikerjakan | Transisi dari `planned` mensyaratkan mekanik yang memenuhi syarat dan UUID item estimasi dengan bukti persetujuan pelanggan untuk pekerjaan itu pada PKB yang sama. Staf dapat menambahkan progres. |
| `completed` · Selesai | Transisi dari `in_progress` menyimpan catatan penyelesaian dan waktu server. Status akhir untuk pekerjaan tersebut. |

Status pekerjaan berdiri sendiri. RPC pekerjaan mempertahankan status PKB dan memverifikasi item jasa yang terhubung dengan versi estimasi `accepted` pada UUID PKB yang sama, serta persetujuan `approved` dengan waktu konfirmasi yang valid. Alur pencatatan persetujuan pelanggan dan pengaitan item estimasi masih menjadi dependensi. RPC P3-03 tidak menerima UUID item estimasi dari klien. Modul estimasi yang kelak disetujui harus mengaitkan item ke pekerjaan secara transaksional, menjaga ruang lingkup pekerjaan yang disetujui, dan mencatat perubahan dalam riwayat. Pada PKB tanpa bukti yang terhubung, batas operasional fase ini adalah rencana dan diagnosis.

Baseline menyimpan satu keputusan per versi estimasi. Kontrak berikutnya harus memastikan keputusan parsial memberi bukti eksplisit hanya untuk item yang disetujui dan menjaga riwayat item yang ditolak sebelum pengaitan item diaktifkan.

## RPC dan izin

| RPC `public` | Kontrak |
| --- | --- |
| `djm_list_service_jobs` | UUID PKB, offset dan batas halaman. Mengembalikan daftar pekerjaan, status, alasan tertahan, dan opsi penugasan mekanik aktif pada PKB. |
| `djm_get_service_job` | UUID PKB dan pekerjaan, offset dan batas halaman. UUID pekerjaan kosong membaca riwayat pemeriksaan PKB. UUID terisi membaca detail dan riwayat pekerjaan. |
| `djm_save_service_job` | UUID PKB dan permintaan, aksi beserta isian yang sesuai. UI memakai aksi usulan, mulai, progres, dan selesai. Pekerjaan yang memakai relasi baru memperoleh mekanik dari tugasnya. |
| `djm_save_workshop_task` | Menetapkan atau mengoreksi pemeriksa, mencatat temuan, mengedit usulan, dan mengubah mekanik pekerjaan dengan UUID tugas serta versi. |
| `djm_get_workshop_context` | Pemeriksaan, ringkasan mekanik, status dan riwayat keberadaan, serta ringkasan serah terima terdahulu per UUID PKB. |
| `djm_record_vehicle_custody` | Mencatat keadaan kendaraan dengan UUID PKB, UUID permintaan, versi yang dibaca, dan rincian opsional. |

`EXECUTE` diberikan kepada role database `authenticated` pada ketiga fungsi baru. Setiap fungsi memakai `djm.require_staff()` untuk membatasi akses ke Owner/Admin aktif serta `SECURITY DEFINER` dengan `search_path` kosong. Tabel pekerjaan dan riwayat di `djm` memakai RLS tanpa policy atau grant tabel untuk klien. Mekanik tetap master data. Grant, policy dan role untuk fitur aktif dipertahankan.

Migration 022 memakai `djm.diagnoses` untuk hasil pemeriksaan dan `djm.audit_logs` untuk snapshot petugas serta mekanik. Penulisan hanya pada status `diagnosing`, terkunci pada PKB, menolak penugasan lintas PKB atau nonaktif, dan memakai UUID permintaan untuk replay. Dua fungsi mempertahankan signature dan ACL 021. [Migration 022](../../supabase/migrations/20261124002200_022_pkb_inspection_workflow.sql)

## Integrasi dan verifikasi

Integrasi awal menampilkan **Tahap Servis**, **Hasil Pemeriksaan**, **Usulan Servis**, dan **Pengerjaan Servis**. Komponen bersama `DetailSection`, `Card`, `MechanicCardInfo`, `StatusBadge`, `DialogShell`, dan `SelectField` dipakai kembali. Daftar dimuat ulang setelah respons simpan terkonfirmasi. Penolakan FR-04, penugasan yang berubah, konflik versi, dan hasil simpan yang belum pasti memiliki pesan serta tindakan yang sesuai.

Jalankan `pwsh -NoProfile -File supabase/tests/26_service_jobs_local.ps1 -VerifyInspectionWorkflow` untuk uji kedua jalur, izin, isolasi PKB, mekanik, FR-04, transisi, histori, replay, konflik antarsesi, dan rollback. Persetujuan positif hanya disiapkan pada fixture SQL terisolasi. [Probe pemeriksaan baca-saja](../../supabase/tests/27_pkb_inspection_postflight_readonly.sql) · [Status migrasi](../../supabase/MIGRATION_STATUS.md)

## Penugasan per tugas dan keberadaan kendaraan

- **Penerimaan.** Buat PKB mencatat pelanggan, kendaraan, waktu masuk, kilometer, keluhan, dan catatan. Barang titipan tetap dapat ditulis pada **Catatan tambahan**. Klien memakai nilai bawaan RPC 016 untuk penugasan dan permintaan titipan. Setelah backend mengonfirmasi simpan, klien membuka Detail Servis dari UUID respons.
- **Penugasan per tugas.** Migration 023 menambah pemeriksaan dan relasi mekanik yang dapat berisi beberapa mekanik aktif dari Master Data. Koreksi menutup relasi yang dilepas dan mencatat sebelum-sesudah. **Mekanik Terlibat** mengelompokkan tugas menurut UUID mekanik, menunjukkan penugasan dan kegiatan tercatat, serta menampilkan penugasan tingkat PKB terdahulu sebagai riwayat. RPC kelola tim PKB menolak write. RPC Buat PKB menolak penugasan baru dan masih dapat mengembalikan hasil replay historis.
- **Keberadaan kendaraan.** Status **Belum tercatat**, **Ditinggal di bengkel**, dan **Diambil pelanggan** berdiri sendiri. Waktu aktual, alasan, dan perkiraan selesai opsional. Perubahan menambah entri permanen dengan versi, UUID permintaan, dan petugas. Riwayat permintaan titipan serta fakta serah terima FR-07 ditampilkan sebagai riwayat. Ketiadaan entri 023 ditampilkan sebagai **Belum tercatat**.
- **Keamanan dan verifikasi.** Izin baru sesuai persetujuan eksplisit. Tabel internal memakai RLS tanpa akses langsung klien. Tiga RPC baru memeriksa Owner/Admin aktif. Uji PostgreSQL 17 memakai `pwsh -NoProfile -File supabase/tests/26_service_jobs_local.ps1 -VerifyWorkshopDuties`. [Migration 023](../../supabase/migrations/20261124002300_023_workshop_duties_and_custody.sql)

## Penyelarasan Detail Servis · 24 November 2026

Alur sebelumnya memisahkan pemilihan pemeriksa dan pencatatan temuan, menempatkan keberadaan kendaraan sejajar dengan tahap servis, dan menampilkan ringkasan mekanik sebelum pekerjaan. Kartu usulan juga menawarkan penugasan sebelum ada persetujuan. Staf harus menebak mana yang menjadi langkah berikutnya, terutama ketika permintaan pelanggan sudah jelas.

Detail Servis sekarang menempatkan **Keberadaan kendaraan** di **Informasi kendaraan masuk**. Staf dapat mencatat kendaraan ditinggal atau diambil sejak PKB diterima. **Lakukan Pengecekan** membuka satu form untuk temuan, dugaan komponen, rekomendasi perbaikan, rujukan bukti opsional, dan mekanik pemeriksa. **Simpan Hasil Pengecekan** memakai aksi penetapan atau koreksi bila diperlukan, lalu `record_inspection` dengan versi terakhir. Keduanya memiliki UUID permintaan berbeda. Setelah penetapan terkonfirmasi, pengulangan penyimpanan temuan hanya mengulang permintaan temuan. Setelah koneksi terputus, form memperlihatkan hasil terkonfirmasi dan tindakan lanjut. Riwayat pemeriksa dan snapshot temuan lama tetap terlihat. Rujukan bukti disimpan sebagai teks pada catatan diagnosis.

**Tambah Rekomendasi** tersedia untuk permintaan langsung dan setelah temuan dicatat. **Rekomendasi Pekerjaan** berisi item yang masih tertahan persetujuan. Penugasan pekerjaan baru dan **Mulai Pengerjaan** tampil berdasarkan kelayakan yang dikembalikan server. **Mekanik Terlibat** dapat dibuka di **Ringkasan Servis** pada akhir detail. Satu mekanik muncul satu kali dengan daftar tugas dan status pada masing-masing tugas, termasuk penugasan historis sesuai snapshot.

### Transisi minimum dan kesenjangan

Tahap di bawah ini adalah urutan operasional. PKB, pemeriksaan, rekomendasi, versi penawaran, pekerjaan, tagihan, pembayaran, dan keberadaan kendaraan tetap menggunakan fakta sumber masing-masing.

| Tahap | Kondisi untuk melanjutkan | Kapabilitas saat ini dan kontrak yang dibutuhkan |
| --- | --- | --- |
| 1. Penerimaan PKB | RPC mengembalikan UUID PKB dan status `received`. | `djm_create_service_order` memvalidasi kepemilikan saat penerimaan. Pelanggan, kendaraan, waktu masuk, kilometer, keluhan, dan catatan dapat dibaca kembali. Permintaan jelas langsung ke rekomendasi. |
| 2. Pengecekan opsional | Pilih pemeriksa aktif, lalu simpan temuan. Jika hanya penetapan terkonfirmasi, lanjutkan dari pemeriksaan yang sudah tersimpan. | Migration 023 menyediakan pemeriksa, temuan teks, versi, dan riwayat. Struktur per temuan, lampiran privat, serta RPC satu transaksi untuk pemeriksa dan temuan memerlukan review tersendiri. |
| 3. Temuan dan rekomendasi | Staf meninjau temuan atau permintaan langsung, lalu menyimpan item yang siap dirinci harganya. | `djm_save_service_job` membuat rencana dan `djm_save_workshop_task` mengedit deskripsi yang masih bebas. Versi ini mendukung pembuatan manual. Pengisian dari temuan membutuhkan relasi persisten `recommendation_id → diagnosis_id` pada PKB yang sama, asal permintaan langsung yang eksplisit, dan snapshot perubahan. |
| 4. Estimasi dan penawaran | Versi penawaran lengkap dikunci saat disampaikan kepada pelanggan. | `estimate_versions` dan `estimate_lines` menyediakan baseline. Butuh pembuatan dan pembekuan versi, kaitan ke rekomendasi, rincian jasa dan part, satuan, kuantitas, snapshot harga, penyesuaian sesuai izin, hitung total di server, serta waktu dan kanal penyampaian. Draft tidak menyediakan izin kerja. |
| 5. Persetujuan pelanggan | Keputusan dan bukti valid untuk setiap item yang akan dikerjakan. | `customer_approvals` saat ini menyimpan satu keputusan per versi. Butuh keputusan eksplisit per baris dan versi untuk disetujui, ditolak, atau menunggu, beserta kanal, pelanggan yang memberi keputusan, waktu konfirmasi, petugas, dan rujukan bukti. Perubahan pekerjaan, kuantitas, atau biaya memerlukan versi dan keputusan baru untuk item terdampak sesuai FR-06. |
| 6. Pengerjaan | Mulai dari item disetujui dengan mekanik aktif. Setelah selesai, catat pekerjaan aktual dan ajukan verifikasi. | 023 memvalidasi persetujuan estimasi terhubung sebelum pekerjaan mulai, menyediakan mekanik jamak, progres, catatan selesai, dan waktu server. Belum ada penautan persetujuan parsial maupun pencatatan stok aktual per pekerjaan yang siap dipakai UI. |
| 7. Verifikasi dan persetujuan tagihan | Pekerjaan aktual dan pemakaian tervalidasi, lalu Owner menyetujui versi tagihan yang akan diterbitkan sesuai kebijakan. | Baseline `djm_submit_invoice` dan `djm_approve_invoice` menyediakan pengajuan dan aksi Owner. Butuh verifikasi akhir, penyusunan tagihan dari aktual, audit keputusan Owner, dan gerbang penerbitan yang memeriksa versi yang disetujui. |
| 8. Pembayaran, kwitansi, dan serah terima | Catat penerimaan pembayaran sebelum menerbitkan kwitansi. Catat penyerahan aktual saat kendaraan dikembalikan. | Keberadaan, riwayat titipan, dan struktur serah terima baseline tersedia. Butuh alur pembayaran yang terotorisasi, penerbitan dokumen, pemeriksaan kondisi keluar, dan pencatatan penerima kendaraan. Syarat penyelesaian untuk pembayaran parsial menunggu keputusan. |

**Keberadaan kendaraan** dapat dicatat sepanjang alur. `actual_at` mencatat waktu aktual bila diketahui, `recorded_at` waktu pencatatan, dan `expected_at` perkiraan selesai. Rencana menginap memerlukan penanda terpisah jika nanti diperlukan. Pencatatan keberadaan dan permintaan titipan historis tidak otomatis menerbitkan surat atau menyelesaikan PKB.

### Syarat backend sebelum menambah tindakan

- RPC persetujuan dan eksekusi harus memvalidasi PKB, versi penawaran, item, bukti, serta keterkaitan pekerjaan dalam transaksi yang sama. Validasi FR-04 berlaku saat mulai, termasuk bila data berubah setelah halaman dibuka. Persetujuan tingkat versi historis tetap dapat dibaca. Menafsirkan versi `accepted` sebagai persetujuan semua baris pada penawaran parsial akan melanggar kontrak baru.
- Simpan pelaku, waktu server, versi, dan sebelum-sesudah untuk perubahan rekomendasi, pengiriman penawaran, keputusan pelanggan, koreksi, QC, keputusan Owner, pembayaran, dan penyerahan. Gunakan kunci permintaan idempoten serta kontrol konkurensi. Bukti berkas bila disetujui perlu penyimpanan privat, pemeriksaan akses berdasarkan PKB, dan jejak objek yang dirujuk.
- Catat part aktual dengan UUID pekerjaan, sumber gudang atau pembelian langsung, kuantitas, satuan, petugas, dan waktu. Jasa eksternal membutuhkan referensi aktual. Pengurangan stok baseline terjadi pada `djm_submit_invoice`. Sebelum menambahkan pencatatan aktual, sepakati satu peristiwa pengurangan yang otoritatif, referensi per baris, pencegahan pengurangan ganda, dan aturan retur atau pembatalan.
- Server menghitung total dan menjalankan izin. Owner/Admin aktif memakai RPC publik terotorisasi. Hak Admin mengikuti aturan harga jual, diskon, persetujuan, dan margin DJM. Persetujuan pelanggan untuk penawaran dan persetujuan Owner untuk versi tagihan disimpan sebagai dua keputusan auditable. Akses tabel `djm` tetap internal.

### Dokumen dan sumber datanya

| Dokumen | Syarat terbit | Data minimum |
| --- | --- | --- |
| PKB | Penerimaan tersimpan dan memiliki nomor resmi. | Nomor dan UUID PKB, pelanggan dan kendaraan saat diterima, waktu, kilometer, keluhan, barang titipan bila ada, dan petugas. |
| Penawaran | Versi lengkap yang sudah dibekukan untuk disampaikan kepada pelanggan. | Nomor PKB, versi dan tanggal, rincian jasa dan part, kuantitas dan satuan, harga satuan, subtotal dan total, serta aturan revisi. Riwayat persetujuan merujuk baris pada versi ini. |
| Surat Tanda Terima Titipan Kendaraan | Titipan atau menginap yang berlaku telah dicatat dan data FR-07 lengkap. | Identitas pelanggan dan kendaraan, waktu terima, kilometer, BBM, checklist STNK/dongkrak/kunci roda/ban serep/audio/barang lain, kondisi, catatan serta kolom tanda tangan. Catat status dan kondisi penyerahan kembali. |
| Tagihan final | Aktual diverifikasi dan Owner menyetujui versi yang diterbitkan sesuai kebijakan. | Relasi PKB dan versi, rincian aktual jasa dan part, jumlah, total, diskon yang disetujui, tanggal, serta rujukan persetujuan Owner. |
| Kwitansi Bengkel | Penerimaan pembayaran tersimpan dan syarat penerbitan yang disepakati terpenuhi. | Nomor kwitansi, relasi tagihan dan pembayaran, pelanggan, nominal yang diterima, metode, waktu, petugas, serta sisa bila kebijakan parsial disetujui. |

Template resmi, penomoran selain nomor PKB yang telah tersedia, cakupan approval kwitansi tanpa diskon, dan DP/pembayaran parsial memerlukan keputusan. Dokumen terbit harus dapat dicetak kembali dari snapshot yang sama. [PRD FR-07 dan FR-13](../prd/DJM_PRD_v0.3_CANONICAL.md#fr-07--vehicle-handover) · [Keputusan terbuka](../decisions/OPEN_DECISIONS.md)

### Urutan implementasi

1. **Penyelarasan Detail Servis.** Pakai kontrak 023, uji retry dan konflik, lalu UAT alur pengecekan opsional, permintaan langsung, dan keberadaan kendaraan dari PKB Diterima.
2. **Asal rekomendasi dan data pengecekan.** Review relasi temuan–rekomendasi dan kontrak simpan atomik, setelah itu aktifkan penyalinan ke draft yang dapat ditinjau. Review lampiran privat dan rincian titipan FR-07 sebagai inkremen yang dapat berjalan paralel dengan penawaran.
3. **Penawaran berversi.** Tunggu keputusan sumber harga, cakupan harga Admin, dan format dokumen. Tambah draft, kalkulasi server, penguncian versi, dan bukti penyampaian.
4. **Persetujuan pelanggan per item.** Bergantung pada baris dan versi stabil. Aktifkan pengaitan pekerjaan serta penjagaan FR-04/FR-06 dalam satu rilis teruji, termasuk penolakan, perubahan versi, dan retry.
5. **Pengerjaan aktual dan QC.** Bergantung pada ruang lingkup yang disetujui. Kunci arsitektur pengurangan stok dan retur sebelum mengaktifkan catatan pemakaian yang berdampak pada persediaan.
6. **Tagihan Owner.** Bergantung pada aktual tervalidasi dan keputusan kebijakan penerbitan. Kajian izin dan audit dilakukan sebelum migration additive.
7. **Pembayaran, kwitansi, dan serah terima.** Bergantung pada tagihan terbit serta kebijakan pembayaran dan penyerahan. Verifikasi dokumen resmi dan audit sebelum rilis masing-masing bagian.

## Penitipan Kendaraan dan Surat Inap

Detail Servis memakai UUID pelanggan dari PKB untuk membaca profil. Kartu menampilkan nama, avatar inisial ketika foto tidak tersedia dari API, satu kontak dengan prioritas WhatsApp, dan alamat yang tercatat. Kartu **Penitipan Kendaraan** berada setelah **Tahap Servis**. Kontrol dan riwayat kejadian aktual tetap memakai RPC 023. Permintaan titipan lama, status servis, dan perkiraan selesai disajikan sesuai maknanya masing-masing.

Migration 025 menambahkan riwayat keputusan rencana per PKB dengan tiga pilihan, **Belum dipastikan**, **Ya, menginap di bengkel**, dan **Tidak, kendaraan dibawa pulang**. API memberi akses kepada Owner/Admin aktif setelah pemeriksaan server. Simpan memakai kunci idempoten, memeriksa versi rencana dan kejadian aktual, dan mencatat pelaku serta waktu. Keputusan awal tetap belum dipastikan saat PKB dibuat. Data titipan lama tetap menjadi histori aktual. [Migration 025](../../supabase/migrations/20261124002500_025_vehicle_overnight_plan.sql) · [Uji SQL](../../supabase/tests/31_vehicle_overnight_plan.sql)

Unduh PDF dan Cetak Surat Inap memakai nomor resmi PKB, data pelanggan yang UUID-nya cocok, identitas kendaraan, waktu aktual titip, petugas yang mencatatnya, dan catatan penerimaan atau barang yang tersedia. Server menyediakan data surat hanya ketika rencana menginap dikonfirmasi, kendaraan tercatat masih ditinggal, dan waktu aktual tersedia. Pengambilan menutup akses untuk konfirmasi sebelumnya. Unduh dan cetak memeriksa ulang syarat sebelum membuat salinan. PDF dibuat di browser, dengan area tanda tangan kosong. Cetak memakai dokumen lokal dan tidak memerlukan URL publik.

Build produksi memakai `VITE_DJM_VEHICLE_OVERNIGHT_API=true` sejak 22.03.27 WIB pada 24 November 2026, setelah 025 dan kontrak data produksi terverifikasi. Default konfigurasi baru tetap `false`. Pengiriman eksternal menunggu mekanisme privat yang disetujui. Salinan unduh/cetak dibuat dari sumber yang tersedia saat itu. Penerbitan dokumen dengan arsip dan snapshot permanen memerlukan kontrak tambahan. [Status development](../DEVELOPMENT_STATUS.md#detail-servis--profil-pelanggan-dan-penitipan-kendaraan)

### Simpan penitipan dalam satu langkah · Migration 026

Pilihan **Ya, menginap di bengkel** membuka form titip. Pilihan **Tidak, kendaraan dibawa pulang** membuka konfirmasi pengambilan bila kejadian aktual terbaru berstatus ditinggal. Pilihan **Belum dipastikan** hanya menyimpan rencana netral. Waktu aktual harus dipilih secara eksplisit. Identitas petugas berasal dari profil staf pada server.

`djm_save_vehicle_overnight_custody` mengunci PKB, memeriksa versi rencana dan titip, lalu memanggil pencatatan 023 dan 025 dalam satu transaksi. Tabel internal baru menyimpan checklist, keterangan Lainnya, dan kondisi pada versi titip aktual. Perubahan berikutnya menambah versi. `djm_get_vehicle_overnight_custody` memakai syarat surat 025 dan hanya menyediakan VIN serta nomor mesin ketika surat memenuhi syarat. Checklist historis yang belum tercatat ditampilkan sebagai data kosong. [Migration 026](../../supabase/migrations/20261125002600_026_vehicle_custody_checklist.sql) · [Uji SQL](../../supabase/tests/33_vehicle_overnight_custody.sql)

**Surat Tanda Terima Penitipan Kendaraan** memakai kop, logo resmi, alamat yang dikonfirmasi pengguna, dan nomor sementara yang ditandai. PDF A4 dan keluaran cetak memakai ringkasan dua kolom, checklist, catatan, pernyataan penitipan, serta dua area tanda tangan kosong. Judul dapat dipakai selama syarat menginap 025 terpenuhi. Aksi Unduh dan Cetak memeriksa kembali kelayakan sebelum membuat salinan lokal.

Alur satu langkah aktif di build produksi sejak 10.13.30 WIB pada 25 November 2026 dengan `VITE_DJM_VEHICLE_CUSTODY_FLOW=true`. Default konfigurasi baru `false`, sehingga build dengan flag mati memakai kontrak 025. Pengiriman menunggu integrasi privat.

## Catatan pengecekan dan permintaan langsung · Migration 027

**Record Pengecekan** memakai satu form dan satu simpan. Sumber hasil pengecekan menerima temuan, dugaan komponen opsional, mekanik pemeriksa aktif, rekomendasi berurutan, dan bukti foto opsional. Sumber permintaan langsung menerima minimal satu item pekerjaan. Permintaan langsung tidak membuat diagnosis, penugasan pemeriksa, atau perubahan tahap PKB. Pelaku berasal dari sesi staf.

`djm_save_workshop_record` memakai satu transaksi dan kunci idempoten per pelaku. RPC menggunakan kontrak pemeriksaan 023 untuk diagnosis, versi dan audit, lalu membuat satu `service_jobs` berstatus `planned` per rekomendasi. `djm.workshop_record_items` mengaitkan UUID pekerjaan, urutan, teks sumber, dan catatan asal sehingga pekerjaan yang sama dapat dirujuk oleh estimasi mendatang. Gerbang FR-04 tetap berlaku saat pekerjaan akan dimulai. Pencatatan rekomendasi tidak menetapkan harga, persetujuan, atau perubahan stok.

Foto disiapkan browser sebagai JPEG, maksimal lima per catatan dan 256 KiB per foto. Bytes di `djm.workshop_record_photos` ikut commit atau rollback bersama catatan. `djm_list_workshop_records` mengembalikan ID foto dan hasil historis, sedangkan `djm_get_workshop_photo` membaca satu foto setelah pemeriksaan Owner/Admin aktif dan kecocokan PKB. Ketiga tabel internal ber-RLS tanpa akses langsung klien. Gambar ditampilkan dari respons sesi terotorisasi. Aktivasi frontend memakai `VITE_DJM_WORKSHOP_RECORD_API=true` setelah kontrak target diverifikasi.

Pada alur 026, status terkini dan histori aktual ditampilkan baca-saja di kartu Penitipan Kendaraan. Kartu memakai pilihan **Belum dipastikan**, **Ya, menginap di bengkel**, dan **Kendaraan dibawa pulang / diambil pelanggan**. Drop-off, pengambilan, checklist, dan kelayakan surat tetap melalui RPC 026.

## Addendum 043 · Pemakaian aktual saat pekerjaan selesai

- Owner atau Admin membuka **Selesaikan Pekerjaan** dan melihat jumlah dari baris sparepart yang disetujui pada penawaran aktif. Jumlah terpakai dapat disesuaikan, termasuk nol. Pemakaian di atas persetujuan memerlukan revisi dan persetujuan baru. Pekerjaan jasa saja tetap dapat diselesaikan tanpa baris sparepart. Catatan selesai opsional dan server menyediakan catatan standar ketika kosong.
- `djm_complete_pkb_job` memeriksa PKB, versi pekerjaan, penawaran, keputusan pelanggan dan jumlah per SKU. Server memakai `djm_post_pkb_stock` untuk selisih positif antara pemakaian aktual dan pengeluaran bersih yang sudah tercatat. Jika angka aktual lebih kecil dari yang sudah dikeluarkan, catat retur fisik untuk barang yang kembali. Ketika transaksi gagal, status pekerjaan dan semua mutasi ikut batal. Kunci permintaan mencegah pengurangan ganda saat simpan diulang.
- Aksi **Catat Penawaran Disampaikan** mengonfirmasi penyampaian penawaran dengan kanal yang dipilih. Konfirmasi fitment diperlukan pada SKU yang belum memenuhi kecocokan di 042. Penyelesaian hanya meminta konfirmasi kembali jika pengeluaran baru diperlukan dan kendaraan atau kecocokannya berubah, atau penawaran lama belum memiliki konfirmasi.
- Migration 043 berlaku saat tindakan penyelesaian disimpan. Saldo untuk pekerjaan yang sudah selesai harus dicocokkan dengan pemakaian fisik sebelum koreksi dilakukan. [Migration 043](../../supabase/migrations/20261210004300_043_pkb_completion_stock.sql)

Jalankan uji PostgreSQL 17 loopback dari root repo dengan `./supabase/tests/29_inv01_inventory_master_local.ps1 -VerifyPkbCompletion`. Skenario Chrome memakai `DJM_E2E_PKB_COMPLETION=true` bersama fixture 040–042 pada `tests/pkb-stock-issue.spec.ts`. [Tes SQL](../../supabase/tests/67_pkb_completion_stock.sql) · [Tes Chrome](../../apps/web/tests/pkb-stock-issue.spec.ts)

## Addendum kandidat 048 · Penawaran, lain kali, dan tagihan aktual

Status: kandidat, belum diterapkan. Bergantung pada kandidat 047. [SQL](../../supabase/migrations/20261220004800_048_pkb_quote_flow_final_bill.review.sql) · [Uji lokal](../../supabase/tests/73_pkb_quote_flow_final_bill_local.sql)

| Langkah | Kontrak | Peran |
|---|---|---|
| Penawaran terbit | Bila syarat ACC 047 aktif, versi baru otomatis masuk satu review `pending` per PKB saat transaksi selesai. Versi yang digantikan keluar dari review `pending`. `djm_submit_pkb_quote_review` tetap ada untuk penawaran lama. | Owner/Admin |
| ACC Owner | `djm_decide_pkb_quote_review(p_pkb_id, p_review_id, p_request_key, p_outcome, p_line_discounts, p_discount_type, p_discount_value, p_note)`. `p_line_discounts` = `[{"line_id","amount"}]`, maksimal nilai baris. Diskon total (persen/nominal) dihitung setelah diskon item. Overload 047 tanpa diskon item dicabut. | Owner |
| Keputusan pelanggan | Tetap per baris lewat RPC 040 (`approved`/`rejected`). Item ditolak tidak memerlukan v2. Versi baru hanya untuk perubahan harga atau isi, dan kembali ke ACC Owner. | Owner/Admin |
| Lain kali | `djm_defer_pkb_estimate_line(p_pkb_id, p_request_key, p_line_id, p_follow_up_on, p_note)` untuk baris yang ditolak. `djm_list_vehicle_deferred_recommendations(p_vehicle_id, p_include_closed)` dengan item memuat `line_id` asal. `djm_close_deferred_recommendation(p_id, p_request_key, 'done'/'dismissed', p_service_order_id, p_note)`; PKB tautan harus milik kendaraan yang sama. | Owner/Admin |
| Sparepart mendesak | Dibuat sebagai pekerjaan tambahan dengan penawaran sendiri. Tidak ada RPC baru. | Owner/Admin |
| Tagihan aktual | `djm_get_pkb_final_bill(p_pkb_id)` memberi pratinjau dan riwayat. Sumber: baris disetujui pada versi terakhir tiap pekerjaan. Jumlah sparepart = keluar bersih (maksimal jumlah disetujui), jasa = jumlah disetujui, non-stok = jumlah disetujui bila terpasang. Diskon item diprorata dan diskon total diterapkan ulang sebagai saran. `djm_submit_pkb_final_bill(p_pkb_id, p_request_key)` hanya bila semua pekerjaan selesai. | Owner/Admin |
| ACC tagihan | `djm_decide_pkb_final_bill(p_pkb_id, p_bill_id, p_request_key, p_outcome, p_line_discounts, p_discount_type, p_discount_value, p_note)`. Diskon item dan total yang dikirim menggantikan saran. Ditolak dengan `40001`/`bill_stale` bila pemakaian atau pekerjaan berubah sejak diajukan. | Owner |

Semua nominal keluaran 048 bertipe teks, termasuk `djm_get_pkb_quote_review` yang diganti. Frontend memakai flag `VITE_DJM_PKB_FINAL_BILL_API`.

Di luar cakupan: nomor kwitansi, pembayaran, pengiriman dokumen, serta revisi tagihan yang sudah disetujui. Tidak ada keluaran modal atau margin.
