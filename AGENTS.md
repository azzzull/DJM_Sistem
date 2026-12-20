# AGENTS.md — DJM / Azzz Work — Instruksi wajib untuk Codex

> Baca file ini dan `docs/PROJECT_INDEX.md` sebelum mengubah kode. Semua perubahan harus mengikuti sumber di repo. Bahasa komunikasi dan UI: Indonesia.
>
> Saat memulai thread Codex baru, baca [docs/DEVELOPMENT_STATUS.md](docs/DEVELOPMENT_STATUS.md) untuk mengetahui scope, status deployment, dan blocker. Setelah menyelesaikan modul, perbarui dokumen itu dengan status fitur, perubahan RPC atau migration, hasil uji yang benar-benar dijalankan, dan langkah berikutnya.

## 1. Prioritas sumber kebenaran
1. `docs/prd/DJM_PRD_v0.3_CANONICAL.md` adalah **baseline persyaratan bisnis** (v0.2 utuh + addendum v0.3). Jangan menulis ulang, meringkas menjadi pengganti, atau mengubahnya tanpa instruksi eksplisit.
2. `docs/architecture/DJM_Architecture_Business_Logic_v1.0.md` untuk keputusan proses, idempotensi, status, dan transaksi.
3. `supabase/migrations/` adalah **sumber SQL resmi**. Baseline 001–004 disalin utuh dari v1.1. Lihat [status migrasi](supabase/MIGRATION_STATUS.md) untuk bukti deployment dan rekonsiliasi per target. `docs/database/IMPLEMENTATION_GUIDE.md` menjelaskan gap implementasi.
4. `docs/uiux/DJM_Prototype_v1.2_REFERENCE.html` untuk acuan visual; `docs/uiux/BRAND_TOKENS_v1.2.md` untuk warna resmi; `docs/uiux/CODEX_IMPLEMENTATION_BRIEF_v1.1.md` untuk UX behaviour. Prototype hanya dummy, bukan kode aplikasi produksi.
5. `docs/contracts/CUSTOMER_VEHICLE_PKB_FLOW.md` wajib untuk relasi customer-kendaraan-PKB.
6. `docs/decisions/OPEN_DECISIONS.md` mencatat aturan yang belum disetujui. Jangan mengarang kepastian.

Jika sumber bertentangan, **hentikan perubahan yang berisiko**, laporkan konflik spesifik dan opsi resolusi; jangan memilih diam-diam. Tambahan baru ditulis sebagai ADR/addendum, bukan mengubah PRD lama.

## 2. Scope Phase 1
Membangun pondasi React + TypeScript + Vite + Tailwind CSS v4, mobile-first PWA, sistem layout reusable, login Supabase Auth, proteksi route, role Owner/Admin (via `public.djm_my_profile`), shell halaman dan shared form components. Data bisnis, CRUD, PKB, stok, pembayaran, dan reminder belum diimplementasikan end-to-end kecuali disebut pada prompt terpisah.

## 3. UX & desain
- Merah resmi DJM `#ED1B24` sebagai identitas/aksen; warna aksi dapat lebih gelap agar kontras. Background netral, desain minimalis dan whitespace memadai. Gunakan logo resmi `assets/brand/djm-logo-official-reference.jpg` tanpa memodifikasi bentuk.
- Mobile-first benar-benar app-like: <=700 px bottom nav, safe-area, tap targets cukup; desktop/tablet sidebar fixed saat konten scroll; jangan ada overlay nav menutupi form.
- **Zero horizontal overflow** di `320,360,375,390,430,768,1024,1440` termasuk tabel, modal, dropdown, long label, keyboard, dan loading state. Perbaiki penyebab, jangan sekadar `overflow-x:hidden`.
- Satu design system shared: `Button`, `Input`, `SelectField`, `DialogShell`, `FormField`, `Card`, `StatusBadge`, `BottomNav`, `Sidebar`. Hindari duplikasi, library UI yang tumpang tindih, atau banyak komponen kustom untuk fungsi sama.
- Semua harga dan nominal di UI serta dokumen DJM memakai format Rupiah `Rp. 350.000`. Pakai formatter bersama `apps/web/src/shared/rupiah.ts` untuk tampilan dan `RupiahInput` untuk form. Pisahkan ribuan dengan titik dan tampilkan pecahan dengan koma bila nilainya memang memiliki pecahan. Kirim nominal ke API tanpa awalan atau pemisah ribuan.
- Stok minimum di form menerima bilangan bulat nonnegatif dan tampil tanpa akhiran desimal. Pertahankan nilai pecahan historis sampai pengguna memilih pengganti bulat. Kuantitas stok fisik dan mutasi tetap mengikuti satuan barang.
- Dropdown pakai satu implementation berbasis Radix UI Select; tidak pakai native OS `<select>` untuk input dropdown yang terlihat. Untuk modal gunakan primitive aksesibel (Radix Dialog atau native `<dialog>` jika sesuai). Animasi ringan dan patuhi reduced motion.
- Gunakan **Chrome Modern Web Guidance** untuk dialog, animation, form, responsive CSS, performance, focus/accessibility. Sebelum implementasi cari/retrieve panduan relevan; jika tool/plugin belum tersedia, sebutkan kondisi dan baca panduan resmi, jangan mengklaim sudah memakai skill bila tidak.

## 4. Data dan keamanan
- Login hanya Owner dan Admin/Kasir; mekanik bukan akun login. Jangan ada tombol role switch demo yang mengubah role pengguna dalam produksi.
- Semua tabel `djm` adalah internal dan **jangan expose schema `djm` ke Supabase Data API**. Frontend hanya memakai anon/publishable key dan `public.djm_*` RPC yang diizinkan. Never expose `service_role` / secret key.
- Admin boleh lihat modal (cost), **tidak boleh mengubah harga jual, approve diskon/kwitansi atau melihat laporan margin**. Owner full access. UI hiding bukan security—backend wajib enforce.
- Operasi yang memengaruhi stok, harga, billing, customer-vehicle assignment, dan approval hanya lewat RPC/server-validated transaction; jangan direct client write ke tabel internal.
- API yang belum ada: buat kontrak dan migration additive baru + tes di fase yang sesuai; jangan memanggil nama endpoint yang belum ada atau mengganti dengan dummy seakan sudah persisted.
- Setiap perubahan database baru wajib memiliki satu migration resmi bertimestamp di `supabase/migrations/` setelah review dan persetujuan, beserta pengujian di `supabase/tests/` atau bukti uji yang dapat diulang. SQL yang belum siap dijadikan migration resmi tetap di luar jalur migrasi aktif.
- Catat persetujuan, target/project reference, versi dan SHA-256 file, metode dan waktu deployment, hasil pengujian yang dijalankan, serta status ledger di [MIGRATION_STATUS.md](supabase/MIGRATION_STATUS.md). Bedakan perubahan skema yang teramati, bukti eksekusi file, dan entri migration history. Deployment via SQL Editor membutuhkan catatan eksplisit dan rekonsiliasi sebelum memakai jalur CLI pada target tersebut.
- Setelah migration diterapkan, pertahankan nama, timestamp, dan isi file. Koreksi skema dilakukan dengan migration additive baru. Promosikan kandidat yang sudah direkonsiliasi melalui pemindahan file yang sama, termasuk pembaruan rujukan tes dan dokumentasi.
- **Perhatian:** project Supabase remote sebelumnya dipasang via SQL Editor. Jangan `supabase db push`, `supabase migration repair`, `db reset --remote`, `db reset --linked`, atau DROP/DELETE pada remote tanpa rencana baseline history eksplisit dan izin pengguna. Jangan jalankan migration 001–004 ulang.

## 5. Aturan customer ↔ kendaraan ↔ PKB
- Satu customer -> banyak kendaraan via `djm.vehicle_ownership_history` (current row: `valid_to IS NULL`). Kendaraan punya ID UUID stabil, tidak digandakan saat ganti plat/pemilik.
- Dalam form PKB, **pilih customer terlebih dahulu**; baru load *kendaraan milik customer itu* melalui `public.djm_list_customer_vehicles(p_customer_id)` dan jangan menampilkan milik customer lain. Reset `vehicle_id` saat `customer_id` berubah. Jangan membuat kendaraan baru setiap kali ada PKB.
- Bila kendaraan belum ada, aksi `+ Tambah kendaraan` dalam konteks customer. Form brand -> model cascade dari `public.djm_list_vehicle_catalog()`. Ubah brand => reset model. Gunakan `public.djm_register_vehicle(...)` untuk pendaftaran setelah cek duplikasi. Jika kendaraan lama ditemukan, arahkan ke proses relasi/pemindahan kepemilikan, jangan buat UUID kedua.
- **Kritis:** `djm.service_orders` saat ini memiliki dua foreign key independen. Pembuat PKB **HARUS** menegakkan kecocokan `customer_id` ↔ `vehicle_id` di RPC backend secara atomik; filter frontend saja tidak cukup. RPC create PKB belum tersedia di v1.1: jangan buat direct insert.
- Customer search RPC dan vehicle candidate/dedup search yang aman **belum tersedia** pada schema v1.1. Jangan mengarang hasil; buat migration additive setelah review di fase berikutnya.

## 6. Kualitas dan hasil setiap tugas
- Kerjakan **hanya** scope prompt saat ini; jangan membangun seluruh ERP sekaligus. Sebelum coding: berikan plan singkat, sebut sumber yang dibaca dan gap penting.
- Setelah coding: laporkan file berubah, command yang dijalankan, hasil lint/typecheck/build/test, test manual viewport, dan keputusan terbuka. Jangan klaim lulus jika belum dijalankan.
- UI harus menangani loading, empty, error, failure, permission, invalid/expired session; never optimistic-success untuk transaksi kritis tanpa respons backend.
- Gunakan feature-based structure + strong TypeScript types; komponen reuse, hindari overengineering dan dependencies berlebihan.
- Sediakan test unit pada logic cascade customer/vehicle & brand/model, route auth, dan Playwright responsive audit; set minimum target pada fase yang relevan.
