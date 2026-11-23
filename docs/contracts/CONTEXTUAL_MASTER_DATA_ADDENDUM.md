# Addendum Customer–Kendaraan–PKB — Master Data Kontekstual

Keputusan UX DJM, 21 November 2026. Operator mencatat kendaraan masuk dalam satu halaman `/servis/baru`. Pembuatan pelanggan dan kendaraan memakai dialog pendukung. Merek dan model dibuat inline dalam dialog kendaraan. Semua memakai formulir serta validasi yang sama dengan **Lainnya → Master Data**. Form check-in, status titipan, dan catatan tetap berada di halaman sewaktu dialog menyala. Halaman detail `/servis/:id` menunggu create PKB atomik dan transaksi berikutnya.

UI memakai `djm_list_customer_vehicles(customer_id)` untuk kepemilikan aktif dan `djm_list_vehicle_catalog()` untuk opsi katalog. ID pelanggan dan kendaraan stabil dan dipakai sebagai nilai seleksi. Saat pelanggan berubah, kendaraan dan dialog yang terkait pelanggan lama direset. KM masuk menjadi bagian kunjungan, bukan data pendaftaran kendaraan. Tanggal dan waktu draft ditampilkan dalam WIB.

Pilihan kendaraan dititipkan pada draft menunjukkan niat membuat serah terima. Status serah terima final mengikuti event dan dokumen terkait.

## Mekanik · P2-03M

Satu PKB mendukung beberapa mekanik melalui `djm.mechanic_assignments`. Indeks baseline membatasi satu penugasan aktif per pasangan PKB dan mekanik. Draft boleh kosong atau menyimpan beberapa UUID `mechanic_id` dari `djm_list_mechanics` dengan status `active`. Simpan PKB harus memvalidasi mekanik aktif dalam transaksi yang sama. Migration 015 menjaga aturan ini pada tabel penugasan dan mempertahankan histori saat mekanik dinonaktifkan. Penyimpanan draft ke server dan perubahan penugasan setelah PKB dibuat menunggu fase PKB.

### Aktifkan kembali mekanik

Owner aktif dapat memilih **Aktifkan kembali** pada baris mekanik nonaktif. Migration 017 menambahkan `public.djm_reactivate_mechanic(p_mechanic_id uuid, p_expected_version integer)`. RPC mengunci baris, memeriksa versi saat status masih nonaktif, mengubah status ke aktif, menambah versi, dan mencatat audit dalam satu transaksi. Jika status sudah aktif, RPC mengembalikan data yang tersimpan tanpa audit tambahan. UUID dan penugasan sebelumnya tetap terhubung. Mekanik kembali tersedia pada daftar aktif dan dapat dipilih pada PKB.

Aktifkan flag build `VITE_DJM_MECHANIC_REACTIVATION_API` setelah RPC 017 diverifikasi di target yang sama. [Status migration 017](../../supabase/MIGRATION_STATUS.md#aktifkan-kembali-mekanik--migration-017)

## Kontrak untuk review

Kandidat serta registrasi kendaraan ditindaklanjuti melalui [kontrak P2-03](../database/P2_03_VEHICLE_REGISTRATION_MANAGEMENT.md). VehiclePicker memuat ulang daftar kepemilikan aktif sebelum menampilkan kendaraan yang UUID-nya dipilih dari respons registrasi atau hasil kandidat kuat.

Usulan pelanggan pada bagian ini telah ditindaklanjuti di [P2-01 Customer Management](../database/P2_01_CUSTOMER_MANAGEMENT.md). Ikuti kontrak dan urutan deployment di sana untuk RPC pelanggan.

| Operasi usulan | Request → response | Izin dan kondisi |
|---|---|---|
| Cari/detail pelanggan | `djm_search_customers(query, limit, offset)` → `items[{id,name,phone}], next_offset`. `djm_get_customer_detail(customer_id)` → nama, kontak, alamat, catatan dan versi. | Staf aktif menurut proposal 005/007. Nama berulang bukan duplikat. Batasi hasil, dan review akses kontak, alamat, dan catatan sebelum grant. |
| Kandidat dan perubahan pelanggan | Cocokkan nama/kontak untuk review awal. Create menerima nama, kontak opsional, alamat, catatan dan request key. Update memakai `customer_id`, versi dan field yang diubah. Balikkan ID kanonik atau konflik. | Staf aktif pada workflow yang disetujui. Tolak input invalid, versi lama dan request key sama dengan payload berbeda. Putuskan pemilik izin deaktif dan pembaruan data, serta apakah nomor yang dipakai keluarga boleh dibagi. |
| Kandidat kendaraan | Lihat 005/006. 007 menambah provenance plat historis untuk adapter baru. Payload kandidat berisi ID kendaraan, sinyal kecocokan, status pemilik relatif, ringkasan kendaraan dan potongan identitas. | Staf aktif. PII pemilik lama dan data finansial tidak masuk respons. Bedakan kecocokan kuat, potensial, sinyal bertentangan, dan kosong. Gagal jaringan tidak boleh dianggap kosong. |
| Registrasi kendaraan | Kontrak checked 006. Kirim `customer_id`, merek/model, identitas, request key, tahun/warna opsional. Balikkan ID yang terdaftar atau kandidat konflik. | Staf aktif. Ulangi pemeriksaan dan simpan atomik. Setelah hasil konfirmasi, refresh daftar kendaraan pelanggan dan pilih ID hasil server hanya jika ada pada daftar aktif. |
| Transfer | Usulan `djm_transfer_vehicle_ownership(vehicle_id, expected_ownership_id, destination_customer_id, proof_reference, reason, request_key)` → `vehicle_id, ownership_id, effective_at` atau `stale_ownership / active_order / verification_required`. | Role pengesah dan kebijakan PKB aktif menunggu keputusan. Rekam bukti di sistem dengan akses terbatas. Plat saja tidak mengesahkan transfer. Lock kendaraan dan ownership aktif mengikuti urutan lock PKB. Tutup kepemilikan sebelumnya, buat satu kepemilikan aktif, audit waktu/alasan/actor, dan simpan hasil idempotensi dalam transaksi yang sama. |
| Buat merek/model | `djm_create_vehicle_brand(p_name)` dan `djm_create_vehicle_model(p_brand_id,p_name)` mengembalikan `{id,name,is_active}` kanonik. Respons model juga mengembalikan `brand_id`. | Migration 011 memberikan akses untuk Owner/Admin aktif. Model baru memerlukan merek aktif. Benturan lama harus diselesaikan sebelum migrasi. Create bersamaan memilih satu UUID. Create yang menemukan nama nonaktif mengembalikan status nonaktif agar UI dapat menjelaskannya. Insert baru diaudit. |
| Daftar dan kelola merek/model | `djm_list_vehicle_brands()` mengembalikan merek beserta jumlah seluruh model. `djm_list_vehicle_models(p_brand_id)` mengembalikan model untuk UUID merek tersebut. Keduanya mengembalikan status dan versi. | Daftar tersedia untuk staf aktif. RPC update dan deactivation menerima UUID dan versi yang ditampilkan, dan hanya bisa dijalankan Owner aktif. Rename menerima nama baru. Operasi mengaudit actor dan nilai sebelum/sesudah. |
| Buat PKB | Request mencakup pelanggan, kendaraan, kilometer, waktu masuk, keluhan, indikator titipan, catatan, dan request key. → `service_order_id, order_number, status`. | Staf aktif. Lock kendaraan dan ownership, validasi pasangan secara atomik, tetapkan status awal dan nomor server, audit dan simpan event. Setelah sukses barulah pindah ke `/servis/:id`. Penugasan mengikuti aturan bisnis terpisah. |

Transfer mempertahankan UUID kendaraan, service history, histori plat/mesin, dan reminder oli. PKB, kwitansi, pembayaran, serta piutang lama tetap merujuk pelanggan asal. Review urutan lock terhadap perubahan identitas, transfer dan check-in yang berlangsung bersamaan. Draft SQL 007 tidak membuka endpoint transfer atau tulis pelanggan/PKB. Ketiganya masih memerlukan implementasi dan review permission.

## Acceptance

- Pencarian server memuat hasil terbatas. Kombinasi label nama/kontak dan ID membedakan pelanggan. Fixture mencakup pelanggan tanpa kendaraan, banyak kendaraan dan pergantian pilihan saat request masih berlangsung.
- Pelanggan baru dan kendaraan baru terpilih setelah konfirmasi di fixture. Kandidat dari pelanggan lain masuk review transfer inline. Kecocokan kuat untuk pelanggan yang sama dapat dipakai kembali, dan kombinasi identitas bertentangan memblokir registrasi.
- Merek/model dibuat inline lewat adapter 011. `djm_list_vehicle_catalog()` mengonfirmasi UUID di katalog aktif sebelum UI memilihnya, dan merek baru mengosongkan model lama. Penonaktifan merek menyembunyikan model terkait dari katalog aktif dengan mempertahankan status tiap model dan referensi kendaraan.
- Tidak ada submit PKB live. Uji hak staf, replay, concurrent writes, keunikan ownership aktif, kegagalan dan rollout draft secara terpisah. Seluruh API yang belum tersedia tetap tanpa adapter produksi.
