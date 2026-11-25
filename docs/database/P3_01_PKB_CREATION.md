# P3-01 · Buat dan buka kembali PKB

[Migration 016](../../supabase/migrations/20261123001600_016_pkb_creation.sql) diterapkan pada Supabase produksi setelah gerbang rilis lulus. Sumber bisnis mencakup FR-03, Blueprint Service Order, kontrak kepemilikan dan addendum titipan. UI Buat PKB memakai layout serta pilihan pelanggan, kendaraan, mekanik, dan waktu yang sudah disetujui.

## Kontrak

| RPC publik | Masukan | Hasil |
| --- | --- | --- |
| `djm_create_service_order` | UUID request, pelanggan dan kendaraan, waktu `timestamptz`, KM, keluhan, catatan, indikator titipan, UUID mekanik dan daftar barang opsional | `{pkb_id, order_number, status}` dengan status awal `received` |
| `djm_get_service_order` | `p_pkb_id` | Nomor, status, check-in, pelanggan dan kendaraan yang tersimpan, serta catatan, barang titipan, mekanik yang ditugaskan dan nama pencatat |
| `djm_list_pkb` | Pencarian literal nomor PKB, plat atau pelanggan, filter status, limit, offset | `{items,total}` dengan urutan waktu masuk dan UUID |

- Semua RPC mensyaratkan Owner/Admin aktif. Klien memakai schema `public`. Simpan mengunci kendaraan, mengambil lock tabel tulis sebelum lock pelanggan sesuai urutan penonaktifan 009/013, lalu mengunci relasi kepemilikan aktif. Trigger 015 memastikan setiap mekanik yang ditugaskan masih aktif.
- Nomor PKB memakai format `PKB-XXXXXXXX`, misalnya `PKB-K7Z4P8D3`. Database memakai `pgcrypto.gen_random_bytes` dan alfabet 32 simbol huruf kapital dan angka yang mengecualikan `O`, `0`, `I`, dan `1`. Constraint unik `order_number` menangani benturan dengan maksimal delapan percobaan per transaksi. Jika habis, transaksi dibatalkan dan klien dapat mengulang dengan request key yang sama. Trigger melindungi nomor terbit dari perubahan dan penghapusan. UUID tetap menjadi ID internal; retry yang sudah pernah sukses mengembalikan UUID dan nomor yang sama.
- WIB dikirim sebagai instant dengan zona waktu. KM kosong tetap `NULL` seperti form dan skema yang ada. Validasi waktu menolak nilai non-finite dan tahun di luar rentang empat digit yang dapat dikirim form. Kebijakan waktu mendatang, backdating, dan batas bisnis KM berada di luar cakupan P3-01.
- Form penerimaan menyimpan Catatan tambahan, termasuk barang titipan bila ada. Form mengirim daftar mekanik kosong dan nilai bawaan permintaan titipan. Migration 023 menolak penugasan mekanik pada PKB baru dan mempertahankan replay permintaan lama. Detail Servis membaca barang lama serta menampilkan flag titipan aktif sebagai riwayat permintaan. Penerbitan surat dan checklist serah terima mengikuti alur tersendiri. [Penugasan per tugas dan keberadaan kendaraan](P3_03_SERVICE_JOBS.md#penugasan-per-tugas-dan-keberadaan-kendaraan)
- Audit, event awal, assignment, order, dan hasil idempotensi commit bersama. Retry dalam draft memakai UUID dan payload yang sama sampai hasil diketahui. Key yang sama dengan payload berbeda ditolak. Setelah navigasi atau reload, operator dapat memeriksa daftar Servis untuk hasil yang mungkin sudah tersimpan, karena draft aktif masih berada di memori halaman.
- Setelah sukses, frontend membuka `/servis/:id` dari UUID server, lalu membaca ulang PKB. Daftar Servis memakai pencarian dan filter yang sudah ada. Label pelanggan dan kendaraan memakai nama dan identitas terkini dari record yang dirujuk oleh FK PKB.

## Gerbang produksi

Persetujuan produksi mencakup 016 pada project `ymxaebpmxtsecbdrsfrr`. Ledger, checksum, [preflight baca-saja](../../supabase/tests/20_pkb_creation_preflight_readonly.sql), fingerprint baseline 015, backup privat, dan rehearsal restore lokal diverifikasi sebelum push. Dry-run memuat 016 saja dengan seed dan role kosong. [Bukti deployment](../../supabase/MIGRATION_STATUS.md#buat-pkb--migration-016)

[Postflight baca-saja](../../supabase/tests/20_pkb_creation_postflight_readonly.sql) memvalidasi akses staf, penolakan nonstaf, dan generator. Flag `VITE_DJM_PKB_API=true` ditanam saat Vite membangun aset produksi. Simpan PKB aktual dari browser menjadi bagian UAT pengguna.

Uji regresi dengan `pwsh -NoProfile -File supabase/tests/20_pkb_creation_local.ps1`. Runner menerapkan baseline resmi lalu 016 pada PostgreSQL 17 loopback terisolasi.
