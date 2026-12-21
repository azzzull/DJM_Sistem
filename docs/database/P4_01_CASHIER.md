# P4-01 · Kasir: tagihan servis dan penjualan sparepart langsung (kandidat 051)

[Migration 051](../../supabase/migrations/20261221005100_051_cashier_counter_sales_pkb_payments.review.sql) diterapkan ke produksi pada 21 Desember 2026 (lewat SQL, belum di ledger). Frontend memakai flag `VITE_DJM_CASHIER_API` (`true` di profil produksi, `false` di `.env.example`); flag ini bergantung pada `VITE_DJM_PKB_FINAL_BILL_API` (048) dan `VITE_DJM_PKB_STATUS_SYNC_API` (049).

## Keputusan pengguna · 21 Desember 2026

- Nota penjualan langsung **selalu ACC Owner**. Stok berkurang saat Owner menyetujui, bukan saat nota dibuat.
- Saat ACC, **Owner dapat memberi diskon** per item dan/atau diskon total (persen atau nominal), sama seperti ACC tagihan aktual 048 (migration 052, diterapkan 21 Des 2026).
- Nota langsung dibayar **lunas sekali**. Tagihan servis boleh dibayar bertahap (uang muka), **sejak PKB dibuat**.
- Nama dan nomor telepon pembeli **opsional**.
- Retur dan pembatalan nota setelah stok keluar **belum dibangun**.
- Setelah tagihan servis lunas, kasir ditanya "Apakah pelanggan langsung mengambil kendaraan?". Ya: serah terima, PKB selesai. Tidak: PKB tetap Siap diambil dan tombol **Serah Terima Kendaraan** tersedia di halaman Kasir.

## Tabel internal (schema `djm`, RLS aktif, tanpa akses `anon`/`authenticated`)

| Tabel | Isi |
| --- | --- |
| `cashier_commands` | Idempotensi per (aktor, perintah, `request_key`). Kunci yang sama dengan isi berbeda ditolak `request_mismatch`. |
| `counter_sales`, `counter_sale_lines` | Nota langsung: `pending → approved → paid` atau `pending → rejected` (alasan wajib). Harga jual disalin saat nota dibuat. Nomor `NT-YYYY-NNNNN` diberikan saat lunas. |
| `pkb_payments` | Pembayaran dan pengembalian dana PKB (`payment`/`refund`). |
| `pkb_receipts` | Kwitansi `KW-YYYY-NNNNN`, satu per PKB. Terbit otomatis saat tagihan aktual terakhir disetujui Owner dan total bersih dibayar sama dengan total tagihan. Menyimpan salinan tagihan. |

## RPC publik (`authenticated`, staf aktif)

| RPC | Catatan |
| --- | --- |
| `djm_search_sale_spareparts(p_query, p_limit)` | Sparepart aktif yang punya harga jual. Tidak mengembalikan modal. |
| `djm_create_counter_sale(p_request_key, p_buyer_name, p_buyer_phone, p_note, p_lines)` | Cek stok tanpa mengurangi. Kode: `lines_invalid`, `lines_duplicate`, `phone_invalid`, `part_unavailable`, `stock_insufficient`. |
| `djm_decide_counter_sale(p_sale_id, p_request_key, p_outcome, p_note, p_line_discounts, p_discount_type, p_discount_value)` (052; overload 051 tanpa diskon dicabut) | **Owner saja** (42501). `p_line_discounts` = `[{line_id: sparepart_id, amount}]`; diskon salah → `discount_invalid`. Total setelah diskon disimpan di `grand_total` dan dipakai pembayaran. Approve memanggil `djm.apply_stock_delta(... 'cash_sale_out' ...)` per baris; gagal `stock_insufficient` bila stok sudah habis. |
| `djm_pay_counter_sale(p_sale_id, p_request_key, p_method, p_reference, p_cash_tendered)` | Hanya nota `approved`. Tunai wajib uang diterima ≥ total; kembalian dihitung server. |
| `djm_get_counter_sale`, `djm_list_counter_sales` | Daftar memuat `pending` (jumlah menunggu ACC) dan `can_decide`. |
| `djm_list_cashier_pkbs`, `djm_get_pkb_cashier` | PKB terbuka yang punya tagihan aktual, pembayaran, atau Siap diambil. `balance` hanya ada bila tagihan sudah disetujui Owner. |
| `djm_record_pkb_payment(...)` | Uang muka boleh sebelum tagihan ada. Ditolak bila melebihi sisa (`payment_exceeds_balance`), kwitansi sudah terbit (`receipt_issued`), atau PKB selesai/batal (`pkb_closed`). |
| `djm_issue_pkb_receipt` | Untuk kasus uang muka sudah sama dengan total saat tagihan disetujui (`not_settled` bila belum). |
| `djm_release_pkb_vehicle` | Wajib kwitansi (`not_paid`). PKB menjadi `completed`, serah terima dicatat, dan sinkronisasi status 049/050 tidak mengubahnya lagi. |

Semua nominal dikirim sebagai teks desimal tanpa pemisah ribuan (`^[0-9]{1,15}(\.[0-9]{1,2})?$`) dan dikembalikan sebagai teks.

## Pengujian

- `supabase/tests/76_cashier_local.sql` (jalankan setelah `tests/73` pada database lokal baru 001–051).
- `supabase/tests/77_counter_sale_discount_local.sql` (setelah 76, lalu migration 052).
- `apps/web/tests/cashier.spec.ts` (`DJM_E2E_CASHIER=true`).
