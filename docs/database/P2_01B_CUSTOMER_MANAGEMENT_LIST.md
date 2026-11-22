# P2-01B · Daftar Pelanggan

## Kandidat SQL

[010 · customer management list](../../supabase/migrations/20261121001000_010_customer_management_list.sql) menambahkan satu RPC baca ke schema publik. File sudah berada di jalur resmi. Untuk project DJM `ymxaebpmxtsecbdrsfrr`, ikuti rekonsiliasi ledger dan alur CLI di [Migration Status](../../supabase/MIGRATION_STATUS.md) sebelum deploy. Fungsi memakai `SECURITY DEFINER` dengan `search_path` kosong, memanggil `djm.require_staff` untuk Owner/Admin aktif, dan memberikan `EXECUTE` kepada `authenticated`. Schema `djm` tetap internal.

| Parameter | Kontrak |
|---|---|
| `p_query` | Default string kosong. Sampai 100 karakter. Pencarian literal nama atau potongan telepon/WhatsApp. Normalisasi mengikuti helper 009. |
| `p_status` | `all` (default), `active`, `inactive`. |
| `p_sort` | `name_asc` (default) atau `name_desc`, lalu UUID menaik pada nama yang sama. |
| `p_limit`, `p_offset` | Default 20 dan 0. Batas 1–50 baris per permintaan dan offset 0–10.000. Input di luar kontrak menghasilkan `22023`. |

Respons `{ items, total_count, active_count, inactive_count }`. `total_count` menghitung pelanggan yang cocok dengan pencarian dan filter. Statistik aktif/nonaktif menghitung hasil pencarian sebelum filter status. Setiap baris berisi UUID, nama, kontak, status, dan `vehicle_count` dari relasi kepemilikan berjalan (`valid_to IS NULL`) ke kendaraan aktif. Agregasi kendaraan dikerjakan untuk ID pada halaman yang diminta. Daftar memerlukan satu RPC per halaman. Halaman detail memanggil `djm_get_customer_detail` dan kemudian `djm_list_customer_vehicles` dengan UUID yang sama.

## Prasyarat review

- Verifikasi baseline 001–004 dan deployment P2-01 sesuai [runbook 008–009](P2_01_CUSTOMER_MANAGEMENT.md). Pastikan helper normalisasi 009, scope staf aktif, RPC detail, dan RPC kendaraan tersedia dengan signature yang sesuai.
- Pada target yang akan direview, pastikan signature `public.djm_list_customers(text,text,text,integer,integer)` belum terpasang. Jika ada variasi draft, rekonsiliasi definisi dan grant sebelum menerapkan kandidat.
- Jalankan [smoke test 006](../../supabase/tests/06_customer_management_list_smoke.sql) pada PostgreSQL lokal disposable dengan shim Auth, baseline 001–004, dan kandidat 008–010. Tes memakai fixture sintetis dan rollback. Review biaya hitung total/filter dan pagination pada volume staging yang representatif.

## Deployment setelah disetujui

1. Terapkan hanya kandidat 010 dengan role migration tepercaya pada staging yang telah diverifikasi. Kandidat mengirim notifikasi reload schema PostgREST saat transaksi commit.
2. Verifikasi via API dengan akun uji Owner dan Admin aktif. Coba kueri kosong, hasil kosong, filter, urutan, halaman berikutnya, dan kesesuaian hitung kendaraan dengan detail. Pastikan anon, staf nonaktif, dan akun tanpa profil ditolak. Periksa kembali exposed schemas dan grant.
3. Build frontend untuk target tersebut dengan `VITE_DJM_CUSTOMER_API=true` dan `VITE_DJM_CUSTOMER_LIST_API=true`. Flag daftar default `false`. Pertahankan rilis frontend yang berjalan sampai daftar lolos verifikasi target. Jika deployment frontend perlu ditarik kembali, deploy ulang rilis frontend sebelumnya.
4. Verifikasi UI staging dengan data sintetis sebelum promosi. Untuk menyiapkan target live, lakukan review dan persetujuan deployment tersendiri. Riwayat baseline via SQL Editor tetap menjadi acuan.

## SQL Editor manual · target DJM development

### 1. Cocokkan target dan siapkan pemulihan

- Buka [dashboard project DJM](https://supabase.com/dashboard/project/ymxaebpmxtsecbdrsfrr). Cocokkan reference pada bilah alamat dengan origin `https://ymxaebpmxtsecbdrsfrr.supabase.co` yang dipakai `localhost:5173`. Kerjakan setiap tahap di tab SQL Editor baru pada project itu.
- Periksa **Database → Backups**. Catat waktu dan status backup atau restore point yang bisa dipakai serta siapa yang berwenang memulihkan. Jika memakai prosedur pemulihan sebagai pengganti snapshot, pastikan operator database telah menyetujui cara menonaktifkan flag dan membatalkan perubahan fungsi 010 secara terarah, termasuk reload schema cache dan pemeriksaan pascapemulihan. Simpan bukti sebelum deploy. Hentikan jika jalur pemulihan belum terverifikasi. [Panduan Supabase Backups](https://supabase.com/docs/guides/platform/backups)
- Kandidat 010 berjalan dalam transaksi dan menambahkan fungsi baca beserta grant. Jika eksekusi melaporkan error, periksa katalog sebelum mencoba lagi. Jika masalah muncul setelah commit, matikan flag daftar terlebih dahulu dan gunakan jalur pemulihan yang disetujui.

### 2. Preflight baca saja

Jalankan blok berikut. Semua kolom harus bernilai `true`. Jika `rpc_010_absent` bernilai `false`, periksa definisi yang sudah ada dan hentikan penerapan ulang. Di **Data API Settings**, pastikan `public` diekspos dan `djm` tetap internal.

```sql
BEGIN TRANSACTION READ ONLY;

WITH rpc_009(signature) AS (VALUES
  ('public.djm_search_customers(text,integer,integer)'),
  ('public.djm_get_customer_detail(uuid)'),
  ('public.djm_find_customer_candidates(text,text,text,uuid)'),
  ('public.djm_create_customer(uuid,text,text,text,text,text)'),
  ('public.djm_update_customer(uuid,integer,text,text,text,text,text)'),
  ('public.djm_deactivate_customer(uuid,integer,text)')
), api_009 AS (
  SELECT to_regprocedure(signature) AS oid FROM rpc_009
), required_relations(signature) AS (VALUES
  ('djm.customers'), ('djm.vehicles'), ('djm.vehicle_ownership_history')
)
SELECT
  (SELECT count(oid) = 6
    AND bool_and(has_function_privilege('authenticated', oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', oid, 'EXECUTE'))
   FROM api_009) AS rpc_009_ready,
  to_regprocedure('djm.customer_name_key(text)') IS NOT NULL
    AND to_regprocedure('djm.customer_phone_key(text)') IS NOT NULL
    AND to_regprocedure('djm.require_staff(text[])') IS NOT NULL
    AND to_regprocedure('public.djm_list_customer_vehicles(uuid)') IS NOT NULL
    AS dependencies_ready,
  (SELECT bool_and(to_regclass(signature) IS NOT NULL)
   FROM required_relations) AS relations_present,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'djm' AND table_name = 'customers'
      AND column_name = 'row_version' AND data_type = 'integer'
      AND is_nullable = 'NO'
  ) AND EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = to_regclass('djm.customers')
      AND tgname = 'djm_customer_version' AND tgenabled IN ('O', 'A')
  ) AS customer_version_ready,
  (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('djm.customers'))
    AND NOT has_schema_privilege('anon', to_regnamespace('djm'), 'USAGE')
    AND NOT has_schema_privilege('authenticated', to_regnamespace('djm'), 'USAGE')
    AS djm_boundary_ok,
  NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'djm_list_customers'
  ) AS rpc_010_absent;

ROLLBACK;
```

### 3. Terapkan hanya file 010

Untuk project DJM target, terapkan [file 010 yang disetujui](../../supabase/migrations/20261121001000_010_customer_management_list.sql) melalui alur CLI setelah ledger selesai direkonsiliasi. SHA-256 file yang diperiksa adalah `3C8CCF4454901A82A852762A200043A0DA207D29AE06EF2857258228B757BE47`. Blok preflight dan postflight SQL Editor tetap berguna untuk pengecekan. Eksekusi manual memerlukan keputusan perubahan metode deployment yang terpisah beserta pencatatan ledger. Hindari replay 001–009, reset, atau push migration massal. [Urutan CLI](../../supabase/MIGRATION_STATUS.md)

### 4. Postflight dan uji live

Jalankan blok terpisah berikut. Harus ada satu baris dengan `overload_count = 1` dan semua kolom pemeriksaan bernilai `true`. Grant `authenticated` adalah izin masuk ke fungsi. Guard `djm.require_staff` di dalam fungsi memeriksa profil Owner/Admin aktif.

```sql
BEGIN TRANSACTION READ ONLY;

SELECT
  p.oid::regprocedure AS rpc_signature,
  (SELECT count(*) FROM pg_proc f
   WHERE f.pronamespace = p.pronamespace AND f.proname = p.proname) AS overload_count,
  p.prorettype = 'jsonb'::regtype AND p.pronargdefaults = 5
    AND p.proargnames = ARRAY['p_query','p_status','p_sort','p_limit','p_offset']::text[]
    AS contract_ok,
  p.prosecdef AND p.provolatile = 's'
    AND p.proconfig @> ARRAY['search_path=""']::text[] AS definer_ok,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  NOT has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_denied
FROM pg_proc p
WHERE p.oid = to_regprocedure('public.djm_list_customers(text,text,text,integer,integer)');

ROLLBACK;
```

1. Setelah postflight lulus, set `VITE_DJM_CUSTOMER_LIST_API=true` di `apps/web/.env.local` dan pastikan `VITE_DJM_CUSTOMER_API=true`. Restart Vite bila konfigurasi lama masih dipakai.
2. Buka **Master Data → Pelanggan** dengan sesi Owner. Di DevTools Network, pastikan `djm_list_customers` merespons 200 dengan `p_query: ""` pada pembukaan. Periksa daftar pelanggan yang sudah ada, status Aktif/Nonaktif, urutan nama A–Z/Z–A, dan jumlah kendaraan terhadap detail pelanggan. Jika daftar hanya satu halaman, uji pagination lewat request baca autentik dengan `p_limit: 1` dan `p_offset: 0` lalu `1`, jika setidaknya ada dua pelanggan. Hindari menambah data untuk memenuhi pengujian. Catat hasil sebagai UNVERIFIED bila data atau sesi untuk menguji kasus tertentu tidak tersedia.
3. Ulangi panggilan daftar di sesi Admin yang berbeda. HTTP 200 untuk kedua peran membuktikan signature terbaca melalui schema cache dengan sesi staf. Jika mendapat `404 / PGRST202`, `401`, atau `403`, catat status dan matikan flag sampai penyebab ditelusuri. Simpan bukti berupa status dan hasil pemeriksaan tanpa token atau data pelanggan.
4. Uji **Servis → Buat PKB** secara terpisah. Cari nama pelanggan yang sudah ada dengan dua karakter. DevTools harus menunjukkan `djm_search_customers`. Setelah memilih pelanggan, periksa `djm_list_customer_vehicles`. Hentikan uji sebelum menyimpan atau mengubah data.

## Status integrasi live

Customer Management P2-01 dilaporkan berfungsi di Supabase live berdasarkan pengujian manual pengguna. Kandidat 010 dan UI daftar P2-01B menunggu review serta verifikasi target. Pada pekerjaan ini, SQL remote tidak dijalankan dan frontend tidak dideploy. Registrasi kendaraan, penyimpanan PKB, dan histori servis tetap menunggu layanan fase terkait.
