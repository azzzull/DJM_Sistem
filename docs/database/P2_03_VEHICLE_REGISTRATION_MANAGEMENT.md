# P2-03 Registrasi dan manajemen kendaraan

Alur satu aksi Simpan, resolusi duplikasi, dan pengelolaan kendaraan mengikuti [kontrak revisi final P2-03](P2_03_VEHICLE_MANAGEMENT_REVISION.md). Dokumen ini mencatat baseline 012.

Migration [20261122001200_012_vehicle_registration_management.sql](../../supabase/migrations/20261122001200_012_vehicle_registration_management.sql) mengikuti skema 001–004 dan ledger 008–011. Empat RPC publik baru tersedia untuk Owner/Admin aktif melalui `djm.require_staff()`. Schema internal dan tabel tetap tertutup untuk klien. Akun mekanik dan staf nonaktif ditolak.

## Audit baseline

| Sumber | Perlindungan yang dipakai P2-03 |
|---|---|
| `vehicles` | UUID primary key, rentang tahun 1900–2200, indeks unik nomor rangka terverifikasi, dan indeks pencarian plat/mesin saat ini. 012 menambahkan trigger yang menolak perubahan UUID dan indeks pencarian VIN yang mencakup data lama belum terverifikasi. |
| `customers` | UUID dan status aktif. 012 mengunci baris pelanggan setelah mengambil lock tabel ownership yang kompatibel dengan registrasi lain agar urutannya cocok dengan deactivation 009. |
| `vehicle_ownership_history` | FK kendaraan dan pelanggan, periode, serta indeks parsial unik per kendaraan saat `valid_to IS NULL`. |
| `vehicle_plate_history`, `vehicle_engine_history` | FK UUID kendaraan, periode, dan satu baris aktif per kendaraan. 012 menambahkan indeks pencarian identitas selama seluruh periode. Plat dan mesin dapat berubah atau muncul kembali di riwayat kendaraan berbeda. |
| `vehicle_brands`, `vehicle_models` | FK 004 dan pasangan model/merek divalidasi lagi saat registrasi. Perubahan katalog 011 tetap berlaku. |
| `audit_logs`, `command_requests` | Audit merekam actor dan UUID entitas. Constraint request mencakup actor, nama command, dan key. 012 menyimpan fingerprint payload kanonik dan hasil terminal. |
| RPC kendaraan lama | `djm_list_customer_vehicles` tetap menjadi sumber VehiclePicker. 012 memeriksa bahwa mitigasi 008 tetap efektif atas `djm_register_vehicle`. |

## Kontrak RPC

| RPC | Request dan hasil |
|---|---|
| `djm_find_vehicle_candidates` | `p_customer_id` dan satu atau lebih dari `p_plate`, `p_chassis`, `p_engine`. Hasil memuat `classification`, `total_matches`, `has_more`, dan hingga 20 `items`. |
| `djm_register_vehicle_checked` | `p_customer_id`, `p_brand_id`, `p_request_key`, serta `p_model_id`, `p_plate`, `p_chassis`, `p_engine`, `p_year`, `p_color`, dan `p_identity_confirmed` opsional sesuai isi identitas. Hasil `registered` memuat `vehicle_id` dan `customer_id`. Hasil `conflict` atau `verification_required` memuat `candidates` dengan struktur RPC pencarian. |
| `djm_list_vehicles` | `p_query`, `p_status` (`all`, `active`, `inactive`), `p_sort` (`plate_asc`, `plate_desc`, `year_desc`), `p_limit` (1–50), dan `p_offset`. Hasil `{items,total}` mencakup UUID, plat, merek/model, tahun, nama pemilik aktif, dan status. Pencarian mendukung plat/VIN ternormalisasi dan teks merek/model. UUID memutus seri urutan. |
| `djm_get_vehicle_detail` | `p_vehicle_id`. Hasil menambahkan VIN dan status verifikasinya, nomor mesin, warna, kilometer terakhir, awal kepemilikan aktif, serta riwayat plat dan mesin. Masing-masing histori memiliki total dan maksimal 50 item, dengan periode aktif ditampilkan terlebih dahulu. |

Pencarian global mencakup VIN terverifikasi dan belum terverifikasi, plat serta nomor mesin saat ini, dan riwayat aktif maupun tertutup. Setiap item memuat UUID kendaraan, nama merek/model, plat saat ini, sinyal kecocokan dan perbedaan, status, akhiran VIN/mesin, serta kepemilikan relatif (`same_customer`, `other_customer`, `unknown`). Nama dan kontak pemilik, alamat, serta riwayat finansial dikecualikan dari payload kandidat. Detail manajemen staf hanya memuat nama pemilik saat ini.

- `clear` memerlukan nol kecocokan pada seluruh registry.
- `exact` memerlukan satu kendaraan, VIN terverifikasi yang cocok atau setidaknya dua identitas saat ini yang cocok, serta tanpa perbedaan identitas yang diketahui. Penggunaan ulang melalui Buat PKB mensyaratkan kendaraan aktif, kepemilikan yang sama, dan UUID yang muncul dalam hasil pembacaan terbaru VehiclePicker.
- `potential` menandai satu kandidat yang perlu verifikasi. Kecocokan plat, nomor mesin, atau VIN belum terverifikasi saja masuk ke kondisi ini jika identitas lain tidak bertentangan.
- `conflicting` menandai perbedaan dengan identitas kendaraan yang diketahui atau sinyal yang tersebar pada kendaraan berbeda. `multiple` menandai beberapa kendaraan yang berpotensi cocok. Keduanya memblokir registrasi.
- `has_more` berarti sebagian kandidat tidak ditampilkan. Jumlah dan klasifikasi selalu dihitung dari seluruh hasil. Timeout, error, dan payload yang tidak konsisten membuat formulir tetap terkunci.

Registrasi mewajibkan merek aktif dan setidaknya satu identitas. Plat dibatasi 24 karakter serta nomor rangka dan mesin 64 karakter, memakai huruf Latin A–Z, angka, spasi, dan tanda hubung. Warna opsional maksimal 60 karakter tanpa karakter kontrol. Pengisian nomor rangka atau mesin mensyaratkan konfirmasi staf bahwa nomor sudah dicocokkan dengan kendaraan atau dokumennya. Server menyimpan konfirmasi VIN pada `chassis_verified` dan mencatat konfirmasi identitas bersama actor pada audit. Catatan lama dipertahankan.

## Transaksi dan penanganan kasus

Command berjalan pada `READ COMMITTED`. Retry dengan actor, key, dan payload kanonik sama mengembalikan hasil terminal yang sama. Key lama dengan payload lain ditolak. Registrasi mengambil advisory lock transaksi untuk setiap identitas ternormalisasi dengan urutan kunci yang tetap, lalu memakai lock baris pelanggan dan katalog untuk menjaga validitas hingga commit. Perintah perubahan identitas di fase berikutnya perlu memakai namespace hash `djm.vehicle.identity.`, memasukkan identitas lama dan baru, dan mempertahankan urutan lock yang sama. P2-03 memakai satu jalur tulis aktif pada registry. Writer database administratif berada di luar batas advisory lock ini.

Setelah pemeriksaan ulang mendapat hasil kosong, command mencatat kendaraan, pemilik pertama, histori plat/mesin yang tersedia, audit, dan hasil idempotensi dalam satu transaksi. Konflik dan kandidat ambigu membutuhkan peninjauan. Kendaraan nonaktif tetap muncul dalam pemeriksaan. P2-04 menangani penyelesaian kepemilikan, identitas yang pernah digunakan kembali, dan alur mutasi terkait. Edit identitas di detail dinonaktifkan. Histori servis menunggu integrasi PKB.

## Verifikasi dan rollout

- Jalankan `pwsh -NoProfile -File supabase/tests/05_customer_management_concurrency.ps1 -VerifyVehicleRegistration` untuk menerapkan baseline dan 012 pada PostgreSQL 17 loopback yang terisolasi. Runner menjalankan tes SQL integrasi, uji multi-sesi, dan probe rollback.
- Cocokkan fingerprint 011 dari [query 07](../../supabase/tests/07_migration_reconciliation_readonly.sql) dan ledger. [Query 11](../../supabase/tests/11_vehicle_registration_preflight_readonly.sql) harus kosong pada target yang disetujui. Query menampilkan jumlah benturan VIN/plat/mesin aktif dan perbedaan antara identitas saat ini dan histori yang masih terbuka.
- Dry-run memakai `--skip-vault` dan harus memuat 012 saja. Setelah deploy, verifikasi ulang ledger, fingerprint 012, penolakan anon via PostgREST, dan [probe SQL 13](../../supabase/tests/13_vehicle_registration_live_smoke.sql) dengan konteks Owner/Admin. Probe memakai data sintetis yang dibatalkan, dengan kemungkinan sequence audit maju.
- `VITE_DJM_VEHICLE_REGISTRY_API` tetap `false` pada konfigurasi baru. Aktifkan di build yang mengarah ke target setelah postflight. Mematikan flag mengembalikan UI ke keadaan registri belum aktif jika perlu menghentikan rollout.

[Status deployment, persetujuan, dan checksum](../../supabase/MIGRATION_STATUS.md)
