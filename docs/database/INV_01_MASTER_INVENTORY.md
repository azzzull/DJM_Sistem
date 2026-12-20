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

## Alur UI INV-01

| Alur | Entry point, satu aksi dan input | Record, hasil dan izin |
|---|---|---|
| Owner membuat Master aktif | Simpan sekali dengan identitas, metode dan harga resmi. | Ditunda ke INV-02. RPC atomik mengalokasikan satu UUID/SKU, menyimpan referensi dan audit Owner, lalu mengembalikan status Aktif tanpa persetujuan kedua. |
| Admin menyimpan draft | Master Sparepart → Buat Draft Sparepart. Nama, satuan dan metode wajib. Kategori, OEM, supplier serta model opsional. | `djm_create_sparepart_draft` memakai UUID permintaan saat retry dan mengembalikan UUID/SKU yang sama. Status Draft dan harga belum ditetapkan. |
| Owner meninjau usulan | Detail sparepart memakai UUID draft. | Tinjauan tersedia. Submit ke Menunggu Persetujuan serta persetujuan/penolakan atas versi usulan yang sama memerlukan INV-02. Persetujuan menetapkan harga dan mengaktifkan record dalam satu transaksi. Penolakan mengaudit keputusan serta mempertahankan record. |
| Owner mengubah harga atau metode | Detail sparepart → Simpan harga dengan modal, harga jual, konfirmasi gratis bila nol, dan alasan. Perubahan metode memakai pilihan dan alasan sendiri. | RPC Owner memeriksa versi harga atau metode sebelumnya pada UUID yang sama. Tindakan harga terbatas pada Aktif/Nonaktif dan menulis audit. |
| Owner/Admin membaca supplier | Master Supplier → daftar dan detail. Owner memakai satu Simpan untuk nama, telepon/WhatsApp, alamat dan status saat edit. | Owner membuat/memperbarui UUID yang sama dengan expected version. Admin membaca. Supplier terpilih digunakan ulang sebagai referensi sparepart. Tidak ada field kontak terpisah di 024. |
| Owner/Admin membaca sparepart | Master Sparepart → cari, saring status dan buka detail. | RPC 024 mengembalikan harga jual resmi untuk kedua peran, serta modal acuan dan margin khusus Owner. Integrasi penawaran harus memvalidasi status Aktif dan bukti harga resmi di server. |

024 mengembalikan daftar per batch tanpa pencarian, total, atau endpoint detail supplier. UI membaca batch terurut untuk pencarian dan paginasi, serta mencari UUID supplier di batch untuk detail. Daftar merek sparepart dan perubahan identitas atau relasi sparepart existing belum memiliki RPC. UI membaca nilai dan relasi existing dari detail. Katalog model kompatibel memakai `djm_list_vehicle_catalog`.

INV-02 membutuhkan RPC pengajuan idempoten, create/otorisasi Owner yang atomik, serta keputusan Owner yang memvalidasi versi, harga dan role, mencatat audit, dan mempertahankan UUID usulan. Jalur posting pembelian tanpa ACC dan stok keluar saat pengajuan invoice menjadi dependensi fase pengadaan dan billing. [Temuan INV-00](../blueprint/INVENTORY_PROCUREMENT_V1.md#inv-00--rekonsiliasi-dengan-baseline)

## Kandidat 028 · Alur lengkap Master Sparepart

- `djm_register_inventory_sparepart` memakai satu Simpan dan satu UUID permintaan untuk retry. Owner menetapkan harga resmi dan langsung mengaktifkan barang. Admin menyimpan usulan **Menunggu Persetujuan** tanpa nominal atau stok awal. SKU diterbitkan oleh sequence yang sama dengan 024. Supplier, model dan rak utama memakai UUID katalog yang sudah ada.
- `djm_approve_inventory_sparepart` mengunci baris dan memeriksa token versi data yang ditinjau. Owner hanya memasukkan harga. RPC mengaktifkan UUID/SKU usulan yang sama dan mencatat keputusan sekali. Owner juga dapat meninjau draft lama dari 024. Modal opsional tetap `NULL` bila kosong, sehingga laba dan margin belum tersedia. Harga nol memerlukan konfirmasi gratis.
- Stok awal opsional mensyaratkan konfirmasi hitung fisik oleh Owner dan dicatat dengan tipe `opening_stock` melalui `djm.apply_stock_delta` dalam transaksi create. Katalog dan Inventory membaca `djm.stock_balances` yang sama. Baseline 027 belum menyimpan reservasi, sehingga stok tersedia saat ini sama dengan saldo fisik. Saat reservasi diaktifkan, resolver katalog perlu mengurangkan reservasi aktif yang sah dari saldo tersebut. Persetujuan usulan tidak menulis ledger stok.
- Migration menambah RPC rak aktif dan memperluas respons daftar/detail dengan stok tersedia, kode rak dan kompatibilitas. Nama RPC 024 dipertahankan. Flag `VITE_DJM_SPAREPART_WORKFLOW_API` default nonaktif dan diaktifkan pada build target setelah migration diverifikasi. [Migration 028](../../supabase/migrations/20261125002800_028_sparepart_workflow.sql) · [Tes transaksi](../../supabase/tests/36_sparepart_workflow.sql) · [Probe rilis](../../supabase/tests/37_sparepart_workflow_postflight.sql)

## Migration 029 · Edit Owner

- `djm_get_sparepart_edit` menyiapkan form Owner untuk seluruh status, termasuk record lama dengan satuan, rak, modal atau harga kosong. Respons memuat referensi dan metadata, harga sebagai desimal teks, saldo fisik, revisi saldo dan alasan penguncian satuan. Owner dapat memasukkan nominal jual lama ke form dengan satu klik. Harga itu tetap berstatus belum resmi sampai Owner menyimpan dengan alasan. Admin membaca harga jual resmi melalui detail 028.
- `djm_save_sparepart_edit` mempertahankan UUID dan SKU. Token mendeteksi perubahan pada Master atau relasi setelah form dibuka. Simpan metadata saja mempertahankan status. Menetapkan harga resmi dan metode pada Draft atau Menunggu Persetujuan menjalankan pengesahan 028 dalam transaksi yang sama. Untuk barang Ditolak, form membuka pilihan **Aktifkan kembali** dalam keadaan kosong. Server menolak isian harga resmi ketika `p_reactivate_rejected` tidak bernilai `true`. Reaktivasi oleh Owner aktif mewajibkan harga jual resmi yang valid dan mencatat aktor, waktu, serta alasan dalam satu Simpan. Barang Nonaktif tetap Nonaktif setelah perubahan harga. Perubahan metode dan rak memakai mekanisme audit yang sudah ada. Penawaran yang sudah tersimpan tetap memakai snapshot harganya.
- Jika saldo nol dan belum ada mutasi, jumlah fisik positif yang dikonfirmasi Owner menghasilkan satu `opening_stock` pada UUID yang sama. Sesudahnya, koreksi memakai opname satu item melalui `djm_approve_stock_opname` dan mewajibkan alasan. Selisih nol dicatat tanpa mutasi saldo. Revisi stok yang berbeda meminta hitung ulang. Retry dengan kunci dan data yang sama mengembalikan hasil pertama. Kedua jalur berjalan atomik bersama perubahan Master. Saldo fisik sama dengan stok tersedia pada baseline tanpa reservasi. Barang pembelian dicatat melalui **Inventory → Terima Barang**.
- Satuan bisa dilengkapi bersamaan dengan stok awal jika saldo masih nol dan satuan belum dipakai pada mutasi, opname, penawaran, servis, pembelian, atau tagihan. Form menjelaskan penyebab satuan terkunci. Alur konversi stok belum tersedia. Label historis dipertahankan apa adanya selama tidak diedit.
- Uji lokal melalui `pwsh -NoProfile -File supabase/tests/29_inv01_inventory_master_local.ps1 -VerifySparepartEditing`. [Migration 029](../../supabase/migrations/20261125002900_029_sparepart_edit.sql) · [Bukti rilis](../../supabase/MIGRATION_STATUS.md#edit-owner-sparepart--migration-029)

## Migration 030 · Referensi dalam form

- Owner aktif dapat membaca katalog merek sparepart dan membuat atau memakai kembali merek dan rak dari dialog Tambah/Edit Sparepart. Nama atau kode yang hanya berbeda kapitalisasi menggunakan UUID existing. Kode milik rak nonaktif ditolak dengan pesan untuk memilih kode lain. Pembuatan referensi adalah aksi katalog tersendiri dengan audit dan langsung memilih referensi di form induk.
- Simpan barang Owner memakai jalur register 028 dalam transaksi yang sama dengan penetapan merek. Kunci retry mencakup pilihan merek. Form Edit memakai kontrak 029 untuk menyimpan merek dan rak pada SKU/UUID yang sama. Stok awal dan penyesuaian tetap memakai ledger yang ada.
- Uji SQL memakai `-VerifySparepartReferences` pada runner INV-01. [Migration 030](../../supabase/migrations/20261126003000_030_sparepart_references.sql) · [Bukti rilis](../../supabase/MIGRATION_STATUS.md#referensi-sparepart--migration-030)

## Migration 032 · Master Rak

- Master Rak memakai UUID `djm.rack_locations`. Kode memakai `code`, nama/area memakai `description`, keterangan memakai `category_note` dan status memakai `is_active`. Area lama yang kosong ditampilkan apa adanya dan wajib dilengkapi saat disimpan melalui form baru.
- Owner/Admin aktif membaca daftar dan detail, termasuk jumlah sparepart dari relasi `spareparts.rack_id`. Detail hanya membawa identitas, SKU, stok tersedia dari proyeksi katalog ledger, dan satuan. Owner/Admin aktif membuat rak aktif melalui satu RPC simpan dari Master Rak atau form Sparepart, tanpa persetujuan tambahan. Hanya Owner dapat mengedit, mengaktifkan kembali, atau menonaktifkan rak yang sudah ada. Respons Admin tidak memuat token edit yang dapat digunakan.
- Kode unik setelah normalisasi kapitalisasi dan spasi tepi. Simpan memakai kunci retry dan token versi. Penonaktifan ditolak jika rak aktif masih terpasang pada sparepart. Rak historis nonaktif tetap terlihat dan referensinya dipertahankan. Pemeriksaan pada penetapan rak mencegah assignment baru ke rak nonaktif, termasuk saat penonaktifan berjalan bersamaan. Perubahan rak tercatat di audit tanpa mutasi stok.
- RPC daftar rak aktif tetap kompatibel dan menambahkan area. Label Sparepart membaca kode/area terbaru pada UUID lama. Migration 032 diterapkan setelah persetujuan checksum revisi. [Migration 032](../../supabase/migrations/20261130003200_032_rack_master.sql) · [Uji PostgreSQL](../../supabase/tests/44_rack_master.sql) · [Probe produksi](../../supabase/tests/45_rack_master_postflight.sql)

## Verifikasi

- `pwsh -NoProfile -File supabase/tests/29_inv01_inventory_master_local.ps1` lulus pada PostgreSQL 17.4 loopback. Fixture mereproduksi akses modal Admin sebelum kandidat, lalu memeriksa proyeksi Owner/Admin, penolakan anon dan staf nonaktif, ACL/RLS, mutasi harga, konflik versi, harga gratis, benturan SKU, retry, serta referensi dan snapshot PKB/pembelian.
- `npm run lint`, `npm run typecheck`, dan `npm run build` dari `apps/web` lulus. Build dan typecheck yang menyertainya juga lulus pada Node 24.19.0. UAT browser dan audit viewport tidak dijalankan pada kandidat backend.

## Rilis produksi

Migration 024 diterapkan pada 24 November 2026 setelah persetujuan eksplisit, preflight, backup terenkripsi, restore, rehearsal, dan dua dry-run yang hanya memuat 024. Probe live mencocokkan ledger, ACL, serta redaksi payload Owner/Admin dengan data sintetis yang di-rollback. Integrasi UI Master Inventory dan pengadaan mengikuti tahap yang disepakati. [Catatan deployment](../../supabase/MIGRATION_STATUS.md#fondasi-master-sparepart-dan-supplier--migration-024)
