# INV-01 · Fondasi Master Sparepart dan Supplier

## Pemetaan produksi baca-saja · 24 November 2026

Audit target `ymxaebpmxtsecbdrsfrr` membaca 20 entri ledger, 001–004 dan 008–023. Seluruh 1.513 fingerprint cocok dengan baseline 023 yang direkonsiliasi. Probe memakai sesi `READ ONLY`, tidak menampilkan nominal, dan mengonfirmasi profil Admin aktif tersedia. [SQL audit](../../supabase/tests/29_inv01_preflight_readonly.sql) · [Status migrasi](../../supabase/MIGRATION_STATUS.md)

| Pemeriksaan | Hasil produksi |
|---|---|
| Sparepart, kategori, satuan | 0 sparepart. Tidak ada nilai kategori maupun satuan untuk dipetakan. |
| Harga dan status lama | 0 harga kosong, 0 harga nol, 0 harga positif, dan 0 sparepart aktif atau nonaktif. Kolom harga baseline wajib diisi dengan default 0. |
| Supplier dan pembelian | 0 supplier, 0 pembelian, dan 0 baris pembelian yang merujuk sparepart. |
| Histori terkait | 0 baris servis dan invoice yang merujuk sparepart, 0 mutasi stok. FK katalog pada estimasi, PKB, pembelian, stok, dan invoice tersedia. |

### Aturan untuk data historis

| Nilai sebelum migrasi | Perlakuan |
|---|---|
| UUID, SKU, kategori dan satuan teks | Dipertahankan persis, termasuk label ambigu dan kategori kosong. Referensi baru memakai UUID katalog yang ada. |
| Flag aktif atau nonaktif lama | Dipertahankan. Status efektif mengambil flag lama selama status baru kosong. Status aktif historis tetap berbeda dari bukti penetapan harga. |
| Harga jual kosong, nol atau positif | Nilai mentah dipertahankan. Harga resmi kosong sampai Owner menetapkannya. Penanda `missing`, `zero_review`, dan `legacy_unverified` memandu verifikasi. Harga nol dapat menjadi resmi melalui konfirmasi gratis dan alasan yang diaudit. |
| PKB, estimasi, pembelian, stok dan invoice | FK dan snapshot transaksi tetap memakai data historisnya. Relasi supplier dan kendaraan baru tidak disimpulkan dari histori transaksi. |

## Temuan keamanan

- ACL efektif produksi menolak penggunaan schema `djm`, akses baca/tulis tabel dan kolom internal, serta akses view internal `djm.pkb_summaries` untuk klien. Tidak ada view di schema API dengan akses tersebut pada audit. Tabel internal mengaktifkan RLS tanpa policy klien.
- Definisi live `djm_list_spareparts(integer,integer)` sesuai baseline 002. Guard menerima profil Owner dan Admin aktif, lalu proyeksi JSON memuat `unit_cost` untuk keduanya. Probe Admin menghasilkan 0 sampel karena katalog kosong. Reproduksi perilaku tersebut memakai fixture sintetis.
- `djm_post_purchase` menerima staf aktif tanpa penugasan atau ACC. Payloadnya berisi ID, status, dan penanda replay. `djm_submit_invoice` membandingkan snapshot historis di server dan mengembalikan ID/status tanpa snapshot atau biaya. Jalur nota tunai yang merujuk harga Master sudah diblokir. Ringkasan harian, persetujuan invoice, dan stock opname mensyaratkan Owner. Perpindahan rak mengembalikan lokasi tanpa harga.
- PRD v0.3, Architecture v1.0 §8 dan AGENTS.md §4 mencatat izin modal lama. Blueprint Inventory V1 §4 dan brief INV-01 menetapkan Master cost khusus Owner. Brief deployment memberi persetujuan terpisah untuk menerapkan aturan ini pada RPC lama serta grant/RLS terkait INV-01. [INV-00](../blueprint/INVENTORY_PROCUREMENT_V1.md#inv-00--rekonsiliasi-dengan-baseline)

## Kontrak migration 024

Migration ini memakai tabel `spareparts`, `part_brands`, `suppliers` dan katalog model kendaraan yang ada. Kategori dan satuan tetap memakai kolom teks yang sama. Kompatibilitas dicatat per model katalog dan bisa berjumlah lebih dari satu. Relasi supplier memakai UUID supplier lama dan mempertahankan relasi saat supplier dinonaktifkan. Supplier memakai nama, telepon, dan alamat yang sudah tersedia. SKU baru dibuat oleh server dan melewati SKU yang sudah dipakai. [Migration SQL](../../supabase/migrations/20261124002400_024_inv01_inventory_master.sql)

| RPC | Kontrak |
|---|---|
| `djm_list_spareparts` | Signature, default, ACL, identitas fungsi, array JSON, UUID, SKU, stok dan rak dipertahankan. Field `unit_cost` hanya ada untuk Owner. Field `selling_price` menjadi `null` sampai harga resmi ada. |
| `djm_list_inventory_spareparts`, `djm_get_inventory_sparepart` | Owner/Admin aktif membaca data operasional dan harga resmi. Hanya Owner menerima biaya acuan, harga mentah historis, margin harga resmi, dan bukti penetapan. Detail memuat supplier dan model terkait. |
| `djm_list_inventory_suppliers`, `djm_save_inventory_supplier` | Owner/Admin aktif membaca daftar supplier. Perubahan nama, kontak, dan status dibatasi ke Owner dalam kandidat ini. Pembuatan memakai UUID yang sama saat retry. Koreksi memakai versi baris. |
| `djm_create_sparepart_draft` | Owner/Admin aktif dapat membuat draft yang nonaktif dan belum memiliki harga. API menerima OEM, brand yang sudah terdaftar, label kategori dan satuan, metode pengadaan, minimum stok, dan relasi jamak. Retry dengan UUID permintaan dan data sama mengembalikan UUID/SKU yang sama. |
| `djm_set_sparepart_prices` | Owner saja, untuk barang aktif/nonaktif termasuk baris historis. Memeriksa konflik versi, memakai alasan, dan mencatat bukti serta perubahan harga. Penetapan harga tidak mengaktifkan barang. Draft, pending dan rejected menunggu pengesahan INV-02. |
| `djm_set_sparepart_procurement_method` | Owner saja. Perubahan Stock/By-Order memeriksa nilai sebelumnya dan menyimpan alasan dalam audit. |

Status menyimpan `draft`, `pending`, `active`, `inactive`, atau `rejected`. Status aktif baru mensyaratkan metode pengadaan dan bukti harga resmi. Untuk baris historis, flag lama tetap menentukan status efektif dan harga tetap perlu diverifikasi. Penawaran mendatang harus memeriksa status aktif dan bukti harga resmi pada server. Penawaran yang sudah tersimpan memakai snapshot transaksi.

Dua tabel relasi memakai RLS tanpa policy dan tanpa akses tabel atau kolom untuk role klien. RPC baru hanya dapat dieksekusi oleh `authenticated`, dengan pemeriksaan profil staf aktif dan role Owner pada mutasi khusus. Kandidat tidak memberi jalur baca nominal pembelian. Ketika alur pengadaan dibuat, penugasan yang eksplisit harus diperiksa pada transaksi sebelum nominal dapat dikembalikan.

Di frontend saat ini kartu Supplier dan Sparepart masih berupa placeholder. Tidak ada pemanggil `djm_list_spareparts` dalam source web. Frontend, alur PKB, serta workflow purchasing dan invoice lama tidak diubah. Jalur posting pembelian tanpa ACC dan stok keluar saat pengajuan invoice tetap menjadi dependensi fase berikutnya. [Temuan INV-00](../blueprint/INVENTORY_PROCUREMENT_V1.md#inv-00--rekonsiliasi-dengan-baseline)

## Verifikasi

- `pwsh -NoProfile -File supabase/tests/29_inv01_inventory_master_local.ps1` lulus pada PostgreSQL 17.4 loopback. Fixture mereproduksi akses modal Admin sebelum kandidat, lalu memeriksa proyeksi Owner/Admin, penolakan anon dan staf nonaktif, ACL/RLS, mutasi harga, konflik versi, harga gratis, benturan SKU, retry, serta referensi dan snapshot PKB/pembelian.
- `npm run lint`, `npm run typecheck`, dan `npm run build` dari `apps/web` lulus. Build dan typecheck yang menyertainya juga lulus pada Node 24.19.0. UAT browser dan audit viewport tidak dijalankan pada kandidat backend.

## Rilis produksi

Migration 024 diterapkan pada 24 November 2026 setelah persetujuan eksplisit, preflight, backup terenkripsi, restore, rehearsal, dan dua dry-run yang hanya memuat 024. Probe live mencocokkan ledger, ACL, serta redaksi payload Owner/Admin dengan data sintetis yang di-rollback. Integrasi UI Master Inventory dan pengadaan mengikuti tahap yang disepakati. [Catatan deployment](../../supabase/MIGRATION_STATUS.md#fondasi-master-sparepart-dan-supplier--migration-024)
