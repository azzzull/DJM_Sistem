# INV-03 · Katalog & Pricelist Jasa

Master Data → Jasa Servis membuka `/lainnya/master-data/jasa-servis`. Owner menambah dan mengedit jasa dalam satu form dengan satu tombol Simpan. Kode `JAS-` dialokasikan server. Kategori diisi sebagai teks wajib dan kategori yang tersimpan menjadi pilihan filter katalog. Jasa baru mulai Nonaktif. Owner dapat mengaktifkannya saat Simpan dengan sedikitnya satu tarif resmi. Cakupan dapat terbatas pada model yang diberikan tarif. Tarif Umum opsional dan berlaku sebagai cadangan ketika model tersebut belum memiliki tarif khusus. Setiap tarif nol memerlukan konfirmasi gratis oleh Owner.

## Data dan izin

- Migration 034 memakai `djm.service_catalog` dan FK `djm.estimate_lines.service_catalog_id` yang sudah ada. UUID jasa dan kode lama yang terisi dipertahankan. Jika ada data lama yang aktif, migrasi mencatat penonaktifannya di audit. Kolom `default_selling_price` tetap menyimpan nominal lama. Owner menetapkan tarif resmi dan kategori sebelum mengaktifkan kembali jasa tersebut.
- `djm.service_model_tariffs` memakai kunci gabungan jasa dan UUID model kanonik. Tarif tersimpan bisa diperbarui pada model yang sama, termasuk setelah model diarsipkan. Baris baru hanya memilih model dan merek aktif dari `djm_list_vehicle_catalog`. Lookup backend masih mengenali UUID model historis yang sudah tertaut pada kendaraan.
- Owner aktif bisa menambah, mengedit, mengaktifkan, dan menonaktifkan. Admin aktif hanya membaca jasa aktif dan tarif resmi melalui RPC publik. Tabel `djm` tetap internal. `djm.require_staff` memeriksa profil dan peran terverifikasi di server. Setiap penyimpanan yang berhasil dicatat pada `djm.audit_logs` dengan versi dan tarif sebelum/sesudah.

## RPC Migration 034

| RPC | Kontrak |
|---|---|
| `djm_list_service_catalog()` | Ringkasan jasa, kategori, status, Tarif Umum yang tersedia, dan jumlah model bertarif. Profil Admin hanya menerima jasa aktif. |
| `djm_get_service_catalog(p_service_id)` | Ringkasan, keterangan, dan tarif per UUID model. Token versi edit hanya untuk Owner. Admin menerima `null` untuk jasa nonaktif. |
| `djm_save_service_catalog(...)` | Simpan Owner dalam satu transaksi. Create memakai `p_service_id` dan `p_expected_version` kosong. Edit memakai UUID dan versi terkini serta menyertakan semua tarif model tersimpan. `p_model_tariffs` berisi `model_id`, `tariff`, `confirmed_free`. Gunakan kembali `p_request_key` dengan payload yang sama saat retry. Receipt terikat ke pelaku dan payload. |
| `djm_resolve_service_tariff(p_service_id, p_model_id)` | Untuk jasa aktif dan model yang diketahui, pilih tarif model terlebih dahulu, lalu Tarif Umum jika ditetapkan. Respons `MODEL_SPECIFIC` atau `GENERAL` menyertakan `tariff` sebagai teks desimal dan `pricing_reference` dengan UUID jasa, UUID model sumber bila relevan, serta versi. Selain itu respons `UNAVAILABLE` memuat `tariff: null` dan pesan **Harga Perlu Ditetapkan Owner**. Nominal nol sah setelah dikonfirmasi. |

## Integrasi penawaran berikutnya

Gunakan UUID rekomendasi yang sudah terhubung melalui `djm.workshop_record_items.job_id` dan UUID jasa yang dipilih. Ambil `model_id` dari kendaraan yang tertaut ke PKB. Saat penawaran diterbitkan, salin nominal ke `djm.estimate_lines.unit_price` serta catat sumber dan versi resolver pada kontrak penawaran yang disetujui untuk fase itu. Edit Master berikutnya berlaku pada lookup berikutnya. Pekerjaan tambahan dan harga untuk kesulitan luar biasa memerlukan keputusan Owner dan penawaran/revisi pelanggan sesuai FR-04. [PRD FR-04](../prd/DJM_PRD_v0.3_CANONICAL.md#fr-04--diagnosis--estimasi)

## Pengujian dan rollout

```powershell
pwsh -NoProfile -File supabase/tests/29_inv01_inventory_master_local.ps1 -VerifyServicePricelist
```

Dari `apps/web`:

```powershell
$env:DJM_E2E_SERVICE_PRICELIST = 'true'
$env:PLAYWRIGHT_CHANNEL = 'chrome'
npm run test:e2e -- tests/service-pricelist.spec.ts
```

Migration 034 aktif di produksi `ymxaebpmxtsecbdrsfrr`. Flag `VITE_DJM_SERVICE_PRICELIST_API` menjadi wajib untuk build target ini setelah postflight ACL, katalog dan resolver Owner/Admin lulus. Gunakan konfigurasi smoke Master Jasa untuk rute daftar dan detail. [Status migrasi](../../supabase/MIGRATION_STATUS.md#migration-034--katalog--pricelist-jasa) · [Playbook](../RELEASE_PLAYBOOK.md) · [Konfigurasi smoke](../../apps/web/release/service-pricelist-smoke.json)

## Addendum 041 · Konfigurasi kendaraan pelanggan dan tarif estimasi

- Registrasi dan Edit Informasi Umum menyimpan `djm.vehicles.vehicle_configuration_id` sebagai referensi opsional ke UUID katalog 039. Pada `djm_register_vehicle_checked` dan `djm_update_vehicle_details`, argumen tambahan `p_configuration_id` menerima UUID atau `null` untuk **Konfigurasi Belum Terverifikasi**. Server memeriksa merek, model, dan tahun produksi bila diketahui. Pilihan baru memerlukan konfigurasi aktif. Tautan terverifikasi yang sudah tersimpan tetap dapat dibaca bila katalog dinonaktifkan. Detail kendaraan, daftar kendaraan pelanggan, dan konteks estimasi PKB mengembalikan `configuration` dengan rincian katalog. UUID kendaraan, VIN, nomor mesin aktual, dan histori identitas tetap dipakai. Semua kendaraan lama memulai dengan referensi `null` sampai staf memverifikasi kendaraan yang bersangkutan.
- `djm_save_service_catalog` menerima `p_configuration_tariffs` dengan `configuration_id`, `tariff`, dan `confirmed_free`. Kirim seluruh daftar override bersama tarif model dalam transaksi Owner yang sama. Keluarkan override dari daftar untuk menghapusnya, atau kirim `[]` untuk menghapus seluruh override dari jasa itu. Signature 034 untuk klien lama mempertahankan override yang sudah tersimpan. Detail jasa memberi Admin akses baca pada `configuration_tariffs` untuk jasa aktif. Satu jasa dan satu versi harga mencakup tarif default model dan override.
- Resolver estimasi `djm_resolve_service_tariff(p_service_id, p_model_id, p_configuration_id)` memilih `CONFIGURATION_SPECIFIC`, `MODEL_SPECIFIC`, atau `UNAVAILABLE`, berurutan. Tarif Umum 034 tetap tersimpan untuk kontrak lama. Jika konfigurasi kendaraan belum terverifikasi, PKB memakai tarif default model eksplisit bila tersedia. Server memeriksa konfigurasi yang dibaca form terhadap kendaraan PKB sebelum menyimpan snapshot. Jika tarif berubah sejak ditampilkan, kirim ulang penawaran dari harga terkini.
- Fitment 039 menandai kecocokan terverifikasi dan menampilkan alternatif berdasarkan UUID yang sama. Pemilihan SKU selalu dilakukan petugas. Revisi mempertahankan harga dan keputusan versi terdahulu serta memerlukan keputusan baru untuk setiap baris. Pengeluaran bersih membatasi penggantian atau pengurangan SKU sesuai 040. Jika katalog dinonaktifkan, referensi kendaraan tetap terbaca dan fitment aktif mengikuti 039. [Migration 041](../../supabase/migrations/20261208004100_041_registered_vehicle_service_tariff.sql) · [Regresi PostgreSQL](../../supabase/tests/63_registered_vehicle_service_tariff.sql)

### Rilis 041

SQL dan Worker 041 aktif pada 10 Desember 2026. `VITE_DJM_REGISTERED_VEHICLE_CONFIGURATION_API` diwajibkan pada target produksi setelah postflight SQL dan verifikasi PostgREST lulus. UAT Owner/Admin mencakup Tambah/Edit Kendaraan, detail dan Cek Tarif Kendaraan, Buat PKB, dan dialog Penawaran/Revisi. [Playbook rilis](../RELEASE_PLAYBOOK.md) · [Status 041](../../supabase/MIGRATION_STATUS.md#migration-041--konfigurasi-kendaraan-terdaftar-dan-tarif-jasa)

### Uji lokal 041

Dari root repo, jalankan fixture PostgreSQL 17 dengan `pwsh -NoProfile -File supabase/tests/29_inv01_inventory_master_local.ps1 -VerifyRegisteredVehiclePricing`. Fixture ini membuat penawaran, persetujuan dan mutasi dengan 040 sebelum menerapkan 041, lalu menguji revisi dan retur pada schema hasil upgrade.

Dari `apps/web`, jalankan suite Chrome dengan Supabase simulasi.

```powershell
$env:PLAYWRIGHT_CHANNEL = 'chrome'
$env:VITE_DJM_PKB_API = 'true'
$env:VITE_DJM_SERVICE_JOBS_API = 'true'
$env:VITE_DJM_WORKSHOP_RECORD_API = 'true'
@('REGISTERED_CONFIGURATION', 'PKB_STOCK_ISSUE', 'VEHICLE_CONFIGURATION', 'SERVICE_PRICELIST',
  'INVENTORY_STOCK', 'SPAREPART_WORKFLOW', 'SPAREPART_EDIT', 'SPAREPART_REFERENCE',
  'SPAREPART_VARIANT', 'SPAREPART_VARIANT_BATCH') | ForEach-Object {
    Set-Item -Path "Env:DJM_E2E_$_" -Value 'true'
  }
npm run test:e2e -- tests/registered-vehicle-pricing.spec.ts tests/pkb-stock-issue.spec.ts
```
