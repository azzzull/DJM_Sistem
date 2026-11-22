# DJM Schema v1.1 — Implementation Guide

**Azzz Work · Diant Jaya Motor · 19 November 2026**

## Status dokumen

Schema ini mengikuti PRD v0.3 **tanpa mengubah PRD** serta Architecture & Business Logic v1.0. Berkas berisi struktur inti, permission boundary, beberapa RPC transaksi penting, dan diagram ERD. Ini **fondasi pengembangan**, **BUKAN** bukti sistem telah melewati pengujian produksi. Jangan menjalankan transaksi riil sebelum command yang belum diimplementasikan dan pengujian end-to-end selesai.

## Isi paket

1. `migrations/001_djm_core_schema.sql` — 47 tabel (45 sebelumnya + 2 master merek/model), foreign key, constraints, indeks, histori, dan ledger.
2. `migrations/002_djm_security_api.sql` — RLS deny-by-default + contoh API baca aman untuk Owner/Admin.
3. `migrations/003_djm_transaction_functions.sql` — fungsi transaksi stok, approval, rak, opname dan reminder oli.
4. `migrations/004_djm_vehicle_catalogs.sql` — master merek/model kendaraan, relasi, seed contoh dan API registrasi.
4. `docs/ERD.md` — diagram hubungan tabel (Mermaid).
5. `docs/OPEN_DECISIONS_AND_TESTS.md` — kebijakan yang belum disetujui dan gate testing.

## Cara instalasi di Supabase

1. **Buat proyek Supabase baru khusus development**. Jangan mengimpor schema ini langsung ke proyek yang sudah punya tabel operasional tanpa migration plan.
2. Simpan empat file SQL ke dalam folder `supabase/migrations/` repo sesuai urutan, lalu gunakan Supabase CLI `supabase db push`; atau jalankan berurutan pada SQL Editor dengan akun DBA proyek. Masing-masing file sudah dibungkus transaksi `BEGIN; … COMMIT;`.
3. Pastikan schema `djm` **tidak ditambahkan ke daftar exposed schemas** pada Supabase Data API. Schema `public` adalah tempat RPC yang di-review.
4. Buat pengguna melalui Supabase Auth di dashboard/backend tepercaya, **matikan public sign-up untuk sistem internal** dan isi profil staf dengan SQL Editor. Jangan pernah memasang secret/service-role key pada frontend.
5. Contoh bootstrap owner (dijalankan DBA **setelah** user dibuat di Supabase Auth):

   ```sql
   -- GANTI UUID dengan ID akun yang sudah benar-benar ada pada auth.users.
   INSERT INTO djm.staff_profiles(user_id, full_name, role)
   VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 'Owner DJM', 'owner');
   ```

   **UUID di atas placeholder**; jangan menjalankannya mentah karena tidak menunjuk akun nyata.
6. Login dari frontend dengan Supabase Auth. Untuk memeriksa role pengguna: `supabase.rpc('djm_my_profile')`.
7. Jangan memanggil tabel `djm` langsung dari frontend; semua akses melalui RPC yang terkontrol atau API backend tepercaya.

## Pembagian domain / 47 tabel (45 sebelumnya + 2 master merek/model)

| Domain | Tabel |
|---|---|
| Akun & audit | `staff_profiles`, `audit_logs`, `command_requests` |
| Pelanggan & kendaraan | `customers`, `vehicles`, `vehicle_brands`, `vehicle_models`, `vehicle_plate_history`, `vehicle_ownership_history`, `vehicle_engine_history` |
| Master | `mechanics`, `suppliers`, `rack_locations`, `part_brands`, `spareparts`, `service_catalog` |
| Servis | `service_orders`, `service_status_events`, `diagnoses`, `mechanic_assignments`, `estimate_versions`, `estimate_lines`, `customer_approvals`, `service_lines` |
| Titipan | `vehicle_handovers`, `handover_checklist_items` |
| Pembelian | `purchases`, `purchase_lines` |
| Inventory | `stock_balances`, `stock_movements`, `rack_movements`, `stock_opnames`, `stock_opname_lines` |
| Billing | `invoices`, `invoice_lines`, `cash_sales`, `invoice_approval_events`, `discount_requests`, `payments` |
| Dokumen | `document_sequences`, `issued_documents` |
| Reminder | `vehicle_maintenance_events`, `maintenance_schedules`, `maintenance_reminder_logs`, `app_notifications` |
| Bonus tracking | `tracking_tokens`, `tracking_access_audit` |

## Prinsip akses data

- Database transaksi menggunakan schema internal `djm` dengan **RLS aktif, tanpa policy/grant untuk client**.
- Panggilan `public.djm_*` adalah endpoint API terbatas; setiap RPC memeriksa user Auth serta role melalui `djm.require_staff()`.
- Owner-only financial read: `djm_owner_daily_summary`.
- Admin **boleh melihat harga modal dan harga jual**, tetapi tidak diberi laporan margin. Angka modal dan jual tetap bisa dihitung manual oleh pihak yang melihat keduanya — ini keterbatasan logis yang telah disepakati.
- Backend request yang mengubah saldo / approval harus memakai transaksi database; jangan meniru dengan serangkaian `.insert()` / `.update()` dari browser.
- Pemilik DB / fungsi SECURITY DEFINER memiliki hak istimewa: audit seluruh fungsi, batasi `EXECUTE`, dan jangan memindahkan fungsi sensitif ke schema API tanpa review.

## Flow data penting

**Servis:** `customers → vehicles → service_orders → estimate_versions → customer_approvals → service_lines → invoice_lines → invoices → payments`.

**Stock-out:** Saat kwitansi servis diajukan pertama kali, `djm_submit_invoice()` mengunci saldo dan membuat `stock_movements` untuk item `inventory`. Approval oleh owner **tidak** melakukan stok keluar kedua kali. Revisi invoice yang berdampak pada barang harus menggunakan prosedur koreksi terpisah (belum diimplementasikan).

**Beli part:** `purchases → purchase_lines`, restock yang di-post memicu `purchase_in`, pembelian langsung dan jasa luar tidak mengubah stok gudang.

**Opname:** Owner menyetujui selisih hanya jika snapshot saldo + revisi saat dihitung masih cocok; kalau sudah ada transaksi baru, data perlu dihitung ulang.

**Oil reminder:** `vehicle_maintenance_events(actual_date) → maintenance_schedules(maintenance_due_at=+6 months) → maintenance_reminder_logs(next_followup_at)`; snooze **tidak** mengubah tanggal servis aktual/due.

## API RPC yang sudah dicontohkan

| RPC | Aktor | Fungsi |
|---|---|---|
| `djm_my_profile()` | Owner/Admin | Role dan identitas pengguna aktif |
| `djm_list_service_orders(limit,offset)` | Owner/Admin | Daftar pekerjaan terbatas |
| `djm_list_spareparts(limit,offset)` | Owner/Admin | Daftar stok & lokasi rak |
| `djm_owner_daily_summary(day)` | Owner | Penjualan issued dan uang diterima terpisah |
| `djm_move_part_rack(part,rack,reason)` | Owner/Admin | Pindah lokasi tanpa perubahan saldo |
| `djm_post_purchase(purchase_id)` | Owner/Admin | Posting pembelian, restock jika jenisnya stock |
| `djm_submit_invoice(invoice_id)` | Owner/Admin | Validasi draft servis dan stock-out sekali |
| `djm_approve_invoice(invoice_id,note)` | Owner | Persetujuan, tanpa stock-out ulang |
| `djm_approve_stock_opname(id,note)` | Owner | Koreksi saldo dengan cek revision |
| `djm_record_oil_change(vehicle,date,source,wo,req_key,note)` | Owner/Admin | Catat event aktual dan reset due enam bulan |
| `djm_record_oil_followup(...)` | Owner/Admin | Snooze, opt-out, reaktivasi; due tidak berubah |
| `djm_due_oil_reminders(limit)` | Owner/Admin | Daftar reminder yang perlu follow-up |

## BELUM SELESAI — wajib sebelum go-live

Berkas ini **tidak** mengklaim CRUD lengkap / seluruh transaksi siap dipakai. Masih harus dibangun dan diuji:

- Controlled write endpoints untuk pelanggan, kendaraan + perubahan plat/mesin/pemilik, mekanik, rak, master part, supplier, dan harga jual (owner-only).
- Controlled work-order creation, status transition, diagnosis, versioned estimate, approval pelanggan, dan service-line creation; definisi harga jual snapshot harus diverifikasi backend.
- Trusted draft invoice + invoice_lines + discount requests builder, pembaruan/revisi kwitansi yang aman setelah stok keluar, pembatalan, return/reversal, dan issue dokumen bernomor.
- Cash sale posting dan approval policy; sengaja **belum diaktifkan** karena Om Udin belum memutuskan approval nota tunai.
- Payment register dengan pembayaran parsial/DP/retur sesuai keputusan owner; current `payments` adalah model awal.
- Trusted builder untuk opname dan purchase, plus freeze terhadap perubahan isi transaksi setelah submit/post.
- Rekalkulasi reminder pada void/koreksi event oli, pergantian owner dan nomor kontak, penjadwalan Cron serta idempotensi notifikasi; belum ada trigger otomatis untuk void.
- Secure no-account customer tracking Edge Function, rate limiting, hashing/token issuance dan sanitasi data (opsional).
- Template PDF empat dokumen dan penerbitan snapshot immutable.
- Storage policies pribadi, backup eksternal otomatis, restore drill, audit tests, concurrency tests, UAT.

**Tidak ada fitur sensitif yang boleh diimplementasikan sebagai direct table mutations dari browser hanya untuk mengejar cepat.**

## Catatan teknis dan asumsi

- Semua transaksi uang memakai `numeric(18,2)`, kuantitas sparepart `numeric(16,3)` untuk mendukung liter/botol/unit pecahan, bukan floating point.
- Business date memakai `Asia/Jakarta`; audit timestamp `timestamptz` (UTC di penyimpanan).
- Satu kendaraan = UUID stabil. Nomor rangka `chassis_verified` memicu uniqueness terhadap nomor rangka yang telah diverifikasi; input belum terverifikasi bisa ditinjau manual.
- Satu rak **aktif** per sparepart. Satu rak dapat berisi beberapa sparepart. Pindah rak tidak memengaruhi jumlah stok.
- Satu identitas invoice servis per WO dalam MVP. Revisi ditangani dengan versi dan event, bukan membuat invoice baru yang memotong stok lagi.
- Dibutuhkan pembatasan foto/dokumen dan pengujian kapasitas pada paket gratis Supabase.

## Referensi

- PRD v0.3 (PRD v0.2 utuh + addendum pengingat oli).
- Architecture & Business Logic v1.0.
- Supabase official docs (Database Functions, Row Level Security, Cron); jangan expose schema internal.

## Tambahan v1.1

Lihat `docs/VEHICLE_CATALOG_V1.1.md`. SQL v1.1 masih belum dijalankan di PostgreSQL nyata. Jika database v1.0 sudah terpasang, jalankan **hanya** migration 004 (bukan combined atau 001-003 ulang). `tests/01_vehicle_catalog_smoke.sql` memeriksa relasi 1 pelanggan → 2 mobil dan melarang model merek yang salah; hasil di-ROLLBACK.
