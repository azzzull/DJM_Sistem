# Usulan API Customer, Kendaraan, dan PKB

**Status review.** Usulan SQL berada di `supabase/proposals/`. Promosi ke direktori migrasi aktif memerlukan review dan pengujian pada proyek uji. Sumber bisnis adalah FR-01–03, aturan identitas kendaraan PRD v0.3, Blueprint v1.0, dan kontrak Customer–Kendaraan–PKB.

Kontrak pelanggan pada tabel di bawah adalah usulan awal. Kandidat 008–009 dan status penerapannya tercatat di [P2-01 Customer Management](../database/P2_01_CUSTOMER_MANAGEMENT.md).

| Kebutuhan | v1.1 | Usulan kontrak |
| --- | --- | --- |
| Cari pelanggan | Belum tersedia. | `public.djm_search_customers(p_query text, p_limit int, p_offset int)` → `{items: [{id, name, phone}], next_offset}`. Hanya staf aktif, hasil pelanggan aktif. Nama dicari sebagai teks literal. Nomor HP/WhatsApp dinormalisasi sebelum dicocokkan. Batas 1–50 hasil per halaman. |
| CRUD pelanggan | Belum tersedia. | Pisahkan `djm_create_customer`, `djm_update_customer`, dan `djm_deactivate_customer`. Input mencakup nama, kontak, alamat, catatan dan request key sesuai operasi. Perubahan menggunakan audit actor, validasi server, serta cek versi untuk update bersamaan. Review role per operasi, aturan pencocokan pelanggan, dan kebijakan deaktif/retensi sebelum merancang grant. |
| Kendaraan milik pelanggan | `public.djm_list_customer_vehicles(uuid)` dari 004. | Sudah dipakai. Satu daftar untuk satu pelanggan dan kepemilikan saat ini. Backend tetap memvalidasi pasangan lagi saat membuat PKB. |
| Katalog kendaraan | `public.djm_list_vehicle_catalog()` dari 004. | Sudah dipakai. Brand/model aktif dari katalog. |
| Kandidat duplikasi | Belum tersedia. | `public.djm_find_vehicle_candidates(p_plate text, p_chassis text, p_engine text)` → `{items: [{vehicle_id, matched_by, is_active}], has_more}`. Cocokkan identitas normalisasi secara persis, termasuk plat/mesin historis dan kendaraan nonaktif. Respons membatasi hasil dan menghilangkan PII pemilik. |
| Register kendaraan | `public.djm_register_vehicle(...)` tersedia pada 004, tetapi selalu membuat UUID baru dan belum mempunyai deduplikasi menyeluruh. | Pertahankan tombol simpan terkunci. Buat command pendaftaran aman yang mengulang pemeriksaan kandidat dan menulis dalam transaksi terkoordinasi. Review pemakai serta pencabutan/restriksi grant RPC lama agar jalur lama tidak melewati deduplikasi. |
| Transfer pemilik / ganti plat | Belum tersedia. | Usulan `djm_transfer_vehicle_ownership(p_vehicle_id, p_expected_ownership_id, p_new_customer_id, p_request_key, p_reason)`. Verifikasi pemilik saat ini, pelanggan baru, otorisasi, dan bukti sebelum menutup relasi lama dan membuka relasi baru dalam transaksi. Perubahan plat memakai command terpisah. UUID kendaraan tetap, PKB lama dan identitas pelanggan sebelumnya tetap terlindungi. |
| Buat PKB/check-in | Belum tersedia. | Usulan `djm_create_service_order(p_customer_id, p_vehicle_id, p_odometer_km, p_checked_in_at, p_complaint, p_note, p_request_key)` → `{service_order_id, order_number, status}`. Awali pada status `received`, mengikuti FR-03 dan Blueprint. Nomor, status, dan actor ditetapkan server. |

## Integrasi frontend

`CustomerPicker` menerima kontrak `SearchCustomers(query, signal)`. Setelah RPC review tersedia, adapter memanggilnya dengan halaman pertama dan meneruskan `items`. Paging, CRUD, dan pemilihan kandidat dedup mengikuti review API berikutnya. Build aplikasi saat ini tidak menyediakan adapter tersebut. Playwright menggunakannya melalui entry fixture yang hanya ada pada mode `e2e`.

`VehiclePicker` mensyaratkan ID pelanggan dan menghapus pilihan sebelumnya saat pelanggan berganti. Perpindahan membatalkan pembacaan lama. Dialog `Tambah Kendaraan` menampilkan pelanggan yang sama dan mengosongkan model saat merek berubah. Tidak ada jalur tulis yang aktif pada UI ini.

## Gerbang transaksi untuk review

- **Pendaftaran** mengharuskan satu atau lebih identitas yang bermakna. Setiap kecocokan dan hasil terpotong memerlukan review identitas sebelum insert. Plat atau nomor mesin yang sama bukan bukti kendaraan yang sama. Hasil kosong hanya berarti tidak ada kecocokan persis pada snapshot, sehingga pemeriksaan harus diulang sebelum insert. Semua penulis identitas harus memakai protokol lock yang sama, termasuk perubahan plat/mesin dan register lama. Tentukan protokol dan uji dua registrasi bersamaan sebelum memberi grant.
- **Buat PKB dan transfer** mengunci kendaraan lebih dahulu. PKB juga mengunci dan memeriksa pelanggan aktif serta baris kepemilikan aktif dengan ID pelanggan yang tepat. Pertahankan lock hingga commit. Draft SQL menyediakan helper internal untuk review. Lakukan insert Service Order, event status awal, dan audit dalam transaksi yang sama. Publikasi write RPC menunggu keputusan penomoran, validasi waktu/KM dan otorisasi operasi tulis.
- **Idempotensi** memakai `djm.command_requests` dan request key yang dipakai ulang oleh klien. Proposal memerlukan penyimpanan fingerprint masukan kanonik agar key yang sama dengan payload berbeda ditolak. Lakukan pencatatan key dan replay hasil dalam transaksi yang sama. Retry PKB setelah transfer tidak membuat order kedua. Review kasus akses ulang bagi staf yang sudah nonaktif sebelum replay.
- **Uji sebelum grant** mencakup anon/staf nonaktif, ID customer–vehicle tidak cocok, inactive vehicle/customer, kepemilikan berpindah bersamaan, retry dan payload berbeda, rollback setengah jalan, serta hilangnya akses ke jalur register lama sebelum pendaftaran baru diaktifkan. Uji penomoran unik pada data yang sudah ada.

Role pemindahan, tanggal efektif serta batas periode kepemilikan, kebijakan deaktif/duplikasi pelanggan, dan konvensi nomor check-in masih perlu keputusan review. FK terpisah di `djm.service_orders` belum menegakkan relasi kepemilikan. Migration review ini tidak menambahkan endpoint tulis.
