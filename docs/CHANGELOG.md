# Changelog DJM

## 2026-11-22 · Deployment produksi migration 013

- Buat backup logical terenkripsi di luar repo dan uji restore pada PostgreSQL loopback. Seluruh 1.231 fingerprint cocok. Rehearsal 013 dan probe rollback lulus pada salinan hasil restore. [Status migrasi](../supabase/MIGRATION_STATUS.md)
- Terapkan 013 saja pada produksi setelah dry-run final. Ledger memuat 013, 15 RPC menolak anon melalui PostgREST, dan probe Owner/Admin lulus dengan rollback data sintetis, termasuk Oil Reminder dan audit. [Probe revisi 013](../supabase/tests/17_vehicle_revision_live_smoke.sql)
- Aktifkan flag manajemen di aplikasi lokal setelah backend lulus. Lint, typecheck, 13 unit test, build produksi dan 63 tes Playwright Chrome lulus. Browser live Admin menampilkan daftar pelanggan dan aksi Edit katalog. Mutasi browser live dan sesi browser Owner masih menunggu verifikasi. [Status development](DEVELOPMENT_STATUS.md)

## 2026-11-22 · Remediasi deadlock migration 013

- Selaraskan lock ganti oli, jadwal, dan follow-up agar pencatatan oli dan pengingat dapat berjalan serentak. Penonaktifan tetap memeriksa dependensi. Follow-up mempertahankan tanggal aktual ganti oli dan jatuh tempo. [Status migrasi](../supabase/MIGRATION_STATUS.md)
- PostgreSQL 17.4 lulus 40 race dengan kedua sesi commit, pengujian antrean tiga sesi, dan regresi 001–013. Lint, typecheck, 13 unit test, 31 tes Chrome terarah, satu tes fallback flag mati, dan build produksi lulus. [Status development](DEVELOPMENT_STATUS.md)
- Ledger produksi sampai 012. Sebanyak 1.231 fingerprint cocok dan dry-run hanya memuat 013. Flag manajemen mati. Kandidat siap ditinjau kembali untuk deployment. [Status migrasi](../supabase/MIGRATION_STATUS.md)

## 2026-11-22 · Gate deployment 013 tertahan

- Audit dua sesi menemukan deadlock `40P01` antara pembaruan jadwal pengingat dan pencatatan ganti oli setelah 013 pada PostgreSQL lokal. Skenario yang sama lulus pada 012. Ledger produksi tetap pada 012 dan flag manajemen tetap mati. [Status migrasi](../supabase/MIGRATION_STATUS.md)

## 2026-11-22 · Revisi final P2-03

- Tambah pelanggan dan kendaraan memakai satu aksi Simpan dengan cek otomatis. Kandidat dan konfirmasi ditampilkan di dialog yang sama. Tambah Kendaraan mempertahankan layout dan mendukung registrasi dengan plat serta merek atau pengecualian tanpa plat dengan identitas terverifikasi.
- 013 menambahkan edit informasi umum, koreksi identitas berhistori, serta penonaktifan kendaraan dengan pemeriksaan dependensi. Koreksi nama merek/model tersedia bagi Owner/Admin. Penonaktifan katalog memeriksa model dan kendaraan aktif serta tetap khusus Owner.
- PostgreSQL 17 lulus smoke dan race untuk versi kendaraan, identitas, registrasi dan katalog. Baseline produksi 012 cocok pada 1.231 fingerprint. Migrasi 013 ditahan dan flag manajemen tetap mati. [Status development](DEVELOPMENT_STATUS.md) · [Status migrasi](../supabase/MIGRATION_STATUS.md)
- Lint, typecheck, build, 13 unit test, 63 tes Chrome dengan mock Supabase, dan uji fallback flag manajemen lulus.

## 2026-11-22 · P2-03 Registrasi dan Manajemen Kendaraan

- Menambahkan migration 012 dengan pemeriksaan kandidat global, registrasi atomik dan idempoten, daftar, serta detail kendaraan. Histori identitas dan kepemilikan tetap terhubung ke UUID permanen.
- Menambahkan daftar kendaraan dengan pencarian, filter, sorting dan pagination server, kartu mobile, serta detail identitas dan histori plat/mesin. Form registrasi bersama dipakai di Master Data dan Buat PKB. Buat PKB menjaga draft dan menampilkan UUID hasil registrasi atau kandidat kuat setelah refresh kepemilikan aktif.
- Memverifikasi lint, typecheck, build, 13 unit test, 58 tes Playwright Chrome dengan mock Supabase, dan uji integrasi serta konkurensi PostgreSQL 17. Audit viewport mencakup 320–1440 px. Setelah perbaikan penutupan `DialogShell`, regresi fokus katalog lulus tiga pengulangan.
- Menerapkan 012 saja pada project produksi yang disetujui. Ledger dan 1.231 fingerprint cocok dengan fixture. Grant anon, penolakan schema internal, dan probe rollback Owner/Admin terverifikasi. Flag registri aktif di localhost. [Status Development](DEVELOPMENT_STATUS.md) · [Status Migrasi](../supabase/MIGRATION_STATUS.md)

## 2026-11-22 · P2-02 Merek & Model Kendaraan

- Menambahkan migration 011 untuk daftar, tambah, rename, dan penonaktifan merek/model. Keunikan nama ternormalisasi, pengembalian UUID kanonik, versi baris, dan audit berlaku di database. Owner/Admin aktif dapat menambah. Rename dan penonaktifan dikhususkan untuk Owner.
- Menambahkan halaman manajemen dengan pencarian merek, status dan jumlah model, tabel desktop, kartu mobile, dan tindakan dalam konteks merek. Buat PKB memakai create inline dan memilih record setelah pembacaan ulang katalog. Registrasi kendaraan dan submit PKB tetap terkunci.
- Meluluskan lint, typecheck, build produksi, 13 unit test, 53 Playwright Chrome dengan mock Supabase, dan 2 verifikasi fallback baca saja. PostgreSQL 17 lokal lulus uji hak akses, audit, benturan nama, dan konkurensi.
- Menerapkan 011 saja pada target development yang dikonfirmasi. Ledger dan 1.195 fingerprint pascadeploy cocok dengan fixture. Delapan RPC menolak anon. Probe Owner/Admin lulus dengan rollback. Flag localhost aktif dan sesi Owner menampilkan merek serta model live di Master Data. [Status Development](DEVELOPMENT_STATUS.md) · [Status Migrasi](../supabase/MIGRATION_STATUS.md)

## 2026-11-21 · P2-01C Navigasi Desktop dan UX Buat PKB

- Menampilkan Tambah Pelanggan di Buat PKB sebagai popup terpusat pada mobile dan desktop. Form bergulir di dalam popup, rute dan draft PKB dipertahankan, dan fokus kembali ke pemicu. Sebanyak 18 tes Chrome Customer Management dan PKB lulus.
- Memperbaiki key React ganda saat memilih pelanggan, menyeragamkan ukuran teks aksi tambah, serta menampilkan tombol tambah merek dan model sejak katalog dimuat. Enam regresi Chrome dengan React development dan mock Supabase lulus.
- Memindahkan notifikasi dan profil ke sidebar desktop serta membuka navigasi langsung ke modul yang tersedia sesuai role. Master Data tetap memakai hub dan rute P2-01B. Mobile mempertahankan menu Lainnya.
- Menampilkan profil setelah pelanggan dipilih, melengkapi informasi melalui RPC detail bila diperlukan, dan menyediakan pencarian kendaraan dengan kepemilikan aktif. Ganti Pelanggan mereset pilihan kendaraan serta menjaga draft PKB.
- Menyiapkan input inline merek dan model dalam dialog kendaraan dengan kontrak adapter katalog bersama. Write produksi menunggu P2-02.
- Lint, typecheck, 13 unit test, build produksi, dan 49 tes Playwright dengan mock Supabase lulus. Verifikasi UI live P2-01C masih tertunda. [Status Development](DEVELOPMENT_STATUS.md)

## 2026-11-21 · Repair ledger dan deployment SQL 010

- Mencatat enam migration yang terverifikasi melalui repair tanpa replay. Dry-run dan push menerapkan migration 010 saja. Ledger akhir memuat 001–004 dan 008–010.
- Memverifikasi ACL serta guard Owner/Admin, penolakan anon di PostgREST, dan kecocokan 1.145 fingerprint live. Mengaktifkan flag daftar development dan memverifikasi tabel pelanggan nyata dengan HTTP 200 pada sesi Owner.
- Memverifikasi pencarian PKB serta pembacaan relasi kendaraan pada database live dan menjalankan 16 tes Playwright dengan mock. Uji ulang UI PKB terhenti pada verifikasi URL Chrome. [Status migration](../supabase/MIGRATION_STATUS.md) · [Development Status](DEVELOPMENT_STATUS.md)

## 2026-11-21 · Verifikasi rekonsiliasi migration DJM

- Membandingkan 1.141 fingerprint katalog live dengan fixture PostgreSQL melalui CLI read-only. Baseline 001–004 dan efek 008–009 cocok. 010 belum terpasang.
- Memindahkan 008–010 ke jalur migration resmi dengan timestamp dan checksum yang sama. CLI dari root mengonfirmasi tujuh migration lokal dan ledger remote kosong. Repair enam versi menunggu persetujuan khusus.
- Menjalankan 16 regresi Customer Management dan PKB dengan mock Supabase. Seluruh tes lulus. [Status migration](../supabase/MIGRATION_STATUS.md)

## 2026-11-21 · Verifikasi deployment terbatas SQL 010

- Konfigurasi target development diperiksa dan 16 regresi Customer Management serta PKB lulus dengan mock Supabase. Deployment menunggu verifikasi preflight dan pemulihan pada dashboard. SQL 010 belum diterapkan. [Status Development](DEVELOPMENT_STATUS.md)
- Menambahkan jalur SQL Editor manual untuk verifikasi target, pemulihan, preflight, penerapan 010, postflight, dan uji live daftar serta PKB. [Runbook 010](database/P2_01B_CUSTOMER_MANAGEMENT_LIST.md#sql-editor-manual--target-djm-development)

## 2026-11-21 · P2-01B Master Data UI/UX

- Mengubah Master Data menjadi grid modul dengan status ketersediaan. Menambahkan daftar default pelanggan, tabel desktop, kartu ringkas mobile, pencarian, filter status, pengurutan, pagination, dan statistik server.
- Menambahkan detail pelanggan dengan kendaraan kepemilikan aktif dan edit kontekstual. Nonaktifkan tetap khusus Owner. Aksi registrasi kendaraan dan Buat PKB terkunci sampai backend siap. Histori servis dijadwalkan pada Fase 3.
- Menambahkan pola UI manajemen bersama dan kandidat SQL 010 untuk `djm_list_customers`. API P2-01 dan CustomerPicker pada PKB tetap digunakan. [Pola UI](uiux/SHARED_MANAGEMENT_UI.md) · [Kandidat dan deployment](database/P2_01B_CUSTOMER_MANAGEMENT_LIST.md)
- Lint, typecheck, build produksi, 13 unit test, 44 Playwright, dan smoke SQL 004/006 lulus secara lokal. Audit responsif lulus di delapan viewport dari 320 hingga 1440 px. Kandidat 010 dan integrasi P2-01B belum dideploy ke Supabase live. [Status dan bukti uji](DEVELOPMENT_STATUS.md)

## 2026-11-21 · Snapshot handoff

### P2-01 · Customer Management

- Menambahkan kandidat SQL 008 untuk membatasi RPC registrasi kendaraan lama dan 009 untuk enam RPC customer. Create idempoten, edit memakai versi baris, dan deactivation Owner melindungi histori serta kewajiban aktif.
- Menghubungkan form pelanggan bersama ke Master Data dan PKB di balik `VITE_DJM_CUSTOMER_API`. Menambahkan peringatan kontak bersama, normalisasi nomor Indonesia, dan pemilihan customer setelah server mengonfirmasi penyimpanan.
- Mengonsolidasikan pencarian dan detail customer dari 005/007 ke 009. Kandidat kendaraan, registrasi checked, helper PKB, dan write katalog masih draft.
- **PASS** pada lint, typecheck, production build, 13 unit test, 42 Playwright dengan mock, serta smoke, izin, dan konkurensi PostgreSQL lokal. **UNVERIFIED** pada Supabase live. [Runbook P2-01](database/P2_01_CUSTOMER_MANAGEMENT.md)

### Prompt 03 · Customer → Kendaraan → PKB

- Menambahkan picker customer/kendaraan, pembatalan request saat customer berubah, dan dialog Tambah Kendaraan dengan katalog merek/model dependen serta tampilan kandidat duplikasi.
- Menjaga draft saat dialog terbuka. Registrasi kendaraan dan submit PKB tetap terkunci sampai kontrak backend aman tersedia. **PASS** pada pengujian lokal. [Kontrak alur](contracts/CUSTOMER_VEHICLE_PKB_FLOW.md)

### Phase 1 · App Shell, Auth & Quality Gate

- Menyelesaikan shell DJM v1.2, komponen reusable, navigasi responsif, fondasi PWA, Supabase Auth, dan route guard Owner/Admin.
- **PASS** pada Quality Gate lokal dan login manual Owner/Admin. [Status dan bukti uji](DEVELOPMENT_STATUS.md)
