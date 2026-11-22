# P2-01 Customer Management

Alur form cek manual diperbarui oleh [kontrak revisi final P2-03](P2_03_VEHICLE_MANAGEMENT_REVISION.md). Kandidat pelanggan diproses saat Simpan dan ditampilkan pada dialog yang sama.

Migration `008` dan `009` berada di [supabase/migrations](../../supabase/migrations/). Pada project DJM `ymxaebpmxtsecbdrsfrr`, keduanya telah terverifikasi di katalog live dan tidak boleh dieksekusi ulang. Lihat [Migration Status](../../supabase/MIGRATION_STATUS.md) untuk keadaan ledger. Urutan di bawah berlaku untuk baseline yang belum memiliki 008–009. PostgreSQL lokal memakai migration 001–004 yang asli dan shim Auth minimal.

## Urutan eksekusi

1. Jalankan [preflight read-only](../../supabase/tests/03_customer_preflight_readonly.sql) sebagai reviewer. Pastikan signature baseline lengkap, RLS pelanggan aktif, dan `anon` serta `authenticated` tidak memiliki `USAGE` pada schema `djm`. Periksa juga **Exposed schemas** di konfigurasi Data API agar `djm` tetap internal. Pada baseline, seluruh RPC customer dan kolom `row_version` harus absen. Jika versi draft sudah terpasang atau baseline berbeda, inventarisasi definisi dan grant aktual untuk migration kompatibilitas terpisah.
2. Tinjau pemakai RPC lama `public.djm_register_vehicle` dan hasil cek hak eksekusi efektifnya. Terapkan [008](../../supabase/migrations/20261121000800_008_lock_legacy_vehicle_registration.sql) dengan persetujuan deployment. Ulangi preflight. `anon` dan `authenticated` harus gagal cek `EXECUTE`, termasuk privilege yang diwariskan melalui role lain. Fungsi internal dan data historis kendaraan tetap tersedia untuk integrasi yang nanti direview.
3. Terapkan [009](../../supabase/migrations/20261121000900_009_customer_management.sql) dalam transaksi dengan role migration tepercaya yang dapat membaca schema internal, memiliki tabel/fungsi terkait, dan bisa membuat fungsi `SECURITY DEFINER`. Ulangi preflight. Keenam RPC harus tersedia untuk `authenticated`, dengan `anon` ditolak. Gunakan isolasi `READ COMMITTED` untuk deactivation. Penambahan kolom dan indeks mengambil lock DDL, jadi ukur pada staging dengan volume representatif.
4. Jalankan [smoke SQL rollback](../../supabase/tests/04_customer_management_smoke.sql) di PostgreSQL disposable. Jalankan [tes konkurensi lokal](../../supabase/tests/05_customer_management_concurrency.ps1) melalui runner lokal. Pada Supabase staging, uji menggunakan akun Auth dummy yang memang terdaftar, lewat API resmi. Periksa Owner/Admin dapat mencari dan mengedit, anon/staf nonaktif ditolak, dan hanya Owner bisa menonaktifkan. Pakai data sintetis di staging.
5. Set `VITE_DJM_CUSTOMER_API=true` dan build ulang frontend setelah RPC serta privilege terverifikasi pada target. Konfigurasi default `false` menjaga integrasi belum aktif sebelum deployment terpisah. Gunakan publishable/anon key dan sesi staf. Cek pencarian, duplikasi, simpan, edit, konflik versi, dan deactivation dari aplikasi staging. Tidak diperlukan replay 001–004, push, reset, atau repair ke remote.

Jalankan runner dari root repo di PowerShell dengan PostgreSQL 17 lokal. Runner membuat cluster sementara, menerapkan 001–004 dan kandidat 008–009, lalu menjalankan preflight, smoke, dan dua sesi konkurensi.

```powershell
& ./supabase/tests/05_customer_management_concurrency.ps1
```

Gunakan `-PgBin` jika direktori bin PostgreSQL berbeda.

## Kontrak RPC

| RPC | Perilaku |
|---|---|
| `djm_search_customers(p_query, p_limit?, p_offset?)` | Pelanggan aktif. Kueri 2–100 karakter. Nama atau potongan nomor telepon/WhatsApp. `{items,next_offset}` dengan urutan stabil menurut nama lalu UUID. CustomerPicker menampilkan 20 hasil pertama. Persempit kueri untuk hasil tambahan. |
| `djm_get_customer_detail(p_customer_id)` | Detail untuk staf aktif termasuk `is_active` dan `row_version`. Histori pelanggan nonaktif tetap terbaca lewat ID. `P0002` untuk UUID yang tidak ada. |
| `djm_find_customer_candidates(p_name,p_phone?,p_whatsapp_phone?,p_exclude_id?)` | Peringatan bagi staf aktif. Nama sama atau kontak silang yang cocok. Mencakup pelanggan nonaktif dan dapat mengecualikan pelanggan yang sedang diedit. `{items,has_more}` maksimal 20 kandidat. |
| `djm_create_customer(p_request_key,p_name,p_phone?,p_whatsapp_phone?,p_address?,p_note?)` | Kunci per staf dan per operasi. Muatan kanonik sama mengembalikan UUID awal dan detail terkini, tanpa audit kedua. Kunci sama dengan muatan berbeda menghasilkan `22023`. Kontak bersama boleh memakai request key berbeda. |
| `djm_update_customer(p_customer_id,p_expected_version,p_name,p_phone?,p_whatsapp_phone?,p_address?,p_note?)` | Isi berikutnya menggantikan field yang dapat diedit. Versi usang menghasilkan `40001`. Audit berisi before/after, UUID dan aktor. Nomor historis yang tetap sama bisa dipertahankan. |
| `djm_deactivate_customer(p_customer_id,p_expected_version,p_reason)` | Owner aktif. Pemilihan Owner-only mengikuti scope izin Admin yang disetujui untuk cari/tambah/edit. Tidak ada delete. Alasan, before/after dan aktor tercatat. `23514` saat masih ada kepemilikan kendaraan, PKB/titipan, kewajiban tagihan atau pengingat aktif. |

Telepon dan WhatsApp opsional. Nomor Indonesia format lokal `0`, `+62` dan `62` disimpan sebagai `+62…` untuk input baru atau berubah. Pencarian mendukung variasi tersebut dan tetap dapat menemukan digit nomor lama. CustomerPicker membuat seleksi baru hanya setelah RPC sukses. Retry create dalam dialog memakai request key yang sama selama isian tidak berubah. Update dan deactivation memakai versi baris.

Deactivation menyerialkan pemeriksaan terhadap tabel kewajiban dan mempertahankan referensi histori. Pencegahan reaktivasi pengingat melalui RPC lama berlaku untuk kontak nonaktif. Flow write kendaraan, PKB, dan billing pada fase berikutnya harus memvalidasi customer aktif dalam transaksi dan menguji kompetisi dengan deactivation. Proposal saat ini belum memberi akses ke flow tersebut.

## Rekonsiliasi proposal

| Proposal | Status |
|---|---|
| 005 | Definisi pencarian customer digantikan 009, dengan signature yang sama dan normalisasi kontak. Pencarian kandidat kendaraan dan helper lock PKB tetap draft. |
| 006 | Mitigasi grant registrasi lama dipindah ke 008 sebagai prerequisite. Pencarian kandidat ber-konteks customer dan registrasi kendaraan dengan pemeriksaan tetap draft. |
| 007 | Definisi customer detail digantikan 009, dengan signature yang sama dan versi edit. Write katalog, indeks nama katalog, dan review kandidat kendaraan tetap draft. |

Hanya 009 mendefinisikan RPC pencarian dan detail customer. Proposal 005–007 tidak termasuk urutan deployment Customer Management.

