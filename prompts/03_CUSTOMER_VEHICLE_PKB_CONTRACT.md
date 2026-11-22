# PROMPT 03 — Customer → Kendaraan → PKB (peralihan ke Phase 2)

Baca `AGENTS.md`, `docs/contracts/CUSTOMER_VEHICLE_PKB_FLOW.md`, migration 004 dan PRD FR-01/FR-02/FR-03.

**Task terbatas:** siapkan reusable customer picker + dependent vehicle picker di form `Buat PKB`. Customer A dipilih -> panggil `public.djm_list_customer_vehicles(p_customer_id)` -> hanya daftar kendaraan ber-ownership aktif untuk A, bukan kendaraan B. Saat ganti customer: clear vehicle ID sebelum fetch baru, cancel/ignore stale requests. Empty list = tampilkan `+ Tambah kendaraan` dengan customer context terkunci. Dialog tambah kendaraan pakai `public.djm_list_vehicle_catalog()` untuk Hyundai/Kia → model sah, reset model saat brand berubah. Registrasi via `public.djm_register_vehicle` **hanya setelah** check duplikasi dan validasi yang tersedia.

**Jangan berimprovisasi pada API yang belum ada**: `search_customers`, `find_vehicle_candidates`, ownership transfer, dan `create_service_order` belum tersedia v1.1. Buat proposal kontrak dan migration **additive** yang aman untuk review; jangan apply remote dan jangan direct insert ke schema `djm`. Jika create PKB belum tersedia, UI boleh menyelesaikan tahap pemilihan tapi tombol submit harus dinonaktifkan dengan label tahap berikutnya, tidak memakai fake success.

**Kriteria wajib untuk server create PKB kelak:** dalam satu transaksi, validasi user staff dan bahwa `vehicle_id` benar-benar punya ownership aktif `customer_id` tersebut. FK individual saja TIDAK menjamin keduanya terkait.

**Acceptance:** customer A dengan 2 mobil menampilkan 2; customer B tidak melihat kendaraan A; ubah customer reset kendaraan; tambah mobil yang belum ada terkait A; Hyundai→Kia reset model; blok duplikat; pemanggilan tidak mengeluarkan stale response. Unit tests dan laporan gap.

## Addendum Master Data Kontekstual

Gunakan [addendum](../docs/contracts/CONTEXTUAL_MASTER_DATA_ADDENDUM.md) sebagai scope terbaru. Acceptance tambahan mencakup halaman tunggal `/servis/baru`, draft yang bertahan selama dialog, pembuatan pelanggan dan kendaraan kontekstual, review transfer, serta penambahan merek/model secara inline dengan pemilihan ulang berdasarkan respons kanonik. Aksi tulis memakai fixture dalam tes sampai backend/permission lulus review. Laporkan mock, PostgreSQL lokal, dan Supabase live secara terpisah.
