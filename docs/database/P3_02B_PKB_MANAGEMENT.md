# P3-02B · Pengelolaan PKB

Kontrak ini mencatat rilis 019–020. Sejak migration 023, penugasan diatur pada pemeriksaan atau pekerjaan. Detail Servis menampilkan penugasan PKB lama sebagai riwayat. [Alur workshop aktif](P3_03_SERVICE_JOBS.md#penugasan-per-tugas-dan-keberadaan-kendaraan)

Daftar Servis memakai `djm_list_pkb` untuk pencarian literal nomor PKB, plat, dan nama pelanggan serta filter status yang tersedia di layar. Detail `/servis/:id` memakai UUID dan `djm_get_service_order` untuk menampilkan status serta nama mekanik dari database. Pekerjaan Terbaru dan KPI membaca status yang sama melalui RPC Dashboard 018.

Migration 019 diterapkan ke Supabase produksi setelah gerbang ledger, skema, backup dan restore, uji keamanan, checksum, serta dry-run lulus. [SQL 019](../../supabase/migrations/20261123001900_019_pkb_management.sql) · [Bukti deployment](../../supabase/MIGRATION_STATUS.md#pengelolaan-pkb--migration-019)

## Kontrak RPC

Semua RPC memakai schema `public` dan mensyaratkan sesi Owner atau Admin aktif. `djm_get_service_order` mempertahankan respons lama dan menambahkan `assignment_version` serta `mechanic_ids` dalam urutan yang sama dengan nama pada `mechanics`. Mekanik yang dinonaktifkan di Master Data tetap terlihat selama penugasannya belum ditutup.

| RPC | Input | Respons |
| --- | --- | --- |
| `djm_set_pkb_mechanics` | `p_pkb_id`, `p_expected_version` dari detail, `p_mechanic_ids` sebagai daftar akhir UUID mekanik aktif | `pkb_id`, `assignment_version`, `mechanic_ids` diurut berdasarkan UUID |
| `djm_transition_pkb_status` | `p_pkb_id`, `p_expected_status`, `p_next_status` | `pkb_id`, `status` |

- Daftar kosong melepas semua penugasan. Daftar berisi UUID duplikat, mekanik nonaktif, atau UUID mekanik yang tidak dikenal ditolak. Penugasan yang tetap dipilih mempertahankan record semula. Mekanik yang dilepas mendapat waktu berakhir. Penugasan ulang membuka record baru. Satu audit mencatat aktor, waktu, serta UUID sebelum dan sesudah perubahan dalam transaksi yang sama.
- Lock PKB menyerialkan penyimpanan. Versi penugasan lama menghasilkan `40001` dengan detail `pkb_assignment_stale`. Status awal yang kedaluwarsa menghasilkan `40001` dengan detail `pkb_status_stale`. Muat ulang detail untuk melihat keadaan terkini sebelum mengulang permintaan yang gagal atau belum terkonfirmasi. Menyimpan daftar yang sama dengan versi terkini mengembalikan versi yang sama tanpa audit tambahan.
- `received → diagnosing` adalah langkah pertama pada bagian 3 Blueprint Servis. Perubahan status, event, serta audit disimpan bersama. Tahap berikutnya memerlukan kontrak pengiriman dan persetujuan estimasi, pelaksanaan pekerjaan, pemeriksaan akhir, serta penutupan atau serah terima. Aturan membatalkan, menunda, menunggu sparepart, atau melanjutkan pekerjaan juga belum lengkap.

## Integrasi dan uji

Owner dan Admin mendapat dua aksi yang disetujui pada Detail PKB. **Kelola Mekanik** mengisi pilihan dari penugasan terkini. Buat PKB dan Detail PKB memakai kartu pilihan yang sama untuk seluruh mekanik aktif. Mekanik nonaktif yang masih ditugaskan tetap ditampilkan dan dapat dilepas secara eksplisit. Aksi **Lepas** pada kartu penugasan membuka dialog dengan mekanik tersebut tidak tercentang. Membatalkan dialog mempertahankan data di server.

**Mulai Diagnosis** tampil saat PKB berstatus Diterima dan memerlukan konfirmasi. Kedua aksi memuat ulang detail setelah respons simpan terkonfirmasi. Jika data berubah di sesi lain atau hasil simpan belum pasti, dialog meminta pengguna memuat ulang detail sebelum melanjutkan. UAT browser dilakukan pengguna.

Migration 020 menambahkan `customer_id` dari FK PKB dan `mechanic_details` dengan metadata mekanik penugasan terkini pada `djm_get_service_order`. Daftar Servis dan Pekerjaan Terbaru membuka `/servis/:id`, yang merender `PkbDetailPage`. Kartu Pelanggan di halaman itu membaca profil melalui `djm_get_customer_detail` serta jumlah kendaraan aktif melalui `djm_list_customer_vehicles` dengan UUID pelanggan dari PKB. Telepon dan WhatsApp ditampilkan sebagai dua kanal, dan data kontak yang kosong ditandai belum tercatat. Bagian kendaraan tetap menampilkan kendaraan yang tercatat pada PKB. Buat PKB memakai UUID pelanggan yang dipilih. Grant dan RPC perubahan 019 tetap sama.

Jalankan `pwsh -NoProfile -File supabase/tests/24_pkb_management_local.ps1` untuk menguji izin, kontrak baca, histori, rollback, dan konflik antarsesi di PostgreSQL 17 loopback. [Probe pascarilis baca-saja](../../supabase/tests/24_pkb_management_postflight_readonly.sql) memeriksa izin serta detail, Dashboard, dan validasi RPC pada konteks staf.
