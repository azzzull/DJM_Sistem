# DJM Database v1.1 — Merek, Model, dan Relasi Pelanggan-Kendaraan

**Perubahan dari v1.0:** migration baru `004_djm_vehicle_catalogs.sql`; seluruh migrations 001-003 dibiarkan apa adanya.

## Temuan dari schema asli

- `djm.vehicles` **sudah memiliki `make` dan `model`** dalam format teks, tetapi belum memiliki tabel master merek dan model.
- `djm.vehicle_ownership_history` **sudah mengizinkan 1 pelanggan memiliki beberapa kendaraan**: indeks unik hanya pada `vehicle_id` aktif, bukan `customer_id`. Satu mobil hanya punya satu pemilik aktif dalam model sekarang.
- `service_orders.customer_id` juga mencatat pelanggan yang melakukan servis; tidak harus identik dengan pemilik aktif. Ini memberi fleksibilitas penyerahan oleh orang lain.

## Perubahan v1.1

- Tambah master `djm.vehicle_brands` (Hyundai, Kia, ...).
- Tambah master `djm.vehicle_models` yang masing-masing milik satu merek (Trajet, Avega, Rio, Carnival, ...).
- Tambah `brand_id` dan `model_id` pada `djm.vehicles`, dengan **composite foreign key** agar model Kia tidak bisa dipilih untuk merek Hyundai.
- Backfill dari `make`/`model` teks jika database sebelumnya sudah memiliki kendaraan. Kedua kolom legacy tetap dipertahankan untuk kompatibilitas, **tapi input baru menggunakan ID master**, bukan teks bebas.
- Seed contoh: Hyundai: Trajet, Avega; Kia: Rio, Carnival. Daftar merek/model dapat ditambah kemudian.
- Tambah 3 RPC terautentikasi: `djm_list_vehicle_catalog()`, `djm_list_customer_vehicles(customer_uuid)`, `djm_register_vehicle(...)`.
- RPC registrasi menghubungkan mobil baru dengan pelanggan lama dan merekam pemilik awal serta histori plat/mesin.

## Tampilan form yang direkomendasikan

- Cari / pilih pelanggan lama (atau buat pelanggan baru).
- Form mobil: Merek (dropdown) -> Model (filtered by brand) -> Tahun -> No. Polisi -> No. Rangka -> No. Mesin.
- Setelah simpan, halaman pelanggan dapat menampilkan daftar semua mobil aktif dan riwayat servis masing-masing.
- Cari kendaraan existing berdasarkan plat/VIN/mesin sebelum membuat entri baru; **jika hanya pindah pemilik atau ganti plat, gunakan vehicle_id existing**, jangan `djm_register_vehicle()` lagi.

## Run pada Supabase DEV

Jika **sudah menjalankan migration 001-003** sebelumnya, **jalankan hanya** `004_djm_vehicle_catalogs.sql`.

Jika **project masih kosong**, jalankan `001`, `002`, `003`, `004` berurutan, atau pakai `DJM_Supabase_Schema_v1.1_Combined.sql`. **Jangan jalankan combined pada project yang sudah mempunyai tabel v1.0.**

Setelah berhasil, gunakan `tests/01_vehicle_catalog_smoke.sql` pada SQL Editor development. Test data akan `ROLLBACK` dan tidak disimpan. Untuk test RPC, perlu akun Supabase Auth ber-role Admin/Owner di `djm.staff_profiles` serta tes melalui login nyata.

## Contoh query database (SQL Editor sebagai admin DB)

```sql
SELECT b.name AS brand, m.name AS model
FROM djm.vehicle_brands b JOIN djm.vehicle_models m ON m.brand_id=b.id
ORDER BY b.name,m.name;

SELECT c.name AS customer, v.current_plate, b.name AS brand, m.name AS model
FROM djm.customers c
JOIN djm.vehicle_ownership_history oh ON oh.customer_id=c.id AND oh.valid_to IS NULL
JOIN djm.vehicles v ON v.id=oh.vehicle_id
LEFT JOIN djm.vehicle_brands b ON b.id=v.brand_id
LEFT JOIN djm.vehicle_models m ON m.id=v.model_id;
```

## Batasan dan pekerjaan berikutnya

- Migration **belum dijalankan pada PostgreSQL/Supabase nyata**; lakukan pengujian di development sebelum go-live.
- Nilai `make`/`model` legacy bisa berubah tidak sinkron bila operator menjalankan SQL manual; UI baru harus menggunakan `brand_id`/`model_id` sebagai kebenaran utama.
- Jika v1.0 punya kendaraan tanpa informasi merek, backfill tidak bisa menebak; perlu review manual.
- Tabel baru tertutup dengan RLS; pembacaan melalui RPC, perubahan katalog oleh owner melalui RPC tepercaya yang **belum dibuat**.
- Endpoint migrasi pemilik/plat/nomor mesin dan validasi kemiripan kendaraan belum dibangun.
- Seluruh fungsi bisnis lain yang ditandai belum selesai pada panduan v1.0 tetap belum selesai.
- Backup, restore, concurrency, audit, dan testing RLS harus berhasil sebelum operasional nyata.
