# Kontrak Customer → Kendaraan → PKB (wajib)

## Perilaku yang disetujui user
- Satu pelanggan bisa punya **N kendaraan** (Hyundai Trajet, Kia Rio, dsb).
- Pilih nama Customer A pada form PKB ⇒ tampil **hanya** kendaraan saat ini yang terhubung ke Customer A dan **sudah terdaftar di DJM**.
- Customer A datang dengan kendaraan yang belum terdaftar ⇒ tombol **+ Tambah kendaraan** dalam konteks Customer A; setelah simpan, mobil baru muncul dan otomatis bisa dipilih. **Jangan menambahkan customer baru hanya karena ada kendaraan baru.**
- Kendaraan yang sudah tercatat tidak didaftarkan ulang ketika berganti plat atau berpindah pemilik; gunakan histori mutasi identitas/kepemilikan yang terpisah.

## Diagram alur

```mermaid
flowchart TD
    A[Mulai Buat PKB] --> B[Pilih atau cari Customer]
    B --> C[Load kendaraan terdaftar milik customer]
    C --> D{Mobil yang dipakai sudah ada?}
    D -->|Ya| E[Pilih vehicle_id]
    D -->|Tidak| F[+ Tambah Kendaraan untuk customer terpilih]
    F --> G[Pilih Brand lalu Model; masukkan identitas]
    G --> H{Ada mobil dengan VIN/mesin/plat serupa?}
    H -->|Ya| I[Verifikasi dan gunakan proses ownership/plate update]
    H -->|Tidak| J[Register via RPC tepercaya]
    J --> E
    E --> K[Input keluhan & data check-in]
    K --> L[Submit PKB via RPC yang validasi ownership]
```

## RPC v1.1 yang TERSEDIA (jangan karang nama)
- `public.djm_list_vehicle_catalog()` → brand/model (pada migration 004). Model di bawah brand, bukan dropdown campur.
- `public.djm_list_customer_vehicles(p_customer_id uuid)` → hanya kendaraan dengan kepemilikan aktif (`valid_to IS NULL`), bukan seluruh kendaraan yang pernah dikunjungi.
- `public.djm_register_vehicle(p_customer_id, p_brand_id, p_model_id, p_plate, p_chassis, p_engine, p_year, p_color)` → daftar kendaraan baru ke pelanggan yang sudah terdaftar. Validasi server memastikan model cocok brand; **belum ada pencarian duplikasi kendaraan menyeluruh**.

## Yang BELUM TERSEDIA dan harus dibuat bertahap
- RPC `search_customers` dengan paging/pencarian nama/nomor telepon berbasis role, bukan direct select dari `djm.customers`.
- RPC aman untuk mencari kandidat mobil terduplikasi/riwayat plat dan melakukan ownership transfer / update plat bila ditemukan kendaraan lama; jangan buka pencarian publik.
- RPC `create_service_order` yang **memvalidasi current customer ownership atas vehicle_id**, nilai estimasi, tanggal, status, dan audit secara transaksional. FK saat ini memastikan customer dan vehicle masing-masing ada, **belum memastikan keduanya cocok**.
- Tes penolakan pairing Customer A dengan Vehicle B, perubahan customer menghapus selected vehicle, brand Hyundai→Kia menghapus Trajet, model Kia harus valid, dan input tanpa duplikasi.

## UX yang diharapkan
1. Searchable customer picker (nama + nomor WA/telepon), loading & empty state.
2. Setelah customer dipilih: vehicle picker berlabel merek/model/plat; saat customer berubah, selection hilang segera dan fetch dibatalkan/diabaikan bila stale.
3. Tindakan `+ Tambah kendaraan` membuka dialog atau sheet reusable dengan customer terpilih sebagai konteks tetap.
4. Brand dan model adalah controlled dependent select; reset model ketika brand berubah.
5. Jika memilih kendaraan lama dari pelanggan lain, tampilkan flow verifikasi kepemilikan (belum diimplementasikan; jangan paksa daftar kendaraan baru).
6. Saat simpan PKB, verifikasi backend customer/vehicle kembali. UI filter tidak boleh satu-satunya penjaga.

## Catatan bisnis
Pernyataan "kendaraan milik customer" bermakna **riwayat kepemilikan aktif di DB saat ini**. Jika DJM menerima kendaraan atas nama pemilik berbeda (supir/perwakilan), itu keputusan domain tambahan dan belum disetujui. Jangan diam-diam mengubah model data.

## Addendum Master Data Kontekstual

Keputusan UX untuk halaman PKB tunggal, pembuatan data di konteks pilihan, dan review transfer ada di [Addendum Master Data Kontekstual](CONTEXTUAL_MASTER_DATA_ADDENDUM.md).
